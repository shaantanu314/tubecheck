/**
 * Action items: the report's plan steps and per-video fixes as a checklist that persists.
 *
 * Pure TypeScript (zod only): used by the server when a scan is saved, by the dashboard to flag items that look
 * fixed, and by the Markdown export. Items are matched across scans by a stable `key`, so re-saving a scan never
 * duplicates an item that still applies.
 */
import { z } from "zod";
import type { RiskResult, SignalId } from "./risk";
import type { Upload } from "./youtube";

export const ACTION_STATUSES = ["todo", "done", "wont_fix"] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

export const STATUS_TEXT: Record<ActionStatus, string> = { todo: "To do", done: "Done", wont_fix: "Won't fix" };

export const ACTION_LIMITS = { videoItems: 15, titleChars: 200, detailChars: 800, noteChars: 500, perChannel: 200 } as const;

/** What a saved scan produces. Status and note belong to the user and are never part of this. */
export type DerivedItem = {
  /** Stable across scans: `plan:<signal>` for a channel plan step, `video:<videoId>` for one video's fixes. */
  key: string;
  signal: SignalId;
  /** Every signal this item asks to fix (a video item can have several). Items saved before this field exist without it. */
  signals: SignalId[];
  /** The videos it is about, sorted. */
  videoIds: string[];
  title: string;
  detail: string;
  /**
   * Estimated gain in the channel's OVERALL score, in points: the plan step's own drop, or, for a video item, that
   * video's share of the average (its own drop divided by the number of videos the overall score averages over).
   * Video items below the reviewer set don't move the overall score, so they are 0.
   */
  impact: number;
};

/** An item as stored and shown. */
export type ActionItem = Omit<DerivedItem, "signals"> & {
  signals?: SignalId[];
  id: string;
  channelId: string;
  status: ActionStatus;
  note: string;
  createdAt: string;
  updatedAt: string;
};

const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);
const points = (n: number) => Math.max(0, Math.round(n));
const tenths = (n: number) => Math.max(0, Math.round(n * 10) / 10);

/** "about 12 points", "about 1 point", "under 1 point". */
export function impactText(impact: number): string {
  if (impact < 1) return "under 1 point";
  const n = Math.round(impact);
  return `about ${n} point${n === 1 ? "" : "s"}`;
}

/** Turns a scan's result into action items: every plan step, plus the fixes of the riskiest videos. */
export function deriveActionItems(result: RiskResult, uploads: readonly Pick<Upload, "videoId" | "title">[]): DerivedItem[] {
  const titles = new Map(uploads.map((u) => [u.videoId, u.title]));
  const items = new Map<string, DerivedItem>();
  const { summary } = result;

  let before = summary.overallScore;
  for (const step of summary.plan) {
    items.set(`plan:${step.signal}`, {
      key: `plan:${step.signal}`,
      signal: step.signal,
      signals: [step.signal],
      videoIds: [...step.startWith].sort(),
      title: cut(step.headline, ACTION_LIMITS.titleChars),
      detail: cut(`${step.action} Affects ${step.videosAffected} video${step.videosAffected === 1 ? "" : "s"}.`, ACTION_LIMITS.detailChars),
      impact: points(before - step.scoreAfter),
    });
    before = step.scoreAfter; // each step's scoreAfter already includes the steps above it
  }

  // The overall score averages the reviewer set (or every video when there is none): a video's own drop counts 1/N of that.
  const reviewed = result.videos.filter((v) => v.inReviewerSet);
  const basis = reviewed.length > 0 ? reviewed : result.videos;
  const basisIds = new Set(basis.map((v) => v.videoId));

  const risky = result.videos
    .filter((v) => v.plan.fixFirst.length > 0 && (v.inReviewerSet || v.level === "high"))
    .sort((a, b) => b.score - a.score || a.videoId.localeCompare(b.videoId))
    .slice(0, ACTION_LIMITS.videoItems);
  for (const v of risky) {
    const fixes = v.reasons.filter((r) => v.plan.fixFirst.includes(r.signal));
    const name = cut(titles.get(v.videoId) ?? v.videoId, 70);
    items.set(`video:${v.videoId}`, {
      key: `video:${v.videoId}`,
      signal: v.plan.fixFirst[0],
      signals: [...v.plan.fixFirst],
      videoIds: [v.videoId],
      title: cut(`Fix “${name}”`, ACTION_LIMITS.titleChars),
      detail: cut(
        `${fixes.map((r) => `${r.message} Fix: ${r.fix}`).join(" ")} Could take this video from ${v.score} to about ${v.plan.scoreAfter}.`,
        ACTION_LIMITS.detailChars,
      ),
      impact: basisIds.has(v.videoId) && basis.length > 0 ? tenths((v.score - v.plan.scoreAfter) / basis.length) : 0,
    });
  }
  return [...items.values()];
}

