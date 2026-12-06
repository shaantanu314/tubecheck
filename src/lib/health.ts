/**
 * Channel Health: a 0–100 score and a handful of metric tiles derived from saved scans.
 *
 * Pure TypeScript (no DB, no network). Everything is computed from what a scan already stores (the risk result and
 * the uploads), so a scan saved before this existed still gets a score; a metric whose input was not stored shows
 * why it is empty instead of a made-up number.
 */
import { LEVEL_LABEL } from "./report";
import type { Level, RiskResult, SignalId } from "./risk";
import type { Upload } from "./youtube";

/** A saved scan as the health code needs it. */
export type HealthScan = { id: string; scannedAt: string; uploads: readonly Upload[]; result: RiskResult };

export const BURST_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Health score, 0–100, where 100 means "no risk found".
 *
 *   health = 100 − overall risk score (rounded, kept inside 0..100)
 *
 * The overall risk score is already the mean score of the videos a reviewer is most likely to open first (every video
 * when none are known), so health follows what matters for the review. Higher risk always gives lower health.
 */
export function healthScore(overallRisk: number): number {
  if (!Number.isFinite(overallRisk)) return 0;
  return Math.max(0, Math.min(100, Math.round(100 - overallRisk)));
}

export const METRIC_IDS = [
  "titleTemplate",
  "descriptionBoilerplate",
  "duplicateTranscripts",
  "narration",
  "uploadBursts",
  "durationUniformity",
  "reviewerSet",
] as const;
export type MetricId = (typeof METRIC_IDS)[number];
export const isMetricId = (v: unknown): v is MetricId => typeof v === "string" && (METRIC_IDS as readonly string[]).includes(v);

type Unit = "percent" | "pairs" | "wpm" | "videos" | "risk";

type Def = {
  id: MetricId;
  label: string;
  unit: Unit;
  /** Which direction is the safer one. */
  better: "lower" | "higher";
  /** One line on what the number is. */
  about: string;
};

const DEFS: Def[] = [
  { id: "titleTemplate", label: "Videos on a shared title template", unit: "percent", better: "lower", about: "Share of videos whose title follows a pattern used by several others." },
  { id: "descriptionBoilerplate", label: "Description boilerplate", unit: "percent", better: "lower", about: "Share of videos whose description is mostly lines repeated from other videos." },
  { id: "duplicateTranscripts", label: "Near-duplicate transcripts", unit: "pairs", better: "lower", about: "Pairs of videos whose spoken words are nearly the same." },
  { id: "narration", label: "Median narration", unit: "wpm", better: "higher", about: "Spoken words per minute (median over the videos with captions)." },
  { id: "uploadBursts", label: "Upload bursts, last 30 days", unit: "videos", better: "lower", about: "Videos published in a burst of many uploads in one day, in the 30 days before the scan." },
  { id: "durationUniformity", label: "Duration uniformity", unit: "percent", better: "lower", about: "Share of videos that run almost exactly the channel's usual length." },
  { id: "reviewerSet", label: "Reviewer-facing set", unit: "risk", better: "lower", about: "Average risk of the videos a reviewer opens first: top viewed, newest, top watch time." },
];

const SIGNAL_OF: Partial<Record<MetricId, SignalId>> = {
  titleTemplate: "titleTemplate",
  descriptionBoilerplate: "descriptionBoilerplate",
  durationUniformity: "durationUniformity",
};

type Raw = { value: number | null; videoIds: string[]; emptyNote: string };

const firedIds = (result: RiskResult, signal: SignalId) =>
  result.videos.filter((v) => v.reasons.some((r) => r.signal === signal)).map((v) => v.videoId);

function share(result: RiskResult, signal: SignalId): { value: number | null; videoIds: string[] } {
  const row = result.summary.signalBreakdown.find((s) => s.signal === signal);
  const videoIds = firedIds(result, signal);
  if (!row || row.videosChecked === 0) return { value: null, videoIds };
  return { value: Math.round((row.videosFired / row.videosChecked) * 100), videoIds };
}

function rawMetric(id: MetricId, scan: HealthScan): Raw {
  const { result } = scan;
  const hasCaptions = result.summary.inputsUsed.includes("captions");
  const needCaptions = "Upload captions or connect YouTube to see this.";
  switch (id) {
    case "titleTemplate":
    case "descriptionBoilerplate":
    case "durationUniformity": {
      const s = share(result, SIGNAL_OF[id]!);
      return {
        ...s,
        emptyNote:
          id === "durationUniformity"
            ? "Needs at least 5 uploads with a known length."
            : "Needs at least 2 uploads to compare.",
      };
    }
    case "duplicateTranscripts": {
      const row = result.summary.signalBreakdown.find((s) => s.signal === "transcriptDuplicate");
      const fired = result.videos.filter((v) => v.reasons.some((r) => r.signal === "transcriptDuplicate"));
      const ids = new Set<string>();
      const pairs = new Set<string>();
      for (const v of fired) {
        // `evidence` is always set by scoreChannel, but a stored reason may lack it: degrade instead of throwing.
        const ev = v.reasons.find((r) => r.signal === "transcriptDuplicate")?.evidence;
        const other = ev?.signal === "transcriptDuplicate" ? ev.neighbour?.videoId : undefined;
        ids.add(v.videoId);
        if (other) ids.add(other);
        pairs.add(other ? [v.videoId, other].sort().join("|") : v.videoId);
      }
      const known = new Set(result.videos.map((v) => v.videoId));
      return {
        value: row && row.videosChecked > 0 ? pairs.size : null,
        videoIds: [...ids].filter((i) => known.has(i)),
        emptyNote: needCaptions,
      };
    }
    case "narration": {
      const value = result.summary.metrics?.medianWordsPerMinute ?? null;
      return {
        value,
        videoIds: firedIds(result, "lowNarration"),
        emptyNote: hasCaptions ? "This scan was saved before narration was tracked. Scan again to see it." : needCaptions,
      };
    }
    case "uploadBursts": {
      const at = Date.parse(scan.scannedAt);
      const published = new Map(scan.uploads.map((u) => [u.videoId, Date.parse(u.publishedAt)]));
      const ids = firedIds(result, "uploadBurst").filter((vid) => {
        const t = published.get(vid);
        return t !== undefined && Number.isFinite(t) && Number.isFinite(at) && t <= at + DAY_MS && at - t <= BURST_WINDOW_DAYS * DAY_MS;
      });
      return { value: ids.length, videoIds: ids, emptyNote: "" };
    }
    case "reviewerSet": {
      const ids = result.videos.filter((v) => v.inReviewerSet).map((v) => v.videoId);
      return { value: result.summary.overallScore, videoIds: ids, emptyNote: "" };
    }
  }
}

