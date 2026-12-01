/**
 * Risk scoring for Tube Check. Pure TypeScript: no Node, DB or network imports, so it runs in the
 * browser next to the caption and Studio-export parsing and never needs to send that data anywhere.
 *
 * This is an estimate built from public signals and YouTube's published policies. It never claims
 * to know a YouTube decision.
 */
import { boilerplateShare, titleTemplate } from "./similarity";
import type { Upload } from "./youtube";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export type SignalId =
  | "titleTemplate"
  | "descriptionBoilerplate"
  | "durationUniformity"
  | "transcriptDuplicate"
  | "lowNarration"
  | "uploadBurst";

/** Every tunable number lives here, so the scoring can be reviewed (and changed) in one place. */
export const RISK_CONFIG = {
  /** Relative weight of each signal. Only the signals with data are used, and the result is renormalised. */
  weights: {
    titleTemplate: 25, // Many titles built from one template ("Top # * you didn't know") look mass-produced.
    descriptionBoilerplate: 15, // Descriptions that are mostly the same lines on every video.
    durationUniformity: 15, // Videos that all run (almost) exactly as long suggest an automated pipeline.
    transcriptDuplicate: 25, // The same script read over different footage.
    lowNarration: 10, // Almost no spoken words: footage or a compilation without commentary.
    uploadBurst: 10, // Many uploads in one day.
  } satisfies Record<SignalId, number>,
  /** A title template only counts once this many titles share it. */
  titleTemplateMinGroup: 3,
  /** Share of a channel's titles in one template at which the signal reaches full strength. */
  titleTemplateFullShare: 0.5,
  /** Description lines shared with other videos: no signal below `from`, full strength at `full`. */
  boilerplate: { from: 0.3, full: 0.8 },
  /** Duration uniformity needs at least this many uploads, and a video must sit within ±tolerance of the median. */
  duration: { minUploads: 5, tolerance: 0.1, cvFullyVaried: 0.5 },
  /** A transcript this similar (MinHash estimate, 0..1) to another video's counts as a near-duplicate. */
  transcriptNeighbourMin: 0.5,
  /** Fewer spoken words per minute than this, on videos longer than `minDurationSec`, means low narration. */
  lowNarration: { maxWordsPerMinute: 40, minDurationSec: 180 },
  /** This many uploads inside any 24 hour window around the video is a burst. */
  burst: { minUploads: 5, windowMs: 24 * 60 * 60 * 1000 },
  /** Score (0–100) at which a video becomes "medium" and "high". */
  levels: { medium: 30, high: 55 },
  /** How many videos each reviewer-set rule picks. */
  reviewerPicks: 5,
} as const;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Level = "low" | "medium" | "high";

/** Optional caption-derived metrics for one video (see captions.ts). `null` = not known. */
export type CaptionMetrics = {
  videoId: string;
  wordsPerMinute: number | null;
  /** Similarity (0..1) to the most similar other transcript on the channel. */
  transcriptNeighbour: number | null;
};

/** Optional Studio-export metrics for one video (see studioCsv.ts). */
export type StudioMetrics = {
  videoId: string;
  /** Percent (0..100) of the channel's watch hours. */
  watchShare: number;
};

export type Reason = {
  signal: SignalId;
  /** 0..1: how strongly this signal fired for the video. */
  strength: number;
  message: string;
  fix: string;
};

export type VideoRisk = {
  videoId: string;
  /** 0..100 */
  score: number;
  level: Level;
  reasons: Reason[];
  inReviewerSet: boolean;
  reviewerReasons: string[];
};

export type ChannelSummary = {
  overallLevel: Level;
  /** 0..100: mean score of the videos a reviewer is likely to see (all videos if none are known). */
  overallScore: number;
  /** Plain-English headline per most widespread signal, at most 3. */
  topIssues: string[];
  inputsUsed: ("uploads" | "captions" | "studio")[];
  /** One sentence saying which inputs were used and what was left out. */
  inputsNote: string;
};

export type RiskResult = { videos: VideoRisk[]; summary: ChannelSummary };

export type RiskInput = {
  uploads: readonly Upload[];
  captions?: readonly CaptionMetrics[];
  studio?: readonly StudioMetrics[];
};

// ---------------------------------------------------------------------------
// Plain-English text per signal
// ---------------------------------------------------------------------------

const TEXT: Record<SignalId, { headline: string; fix: string }> = {
  titleTemplate: {
    headline: "Many titles follow the same template",
    fix: "Rewrite the title so it describes this episode, not the series template.",
  },
  descriptionBoilerplate: {
    headline: "Descriptions are mostly the same text on every video",
    fix: "Add a few original sentences about what is in this video and move the repeated links lower down.",
  },
  durationUniformity: {
    headline: "Most videos are almost exactly the same length",
    fix: "Let each video run as long as its content needs; avoid padding or trimming to hit a fixed length.",
  },
  transcriptDuplicate: {
    headline: "Some videos share almost the same script",
    fix: "Record fresh commentary for this video, or merge it with the video it duplicates.",
  },
  lowNarration: {
    headline: "Some long videos have very little spoken commentary",
    fix: "Add original narration or on-screen commentary that explains, reacts to or teaches something.",
  },
  uploadBurst: {
    headline: "Many videos were uploaded on the same day",
    fix: "Spread uploads out, and unlist or remove low-effort filler instead of publishing it in bulk.",
  },
};