/**
 * To do items whose problem no longer shows up in the latest scan: "looks fixed, confirm". Never changes anything.
 * Judged on the raw latest result, not on which items that scan happens to derive (a video that is still risky but fell
 * out of the top 15 is NOT fixed):
 * - a video item is flagged only when that video is in the latest scan and none of the item's signals fire on it;
 * - a plan item only when that signal fired on no video at all (videosFired is 0);
 * - anything the latest scan doesn't cover (a video no longer in the uploads, an unknown signal) is left alone.
 */
export function looksFixedKeys(items: readonly Pick<ActionItem, "key" | "status" | "signal" | "signals">[], latest: RiskResult): Set<string> {
  const videos = new Map(latest.videos.map((v) => [v.videoId, v]));
  const fired = new Map(latest.summary.signalBreakdown.map((s) => [s.signal, s.videosFired]));
  const flagged = new Set<string>();
  for (const item of items) {
    if (item.status !== "todo") continue;
    if (item.key.startsWith("video:")) {
      const video = videos.get(item.key.slice("video:".length));
      if (!video) continue;
      const mine = item.signals && item.signals.length > 0 ? item.signals : [item.signal];
      if (!video.reasons.some((r) => mine.includes(r.signal))) flagged.add(item.key);
    } else if (item.key.startsWith("plan:")) {
      if (fired.get(item.signal) === 0) flagged.add(item.key);
    }
  }
  return flagged;
}

export type ImpactBand = "high" | "medium" | "low";
export const BAND_LABEL: Record<ImpactBand, string> = {
  high: "High impact (10 or more points)",
  medium: "Medium impact (4 to 9 points)",
  low: "Low impact (under 4 points)",
};

export function impactBand(impact: number): ImpactBand {
  return impact >= 10 ? "high" : impact >= 4 ? "medium" : "low";
}

/** Groups by impact band, biggest first, and sorts each group by impact then oldest first. Empty groups are left out. */
export function groupByImpact<T extends Pick<ActionItem, "impact" | "createdAt">>(items: readonly T[]): { band: ImpactBand; items: T[] }[] {
  const sorted = [...items].sort((a, b) => b.impact - a.impact || a.createdAt.localeCompare(b.createdAt));
  return (["high", "medium", "low"] as const)
    .map((band) => ({ band, items: sorted.filter((i) => impactBand(i.impact) === band) }))
    .filter((g) => g.items.length > 0);
}

export function countByStatus(items: readonly Pick<ActionItem, "status">[]): Record<ActionStatus, number> {
  const c: Record<ActionStatus, number> = { todo: 0, done: 0, wont_fix: 0 };
  for (const i of items) c[i.status]++;
  return c;
}

/** PATCH /api/action-items/[id]: change the status, the note, or both. */
export const updateActionItemSchema = z
  .object({
    status: z.enum(ACTION_STATUSES).optional(),
    note: z.string().max(ACTION_LIMITS.noteChars).optional(),
  })
  .strict()
  .refine((v) => v.status !== undefined || v.note !== undefined, { message: "Nothing to update" });

export type ActionItemUpdate = z.infer<typeof updateActionItemSchema>;
