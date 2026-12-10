import type { Db } from "mongodb";
import { RISK_CONFIG } from "./risk";
import {
  fetchChannelUploads,
  MAX_UPLOADS,
  parseChannelInput,
  resolveChannel,
  type Channel,
  type ChannelRef,
  type Upload,
  type UploadCoverage,
  type YouTubeOptions,
} from "./youtube";
import type { ThumbnailHasher } from "./thumbFetch";

/** Server only. Looks up a channel and its uploads, using the 24h `channel_cache` collection. */

export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export type ChannelResult = {
  channel: Channel;
  uploads: Upload[];
  /** What the lookup covered. Missing on results cached before it was recorded. */
  coverage?: UploadCoverage;
  fetchedAt: string;
  cached: boolean;
};

type CacheDoc = {
  channelId: string;
  title: string;
  uploadsPlaylistId: string;
  /** Absent on documents cached before the About check existed. */
  description?: string;
  uploads: Upload[];
  coverage?: UploadCoverage;
  fetchedAt: Date;
  handles?: string[];
};

export type ChannelCache = {
  get(ref: ChannelRef): Promise<ChannelResult | null>;
  set(result: ChannelResult, handle?: string): Promise<void>;
};

const normHandle = (h: string) => h.toLowerCase();

/** MongoDB-backed cache. Public channel data only, so it is shared across users. */
export function mongoChannelCache(db: Db, now: () => number = Date.now): ChannelCache {
  const col = db.collection<CacheDoc>("channel_cache");
  return {
    async get(ref) {
      // The TTL monitor only sweeps about once a minute, so also check freshness here.
      const fresh = { fetchedAt: { $gt: new Date(now() - CACHE_TTL_MS) } };
      const filter =
        ref.kind === "id"
          ? { channelId: ref.value, ...fresh }
          : { handles: normHandle(ref.value), ...fresh };
      const doc = await col.findOne(filter);
      if (!doc) return null;
      return {
        channel: {
          channelId: doc.channelId,
          title: doc.title,
          uploadsPlaylistId: doc.uploadsPlaylistId,
          ...(typeof doc.description === "string" ? { description: doc.description } : {}),
        },
        uploads: doc.uploads,
        ...(doc.coverage ? { coverage: doc.coverage } : {}),
        fetchedAt: doc.fetchedAt.toISOString(),
        cached: true,
      };
    },
    async set(result, handle) {
      const { channel, uploads, coverage } = result;
      await col.updateOne(
        { channelId: channel.channelId },
        {
          $set: {
            title: channel.title,
            uploadsPlaylistId: channel.uploadsPlaylistId,
            ...(typeof channel.description === "string" ? { description: channel.description } : {}),
            uploads,
            ...(coverage ? { coverage } : {}),
            fetchedAt: new Date(result.fetchedAt),
          },
          ...(handle ? { $addToSet: { handles: normHandle(handle) } } : {}),
        },
        { upsert: true },
      );
    },
  };
}

/**
 * Cache first, then the YouTube API. A cache failure never fails the request: we just
 * fall back to the API. Throws YouTubeError (see youtube.ts) for anything the caller should map.
 */
export async function getChannelWithUploads(
  input: string,
  deps: {
    cache?: ChannelCache;
    youtube?: YouTubeOptions;
    max?: number;
    now?: () => number;
    /** Called after a cache miss, before any YouTube call. Throw to refuse the lookup (e.g. rate limits). */
    beforeFetch?: () => Promise<void>;
    /** Adds a thumbnail hash to each upload (no YouTube quota). Left out in tests; the route passes the real one. */
    hashThumbnails?: ThumbnailHasher;
  } = {},
): Promise<ChannelResult> {
  const ref = parseChannelInput(input);
  const { cache, youtube, max = MAX_UPLOADS } = deps;

  if (cache) {
    try {
      const hit = await cache.get(ref);
      if (hit) return hit;
    } catch {
      // Cache unavailable: carry on without it.
    }
  }

  await deps.beforeFetch?.();

  const channel = await resolveChannel(input, youtube);
  const fetched = await fetchChannelUploads(
    channel.uploadsPlaylistId,
    { max, topViewed: RISK_CONFIG.reviewerPicks },
    youtube,
  );
  const { coverage } = fetched;
  // Best effort: a hasher that fails leaves the uploads as they are (the thumbnail signal then has no data).
  // It runs on everything fetched, including the `older` most viewed videos.
  const uploads = deps.hashThumbnails ? await deps.hashThumbnails(fetched.uploads).catch(() => fetched.uploads) : fetched.uploads;
  const result: ChannelResult = {
    channel,
    uploads,
    coverage,
    fetchedAt: new Date((deps.now ?? Date.now)()).toISOString(),
    cached: false,
  };

  if (cache) {
    try {
      await cache.set(result, ref.kind === "handle" ? ref.value : undefined);
    } catch {
      // Best effort.
    }
  }
  return result;
}
