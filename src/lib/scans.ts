import { ObjectId, type Db, type Filter } from "mongodb";
import {
  SCAN_LIMITS,
  scanIdSchema,
  type ChannelRow,
  type SaveScanInput,
  type SavedScan,
  type ScanListItem,
  type SignalMetric,
} from "./scanTypes";
import type { Level, RiskResult } from "./risk";
import type { Upload } from "./youtube";

/**
 * Server only. Saved scans in MongoDB (collections `channels` and `scans`, indexes in db.ts).
 *
 * There is no row-level security: every function takes the signed-in user's id first and EVERY query filters on it,
 * so one user can never read, change or delete another user's data, even with a guessed scan or channel id.
 */

type ChannelDoc = {
  _id?: ObjectId;
  userId: string;
  channelId: string;
  title: string;
  createdAt: Date;
  lastScannedAt: Date;
  lastScore: number;
  lastLevel: Level;
  lastScanId: string;
};

type ScanDoc = {
  _id?: ObjectId;
  userId: string;
  channelId: string;
  channelTitle: string;
  scannedAt: Date;
  /** Overall score and level, the per-signal channel numbers, then the full saved report. */
  score: number;
  level: Level;
  signals: SignalMetric[];
  uploads: Upload[];
  result: unknown;
  /** Approximate size of `uploads` + `result`, for the per-user storage cap. */
  bytes?: number;
};

export class StorageLimitError extends Error {
  constructor() {
    super("You've reached your storage limit for saved scans. Delete old scans or channels, then save again.");
    this.name = "StorageLimitError";
  }
}

export class ChannelLimitError extends Error {
  constructor() {
    super(`You can keep up to ${SCAN_LIMITS.maxChannels} channels. Remove one to add another.`);
    this.name = "ChannelLimitError";
  }
}

/** What the API and the dashboard use. Tests swap in a fake; production uses `mongoScanStore`. */
export type ScanStore = {
  save(userId: string, input: SaveScanInput): Promise<{ scanId: string; channelId: string }>;
  listChannels(userId: string): Promise<ChannelRow[]>;
  listScans(userId: string, channelId: string): Promise<ScanListItem[]>;
  getScan(userId: string, scanId: string): Promise<SavedScan | null>;
  /** True when a scan of this user was deleted. */
  deleteScan(userId: string, scanId: string): Promise<boolean>;
  /** True when this user had the channel. Deletes its scans too. */
  removeChannel(userId: string, channelId: string): Promise<boolean>;
};

const iso = (d: Date) => d.toISOString();

