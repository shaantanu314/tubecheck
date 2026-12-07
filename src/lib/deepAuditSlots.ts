import type { Db } from "mongodb";
import { DEEP_AUDIT, type LockedReason } from "./deepAudit";

/**
 * Server only. The deep-audit limit: at most `size` videos per user and channel in any 30-day window, counted on the
 * server (so a second browser or a cleared cache changes nothing). A "slot" is taken the first time a video's
 * transcript is fetched or its AI analysis runs, and is released again when that attempt fails.
 *
 * Every query filters on userId (no row-level security, CLAUDE.md §3). MongoDB's TTL index removes slots after 30 days;
 * queries also ignore slots older than that, because TTL deletion can lag by a minute.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export type SlotStore = {
  /** Video ids holding a slot, taken at or after `since`. */
  active(userId: string, channelId: string, since: Date): Promise<string[]>;
  /** The distinct channels this user holds places on, taken at or after `since`. */
  activeChannels(userId: string, since: Date): Promise<string[]>;
  /** Takes a slot (removing a stale one for the same video first). `false` when this video already holds one. */
  take(userId: string, channelId: string, videoId: string, at: Date, since: Date): Promise<boolean>;
  release(userId: string, channelId: string, videoIds: readonly string[]): Promise<void>;
};

export type Claim = {
  /** Videos that may run: they already held a slot or got one now. */
  allowed: string[];
  /** Videos that did not fit: the channel's slots are used up for now. */
  locked: string[];
  /** Slots taken by this call, to hand back with `release` when the work fails. */
  newlyClaimed: string[];
  /** Why the locked videos were locked. */
  reason?: LockedReason;
  /** When the oldest slot frees up, if any video was locked. */
  freesAt?: string;
};

export type DeepAuditSlots = {
  claim(userId: string, channelId: string, videoIds: readonly string[]): Promise<Claim>;
  release(userId: string, channelId: string, videoIds: readonly string[]): Promise<void>;
};

export function createDeepAuditSlots(opts: { store: SlotStore; size?: number; maxChannels?: number; now?: () => number }): DeepAuditSlots {
  const { store, size = DEEP_AUDIT.size, maxChannels = DEEP_AUDIT.maxChannels, now = Date.now } = opts;
  const windowMs = DEEP_AUDIT.windowDays * DAY_MS;
  return {
    async claim(userId, channelId, videoIds) {
      const t = now();
      const since = new Date(t - windowMs);
      const wanted = [...new Set(videoIds)];
      const held = new Set(await store.active(userId, channelId, since));
      const allowed: string[] = [];
      const locked: string[] = [];
      const newlyClaimed: string[] = [];
      let reason: LockedReason = "channel_places";
      // A channel the account hasn't used in the last 30 days only gets places while the account is under its channel ceiling.
      const channelsFull = held.size === 0 && wanted.length > 0 && (await store.activeChannels(userId, since)).filter((c) => c !== channelId).length >= maxChannels;
      for (const id of wanted) {
        if (held.has(id)) allowed.push(id);
        else if (channelsFull) {
          locked.push(id);
          reason = "account_channels";
        } else if (held.size + newlyClaimed.length >= size) locked.push(id);
        else if (await store.take(userId, channelId, id, new Date(t), since)) newlyClaimed.push(id);
        else allowed.push(id); // a parallel request took it first: it holds a slot now
      }
      if (newlyClaimed.length > 0) {
        // Two requests racing could both have found room. Count again; if over the limit, both give theirs back.
        const total = (await store.active(userId, channelId, since)).length;
        const channels = (await store.activeChannels(userId, since)).length;
        if (total > size || channels > maxChannels) {
          if (channels > maxChannels && total <= size) reason = "account_channels";
          await store.release(userId, channelId, newlyClaimed);
          locked.push(...newlyClaimed);
          newlyClaimed.length = 0;
        }
      }
      return { allowed: [...allowed, ...newlyClaimed], locked, newlyClaimed, ...(locked.length > 0 ? { reason, freesAt: new Date(t + windowMs).toISOString() } : {}) };
    },
    async release(userId, channelId, videoIds) {
      if (videoIds.length > 0) await store.release(userId, channelId, videoIds);
    },
  };
}

type SlotDoc = { userId: string; channelId: string; videoId: string; claimedAt: Date };

export function mongoSlotStore(db: Db): SlotStore {
  const col = db.collection<SlotDoc>("deep_audit_slots");
  return {
    async active(userId, channelId, since) {
      const rows = await col.find({ userId, channelId, claimedAt: { $gte: since } }, { projection: { videoId: 1 } }).limit(100).toArray();
      return rows.map((r) => r.videoId);
    },
    async activeChannels(userId, since) {
      return col.distinct("channelId", { userId, claimedAt: { $gte: since } });
    },
    async take(userId, channelId, videoId, at, since) {
      await col.deleteOne({ userId, channelId, videoId, claimedAt: { $lt: since } });
      try {
        await col.insertOne({ userId, channelId, videoId, claimedAt: at });
        return true;
      } catch (err) {
        if ((err as { code?: number }).code === 11000) return false;
        throw err;
      }
    },
    async release(userId, channelId, videoIds) {
      await col.deleteMany({ userId, channelId, videoId: { $in: [...videoIds] } });
    },
  };
}

/** Production wiring. */
export function mongoDeepAuditSlots(db: Db): DeepAuditSlots {
  return createDeepAuditSlots({ store: mongoSlotStore(db) });
}
