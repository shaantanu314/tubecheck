import type { Db } from "mongodb";
import { MAX_CAPTION_BYTES, parseCaptions } from "./captions";
import { CAPTION_LIMITS, TranscriptLimitError, UserBudgetError, type UserBudget } from "./captionLimits";
import { DEEP_AUDIT, LOCKED_LABEL } from "./deepAudit";
import { nextQuotaReset, QuotaExhaustedError, type QuotaLedger } from "./quota";
import { YtConnectError, type YoutubeAccount } from "./youtubeAccount";

/**
 * Server only. Downloads the caption tracks of videos on a channel the signed-in user owns, using their connected
 * YouTube account (captions.list 50 units, captions.download 200 units), and caches the transcripts per user.
 *
 * - Ownership: the channel must belong to the user's connected account (`assertOwns`), and every video must report
 *   that channel as its owner (videos.list, 1 unit per request) before any caption call is spent on it.
 * - Quota: every call reserves its units in the shared ledger first. When the budget runs out the request stops
 *   cleanly and the remaining videos come back as `skipped` with the time the budget resets.
 * - Cache: one row per (user, video) in `caption_cache`. It is reused, for 0 download units, while the chosen track's
 *   id and etag are unchanged. Disconnecting YouTube deletes the user's rows (see youtubeAccount.disconnect).
 * - Every query filters on the user's id. Tokens never leave `YoutubeAccount`.
 */

export const MAX_VIDEOS_PER_REQUEST = 10;
/** Transcript text kept per video (about 8 hours of speech): bounds the stored document and the response. */
export const MAX_TRANSCRIPT_CHARS = 300_000;
export const UNITS = { videosList: 1, captionsList: 50, captionsDownload: 200 } as const;

const API = "https://www.googleapis.com/youtube/v3";
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export type TrackKind = "manual" | "auto";

/** The parts of a captions.list item this feature reads. */
export type CaptionTrack = {
  id: string;
  etag: string;
  language: string;
  trackKind: string; // "standard" | "ASR" | "forced"
  status: string; // "serving" | "syncing" | "failed"
  isDraft: boolean;
  lastUpdated: string;
};

export type Transcript = { text: string; words: number; spokenSeconds: number | null };

export type TranscriptDoc = Transcript & {
  userId: string;
  videoId: string;
  trackId: string;
  etag: string;
  lang: string;
  kind: TrackKind;
  fetchedAt: Date;
};

export type TranscriptStore = {
  get(userId: string, videoId: string): Promise<TranscriptDoc | null>;
  /** Stores or replaces the row. Throws TranscriptLimitError when it would take the user over their cache limits. */
  put(doc: TranscriptDoc): Promise<void>;
  /** Whether a new download for this video can still be stored (it replaces a cached row, or the user has room). */
  hasRoom(userId: string, videoId: string): Promise<boolean>;
};

export type VideoFailure = "invalid" | "not_found" | "not_on_channel" | "no_captions" | "forbidden" | "empty" | "too_large" | "error" | "not_cached" | "skipped" | "cache_full" | "locked";

export type VideoOutcome =
  | { videoId: string; status: "fetched" | "cached"; kind: TrackKind; lang: string; transcript: Transcript }
  | { videoId: string; status: VideoFailure; message: string };

export type FetchResult = {
  videos: VideoOutcome[];
  /** YouTube API units reserved by this request. */
  unitsSpent: number;
  /** Set when a daily budget ran out (the app's, Google's, or this user's own share); the videos not reached are `skipped`. */
  quotaStopped?: { retryAt: string; message: string; scope: "app" | "user" };
};

const FAILURE_TEXT: Record<VideoFailure, string> = {
  invalid: "That isn't a valid video id.",
  not_found: "YouTube doesn't know this video (deleted or private to another account).",
  not_on_channel: "This video isn't on the channel you connected.",
  no_captions: "This video has no caption track.",
  forbidden: "YouTube didn't allow downloading this video's captions. Upload the file from YouTube Studio instead.",
  empty: "The caption track has no spoken text.",
  too_large: "The caption track is larger than 2 MB.",
  error: "YouTube didn't respond properly for this video.",
  not_cached: "Not fetched yet.",
  skipped: "Skipped: today's YouTube budget ran out.",
  cache_full: new TranscriptLimitError().message,
  locked: `${LOCKED_LABEL}. The free deep audit covers ${DEEP_AUDIT.size} videos per channel every ${DEEP_AUDIT.windowDays} days, and those places are in use.`,
};

const fail = (videoId: string, status: VideoFailure): VideoOutcome => ({ videoId, status, message: FAILURE_TEXT[status] });