const MESSAGES: Record<SignalId, (d: Detail) => string> = {
  titleTemplate: (d) => `${d.count} videos on this channel share this title template.`,
  descriptionBoilerplate: (d) =>
    `About ${pct(d.value)}% of this description is text that appears in many other videos.`,
  durationUniformity: () =>
    "This video's length is within 10% of the median, and the channel's videos are very uniform in length.",
  transcriptDuplicate: (d) => `Its transcript is about ${pct(d.value)}% similar to another video's.`,
  lowNarration: (d) =>
    `Only about ${Math.round(d.value)} spoken words per minute in a ${Math.round(d.minutes)}-minute video.`,
  uploadBurst: (d) => `${d.count} videos were uploaded within 24 hours of this one.`,
};

type Detail = { value: number; count: number; minutes: number };

const pct = (x: number) => Math.round(x * 100);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

// ---------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------

type Fired = { strength: number; detail: Detail };
const NO_DETAIL: Detail = { value: 0, count: 0, minutes: 0 };

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Channel-level uniformity of durations (0 = varied, 1 = identical), or null with too few uploads. */
function channelDurationUniformity(uploads: readonly Upload[]): { uniformity: number; median: number } | null {
  const durations = uploads.map((u) => u.durationSec).filter((d) => d > 0);
  if (durations.length < RISK_CONFIG.duration.minUploads) return null;
  const mean = durations.reduce((a, b) => a + b, 0) / durations.length;
  const variance = durations.reduce((a, b) => a + (b - mean) ** 2, 0) / durations.length;
  const cv = Math.sqrt(variance) / mean;
  return { uniformity: 1 - clamp01(cv / RISK_CONFIG.duration.cvFullyVaried), median: median(durations) };
}

