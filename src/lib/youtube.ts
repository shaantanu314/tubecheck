/**
 * YouTube Data API v3 client (public data only, no OAuth).
 *
 * SERVER ONLY: reads YOUTUBE_API_KEY from process.env. Never import this from a
 * "use client" file. The key is only ever placed in the outgoing request URL; it is
 * never logged, never included in an error message and never returned to callers.
 */

export type YouTubeErrorCode =
  | "invalid_input"
  | "not_configured"
  | "not_found"
  | "quota_exceeded"
  | "upstream";

const STATUS_BY_CODE: Record<YouTubeErrorCode, number> = {
  invalid_input: 400,
  not_configured: 503,
  not_found: 404,
  quota_exceeded: 429,
  upstream: 502,
};

const MESSAGE_BY_CODE: Record<Exclude<YouTubeErrorCode, "invalid_input">, string> = {
  not_configured: "YouTube lookups are not configured yet",
  not_found: "We couldn't find that channel. Check the URL or handle and try again.",
  quota_exceeded: "YouTube lookups are busy right now. Please try again later.",
  upstream: "YouTube didn't respond properly. Please try again in a moment.",
};

export class YouTubeError extends Error {
  readonly code: YouTubeErrorCode;
  readonly status: number;
  constructor(code: YouTubeErrorCode, message?: string) {
    super(message ?? MESSAGE_BY_CODE[code as Exclude<YouTubeErrorCode, "invalid_input">]);
    this.name = "YouTubeError";
    this.code = code;
    this.status = STATUS_BY_CODE[code];
  }
}

export type Channel = {
  channelId: string;
  title: string;
  uploadsPlaylistId: string;
  /** The channel's About text (from `snippet`, no extra quota). Missing on channels cached before it was stored. */
  description?: string;
};

export type Upload = {
  videoId: string;
  title: string;
  description: string;
  publishedAt: string;
  durationSec: number;
  viewCount: number;
  thumbnailUrl: string;
  isShort: boolean;
};

export type ChannelRef =
  | { kind: "id"; value: string }
  | { kind: "handle"; value: string };

export type YouTubeOptions = {
  /** Defaults to process.env.YOUTUBE_API_KEY. */
  apiKey?: string;
  /** Defaults to the global fetch. Injected in tests. */
  fetch?: typeof fetch;
};

const API = "https://www.googleapis.com/youtube/v3";
const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const HANDLE_RE = /^@[A-Za-z0-9._-]{3,30}$/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const PAGE_SIZE = 50;
const SHORT_MAX_SECONDS = 180;

/**
 * Hard cap on uploads fetched per lookup. A full 200-video lookup costs about 9 quota units out of the
 * 10,000/day free quota: 1 (channels.list) + 4 (playlistItems pages of 50) + 4 (videos.list batches of 50).
 * Larger values are clamped so one caller can't ask for an unbounded, quota-hungry lookup.
 */
export const MAX_UPLOADS = 200;

const INVALID_INPUT_MESSAGE =
  "Enter a channel URL (youtube.com/@handle or youtube.com/channel/UC…), an @handle, or a channel ID starting with UC.";

/** Parses what the user typed into a channel ID or handle. Throws invalid_input otherwise. */
export function parseChannelInput(raw: string): ChannelRef {
  const input = raw.trim();
  if (CHANNEL_ID_RE.test(input)) return { kind: "id", value: input };
  if (HANDLE_RE.test(input)) return { kind: "handle", value: input };

  if (/^(https?:\/\/)?([a-z0-9-]+\.)?youtube\.com(\/|$)/i.test(input)) {
    let url: URL;
    try {
      url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    } catch {
      throw new YouTubeError("invalid_input", INVALID_INPUT_MESSAGE);
    }
    if (YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) {
      const first = url.pathname.split("/").filter(Boolean)[0] ?? "";
      let second = url.pathname.split("/").filter(Boolean)[1] ?? "";
      let head = first;
      try {
        head = decodeURIComponent(first);
        second = decodeURIComponent(second);
      } catch {
        throw new YouTubeError("invalid_input", INVALID_INPUT_MESSAGE);
      }
      if (head === "channel" && CHANNEL_ID_RE.test(second)) return { kind: "id", value: second };
      if (HANDLE_RE.test(head)) return { kind: "handle", value: head };
    }
  }
  throw new YouTubeError("invalid_input", INVALID_INPUT_MESSAGE);
}

/** Parses an ISO-8601 duration such as PT1H2M3S or P1DT2H into seconds. Returns 0 for invalid input. */
export function parseIsoDuration(iso: string | undefined | null): number {
  if (!iso) return 0;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(iso);
  if (!m) return 0;
  const [, d, h, min, s] = m;
  return Math.round(
    Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(s ?? 0),
  );
}

function getApiKey(options: YouTubeOptions): string {
  const key = options.apiKey ?? process.env.YOUTUBE_API_KEY;
  if (!key) throw new YouTubeError("not_configured");
  return key;
}

type GoogleErrorBody = { error?: { errors?: { reason?: string }[]; status?: string } };