// ---------------------------------------------------------------------------
// Track selection
// ---------------------------------------------------------------------------

const primaryLang = (lang: string | null | undefined) => (lang ?? "").toLowerCase().split(/[-_]/)[0];

/**
 * Best track to download: the creator's own captions in the video's language, then YouTube's auto-generated
 * ones, then any other usable track (newest first). Drafts, forced (foreign-parts-only) and failed tracks are skipped.
 * When the video's language is unknown, the auto-generated track's language stands in for the spoken one.
 */
export function chooseTrack(tracks: readonly CaptionTrack[], videoLang?: string | null): { track: CaptionTrack; kind: TrackKind } | null {
  const usable = tracks.filter((t) => !t.isDraft && t.trackKind !== "forced" && t.status !== "failed");
  if (usable.length === 0) return null;
  const isAuto = (t: CaptionTrack) => t.trackKind === "ASR";
  const newest = (a: CaptionTrack, b: CaptionTrack) => (Date.parse(b.lastUpdated) || 0) - (Date.parse(a.lastUpdated) || 0) || a.id.localeCompare(b.id);
  const spoken = primaryLang(videoLang) || primaryLang(usable.find(isAuto)?.language);
  const inSpoken = (t: CaptionTrack) => !!spoken && primaryLang(t.language) === spoken;

  const manual = usable.filter((t) => !isAuto(t));
  const auto = usable.filter(isAuto);
  const pick =
    manual.filter(inSpoken).sort(newest)[0] ?? auto.sort((a, b) => Number(inSpoken(b)) - Number(inSpoken(a)) || newest(a, b))[0] ?? manual.sort(newest)[0];
  return pick ? { track: pick, kind: isAuto(pick) ? "auto" : "manual" } : null;
}

// ---------------------------------------------------------------------------
// The service
// ---------------------------------------------------------------------------

export type CaptionFetcher = {
  /** `cachedOnly` never calls YouTube: it returns what is cached (0 units) and marks the rest `not_cached`. */
  fetch(userId: string, input: { channelId: string; videoIds: readonly string[]; cachedOnly?: boolean }): Promise<FetchResult>;
};

class QuotaStop extends Error {
  constructor(readonly inner: QuotaExhaustedError | UserBudgetError) {
    super(inner.message);
  }
}