/** For each upload, the most uploads inside any 24h window that contains it. */
function burstCounts(uploads: readonly Upload[]): number[] {
  const times = uploads.map((u) => {
    const t = Date.parse(u.publishedAt);
    return Number.isNaN(t) ? null : t;
  });
  const { windowMs } = RISK_CONFIG.burst;
  return times.map((t) => {
    if (t === null) return 1;
    let best = 1;
    // A window can start at any upload that is at most 24h before this one.
    for (let j = 0; j < times.length; j++) {
      const start = times[j];
      if (start === null || start > t || t - start > windowMs) continue;
      let n = 0;
      for (const other of times) if (other !== null && other >= start && other - start <= windowMs) n++;
      if (n > best) best = n;
    }
    return best;
  });
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

function levelOf(score: number): Level {
  return score >= RISK_CONFIG.levels.high ? "high" : score >= RISK_CONFIG.levels.medium ? "medium" : "low";
}

/** Orders by `key` descending, ties broken by video ID so results never depend on input order. */
function topBy(
  uploads: readonly Upload[],
  key: (u: Upload) => number,
  n: number,
): Upload[] {
  return [...uploads]
    .sort((a, b) => key(b) - key(a) || (a.videoId < b.videoId ? -1 : a.videoId > b.videoId ? 1 : 0))
    .slice(0, n);
}

export function scoreChannel(input: RiskInput): RiskResult {
  const uploads = input.uploads;
  const captionsById = new Map((input.captions ?? []).map((c) => [c.videoId, c]));
  const studioById = new Map((input.studio ?? []).map((s) => [s.videoId, s]));
  const haveCaptions = captionsById.size > 0;
  const haveStudio = studioById.size > 0;
  const inputsUsed: ChannelSummary["inputsUsed"] = ["uploads"];
  if (haveCaptions) inputsUsed.push("captions");
  if (haveStudio) inputsUsed.push("studio");

  const used = ["public upload data", haveCaptions && "caption files", haveStudio && "your Studio export"].filter(Boolean);
  const missing = [!haveCaptions && "caption files", !haveStudio && "a Studio export"].filter(Boolean);
  const inputsNote =
    `Based on ${used.join(", ")}.` + (missing.length ? ` Add ${missing.join(" and ")} for a more accurate result.` : "");

  const W = RISK_CONFIG.weights;
  const templates = titleTemplate(uploads.map((u) => u.title));
  const boiler = boilerplateShare(uploads.map((u) => u.description));
  const duration = channelDurationUniformity(uploads);
  const bursts = burstCounts(uploads);

  const videos: VideoRisk[] = uploads.map((u, i) => {
    const fired = new Map<SignalId, Fired>();
    const available = new Set<SignalId>();

    // Title template.
    available.add("titleTemplate");
    const group = templates[i].groupSize;
    if (group >= RISK_CONFIG.titleTemplateMinGroup) {
      const share = group / uploads.length;
      fired.set("titleTemplate", {
        strength: clamp01(share / RISK_CONFIG.titleTemplateFullShare),
        detail: { ...NO_DETAIL, value: share, count: group },
      });
    }

    // Description boilerplate (only meaningful when there is something to compare against).
    if (uploads.length >= 2) {
      available.add("descriptionBoilerplate");
      const { from, full } = RISK_CONFIG.boilerplate;
      const s = clamp01((boiler[i] - from) / (full - from));
      if (s > 0) fired.set("descriptionBoilerplate", { strength: s, detail: { ...NO_DETAIL, value: boiler[i] } });
    }

    // Duration uniformity.
    if (duration && u.durationSec > 0) {
      available.add("durationUniformity");
      const near = Math.abs(u.durationSec - duration.median) <= duration.median * RISK_CONFIG.duration.tolerance;
      if (near && duration.uniformity > 0) {
        fired.set("durationUniformity", { strength: duration.uniformity, detail: { ...NO_DETAIL, value: duration.uniformity } });
      }
    }

    // Upload burst.
    available.add("uploadBurst");
    const burst = bursts[i];
    if (burst >= RISK_CONFIG.burst.minUploads) {
      fired.set("uploadBurst", {
        strength: clamp01(0.4 + (burst - RISK_CONFIG.burst.minUploads) * 0.15),
        detail: { ...NO_DETAIL, count: burst },
      });
    }

    // Caption-based signals, only for videos that have caption metrics.
    const cap = captionsById.get(u.videoId);
    if (cap) {
      if (cap.transcriptNeighbour !== null) {
        available.add("transcriptDuplicate");
        if (cap.transcriptNeighbour >= RISK_CONFIG.transcriptNeighbourMin) {
          fired.set("transcriptDuplicate", {
            strength: clamp01(cap.transcriptNeighbour),
            detail: { ...NO_DETAIL, value: cap.transcriptNeighbour },
          });
        }
      }
      if (cap.wordsPerMinute !== null && u.durationSec > RISK_CONFIG.lowNarration.minDurationSec) {
        available.add("lowNarration");
        const { maxWordsPerMinute } = RISK_CONFIG.lowNarration;
        if (cap.wordsPerMinute < maxWordsPerMinute) {
          fired.set("lowNarration", {
            strength: clamp01(1 - cap.wordsPerMinute / maxWordsPerMinute),
            detail: { ...NO_DETAIL, value: cap.wordsPerMinute, minutes: u.durationSec / 60 },
          });
        }
      }
    }

    // Weighted mean over the signals that had data, so missing inputs don't lower or raise the score.
    let total = 0;
    let got = 0;
    for (const id of available) total += W[id];
    const reasons: Reason[] = [];
    for (const [id, f] of fired) {
      got += W[id] * f.strength;
      reasons.push({ signal: id, strength: f.strength, message: MESSAGES[id](f.detail), fix: TEXT[id].fix });
    }
    reasons.sort((a, b) => W[b.signal] * b.strength - W[a.signal] * a.strength || (a.signal < b.signal ? -1 : 1));
    const score = total > 0 ? Math.round((got / total) * 100) : 0;

    return { videoId: u.videoId, score, level: levelOf(score), reasons, inReviewerSet: false, reviewerReasons: [] };
  });

  // Reviewer set: what a human reviewer is most likely to open first.
  const byId = new Map(videos.map((v) => [v.videoId, v]));
  const n = RISK_CONFIG.reviewerPicks;
  const mark = (picked: Upload[], reason: string) => {
    for (const u of picked) {
      const v = byId.get(u.videoId);
      if (!v) continue;
      v.inReviewerSet = true;
      if (!v.reviewerReasons.includes(reason)) v.reviewerReasons.push(reason);
    }
  };
  mark(topBy(uploads, (u) => u.viewCount, n), "most viewed");
  mark(topBy(uploads, (u) => Date.parse(u.publishedAt) || 0, n), "newest");
  if (haveStudio) {
    const withShare = uploads.filter((u) => studioById.has(u.videoId));
    mark(topBy(withShare, (u) => studioById.get(u.videoId)!.watchShare, n), "top watch time");
  }

  // Stable order: riskiest first, ties by video ID.
  videos.sort((a, b) => b.score - a.score || (a.videoId < b.videoId ? -1 : a.videoId > b.videoId ? 1 : 0));

  // Channel summary.
  const reviewed = videos.filter((v) => v.inReviewerSet);
  const basis = reviewed.length > 0 ? reviewed : videos;
  const overallScore = basis.length ? Math.round(basis.reduce((a, v) => a + v.score, 0) / basis.length) : 0;

  const spread = new Map<SignalId, number>();
  for (const v of videos) for (const r of v.reasons) if (r.strength >= 0.5) spread.set(r.signal, (spread.get(r.signal) ?? 0) + 1);
  const topIssues = [...spread.entries()]
    .sort((a, b) => b[1] * W[b[0]] - a[1] * W[a[0]] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 3)
    .map(([id, count]) => `${TEXT[id].headline} (${count} of ${videos.length} videos).`);

  return {
    videos,
    summary: { overallLevel: levelOf(overallScore), overallScore, topIssues, inputsUsed, inputsNote },
  };
}