function levelFor(result: RiskResult, risk: number): Level {
  const hit = result.summary.levels.find((l) => risk >= l.from && risk <= l.to);
  return hit?.level ?? result.summary.overallLevel;
}

function format(unit: Unit, value: number, result?: RiskResult): string {
  switch (unit) {
    case "percent":
      return `${value}%`;
    case "pairs":
      return `${value} ${value === 1 ? "pair" : "pairs"}`;
    case "wpm":
      return `${value} words/min`;
    case "videos":
      return `${value} ${value === 1 ? "video" : "videos"}`;
    case "risk":
      return result ? `${LEVEL_LABEL[levelFor(result, value)]} (${value} risk)` : `${value} risk`;
  }
}

export type TileChange = {
  /** Better or worse for the channel (what the colour shows). */
  direction: "better" | "worse" | "same";
  /** Whether the number itself went up or down (what the arrow shows). Not the same as `direction`: for a metric where higher is safer, up is better. */
  moved: "up" | "down" | "same";
  text: string;
};

export type MetricTile = {
  id: MetricId;
  label: string;
  about: string;
  better: "lower" | "higher";
  /** Value in this scan (`null` = not available) and the text shown for it. */
  value: number | null;
  valueText: string | null;
  /** Value in the scan before it, when there was one with data. */
  previous: number | null;
  previousText: string | null;
  change: TileChange | null;
  /** Values for each saved scan with data, oldest first (the trend line). */
  trend: number[];
  /** Videos that drive this number (the report view can be filtered to them). */
  videoIds: string[];
  /** Why there is no value, when there is none. */
  emptyNote: string | null;
};

export type ChannelHealth = {
  scanId: string;
  scannedAt: string;
  health: number;
  previousHealth: number | null;
  previousScannedAt: string | null;
  /** Health − previous health; `null` for a first scan. */
  delta: number | null;
  /** Health of every saved scan, oldest first. */
  series: number[];
  tiles: MetricTile[];
  /** True when only one scan exists, so there is nothing to compare yet. */
  firstScan: boolean;
};

function describeChange(def: Def, now: number, before: number): TileChange {
  const diff = now - before;
  if (diff === 0) return { direction: "same", moved: "same", text: `No change from ${format(def.unit, before)}` };
  const improved = def.better === "lower" ? diff < 0 : diff > 0;
  return {
    direction: improved ? "better" : "worse",
    moved: diff > 0 ? "up" : "down",
    text: `${diff < 0 ? "Down" : "Up"} from ${format(def.unit, before)}: ${improved ? "better" : "worse"}`,
  };
}

/**
 * Health and tiles for one scan, with the trend across all of the channel's saved scans.
 * `scans` is every readable saved scan of the channel, oldest first; `selectedId` picks the one to show.
 * Returns `null` when that scan is not in the list.
 */
export function buildHealth(scans: readonly HealthScan[], selectedId: string): ChannelHealth | null {
  const index = scans.findIndex((s) => s.id === selectedId);
  if (index < 0) return null;
  const scan = scans[index];
  const before = index > 0 ? scans[index - 1] : null;

  const series = scans.map((s) => healthScore(s.result.summary.overallScore));
  const health = series[index];
  const previousHealth = before ? series[index - 1] : null;

  const tiles: MetricTile[] = DEFS.map((def) => {
    const now = rawMetric(def.id, scan);
    const prev = before ? rawMetric(def.id, before) : null;
    const trend = scans.map((s) => rawMetric(def.id, s).value).filter((v): v is number => v !== null);
    const previous = prev?.value ?? null;
    return {
      id: def.id,
      label: def.label,
      about: def.about,
      better: def.better,
      value: now.value,
      valueText: now.value === null ? null : format(def.unit, now.value, scan.result),
      previous,
      previousText: previous === null || !before ? null : format(def.unit, previous, before.result),
      change: now.value !== null && previous !== null ? describeChange(def, now.value, previous) : null,
      trend,
      videoIds: now.videoIds,
      emptyNote: now.value === null ? now.emptyNote : null,
    };
  });

  return {
    scanId: scan.id,
    scannedAt: scan.scannedAt,
    health,
    previousHealth,
    previousScannedAt: before?.scannedAt ?? null,
    delta: previousHealth === null ? null : health - previousHealth,
    series,
    tiles,
    firstScan: scans.length === 1,
  };
}

/** "Up 12 since 28 Nov", "Down 3 since 28 Nov", "No change since 28 Nov". */
export function deltaText(delta: number, sinceLabel: string): string {
  if (delta === 0) return `No change since ${sinceLabel}`;
  return `${delta > 0 ? "Up" : "Down"} ${Math.abs(delta)} since ${sinceLabel}`;
}
