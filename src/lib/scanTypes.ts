/**
 * Saved scans: the request body for POST /api/scans and the shapes read back for the dashboard.
 *
 * Pure TypeScript (zod only), so the browser can build the body and the server validates it with the same schema.
 * The risk `result` is validated for the fields the server relies on and every other field (such as the evidence
 * behind each reason) is passed through unchanged, so the saved report keeps working as the scoring grows.
 * Raw caption text is never part of a `result` (only derived numbers), so it is never stored.
 */
import { z } from "zod";
import { DEEP_AUDIT, deepAuditSelectionSchema } from "./deepAudit";
import type { Level, RiskResult } from "./risk";
import type { Upload } from "./youtube";

export const SCAN_LIMITS = {
  /**
   * Largest POST /api/scans body, in bytes. A real 200-video scan is about half a megabyte.
   * Together with the counts below and `maxBytesPerUser` this keeps one account far below the shared free cluster's
   * 512 MB: at most `maxBytesPerUser` per account, whatever a client sends.
   */
  maxBodyBytes: 800_000,
  /** The newest 200 uploads plus up to a few older, all-time most viewed videos (see `fetchChannelUploads`). */
  maxUploads: 220,
  descriptionChars: 600,
  /** Older scans of a channel beyond this many are removed when a new one is saved. */
  scansPerChannel: 5,
  /** Most channels one account can keep. */
  maxChannels: 10,
  /** Most stored scan data one account can hold, in bytes (uploads + report). A save past it is refused with a message. */
  maxBytesPerUser: 20_000_000,
  /** Saves per user per hour. */
  savesPerHour: 30,
} as const;

const SIGNALS = [
  "titleTemplate",
  "descriptionBoilerplate",
  "durationUniformity",
  "transcriptDuplicate",
  "lowNarration",
  "uploadBurst",
  "aiPersonaSensitive",
  "reusedMarkers",
  "shockTheme",
  "thumbnailTemplate",
] as const;

const level = z.enum(["low", "medium", "high"]);
const signal = z.enum(SIGNALS);
const score = z.number().min(0).max(100);
const text = (max: number) => z.string().max(max);

/** A YouTube channel id (UC…) or any similar url-safe id. */
export const channelIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "Invalid channel id");
/** A scan id as MongoDB makes it (24 hex characters). */
export const scanIdSchema = z.string().regex(/^[a-f0-9]{24}$/, "Invalid scan id");

const uploadSchema = z.object({
  videoId: z.string().min(1).max(32),
  title: text(300),
  description: text(SCAN_LIMITS.descriptionChars),
  publishedAt: text(40),
  durationSec: z.number().min(0).max(1_000_000),
  viewCount: z.number().min(0),
  thumbnailUrl: z.union([z.literal(""), z.string().max(300).startsWith("https://")]),
  isShort: z.boolean(),
  older: z.boolean().optional(),
  thumbHash: z.string().regex(/^[0-9a-f]{16}$/).optional(),
});

const reasonSchema = z.looseObject({
  signal,
  strength: z.number().min(0).max(1),
  message: text(1000),
  fix: text(1000),
});

const videoRiskSchema = z.looseObject({
  videoId: z.string().min(1).max(32),
  score,
  level,
  reasons: z.array(reasonSchema).max(12),
  breakdown: z
    .array(
      z.looseObject({
        signal,
        label: text(80),
        status: z.enum(["fired", "clear", "no-data"]),
        points: z.number(),
        maxPoints: z.number(),
      }),
    )
    .max(12),
  plan: z.looseObject({ fixFirst: z.array(signal).max(6), scoreAfter: score, levelAfter: level }),
  inReviewerSet: z.boolean(),
  reviewerReasons: z.array(text(200)).max(10),
});

const channelSignalSchema = z.looseObject({
  signal,
  label: text(80),
  weight: z.number(),
  videosFired: z.number().int().min(0),
  videosChecked: z.number().int().min(0),
  averageStrength: z.number().min(0).max(1),
});

