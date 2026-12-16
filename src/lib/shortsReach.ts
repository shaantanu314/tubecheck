/**
 * "Shorts reach": YouTube's Oct 2026 recommendation change (original Shorts get more reach, re-uploaded clips less).
 * Separate from the four monetization buckets. Pure TypeScript, runs in the browser.
 */
import { BUCKET_STATUS_LABEL, MAX_DRIVING_VIDEOS, type BucketStatus } from "./bucketSummary";
import type { RiskResult, SignalId } from "./risk";
import type { Upload } from "./youtube";

/** Fraction of scanned uploads that must be Shorts before the row is shown. */
export const SHORTS_REACH_MIN_SHARE = 0.5;

/** Signals that point at reused or templated Shorts. */
export const SHORTS_REACH_SIGNALS: readonly SignalId[] = ["reusedMarkers", "titleTemplate", "thumbnailTemplate"];

export const SHORTS_REACH_ID = "shorts-reach";
export const SHORTS_REACH_HREF = `/policy#${SHORTS_REACH_ID}-h`;

export const SHORTS_REACH_CHECK_YOURSELF: readonly string[] = [
  "Did you add your own voice or commentary?",
  "Is the edit more than a trim, crop or filter?",
  "Is it a template applied in bulk?",
];

export type ShortsReachRow = {
  status: Extract<BucketStatus, "risk" | "not-checked">;
  /** The Shorts whose reused-wording or template signals fired, at most MAX_DRIVING_VIDEOS. Empty unless "risk". */
  drivingVideoIds: string[];
  checkYourself: readonly string[];
  href: string;
};

/** The row, or null when fewer than half of the scanned uploads are Shorts. */
export function shortsReach(result: RiskResult, uploads: readonly Upload[]): ShortsReachRow | null {
  if (uploads.length === 0) return null;
  const shortIds = new Set(uploads.filter((u) => u.isShort).map((u) => u.videoId));
  if (shortIds.size / uploads.length < SHORTS_REACH_MIN_SHARE) return null;

  const driving = result.videos
    .filter((v) => shortIds.has(v.videoId) && v.breakdown.some((b) => SHORTS_REACH_SIGNALS.includes(b.signal) && b.status === "fired"))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_DRIVING_VIDEOS)
    .map((v) => v.videoId);

  return {
    status: driving.length > 0 ? "risk" : "not-checked",
    drivingVideoIds: driving,
    checkYourself: SHORTS_REACH_CHECK_YOURSELF,
    href: SHORTS_REACH_HREF,
  };
}

export const SHORTS_REACH_NAME = "Shorts reach (recommendations)";

/** One-line status text; reach is only ever "may" be limited. */
export function shortsReachText(row: ShortsReachRow): string {
  return row.status === "risk"
    ? `${BUCKET_STATUS_LABEL.risk}: these Shorts may be recommended less.`
    : `${BUCKET_STATUS_LABEL["not-checked"]}: we can't tell whether your Shorts count as original.`;
}

/** Source and wording for the /policy section. */
export const SHORTS_REACH_POLICY = {
  summary:
    "This is about reach, not payment. YouTube says it is updating recommendations to favour original Shorts and to show channels that mainly re-upload or aggregate other people's clips without significant changes to fewer viewers. Reused clips stay allowed; they may just be recommended less. Monetization is a separate rule (the reused content bucket above), so a Shorts channel can be affected by both.",
  notOriginal: [
    "Voice-over that only describes what is on screen",
    "Minor technical edits",
    "Template-based bulk changes",
  ],
  ownClips: "Clipping your own long-form videos is likely unaffected. Not confirmed by YouTube.",
  noWayToCheck: "No way to check or appeal this that we know of. YouTube says reach is re-evaluated if a channel shifts to original content.",
  sources: [
    {
      label: "Search Engine Journal (1 Oct 2026)",
      href: "https://www.searchenginejournal.com/youtube-original-shorts-reposted-clips-reach/591774/",
    },
    { label: "Android Authority (2 Oct 2026)", href: "https://www.androidauthority.com/youtube-shorts-promoting-original-content-reposts-3718668/" },
  ],
  lastVerified: "2026-12-15",
} as const;