export function createCaptionFetcher(deps: {
  account: YoutubeAccount;
  quota: QuotaLedger;
  /** Each user's own daily share of the budget. Production always sets it; omitted only in tests that don't exercise it. */
  userBudget?: UserBudget;
  store: TranscriptStore;
  fetch?: typeof fetch;
  now?: () => number;
}): CaptionFetcher {
  const f = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;

  return {
    async fetch(userId, { channelId, videoIds, cachedOnly = false }) {
      await deps.account.assertOwns(userId, channelId);

      const outcomes = new Map<string, VideoOutcome>();
      const ids: string[] = [];
      for (const raw of videoIds) {
        if (!VIDEO_ID_RE.test(raw)) outcomes.set(raw, fail(raw, "invalid"));
        else if (!ids.includes(raw)) ids.push(raw);
      }
      if (ids.length > MAX_VIDEOS_PER_REQUEST) throw new RangeError(`At most ${MAX_VIDEOS_PER_REQUEST} videos per request.`);

      let unitsSpent = 0;
      let quotaStopped: FetchResult["quotaStopped"];
      const finish = (): FetchResult => {
        const order = [...new Set(videoIds)];
        return {
          videos: order.map((id) => outcomes.get(id) ?? fail(id, quotaStopped ? "skipped" : "error")),
          unitsSpent,
          ...(quotaStopped ? { quotaStopped } : {}),
        };
      };

      if (cachedOnly) {
        for (const id of ids) {
          const hit = await deps.store.get(userId, id);
          outcomes.set(id, hit ? cachedOutcome(hit) : fail(id, "not_cached"));
        }
        return finish();
      }
      if (ids.length === 0) return finish();

      // The user's own share first (it is the one a single account can hit), then the app-wide budget.
      let stoppedBy: UserBudgetError | undefined;
      const reserve = async (units: number) => {
        try {
          await deps.userBudget?.reserve(userId, units);
          await deps.quota.reserve(units);
        } catch (err) {
          if (err instanceof UserBudgetError) stoppedBy = err;
          if (err instanceof QuotaExhaustedError || err instanceof UserBudgetError) throw new QuotaStop(err);
          throw err;
        }
        unitsSpent += units;
      };

      /** One GET to the YouTube Data API with the owner's token. Network trouble and 401 end the whole request. */
      const call = async (url: string, token: string) => {
        let res: Response;
        try {
          res = await f(url, { headers: { Authorization: `Bearer ${token}` } });
        } catch {
          throw new YtConnectError("upstream");
        }
        if (res.status === 401) throw new YtConnectError("token_revoked");
        return res;
      };

      /** A 403 is either a per-video "not allowed", a missing scope, or Google's own quota: tell them apart. */
      const classify403 = async (res: Response): Promise<"forbidden" | "quota"> => {
        const body = (await res.json().catch(() => null)) as { error?: { errors?: { reason?: unknown }[] } } | null;
        const reasons = (body?.error?.errors ?? []).map((e) => String(e.reason));
        if (reasons.some((r) => r === "insufficientPermissions" || r === "forbidden_scope")) throw new YtConnectError("scope_missing");
        if (reasons.some((r) => /quotaExceeded|dailyLimitExceeded|rateLimitExceeded/.test(r))) return "quota";
        return "forbidden";
      };

      const stop = (err: QuotaStop) => {
        const e = err.inner;
        quotaStopped = { retryAt: e.retryAt.toISOString(), message: e.message, scope: e instanceof UserBudgetError ? "user" : "app" };
      };
      const googleQuotaStop = () => {
        const retryAt = nextQuotaReset(now());
        quotaStopped = { retryAt: retryAt.toISOString(), message: new QuotaExhaustedError(retryAt).message, scope: "app" };
      };

      const token = await deps.account.accessToken(userId);

      try {
        // 1. Which of these videos are on this channel, and in what language are they spoken.
        await reserve(UNITS.videosList);
        const vres = await call(`${API}/videos?part=snippet&maxResults=50&id=${ids.join(",")}`, token);
        if (vres.status === 403) {
          if ((await classify403(vres)) === "quota") {
            googleQuotaStop();
            return finish();
          }
          throw new YtConnectError("scope_missing");
        }
        if (!vres.ok) throw new YtConnectError("upstream");
        const vbody = (await vres.json().catch(() => null)) as {
          items?: { id?: unknown; snippet?: { channelId?: unknown; defaultAudioLanguage?: unknown; defaultLanguage?: unknown } }[];
        } | null;
        const info = new Map<string, { channelId: string; lang: string | null }>();
        for (const it of vbody?.items ?? []) {
          if (typeof it.id !== "string") continue;
          const lang = it.snippet?.defaultAudioLanguage ?? it.snippet?.defaultLanguage;
          info.set(it.id, { channelId: String(it.snippet?.channelId ?? ""), lang: typeof lang === "string" ? lang : null });
        }

        // 2. One video at a time: list its tracks, pick one, download unless the cache is still right.
        for (const id of ids) {
          const v = info.get(id);
          if (!v) {
            outcomes.set(id, fail(id, "not_found"));
            continue;
          }
          if (v.channelId !== channelId) {
            outcomes.set(id, fail(id, "not_on_channel"));
            continue;
          }

          await reserve(UNITS.captionsList);
          const lres = await call(`${API}/captions?part=snippet&videoId=${id}`, token);
          if (lres.status === 403) {
            if ((await classify403(lres)) === "quota") {
              googleQuotaStop();
              break;
            }
            outcomes.set(id, fail(id, "forbidden"));
            continue;
          }
          if (lres.status === 404) {
            outcomes.set(id, fail(id, "not_found"));
            continue;
          }
          if (!lres.ok) {
            outcomes.set(id, fail(id, "error"));
            continue;
          }
          const lbody = (await lres.json().catch(() => null)) as { items?: { id?: unknown; etag?: unknown; snippet?: Record<string, unknown> }[] } | null;
          const tracks: CaptionTrack[] = (lbody?.items ?? []).flatMap((it) =>
            typeof it.id === "string"
              ? [
                  {
                    id: it.id,
                    etag: typeof it.etag === "string" ? it.etag : "",
                    language: String(it.snippet?.language ?? ""),
                    trackKind: String(it.snippet?.trackKind ?? "standard"),
                    status: String(it.snippet?.status ?? "serving"),
                    isDraft: it.snippet?.isDraft === true,
                    lastUpdated: String(it.snippet?.lastUpdated ?? ""),
                  },
                ]
              : [],
          );
          const chosen = chooseTrack(tracks, v.lang);
          if (!chosen) {
            outcomes.set(id, fail(id, "no_captions"));
            continue;
          }

          const hit = await deps.store.get(userId, id);
          if (hit && hit.trackId === chosen.track.id && hit.etag === chosen.track.etag) {
            outcomes.set(id, cachedOutcome(hit));
            continue;
          }

          if (!(await deps.store.hasRoom(userId, id))) {
            outcomes.set(id, fail(id, "cache_full"));
            continue;
          }
          await reserve(UNITS.captionsDownload);
          const dres = await call(`${API}/captions/${encodeURIComponent(chosen.track.id)}?tfmt=vtt`, token);
          if (dres.status === 403) {
            if ((await classify403(dres)) === "quota") {
              googleQuotaStop();
              break;
            }
            outcomes.set(id, fail(id, "forbidden"));
            continue;
          }
          if (dres.status === 404) {
            outcomes.set(id, fail(id, "not_found"));
            continue;
          }
          if (!dres.ok) {
            outcomes.set(id, fail(id, "error"));
            continue;
          }
          const raw = await dres.text().catch(() => "");
          if (raw.length > MAX_CAPTION_BYTES) {
            outcomes.set(id, fail(id, "too_large"));
            continue;
          }
          const parsed = parseCaptions(`${id}.vtt`, raw);
          if (parsed.words === 0) {
            outcomes.set(id, fail(id, "empty"));
            continue;
          }
          const doc: TranscriptDoc = {
            userId,
            videoId: id,
            trackId: chosen.track.id,
            etag: chosen.track.etag,
            lang: chosen.track.language,
            kind: chosen.kind,
            text: parsed.text.slice(0, MAX_TRANSCRIPT_CHARS),
            words: parsed.words,
            spokenSeconds: parsed.spokenSeconds,
            fetchedAt: new Date(now()),
          };
          try {
            await deps.store.put(doc);
          } catch (err) {
            if (err instanceof TranscriptLimitError) {
              outcomes.set(id, fail(id, "cache_full"));
              continue;
            }
            throw err;
          }
          outcomes.set(id, { videoId: id, status: "fetched", kind: doc.kind, lang: doc.lang, transcript: transcriptOf(doc) });
        }
      } catch (err) {
        if (err instanceof QuotaStop) stop(err);
        else throw err;
      }
      // Nothing could be done because the user's own share is used up: say so with a 429 rather than an empty 200.
      if (stoppedBy && unitsSpent === 0) throw stoppedBy;
      return finish();
    },
  };
}

