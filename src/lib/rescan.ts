/**
 * Re-scan comparison: what changed between two saved scans of one channel.
 *
 * Pure TypeScript (no DB, no network). Videos are compared only when they are in both scans, and a signal is only
 * compared when both scans had data for it: a quick re-scan without the captions an earlier scan used must not look
 * like "the repeated script is gone".
 */
import { healthScore } from "./health";
import type { Level, RiskResult, SignalId } from "./risk";
import { formatScanDate } from "./scanFormat";

/** A saved scan as the comparison needs it. */
export type DiffScan = {
  id: string;
  scannedAt: string;
  uploads: readonly { videoId: string; title: string }[];
  result: RiskResult;
};

export type VideoMove = { videoId: string; title: string; from: Level; to: Level; scoreFrom: number; scoreTo: number };
export type SignalMove = { signal: SignalId; label: string; before: number; after: number };

export type ScanDiff = {
  /** Label of the earlier scan's date, e.g. "28 Nov 2026". */
  sinceLabel: string;
  healthBefore: number;
  healthAfter: number;
  /** healthAfter − healthBefore. */
  healthDelta: number;
  /** Videos whose level went down (less risky), biggest score drop first. */
  improved: VideoMove[];
  /** Videos whose level went up (more risky), biggest score rise first. */
  worsened: VideoMove[];
  /** Videos in this scan that the earlier scan did not have. */
  newUploads: { videoId: string; title: string }[];
  /** Signals that fired on some videos before and on none now. */
  cleared: SignalMove[];
  /** Signals that fired on no video before and on some now. */
  appeared: SignalMove[];
  /** Signals the earlier scan could check but this one could not (their input, e.g. captions, was left out). */
  notCompared: string[];
  /** For each signal, how many videos had it before and no longer have it (the video was checked again for it). */
  fixedBySignal: Partial<Record<SignalId, number>>;
  /** "+12 health since 28 Nov 2026: 6 descriptions rewritten, 2 titles moved off a shared template". */
  headline: string;
};

const LEVEL_RANK: Record<Level, number> = { low: 0, medium: 1, high: 2 };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * How many fixed videos read as a phrase, per signal. Upload bursts have no phrase: one can clear just because time
 * passed, not because the creator did anything, so it is never credited in the headline (the panel still lists it).
 */
const FIXED_PHRASE: Partial<Record<SignalId, (n: number) => string>> = {
  descriptionBoilerplate: (n) => `${plural(n, "description", "descriptions")} rewritten`,
  titleTemplate: (n) => `${plural(n, "title", "titles")} moved off a shared template`,
  durationUniformity: (n) => `${plural(n, "video", "videos")} no longer the same length as the rest`,
  transcriptDuplicate: (n) => `${plural(n, "repeated script", "repeated scripts")} fixed`,
  lowNarration: (n) => `${plural(n, "video", "videos")} with more narration`,
};

/** "+12 health since 28 Nov 2026", "-3 health since …", "No change in health since …". */
export function healthLine(delta: number, sinceLabel: string): string {
  if (delta === 0) return `No change in health since ${sinceLabel}`;
  return `${delta > 0 ? "+" : "-"}${Math.abs(delta)} health since ${sinceLabel}`;
}

/** The one-line summary: the health change, then up to three kinds of fixes that explain it, most videos first. */
export function buildHeadline(delta: number, sinceLabel: string, fixed: Partial<Record<SignalId, number>>): string {
  const parts = (Object.entries(fixed) as [SignalId, number][])
    .filter(([signal, n]) => n > 0 && FIXED_PHRASE[signal])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([signal, n]) => FIXED_PHRASE[signal]!(n));
  const line = healthLine(delta, sinceLabel);
  return parts.length > 0 ? `${line}: ${parts.join(", ")}` : line;
}

/** Compares `current` with the scan before it. */
export function diffScans(previous: DiffScan, current: DiffScan): ScanDiff {
  const sinceLabel = formatScanDate(previous.scannedAt);
  const healthBefore = healthScore(previous.result.summary.overallScore);
  const healthAfter = healthScore(current.result.summary.overallScore);

  const titles = new Map<string, string>();
  for (const u of previous.uploads) titles.set(u.videoId, u.title);
  for (const u of current.uploads) titles.set(u.videoId, u.title);
  const titleOf = (id: string) => titles.get(id) ?? id;

  const before = new Map(previous.result.videos.map((v) => [v.videoId, v]));
  const improved: VideoMove[] = [];
  const worsened: VideoMove[] = [];
  const fixedBySignal: Partial<Record<SignalId, number>> = {};
  for (const now of current.result.videos) {
    const was = before.get(now.videoId);
    if (!was) continue;
    const move: VideoMove = { videoId: now.videoId, title: titleOf(now.videoId), from: was.level, to: now.level, scoreFrom: was.score, scoreTo: now.score };
    if (LEVEL_RANK[now.level] < LEVEL_RANK[was.level]) improved.push(move);
    else if (LEVEL_RANK[now.level] > LEVEL_RANK[was.level]) worsened.push(move);
    for (const reason of was.reasons) {
      const stillThere = now.reasons.some((r) => r.signal === reason.signal);
      const checkedAgain = now.breakdown?.find((b) => b.signal === reason.signal)?.status !== "no-data";
      if (!stillThere && checkedAgain) fixedBySignal[reason.signal] = (fixedBySignal[reason.signal] ?? 0) + 1;
    }
  }
  improved.sort((a, b) => a.scoreTo - a.scoreFrom - (b.scoreTo - b.scoreFrom) || a.videoId.localeCompare(b.videoId));
  worsened.sort((a, b) => b.scoreTo - b.scoreFrom - (a.scoreTo - a.scoreFrom) || a.videoId.localeCompare(b.videoId));

  const known = new Set(previous.uploads.map((u) => u.videoId));
  const newUploads = current.uploads.filter((u) => !known.has(u.videoId)).map((u) => ({ videoId: u.videoId, title: u.title }));

  const cleared: SignalMove[] = [];
  const appeared: SignalMove[] = [];
  const notCompared: string[] = [];
  const nowRows = new Map(current.result.summary.signalBreakdown.map((s) => [s.signal, s]));
  for (const was of previous.result.summary.signalBreakdown) {
    if (was.videosChecked === 0) continue; // the earlier scan couldn't check it: nothing to compare against
    const now = nowRows.get(was.signal);
    if (!now || now.videosChecked === 0) {
      notCompared.push(was.label);
      continue;
    }
    if (was.videosFired > 0 && now.videosFired === 0) cleared.push({ signal: was.signal, label: was.label, before: was.videosFired, after: 0 });
    if (was.videosFired === 0 && now.videosFired > 0) appeared.push({ signal: was.signal, label: was.label, before: 0, after: now.videosFired });
  }

  const healthDelta = healthAfter - healthBefore;
  return {
    sinceLabel,
    healthBefore,
    healthAfter,
    healthDelta,
    improved,
    worsened,
    newUploads,
    cleared,
    appeared,
    notCompared,
    fixedBySignal,
    headline: buildHeadline(healthDelta, sinceLabel, fixedBySignal),
  };
}