/** GET a Data API endpoint and map every failure onto a YouTubeError without leaking the URL or key. */
async function apiGet<T>(
  path: string,
  params: Record<string, string>,
  options: YouTubeOptions,
): Promise<T> {
  const key = getApiKey(options);
  const url = new URL(`${API}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("key", key);

  let res: Response;
  try {
    res = await (options.fetch ?? fetch)(url.toString());
  } catch {
    throw new YouTubeError("upstream");
  }

  if (!res.ok) {
    let reason = "";
    try {
      const body = (await res.json()) as GoogleErrorBody;
      reason = body.error?.errors?.[0]?.reason ?? body.error?.status ?? "";
    } catch {
      // Non-JSON error body: fall through to status-based mapping.
    }
    if (res.status === 404 || reason === "playlistNotFound" || reason === "channelNotFound") {
      throw new YouTubeError("not_found");
    }
    if (
      res.status === 429 ||
      reason === "quotaExceeded" ||
      reason === "rateLimitExceeded" ||
      reason === "dailyLimitExceeded" ||
      reason === "RESOURCE_EXHAUSTED"
    ) {
      throw new YouTubeError("quota_exceeded");
    }
    throw new YouTubeError("upstream");
  }

  try {
    return (await res.json()) as T;
  } catch {
    throw new YouTubeError("upstream");
  }
}

type ChannelsResponse = {
  items?: {
    id: string;
    snippet?: { title?: string; description?: string };
    contentDetails?: { relatedPlaylists?: { uploads?: string } };
  }[];
};

/** Accepts a channel URL, @handle or UC… ID and returns the channel ID, title and uploads playlist. */
export async function resolveChannel(input: string, options: YouTubeOptions = {}): Promise<Channel> {
  const ref = parseChannelInput(input);
  const params: Record<string, string> = { part: "snippet,contentDetails", maxResults: "1" };
  if (ref.kind === "id") params.id = ref.value;
  else params.forHandle = ref.value;

  const data = await apiGet<ChannelsResponse>("channels", params, options);
  const item = data.items?.[0];
  if (!item) throw new YouTubeError("not_found");
  const uploads = item.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) throw new YouTubeError("not_found");
  return {
    channelId: item.id,
    title: item.snippet?.title ?? "",
    uploadsPlaylistId: uploads,
    description: item.snippet?.description ?? "",
  };
}

type PlaylistItemsResponse = {
  items?: { contentDetails?: { videoId?: string } }[];
  nextPageToken?: string;
};

type VideosResponse = {
  items?: {
    id: string;
    snippet?: {
      title?: string;
      description?: string;
      publishedAt?: string;
      thumbnails?: Record<string, { url?: string } | undefined>;
    };
    contentDetails?: { duration?: string };
    statistics?: { viewCount?: string };
  }[];
};

/**
 * Returns up to `max` of a channel's most recent public uploads (newest first).
 * Channel IDs start with "UC"; the uploads playlist ID is the same string with "UU".
 */
export async function fetchUploads(
  channelId: string,
  max = MAX_UPLOADS,
  options: YouTubeOptions = {},
): Promise<Upload[]> {
  if (!CHANNEL_ID_RE.test(channelId)) throw new YouTubeError("invalid_input", INVALID_INPUT_MESSAGE);
  return fetchPlaylistUploads(`UU${channelId.slice(2)}`, max, options);
}

/** Same as fetchUploads but takes the uploads playlist ID returned by resolveChannel. */
export async function fetchPlaylistUploads(
  uploadsPlaylistId: string,
  max = MAX_UPLOADS,
  options: YouTubeOptions = {},
): Promise<Upload[]> {
  const limit = Math.min(MAX_UPLOADS, Math.max(0, Math.floor(max)));
  const videoIds: string[] = [];
  let pageToken: string | undefined;

  while (videoIds.length < limit) {
    const params: Record<string, string> = {
      part: "contentDetails",
      playlistId: uploadsPlaylistId,
      maxResults: String(PAGE_SIZE),
    };
    if (pageToken) params.pageToken = pageToken;
    const page = await apiGet<PlaylistItemsResponse>("playlistItems", params, options);
    for (const item of page.items ?? []) {
      const id = item.contentDetails?.videoId;
      if (id && videoIds.length < limit) videoIds.push(id);
    }
    pageToken = page.nextPageToken;
    if (!pageToken) break;
  }

  const byId = new Map<string, Upload>();
  for (let i = 0; i < videoIds.length; i += PAGE_SIZE) {
    const batch = videoIds.slice(i, i + PAGE_SIZE);
    const data = await apiGet<VideosResponse>(
      "videos",
      { part: "snippet,contentDetails,statistics", id: batch.join(","), maxResults: String(PAGE_SIZE) },
      options,
    );
    for (const v of data.items ?? []) {
      const durationSec = parseIsoDuration(v.contentDetails?.duration);
      const thumbs = v.snippet?.thumbnails ?? {};
      byId.set(v.id, {
        videoId: v.id,
        title: v.snippet?.title ?? "",
        description: v.snippet?.description ?? "",
        publishedAt: v.snippet?.publishedAt ?? "",
        durationSec,
        viewCount: Number(v.statistics?.viewCount ?? 0) || 0,
        thumbnailUrl: thumbs.high?.url ?? thumbs.medium?.url ?? thumbs.default?.url ?? "",
        isShort: durationSec <= SHORT_MAX_SECONDS,
      });
    }
  }

  // Keep playlist order (newest first); private or deleted videos simply drop out.
  return videoIds.flatMap((id) => {
    const u = byId.get(id);
    return u ? [u] : [];
  });
}
