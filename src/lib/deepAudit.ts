/**
 * The free "deep audit": transcripts and AI analysis run for a small selection of videos per channel, picked
 * automatically (the riskiest ones a reviewer is likely to look at) and swappable by the creator. Everything else
 * keeps the free metadata findings and shows a locked "Pro (coming soon)" row. No payments (CLAUDE.md §5).
 *
 * Pure TypeScript (zod only), so the browser builds and edits the selection and the server validates it the same way.
 * The limit itself is enforced on the server (deepAuditSlots.ts); nothing here can be used to get around it.
 */
import { z } from "zod";
import type { Level, RiskResult } from "./risk";
import type { Upload } from "./youtube";

export const DEEP_AUDIT = {
  /** Videos per channel that get the deep audit. */
  size: 5,
  /** A video used for the deep audit keeps its place for this long; after that the place is free again. */
  windowDays: 30,
  /**
   * Channels per account that can hold deep-audit places at the same time (the same number of channels an account can
   * save). The AI route takes the channel id from the request, so without this a signed-in user could name a new
   * channel every time and get 5 fresh videos each; with it the spend per account is bounded: 10 × 5 videos per 30 days.
   */
  maxChannels: 10,
} as const;

export const LOCKED_LABEL = "Deep audit — Pro (coming soon)";

/** Why a video didn't get a place: this channel's 5 are used, or the account already uses places on `maxChannels` channels. */
export type LockedReason = "channel_places" | "account_channels";

export function lockedMessage(reason: LockedReason = "channel_places"): string {
  return reason === "account_channels"
    ? `${LOCKED_LABEL}. The free deep audit covers up to ${DEEP_AUDIT.maxChannels} channels per account every ${DEEP_AUDIT.windowDays} days, and your account is already using that many.`
    : `${LOCKED_LABEL}. The free deep audit covers ${DEEP_AUDIT.size} videos per channel every ${DEEP_AUDIT.windowDays} days, and this channel's places are in use.`;
}

export const deepAuditVideoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);

/** Up to `size` distinct video ids. */
export const deepAuditSelectionSchema = z
  .array(deepAuditVideoIdSchema)
  .max(DEEP_AUDIT.size)
  .refine((ids) => new Set(ids).size === ids.length, "Duplicate video ids");

export type Candidate = { videoId: string; title: string; score: number; level: Level; viewCount: number; inReviewerSet: boolean };

/** One candidate per scored video, with the title and view count the ranking needs. */
export function candidatesFrom(uploads: readonly Upload[], result: Pick<RiskResult, "videos">): Candidate[] {
  const byId = new Map(uploads.map((u) => [u.videoId, u]));
  const out: Candidate[] = [];
  for (const v of result.videos) {
    const u = byId.get(v.videoId);
    if (u) out.push({ videoId: v.videoId, title: u.title, score: v.score, level: v.level, viewCount: u.viewCount, inReviewerSet: v.inReviewerSet });
  }
  return out;
}

const riskiestFirst = (a: Candidate, b: Candidate) => b.score - a.score || b.viewCount - a.viewCount || a.videoId.localeCompare(b.videoId);

/**
 * The default selection: the highest-risk videos among those a reviewer is likely to check (the "reviewer set":
 * most viewed, newest and top watch time). If that set has fewer than `size` videos, the riskiest of the rest fill it up.
 */
export function defaultSelection(candidates: readonly Candidate[], size: number = DEEP_AUDIT.size): string[] {
  const pool = candidates.filter((c) => c.inReviewerSet).sort(riskiestFirst);
  const rest = candidates.filter((c) => !c.inReviewerSet).sort(riskiestFirst);
  return [...pool, ...rest].slice(0, Math.max(0, size)).map((c) => c.videoId);
}

/** The videos offered for swapping in: the reviewer set, the riskiest of the rest, and whatever is selected now. */
export function swapOptions(candidates: readonly Candidate[], selection: readonly string[], max = 15): Candidate[] {
  const chosen = new Set(selection);
  const ranked = [...candidates.filter((c) => c.inReviewerSet).sort(riskiestFirst), ...candidates.filter((c) => !c.inReviewerSet).sort(riskiestFirst)];
  const head = ranked.slice(0, max);
  const shown = new Set(head.map((c) => c.videoId));
  return [...head, ...ranked.filter((c) => chosen.has(c.videoId) && !shown.has(c.videoId))];
}

export type SelectionChange = { selection: string[]; error?: string };

/** Adds the video when it is not selected and there is room; removes it when it is. Unknown videos are ignored. */
export function toggleSelection(selection: readonly string[], videoId: string, candidates: readonly Candidate[]): SelectionChange {
  if (selection.includes(videoId)) return { selection: selection.filter((id) => id !== videoId) };
  if (!candidates.some((c) => c.videoId === videoId)) return { selection: [...selection], error: "That video isn't in this scan." };
  if (selection.length >= DEEP_AUDIT.size) {
    return { selection: [...selection], error: `The deep audit covers ${DEEP_AUDIT.size} videos. Remove one first, or swap it.` };
  }
  return { selection: [...selection, videoId] };
}

/** Replaces one selected video with another in the same place. */
export function swapSelection(selection: readonly string[], out: string, into: string, candidates: readonly Candidate[]): SelectionChange {
  if (!selection.includes(out)) return { selection: [...selection], error: "That video isn't selected." };
  if (out === into) return { selection: [...selection] };
  if (selection.includes(into)) return { selection: [...selection], error: "That video is already selected." };
  if (!candidates.some((c) => c.videoId === into)) return { selection: [...selection], error: "That video isn't in this scan." };
  return { selection: selection.map((id) => (id === out ? into : id)) };
}

/** Keeps only ids that exist in this scan, without duplicates and at most `size` of them. */
export function sanitizeSelection(selection: readonly string[], known: Iterable<string>): string[] {
  const ok = new Set(known);
  return [...new Set(selection)].filter((id) => ok.has(id)).slice(0, DEEP_AUDIT.size);
}
