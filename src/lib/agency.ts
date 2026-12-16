/**
 * The "All channels" view: change since the last scan, sorting, filtering by level and the weekly "what got worse".
 * Pure functions over the rows `listChannels` already returns for the signed-in user, so nothing here touches the database.
 * A higher score means more risk, so a rise is a change for the worse.
 */
import type { Level } from "./risk";
import type { ChannelRow } from "./scanTypes";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Newest score minus the one before it. Null for a channel with a single scan. */
export function scoreChange(row: Pick<ChannelRow, "points">): number | null {
  const p = row.points;
  if (p.length < 2) return null;
  return Math.round(p[p.length - 1].score) - Math.round(p[p.length - 2].score);
}

export const SORTS = {
  risk: "Riskiest first",
  worse: "Biggest rise",
  items: "Most open items",
  recent: "Last scanned",
  name: "Name",
} as const;
export type SortKey = keyof typeof SORTS;
export type LevelFilter = Level | "all";

/** Orders ties by title, then channel id, so the order never jumps between page loads. */
export function sortChannels(rows: readonly ChannelRow[], sort: SortKey): ChannelRow[] {
  const byName = (a: ChannelRow, b: ChannelRow) => a.title.localeCompare(b.title) || a.channelId.localeCompare(b.channelId);
  const key: Record<SortKey, (r: ChannelRow) => number> = {
    risk: (r) => r.lastScore,
    worse: (r) => scoreChange(r) ?? Number.NEGATIVE_INFINITY,
    items: (r) => r.openItems,
    recent: (r) => Date.parse(r.lastScannedAt) || 0,
    name: () => 0,
  };
  const k = key[sort];
  return [...rows].sort((a, b) => k(b) - k(a) || byName(a, b));
}

export function filterByLevel(rows: readonly ChannelRow[], level: LevelFilter): ChannelRow[] {
  return level === "all" ? [...rows] : rows.filter((r) => r.lastLevel === level);
}

export type Worsened = { channelId: string; title: string; from: number; to: number; change: number; levelFrom: Level; levelTo: Level };

/**
 * Channels whose score rose in the last 7 days, biggest rise first. A channel is compared with its newest scan from
 * before the window; with none (all of its scans are this week) the first scan inside it is the starting point, so a
 * channel with one scan never shows up.
 */
export function worsenedThisWeek(rows: readonly ChannelRow[], now: Date): Worsened[] {
  const since = now.getTime() - WEEK_MS;
  const out: Worsened[] = [];
  for (const r of rows) {
    const pts = r.points.filter((p) => Date.parse(p.at) <= now.getTime());
    const latest = pts[pts.length - 1];
    if (!latest || Date.parse(latest.at) < since) continue;
    const before = pts.filter((p) => Date.parse(p.at) < since);
    const start = before.length > 0 ? before[before.length - 1] : pts[0];
    if (start === latest) continue;
    const change = Math.round(latest.score) - Math.round(start.score);
    if (change <= 0) continue;
    out.push({ channelId: r.channelId, title: r.title, from: Math.round(start.score), to: Math.round(latest.score), change, levelFrom: start.level, levelTo: latest.level });
  }
  return out.sort((a, b) => b.change - a.change || a.title.localeCompare(b.title) || a.channelId.localeCompare(b.channelId));
}
