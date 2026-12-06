import type { Db } from "mongodb";
import type { StudioMetrics } from "./risk";
import { YtConnectError, type YoutubeAccount } from "./youtubeAccount";

/**
 * Server only. Per-video watch time for a channel the signed-in user owns, from the YouTube Analytics API, in the
 * same shape the Studio CSV import produces (`StudioMetrics`), so the report treats both alike.
 *
 * - Query: `ids=channel==<owned channel>`, `dimensions=video`, `metrics=estimatedMinutesWatched,views`, sorted by
 *   watch time, the last 365 days (a younger channel simply has less data, i.e. its lifetime), 200 rows per page.
 *   The channel id is explicit (after `assertOwns`) rather than `MINE`, so a user with several channels can never
 *   get another channel's numbers attributed to the one they asked about.
 * - Cache: one row per (user, channel) in `analytics_cache`, 24 hours (a TTL index also drops it). "Refresh" bypasses
 *   it, but not more than once every 5 minutes. Disconnecting deletes it.
 * - The Analytics API has its own quota (it does not use the Data API units the ledger counts).
 * Every query filters on the user's id; tokens never leave `YoutubeAccount`.
 */

export const WINDOW_DAYS = 365;
export const PAGE_SIZE = 200;
export const MAX_PAGES = 10; // 2,000 videos: more than the 200-upload scan can ever use
export const CACHE_MS = 24 * 60 * 60 * 1000;
export const REFRESH_COOLDOWN_MS = 5 * 60 * 1000;

const REPORTS_URL = "https://youtubeanalytics.googleapis.com/v2/reports";

export type WatchRow = { videoId: string; minutes: number; views: number };

export type WatchDoc = {
  userId: string;
  channelId: string;
  windowDays: number;
  rows: WatchRow[];
  /** True when the channel has more videos with watch time than MAX_PAGES pages hold. */
  truncated: boolean;
  fetchedAt: Date;
};

export type WatchStore = {
  get(userId: string, channelId: string): Promise<WatchDoc | null>;
  put(doc: WatchDoc): Promise<void>;
};

export type WatchTimeResult = {
  /** `watchShare`: percent of the channel's watch time in the window (all returned videos = 100). */
  metrics: StudioMetrics[];
  videos: number;
  totalHours: number;
  windowDays: number;
  fetchedAt: string;
  cached: boolean;
  truncated: boolean;
};

/** Rows → the scorer's input. Zero-watch videos are dropped; shares sum to ~100. Pure. */
export function toStudioMetrics(rows: readonly WatchRow[]): { metrics: StudioMetrics[]; totalHours: number } {
  const total = rows.reduce((sum, r) => sum + r.minutes, 0);
  const metrics = total > 0 ? rows.filter((r) => r.minutes > 0).map((r) => ({ videoId: r.videoId, watchShare: (r.minutes / total) * 100 })) : [];
  return { metrics, totalHours: total / 60 };
}

const day = (t: number) => new Date(t).toISOString().slice(0, 10);

export type WatchTime = {
  get(userId: string, input: { channelId: string; refresh?: boolean }): Promise<WatchTimeResult>;
};

export function createWatchTime(deps: { account: YoutubeAccount; store: WatchStore; fetch?: typeof fetch; now?: () => number }): WatchTime {
  const f = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;

  const result = (d: WatchDoc, cached: boolean): WatchTimeResult => {
    const { metrics, totalHours } = toStudioMetrics(d.rows);
    return { metrics, videos: metrics.length, totalHours, windowDays: d.windowDays, fetchedAt: d.fetchedAt.toISOString(), cached, truncated: d.truncated };
  };

  async function download(token: string, channelId: string): Promise<{ rows: WatchRow[]; truncated: boolean }> {
    // The newest day with data is usually two days old; ending yesterday keeps the date valid in every time zone.
    const end = now() - 24 * 60 * 60 * 1000;
    const start = end - WINDOW_DAYS * 24 * 60 * 60 * 1000;
    const rows: WatchRow[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const qs = new URLSearchParams({
        ids: `channel==${channelId}`,
        startDate: day(start),
        endDate: day(end),
        metrics: "estimatedMinutesWatched,views",
        dimensions: "video",
        sort: "-estimatedMinutesWatched",
        maxResults: String(PAGE_SIZE),
        startIndex: String(page * PAGE_SIZE + 1),
      });
      let res: Response;
      try {
        res = await f(`${REPORTS_URL}?${qs}`, { headers: { Authorization: `Bearer ${token}` } });
      } catch {
        throw new YtConnectError("upstream");
      }
      if (res.status === 401) throw new YtConnectError("token_revoked");
      if (res.status === 403) {
        const body = (await res.json().catch(() => null)) as { error?: { errors?: { reason?: unknown }[] } } | null;
        const insufficient = (body?.error?.errors ?? []).some((e) => e.reason === "insufficientPermissions");
        throw new YtConnectError(insufficient ? "scope_missing" : "not_owner");
      }
      if (!res.ok) throw new YtConnectError("upstream");
      const body = (await res.json().catch(() => null)) as { columnHeaders?: { name?: unknown }[]; rows?: unknown[] } | null;
      const names = (body?.columnHeaders ?? []).map((h) => String(h.name));
      const [iv, im, iw] = [names.indexOf("video"), names.indexOf("estimatedMinutesWatched"), names.indexOf("views")];
      if (!body || iv < 0 || im < 0) throw new YtConnectError("upstream");
      const batch = Array.isArray(body.rows) ? body.rows : [];
      for (const r of batch) {
        if (!Array.isArray(r) || typeof r[iv] !== "string") continue;
        const minutes = Number(r[im]);
        const views = iw >= 0 ? Number(r[iw]) : 0;
        rows.push({ videoId: r[iv], minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : 0, views: Number.isFinite(views) && views > 0 ? views : 0 });
      }
      if (batch.length < PAGE_SIZE) return { rows, truncated: false };
    }
    return { rows, truncated: true };
  }

  return {
    async get(userId, { channelId, refresh = false }) {
      await deps.account.assertOwns(userId, channelId);
      const cached = await deps.store.get(userId, channelId);
      if (cached) {
        const age = now() - cached.fetchedAt.getTime();
        if (age < (refresh ? REFRESH_COOLDOWN_MS : CACHE_MS)) return result(cached, true);
      }
      const token = await deps.account.accessToken(userId);
      const { rows, truncated } = await download(token, channelId);
      const doc: WatchDoc = { userId, channelId, windowDays: WINDOW_DAYS, rows, truncated, fetchedAt: new Date(now()) };
      await deps.store.put(doc);
      return result(doc, false);
    },
  };
}

/** `analytics_cache`: one row per user and channel. */
export function mongoWatchStore(db: Db): WatchStore {
  const col = db.collection<WatchDoc>("analytics_cache");
  return {
    async get(userId, channelId) {
      return (await col.findOne({ userId, channelId }, { projection: { _id: 0 } })) as WatchDoc | null;
    },
    async put(doc) {
      await col.replaceOne({ userId: doc.userId, channelId: doc.channelId }, doc, { upsert: true });
    },
  };
}