const resultSchema = z.looseObject({
  videos: z.array(videoRiskSchema).min(1).max(SCAN_LIMITS.maxUploads),
  summary: z.looseObject({
    overallLevel: level,
    overallScore: score,
    signalBreakdown: z.array(channelSignalSchema).max(12),
    plan: z
      .array(
        z.looseObject({
          signal,
          headline: text(300),
          action: text(1000),
          videosAffected: z.number().int().min(0),
          startWith: z.array(z.string().min(1).max(32)).max(10),
          scoreAfter: score,
          levelAfter: level,
        }),
      )
      .max(12),
    avoid: z.array(z.looseObject({ signal })).max(12),
    levels: z.array(z.looseObject({ level, from: z.number(), to: z.number() })).max(3),
    scoreExplanation: text(1000),
    inputsUsed: z.array(z.enum(["uploads", "captions", "studio"])).max(3),
    inputsNote: text(1000),
  }),
});

export const saveScanSchema = z.object({
  channelId: channelIdSchema,
  channelTitle: z.string().trim().min(1).max(200),
  uploads: z.array(uploadSchema).min(1).max(SCAN_LIMITS.maxUploads),
  result: resultSchema,
  /** The videos chosen for the free deep audit (at most 5), saved with the scan. */
  deepAudit: deepAuditSelectionSchema.optional(),
});

/** PATCH /api/scans/<id>: the creator swapped videos in the deep audit after the scan was saved. */
export const deepAuditPatchSchema = z.object({ deepAudit: deepAuditSelectionSchema });

export type SaveScanInput = z.infer<typeof saveScanSchema>;

/** The per-signal numbers kept next to the scan so the dashboard can show trends without opening the report. */
export type SignalMetric = {
  signal: (typeof SIGNALS)[number];
  label: string;
  weight: number;
  videosFired: number;
  videosChecked: number;
  averageStrength: number;
};

/** One saved scan of a channel, reduced to what the dashboard compares. */
export type ScorePoint = { at: string; score: number; level: Level };

/** One channel on the dashboard. `history` and `points` hold each saved scan, oldest first; `openItems` counts its to do action items. */
export type ChannelRow = {
  channelId: string;
  title: string;
  lastScore: number;
  lastLevel: Level;
  lastScannedAt: string;
  scanCount: number;
  history: number[];
  points: ScorePoint[];
  openItems: number;
};

/** One row of a channel's scan list. */
export type ScanListItem = { id: string; scannedAt: string; score: number; level: Level };

/** A saved scan, ready for the existing report view. */
export type SavedScan = {
  id: string;
  channelId: string;
  channelTitle: string;
  scannedAt: string;
  score: number;
  level: Level;
  uploads: Upload[];
  result: RiskResult;
  /** The deep-audit selection saved with the scan; absent on scans saved before the deep audit existed. */
  deepAudit?: string[];
};

const cut = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max));

/** Builds the POST body from a finished report. Descriptions are trimmed; nothing else is added or kept back. */
export function buildSaveScanInput(args: {
  channelId: string;
  channelTitle: string;
  uploads: readonly Upload[];
  result: RiskResult;
  deepAudit?: readonly string[];
}): SaveScanInput {
  return {
    channelId: args.channelId,
    channelTitle: cut(args.channelTitle.trim() || "Channel", 200),
    uploads: args.uploads.slice(0, SCAN_LIMITS.maxUploads).map((u) => ({
      videoId: u.videoId,
      title: cut(u.title, 300),
      description: cut(u.description, SCAN_LIMITS.descriptionChars),
      publishedAt: u.publishedAt,
      durationSec: u.durationSec,
      viewCount: u.viewCount,
      thumbnailUrl: u.thumbnailUrl.startsWith("https://") ? cut(u.thumbnailUrl, 300) : "",
      isShort: u.isShort,
      ...(u.older ? { older: true } : {}),
      ...(u.thumbHash && /^[0-9a-f]{16}$/.test(u.thumbHash) ? { thumbHash: u.thumbHash } : {}),
    })),
    result: args.result as unknown as SaveScanInput["result"],
    ...(args.deepAudit ? { deepAudit: args.deepAudit.slice(0, DEEP_AUDIT.size) } : {}),
  };
}

/**
 * Checks a stored scan before it is rendered. The server validated it when it was saved; this guards against
 * scans saved by an older version of the scoring whose shape no longer fits.
 */
export function readSavedResult(scan: { result: unknown }): RiskResult | null {
  const parsed = resultSchema.safeParse(scan.result);
  // Fields beyond the checked ones pass through unchanged, so the report view gets exactly what was saved.
  return parsed.success ? (parsed.data as unknown as RiskResult) : null;
}
