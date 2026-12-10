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
  /** True for an old video that is outside the newest uploads and was added because it is among the all-time most viewed. */
  older?: boolean;
  /** 64-bit difference hash of the thumbnail (16 hex characters, see thumbHash.ts). Missing when it couldn't be read. */
  thumbHash?: string;
};

/** How much of a channel's library a lookup covered. */
export type UploadCoverage = {
  /** All public uploads YouTube reports for the channel. */
  total: number;
  /** Upload IDs listed (at most `LIST_CAP`); the most viewed are chosen from these. */
  listed: number;
  /** Newest uploads fetched in full. */
  newest: number;
  /** Older, all-time most viewed videos fetched in full on top of the newest. */
  extra: number;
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

/** Most upload IDs listed (1 unit per 50) to find the all-time most viewed videos of a larger channel. */
export const LIST_CAP = 1000;

/** At most this many `videos.list` calls run at once, so a 1,000-ID listing stays well inside the route's time limit. */
export const PARALLEL_CALLS = 4;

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
  pageInfo?: { totalResults?: number };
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

/** Runs `fn` over `items` with at most `limit` in flight, keeping the results in input order. */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const chunks = <T,>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

function toUpload(v: NonNullable<VideosResponse["items"]>[number]): Upload {
  const durationSec = parseIsoDuration(v.contentDetails?.duration);
  const thumbs = v.snippet?.thumbnails ?? {};
  return {
    videoId: v.id,
    title: v.snippet?.title ?? "",
    description: v.snippet?.description ?? "",
    publishedAt: v.snippet?.publishedAt ?? "",
    durationSec,
    viewCount: Number(v.statistics?.viewCount ?? 0) || 0,
    thumbnailUrl: thumbs.high?.url ?? thumbs.medium?.url ?? thumbs.default?.url ?? "",
    isShort: durationSec <= SHORT_MAX_SECONDS,
  };
}

async function fetchDetails(ids: readonly string[], options: YouTubeOptions): Promise<Map<string, Upload>> {
  const pages = await mapLimit(chunks(ids, PAGE_SIZE), PARALLEL_CALLS, (batch) =>
    apiGet<VideosResponse>(
      "videos",
      { part: "snippet,contentDetails,statistics", id: batch.join(","), maxResults: String(PAGE_SIZE) },
      options,
    ),
  );
  const byId = new Map<string, Upload>();
  for (const page of pages) for (const v of page.items ?? []) byId.set(v.id, toUpload(v));
  return byId;
}

/**
 * A channel's newest `MAX_UPLOADS` uploads in full, plus its all-time most viewed videos when it has more.
 *
 * Larger channels list up to `LIST_CAP` upload IDs, read view counts for the ones beyond the newest 200 with
 * `part=statistics` only, and fetch full details for the `topViewed` most viewed of the whole list that the newest
 * 200 don't already include (marked `older`). Cost: 1 unit per 50 IDs listed, 1 per 50 counted, 1 per 50 fetched in
 * full, so at most 42 units for 1,000 IDs (see `lookupUnitsFor` in quota.ts). Channels with up to 200 uploads
 * make exactly the calls `fetchPlaylistUploads` makes.
 */
export async function fetchChannelUploads(
  uploadsPlaylistId: string,
  opts: { max?: number; topViewed?: number } = {},
  options: YouTubeOptions = {},
): Promise<{ uploads: Upload[]; coverage: UploadCoverage }> {
  const newestMax = Math.min(MAX_UPLOADS, Math.max(0, Math.floor(opts.max ?? MAX_UPLOADS)));
  const topViewed = Math.max(0, Math.floor(opts.topViewed ?? 0));
  // Only a full-size lookup goes looking for older videos; a caller asking for fewer gets exactly that many.
  const listCap = topViewed > 0 && newestMax === MAX_UPLOADS ? LIST_CAP : newestMax;

  const ids: string[] = [];
  let pageToken: string | undefined;
  let reported = 0;
  let ended = false;
  while (ids.length < listCap) {
    const params: Record<string, string> = {
      part: "contentDetails",
      playlistId: uploadsPlaylistId,
      maxResults: String(PAGE_SIZE),
    };
    if (pageToken) params.pageToken = pageToken;
    const page = await apiGet<PlaylistItemsResponse>("playlistItems", params, options);
    reported = Math.max(reported, page.pageInfo?.totalResults ?? 0);
    for (const item of page.items ?? []) {
      const id = item.contentDetails?.videoId;
      if (id && ids.length < listCap) ids.push(id);
    }
    pageToken = page.nextPageToken;
    if (!pageToken) {
      ended = true;
      break;
    }
  }
  const total = ended ? ids.length : Math.max(reported, ids.length);

  const newestIds = ids.slice(0, newestMax);
  const restIds = ids.slice(newestMax);

  // View counts for the listed videos beyond the newest 200: statistics only.
  const restViews = new Map<string, number>();
  if (topViewed > 0 && restIds.length > 0) {
    const pages = await mapLimit(chunks(restIds, PAGE_SIZE), PARALLEL_CALLS, (batch) =>
      apiGet<VideosResponse>("videos", { part: "statistics", id: batch.join(","), maxResults: String(PAGE_SIZE) }, options),
    );
    for (const page of pages) for (const v of page.items ?? []) restViews.set(v.id, Number(v.statistics?.viewCount ?? 0) || 0);
  }

  const details = await fetchDetails(newestIds, options);
  const newest = newestIds.flatMap((id) => {
    const u = details.get(id);
    return u ? [u] : [];
  });

  let extras: Upload[] = [];
  if (topViewed > 0 && restViews.size > 0) {
    const ranked = ids
      .map((id, index) => ({ id, index, views: details.get(id)?.viewCount ?? restViews.get(id) ?? 0 }))
      .sort((a, b) => b.views - a.views || a.index - b.index)
      .slice(0, topViewed)
      .filter((r) => r.index >= newestMax)
      .sort((a, b) => a.index - b.index);
    if (ranked.length > 0) {
      const full = await fetchDetails(
        ranked.map((r) => r.id),
        options,
      );
      extras = ranked.flatMap((r) => {
        const u = full.get(r.id);
        return u ? [{ ...u, older: true }] : [];
      });
    }
  }

  return {
    uploads: [...newest, ...extras],
    coverage: { total, listed: ids.length, newest: newest.length, extra: extras.length },
  };
}
