import { describe, expect, it } from "vitest";
import { filterByLevel, scoreChange, sortChannels, worsenedThisWeek } from "./agency";
import type { Level } from "./risk";
import type { ChannelRow } from "./scanTypes";

const NOW = new Date("2026-12-15T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const levelOf = (s: number): Level => (s >= 55 ? "high" : s >= 30 ? "medium" : "low");

/** A channel from `[daysAgo, score]` pairs, oldest first. */
function row(id: string, scans: [number, number][], over: Partial<ChannelRow> = {}): ChannelRow {
  const points = scans.map(([d, score]) => ({ at: daysAgo(d), score, level: levelOf(score) }));
  const last = points[points.length - 1];
  return {
    channelId: id,
    title: `Channel ${id}`,
    lastScore: last.score,
    lastLevel: last.level,
    lastScannedAt: last.at,
    scanCount: points.length,
    history: points.map((p) => p.score),
    points,
    openItems: 0,
    ...over,
  };
}

describe("scoreChange", () => {
  it("is null for a channel with one scan", () => {
    expect(scoreChange(row("a", [[1, 40]]))).toBeNull();
  });
  it("is the newest score minus the one before it", () => {
    expect(scoreChange(row("a", [[20, 30], [10, 50], [1, 44]]))).toBe(-6);
    expect(scoreChange(row("a", [[10, 50], [1, 50]]))).toBe(0);
  });
});

describe("sortChannels and filterByLevel", () => {
  const rows = [
    row("b", [[9, 20], [2, 70]], { openItems: 1 }),
    row("a", [[9, 70], [1, 70]], { openItems: 4 }),
    row("c", [[3, 30]], { openItems: 4 }),
  ];
  it("sorts by risk, and breaks ties by title", () => {
    expect(sortChannels(rows, "risk").map((r) => r.channelId)).toEqual(["a", "b", "c"]);
  });
  it("sorts by biggest rise, with a first-scan channel last", () => {
    expect(sortChannels(rows, "worse").map((r) => r.channelId)).toEqual(["b", "a", "c"]);
  });
  it("sorts by open items with ties by title, by last scan and by name", () => {
    expect(sortChannels(rows, "items").map((r) => r.channelId)).toEqual(["a", "c", "b"]);
    expect(sortChannels(rows, "recent").map((r) => r.channelId)).toEqual(["a", "b", "c"]);
    expect(sortChannels(rows, "name").map((r) => r.channelId)).toEqual(["a", "b", "c"]);
  });
  it("does not change the rows it is given", () => {
    const before = rows.map((r) => r.channelId);
    sortChannels(rows, "name");
    expect(rows.map((r) => r.channelId)).toEqual(before);
  });
  it("filters by the latest level", () => {
    expect(filterByLevel(rows, "high").map((r) => r.channelId)).toEqual(["b", "a"]);
    expect(filterByLevel(rows, "medium").map((r) => r.channelId)).toEqual(["c"]);
    expect(filterByLevel(rows, "low")).toEqual([]);
    expect(filterByLevel(rows, "all")).toHaveLength(3);
  });
});

describe("worsenedThisWeek", () => {
  it("lists channels whose score rose against their last scan before the week, biggest rise first", () => {
    const out = worsenedThisWeek(
      [row("a", [[20, 30], [2, 40]]), row("b", [[20, 30], [5, 35], [1, 60]]), row("c", [[20, 60], [1, 40]])],
      NOW,
    );
    expect(out.map((w) => [w.channelId, w.from, w.to, w.change])).toEqual([
      ["b", 30, 60, 30],
      ["a", 30, 40, 10],
    ]);
    expect(out[0]).toMatchObject({ levelFrom: "medium", levelTo: "high" });
  });
  it("ignores a channel with one scan and one whose scans are all older than a week", () => {
    expect(worsenedThisWeek([row("a", [[1, 80]]), row("b", [[30, 20], [10, 90]])], NOW)).toEqual([]);
  });
  it("uses the first scan of the week as the start when there is none before it", () => {
    const out = worsenedThisWeek([row("a", [[6, 20], [1, 28]])], NOW);
    expect(out).toMatchObject([{ channelId: "a", from: 20, to: 28, change: 8 }]);
  });
  it("leaves out unchanged and improved channels, and breaks ties by title", () => {
    const out = worsenedThisWeek(
      [row("z", [[10, 20], [1, 30]]), row("y", [[10, 20], [1, 30]]), row("x", [[10, 30], [1, 30]]), row("w", [[10, 60], [1, 30]])],
      NOW,
    );
    expect(out.map((w) => w.channelId)).toEqual(["y", "z"]);
  });
  it("is empty without channels (for example after the only worsened channel was deleted)", () => {
    expect(worsenedThisWeek([], NOW)).toEqual([]);
  });
});