export function mongoScanStore(db: Db): ScanStore {
  const channels = db.collection<ChannelDoc>("channels");
  const scans = db.collection<ScanDoc>("scans");

  /**
   * Points the channel row at its newest remaining scan. When none is left the row is removed, but only if it still
   * points at the scan that was just deleted: a save running at the same time has already moved it.
   */
  async function refreshChannel(userId: string, channelId: string, removedScanId: string) {
    const latest = await scans.findOne({ userId, channelId }, { sort: { scannedAt: -1 } });
    if (!latest) {
      await channels.deleteOne({ userId, channelId, lastScanId: removedScanId });
      return;
    }
    await channels.updateOne(
      { userId, channelId },
      {
        $set: {
          title: latest.channelTitle,
          lastScannedAt: latest.scannedAt,
          lastScore: latest.score,
          lastLevel: latest.level,
          lastScanId: String(latest._id),
        },
      },
    );
  }

  return {
    async save(userId, input) {
      const { channelId } = input;
      const known = await channels.countDocuments({ userId, channelId }, { limit: 1 });
      if (!known && (await channels.countDocuments({ userId })) >= SCAN_LIMITS.maxChannels) throw new ChannelLimitError();

      const bytes = Buffer.byteLength(JSON.stringify({ uploads: input.uploads, result: input.result }));
      const used = await scans
        .aggregate<{ total: number }>([{ $match: { userId } }, { $group: { _id: null, total: { $sum: "$bytes" } } }])
        .toArray();
      if ((used[0]?.total ?? 0) + bytes > SCAN_LIMITS.maxBytesPerUser) throw new StorageLimitError();

      const now = new Date();
      const result = input.result as unknown as RiskResult;
      const doc: ScanDoc = {
        userId,
        channelId,
        channelTitle: input.channelTitle,
        scannedAt: now,
        score: result.summary.overallScore,
        level: result.summary.overallLevel,
        signals: result.summary.signalBreakdown.map((s) => ({
          signal: s.signal,
          label: s.label,
          weight: s.weight,
          videosFired: s.videosFired,
          videosChecked: s.videosChecked,
          averageStrength: s.averageStrength,
        })),
        uploads: input.uploads as Upload[],
        result: input.result,
        bytes,
      };
      const inserted = await scans.insertOne(doc);
      const scanId = String(inserted.insertedId);

      // Point the channel row at this scan, unless a newer scan (saved at the same time) already did.
      const fields = { title: input.channelTitle, lastScannedAt: now, lastScore: doc.score, lastLevel: doc.level, lastScanId: scanId };
      const bump = async () => {
        const moved = await channels.updateOne({ userId, channelId, lastScannedAt: { $lt: now } }, { $set: fields });
        if (moved.matchedCount === 0) {
          // No row yet (create it), or the row is already as new or newer (then this changes nothing).
          await channels.updateOne({ userId, channelId }, { $setOnInsert: { ...fields, createdAt: now } }, { upsert: true });
        }
      };
      try {
        await bump();
      } catch (err) {
        // Two first saves for the same channel can race on the unique index; the second then just compares dates.
        if ((err as { code?: number }).code === 11000) await bump();
        else throw err;
      }

      // Keep the newest few scans of this channel.
      const stale = await scans
        .find({ userId, channelId }, { projection: { _id: 1 } })
        .sort({ scannedAt: -1 })
        .skip(SCAN_LIMITS.scansPerChannel)
        .toArray();
      if (stale.length > 0) {
        await scans.deleteMany({ userId, channelId, _id: { $in: stale.map((s) => s._id!) } });
      }
      return { scanId, channelId };
    },

    async listChannels(userId) {
      const rows = await channels.find({ userId }).sort({ lastScannedAt: -1 }).limit(SCAN_LIMITS.maxChannels).toArray();
      // Newest first so the limit only ever drops the oldest points, then back to oldest first for the sparkline.
      const points = (
        await scans
          .find({ userId }, { projection: { channelId: 1, score: 1 } })
          .sort({ scannedAt: -1 })
          .limit(SCAN_LIMITS.maxChannels * SCAN_LIMITS.scansPerChannel)
          .toArray()
      ).reverse();
      const history = new Map<string, number[]>();
      for (const p of points) history.set(p.channelId, [...(history.get(p.channelId) ?? []), p.score]);
      return rows.map((c) => {
        const h = history.get(c.channelId) ?? [c.lastScore];
        return {
          channelId: c.channelId,
          title: c.title,
          lastScore: c.lastScore,
          lastLevel: c.lastLevel,
          lastScannedAt: iso(c.lastScannedAt),
          scanCount: h.length,
          history: h,
        };
      });
    },

    async listScans(userId, channelId) {
      const rows = await scans
        .find({ userId, channelId }, { projection: { scannedAt: 1, score: 1, level: 1 } })
        .sort({ scannedAt: -1 })
        .limit(SCAN_LIMITS.scansPerChannel)
        .toArray();
      return rows.map((r) => ({ id: String(r._id), scannedAt: iso(r.scannedAt), score: r.score, level: r.level }));
    },

    async getScan(userId, scanId) {
      if (!scanIdSchema.safeParse(scanId).success) return null;
      const filter: Filter<ScanDoc> = { _id: new ObjectId(scanId), userId };
      const r = await scans.findOne(filter);
      if (!r) return null;
      return {
        id: String(r._id),
        channelId: r.channelId,
        channelTitle: r.channelTitle,
        scannedAt: iso(r.scannedAt),
        score: r.score,
        level: r.level,
        uploads: r.uploads,
        result: r.result as RiskResult,
      };
    },

    async deleteScan(userId, scanId) {
      if (!scanIdSchema.safeParse(scanId).success) return false;
      const removed = await scans.findOneAndDelete({ _id: new ObjectId(scanId), userId });
      if (!removed) return false;
      await refreshChannel(userId, removed.channelId, scanId);
      return true;
    },

    async removeChannel(userId, channelId) {
      // Scans first, then the row: a save running at the same time can't leave a card with no scans behind.
      const removedScans = await scans.deleteMany({ userId, channelId });
      const had = await channels.deleteOne({ userId, channelId });
      return had.deletedCount > 0 || removedScans.deletedCount > 0;
    },
  };
}
