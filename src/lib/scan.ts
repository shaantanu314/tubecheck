import { RISK_CONFIG, type Level } from "./risk";

/** Score (0–100) → risk level, using the same thresholds as the real scoring (`RISK_CONFIG.levels`). */
export function scoreLevel(score: number): Level {
  if (score >= RISK_CONFIG.levels.high) return "high";
  if (score >= RISK_CONFIG.levels.medium) return "medium";
  return "low";
}

export const LEVEL_LABEL: Record<Level, string> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
};

export type ScanVideo = { title: string; meta: string; score: number };

/** Invented sample videos for the landing-page visual. Not real channels or titles. */
export const SCAN_VIDEOS: ScanVideo[] = [
  { title: "Top 10 AI tools you didn't know about #7", meta: "8:02 · 2d ago", score: 82 },
  { title: "Top 10 AI tools you didn't know about #8", meta: "8:04 · 3d ago", score: 76 },
  { title: "My honest 90-day studio setup update", meta: "14:31 · 1w ago", score: 41 },
  { title: "Why my edit pipeline changed (full story)", meta: "11:48 · 2w ago", score: 33 },
  { title: "Q&A: your questions about colour grading", meta: "19:20 · 3w ago", score: 12 },
];

/** Plain-text description of the visual, for screen readers. */
export function scanSummary(videos: ScanVideo[] = SCAN_VIDEOS): string {
  const counts = { low: 0, medium: 0, high: 0 } as Record<Level, number>;
  for (const v of videos) counts[scoreLevel(v.score)] += 1;
  return `Example scan of ${videos.length} videos: ${counts.high} high risk, ${counts.medium} medium risk, ${counts.low} low risk.`;
}

/** Intermediate number shown while a score counts up: 0 → score, rounded, never above the final score. */
export function countUpValue(score: number, progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  return Math.min(score, Math.round(score * p));
}
