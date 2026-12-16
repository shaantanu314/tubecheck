import { ObjectId, type Db, type Filter } from "mongodb";
import {
  SCAN_LIMITS,
  readSavedResult,
  scanIdSchema,
  type ChannelRow,
  type SaveScanInput,
  type SavedScan,
  type ScanListItem,
  type ScorePoint,
  type SignalMetric,
} from "./scanTypes";
import {
  ACTION_LIMITS,
  deriveActionItems,
  reopenNote,
  verifyActionItems,
  type ActionItem,
  type ActionItemUpdate,
  type ActionStatus,
  type DerivedItem,
} from "./actionItems";
import type { Level, RiskResult, SignalId } from "./risk";
import { formatScanDate } from "./scanFormat";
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
  /** The videos chosen for the free deep audit. */
  deepAudit?: string[];
  /** Approximate size of `uploads` + `result`, for the per-user storage cap. */
  bytes?: number;
};

type ItemDoc = {
  _id?: ObjectId;
  userId: string;
  channelId: string;
  key: string;
  signal: SignalId;
  signals?: SignalId[];
  videoIds: string[];
  title: string;
  detail: string;
  impact: number;
  status: ActionStatus;
  note: string;
  /** Date of the scan that showed the problem gone, when Tube Check marked the item done itself. */
  verifiedAt?: Date;
  /** When the user ticked the item as done (not touched by re-scans or note edits). */
  doneAt?: Date;
  createdAt: Date;
  updatedAt: Date;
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
  /** Replaces the deep-audit selection of one of this user's scans. True when that scan exists. */
  setDeepAudit(userId: string, scanId: string, videoIds: readonly string[]): Promise<boolean>;
  /** The channel's action items, biggest impact first. */
  listActionItems(userId: string, channelId: string): Promise<ActionItem[]>;
  /** Changes the status and/or note of one of this user's items; null when it isn't theirs. */
  updateActionItem(userId: string, itemId: string, patch: ActionItemUpdate): Promise<ActionItem | null>;
  /**
   * For a channel saved before action items existed: when it has a latest scan but no items yet, derives and stores them
   * (idempotent, scoped to the user). Returns the channel's items either way.
   */
  ensureActionItems(userId: string, channelId: string): Promise<ActionItem[]>;
};

function toItem(d: ItemDoc): ActionItem {
  return {
    id: String(d._id),
    channelId: d.channelId,
    key: d.key,
    signal: d.signal,
    signals: d.signals ?? [d.signal],
    videoIds: d.videoIds,
    title: d.title,
    detail: d.detail,
    impact: d.impact,
    status: d.status,
    note: d.note,
    ...(d.verifiedAt ? { verifiedAt: iso(d.verifiedAt) } : {}),
    ...(d.doneAt ? { doneAt: iso(d.doneAt) } : {}),
    createdAt: iso(d.createdAt),
    updatedAt: iso(d.updatedAt),
  };
}

const iso = (d: Date) => d.toISOString();