const transcriptOf = (d: TranscriptDoc): Transcript => ({ text: d.text, words: d.words, spokenSeconds: d.spokenSeconds });
const cachedOutcome = (d: TranscriptDoc): VideoOutcome => ({ videoId: d.videoId, status: "cached", kind: d.kind, lang: d.lang, transcript: transcriptOf(d) });

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

/** `caption_cache`: one row per user and video. Reads and writes always include the user's id. */
export function mongoTranscriptStore(
  db: Db,
  limits: { maxVideos: number; maxBytes: number } = { maxVideos: CAPTION_LIMITS.maxCachedVideos, maxBytes: CAPTION_LIMITS.maxCachedBytes },
): TranscriptStore {
  const col = db.collection<TranscriptDoc>("caption_cache");

  /** Rows and text bytes the user holds, not counting this video's own row (an update replaces it). */
  async function usageExcluding(userId: string, videoId: string): Promise<{ videos: number; bytes: number }> {
    const r = await col
      .aggregate<{ videos: number; bytes: number }>([
        { $match: { userId, videoId: { $ne: videoId } } },
        { $group: { _id: null, videos: { $sum: 1 }, bytes: { $sum: { $strLenBytes: "$text" } } } },
      ])
      .toArray();
    return { videos: r[0]?.videos ?? 0, bytes: r[0]?.bytes ?? 0 };
  }

  return {
    async get(userId, videoId) {
      // Duplicates can only come from two concurrent first fetches of the same video; the newest wins.
      return col.find({ userId, videoId }, { projection: { _id: 0 } }).sort({ fetchedAt: -1 }).limit(1).next() as Promise<TranscriptDoc | null>;
    },
    async hasRoom(userId, videoId) {
      const u = await usageExcluding(userId, videoId);
      return u.videos < limits.maxVideos && u.bytes < limits.maxBytes;
    },
    async put(doc) {
      const u = await usageExcluding(doc.userId, doc.videoId);
      if (u.videos + 1 > limits.maxVideos || u.bytes + Buffer.byteLength(doc.text) > limits.maxBytes) throw new TranscriptLimitError();
      await col.updateOne({ userId: doc.userId, videoId: doc.videoId }, { $set: doc }, { upsert: true });
    },
  };
}
