/**
 * Per-bucket view of a risk result: "Against YouTube's rules". Joins TubeCheck's signals to YouTube's named
 * policy buckets (policy.ts) so the report reads like YouTube's own categories. Pure TypeScript, runs in the
 * browser; nothing leaves the device.
 */
import type { PolicyBucket } from "./policy";
import type { RiskResult, SignalBreakdown, SignalId, VideoRisk } from "./risk";

export type BucketStatus = "risk" | "ok" | "not-checked";

export const BUCKET_STATUS_LABEL: Record<BucketStatus, string> = {
  risk: "Risk found",
  ok: "Looks OK",
  "not-checked": "Not checked",
};

/** At most this many videos are named as driving a bucket. */
export const MAX_DRIVING_VIDEOS = 3;

export type BucketSummary = {
  id: PolicyBucket["id"];
  name: string;
  status: BucketStatus;
  /**
   * The bucket's own score: the mean, over the reviewer-facing videos that had data for it, of the points its
   * related signals added to the video's score. `null` when no related signal had data.
   */
  score: number | null;
  /** The 1–3 videos whose related signals added the most points. Empty unless status is "risk". */
  drivingVideoIds: string[];
  /** What the creator should look at by hand (from the policy entry). */
  checkYourself: string[];
  /** Why a bucket with related signals is "Not checked", e.g. "Add caption files for this video." */
  unlockedBy?: string;
  /** In-site link to this bucket on /policy. */
  href: string;
};

type Related = { risk: VideoRisk; rows: SignalBreakdown[] };

/** The breakdown rows of one video that belong to a bucket's signals. */
function relatedRows(video: VideoRisk, signals: readonly SignalId[]): SignalBreakdown[] {
  return video.breakdown.filter((b) => signals.includes(b.signal));
}

const hasData = (r: Related) => r.rows.some((b) => b.status !== "no-data");
const pointsOf = (r: Related) => r.rows.reduce((sum, b) => sum + b.points, 0);

export function bucketHref(id: PolicyBucket["id"]): string {
  return `/policy#${id}-h`;
}

/**
 * One row per policy bucket.
 * - `risk`: a related signal fired on at least one video.
 * - `ok`: related signals had data and none fired.
 * - `not-checked`: the bucket has no related signal, or none of them had data on any video.
 * The score is taken over the reviewer-facing videos (all videos when none are known, or when none of the
 * reviewer-facing videos had data for this bucket).
 */
export function bucketSummary(result: RiskResult, policy: readonly PolicyBucket[]): BucketSummary[] {
  return policy.map((bucket) => {
    const base = {
      id: bucket.id,
      name: bucket.name,
      checkYourself: bucket.checkYourself,
      href: bucketHref(bucket.id),
    };
    const all: Related[] = result.videos.map((risk) => ({ risk, rows: relatedRows(risk, bucket.signals) }));
    const withData = all.filter(hasData);

    if (bucket.signals.length === 0 || withData.length === 0) {
      const unlockedBy = all.flatMap((r) => r.rows).find((b) => b.unlockedBy)?.unlockedBy;
      return { ...base, status: "not-checked" as const, score: null, drivingVideoIds: [], ...(unlockedBy ? { unlockedBy } : {}) };
    }

    const reviewed = withData.filter((r) => r.risk.inReviewerSet);
    const scored = reviewed.length > 0 ? reviewed : withData;
    const score = Math.round(scored.reduce((sum, r) => sum + pointsOf(r), 0) / scored.length);

    const firing = withData.filter((r) => r.rows.some((b) => b.status === "fired"));
    const drivingVideoIds = [...firing]
      .sort((a, b) => pointsOf(b) - pointsOf(a) || b.risk.score - a.risk.score)
      .slice(0, MAX_DRIVING_VIDEOS)
      .map((r) => r.risk.videoId);

    return { ...base, status: firing.length > 0 ? ("risk" as const) : ("ok" as const), score, drivingVideoIds };
  });
}