export function mongoScanStore(db: Db): ScanStore {
  const channels = db.collection<ChannelDoc>("channels");
  const scans = db.collection<ScanDoc>("scans");
  const items = db.collection<ItemDoc>("action_items");

  /**
   * Points the channel row at its newest remaining scan. When none is left the row is removed, but only if it still
   * points at the scan that was just deleted: a save running at the same time has already moved it.
   */
  async function refreshChannel(userId: string, channelId: string, removedScanId: string) {
    const latest = await scans.findOne({ userId, channelId }, { sort: { scannedAt: -1 } });
    if (!latest) {
      const gone = await channels.deleteOne({ userId, channelId, lastScanId: removedScanId });
      if (gone.deletedCount > 0) await items.deleteMany({ userId, channelId });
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

  /**
   * Stores derived items: a problem that is already an item (same key) is updated in place and keeps its status and
   * note, so saving again never duplicates it. Then trims the channel to `perChannel` items by dropping the oldest
   * untouched ones that this scan no longer reports, so the list never silently hides items.
   */
  async function upsertItems(userId: string, channelId: string, derived: DerivedItem[], now: Date) {
    if (derived.length === 0) return;
    await items.bulkWrite(
      derived.map((d) => ({
        updateOne: {
          filter: { userId, channelId, key: d.key },
          update: {
            $set: { signal: d.signal, signals: d.signals, videoIds: d.videoIds, title: d.title, detail: d.detail, impact: d.impact, updatedAt: now },
            $setOnInsert: { status: "todo" as const, note: "", createdAt: now },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    const total = await items.countDocuments({ userId, channelId });
    if (total > ACTION_LIMITS.perChannel) {
      const drop = await items
        .find({ userId, channelId, key: { $nin: derived.map((d) => d.key) } }, { projection: { _id: 1 } })
        .sort({ updatedAt: 1 })
        .limit(total - ACTION_LIMITS.perChannel)
        .toArray();
      if (drop.length > 0) await items.deleteMany({ userId, channelId, _id: { $in: drop.map((d) => d._id!) } });
    }
  }

  /**
   * A new scan settles what it can on its own (see `verifyActionItems`): to do items whose problem is gone become done
   * (verified, dated with this scan), and items verified earlier whose problem is back return to to do with a note.
   * Every write names the status it expects, so a change the user makes at the same moment is never overwritten.
   */
  async function verifyItems(userId: string, channelId: string, result: RiskResult, now: Date) {
    const open = await items.find({ userId, channelId, status: { $in: ["todo", "done"] } }).toArray();
    const found = open.map(toItem);
    const { verify, reopen } = verifyActionItems(found, result);
    const ops = [
      ...verify.map((key) => ({
        updateOne: {
          filter: { userId, channelId, key, status: "todo" as const },
          update: { $set: { status: "done" as const, verifiedAt: now, updatedAt: now } },
        },
      })),
      ...reopen.map((key) => ({
        updateOne: {
          filter: { userId, channelId, key, status: "done" as const, verifiedAt: { $exists: true } },
          update: {
            $set: { status: "todo" as const, note: reopenNote(found.find((i) => i.key === key)?.note ?? "", formatScanDate(now.toISOString())), updatedAt: now },
            $unset: { verifiedAt: "" as const },
          },
        },
      })),
    ];
    if (ops.length > 0) await items.bulkWrite(ops, { ordered: false });
  }

  async function listItems(userId: string, channelId: string): Promise<ActionItem[]> {
    const rows = await items
      .find({ userId, channelId })
      .sort({ impact: -1, createdAt: 1 })
      .limit(ACTION_LIMITS.perChannel)
      .toArray();
    return rows.map(toItem);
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
        ...(input.deepAudit ? { deepAudit: input.deepAudit } : {}),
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

      // Action items from this scan. A problem that is already an item (same key) is updated in place and keeps its
      // status and note, so saving again never duplicates it. The scan is already saved, so a failure here must not
      // make the save look failed (the next save derives the items again).
      try {
        await upsertItems(userId, channelId, deriveActionItems(result, input.uploads), now);
        await verifyItems(userId, channelId, result, now);
      } catch {
        // See above.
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
          .find({ userId }, { projection: { channelId: 1, score: 1, level: 1, scannedAt: 1 } })
          .sort({ scannedAt: -1 })
          .limit(SCAN_LIMITS.maxChannels * SCAN_LIMITS.scansPerChannel)
          .toArray()
      ).reverse();
      const byChannel = new Map<string, ScorePoint[]>();
      for (const p of points) {
        byChannel.set(p.channelId, [...(byChannel.get(p.channelId) ?? []), { at: iso(p.scannedAt), score: p.score, level: p.level }]);
      }
      const open = await items
        .aggregate<{ _id: string; n: number }>([{ $match: { userId, status: "todo" } }, { $group: { _id: "$channelId", n: { $sum: 1 } } }])
        .toArray();
      const openByChannel = new Map(open.map((o) => [o._id, o.n]));
      return rows.map((c) => {
        const pts = byChannel.get(c.channelId) ?? [{ at: iso(c.lastScannedAt), score: c.lastScore, level: c.lastLevel }];
        return {
          channelId: c.channelId,
          title: c.title,
          lastScore: c.lastScore,
          lastLevel: c.lastLevel,
          lastScannedAt: iso(c.lastScannedAt),
          scanCount: pts.length,
          history: pts.map((p) => p.score),
          points: pts,
          openItems: openByChannel.get(c.channelId) ?? 0,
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
        ...(r.deepAudit ? { deepAudit: r.deepAudit } : {}),
      };
    },

    async setDeepAudit(userId, scanId, videoIds) {
      if (!scanIdSchema.safeParse(scanId).success) return false;
      const done = await scans.updateOne({ _id: new ObjectId(scanId), userId }, { $set: { deepAudit: [...videoIds] } });
      return done.matchedCount > 0;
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
      await items.deleteMany({ userId, channelId });
      const had = await channels.deleteOne({ userId, channelId });
      return had.deletedCount > 0 || removedScans.deletedCount > 0;
    },

    listActionItems: listItems,

    async ensureActionItems(userId, channelId) {
      const existing = await listItems(userId, channelId);
      if (existing.length > 0) return existing;
      const latest = await scans.findOne({ userId, channelId }, { sort: { scannedAt: -1 } });
      if (!latest) return [];
      const parsed = readSavedResult(latest);
      if (!parsed) return [];
      await upsertItems(userId, channelId, deriveActionItems(parsed, latest.uploads), new Date());
      return listItems(userId, channelId);
    },

    async updateActionItem(userId, itemId, patch) {
      if (!scanIdSchema.safeParse(itemId).success) return null;
      const now = new Date();
      const set: Partial<ItemDoc> = { updatedAt: now };
      if (patch.status !== undefined) set.status = patch.status;
      // doneAt is the tick time: only a status change to done sets it, and any other status clears it.
      if (patch.status === "done") set.doneAt = now;
      if (patch.note !== undefined) set.note = patch.note.trim();
      // A status the user sets is theirs: it no longer counts as "verified by a scan".
      const unset: Record<string, ""> = {};
      if (patch.status !== undefined) unset.verifiedAt = "";
      if (patch.status !== undefined && patch.status !== "done") unset.doneAt = "";
      const update = Object.keys(unset).length ? { $set: set, $unset: unset } : { $set: set };
      const updated = await items.findOneAndUpdate({ _id: new ObjectId(itemId), userId }, update, { returnDocument: "after" });
      return updated ? toItem(updated) : null;
    },
  };
}
