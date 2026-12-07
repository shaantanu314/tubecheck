import { describe, expect, it } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import type { RiskResult, SignalId, VideoRisk } from "./risk";
import { buildHeadline, diffScans, healthLine, type DiffScan } from "./rescan";

const clone = <T,>(x: T): T => structuredClone(x);

function scan(id: string, scannedAt: string, r: RiskResult, ups: DiffScan["uploads"] = uploads): DiffScan {
  return { id, scannedAt, uploads: ups, result: r };
}

/** The fixture channel after the owner fixed the title on vid00000001: it drops from High to Medium, the signal clears. */
function fixedTitles(): RiskResult {
  const r = clone(result);
  r.summary.overallScore = 44;
  r.summary.overallLevel = "medium";
  r.summary.signalBreakdown = r.summary.signalBreakdown.map((s) => ({ ...s, videosFired: 0, averageStrength: 0 }));
  const v = r.videos[0];
  v.score = 48;
  v.level = "medium";
  v.reasons = [];
  v.breakdown = v.breakdown.map((b) => (b.signal === "titleTemplate" ? { ...b, status: "clear" as const, points: 0 } : b));
  return r;
}

const before = scan("a", "2026-11-28T10:00:00Z", result);

describe("diffScans", () => {
  it("reports the health change, videos that moved level and signals that cleared", () => {
    const diff = diffScans(before, scan("b", "2026-12-06T10:00:00Z", fixedTitles()));
    expect(diff.sinceLabel).toBe("28 Nov 2026");
    expect([diff.healthBefore, diff.healthAfter, diff.healthDelta]).toEqual([44, 56, 12]);
    expect(diff.improved).toEqual([
      { videoId: "vid00000001", title: "Top 10 [facts] you didn't know", from: "high", to: "medium", scoreFrom: 72, scoreTo: 48 },
    ]);
    expect(diff.worsened).toEqual([]);
    expect(diff.cleared).toEqual([{ signal: "titleTemplate", label: "Title template", before: 1, after: 0 }]);
    expect(diff.appeared).toEqual([]);
    expect(diff.newUploads).toEqual([]);
    expect(diff.fixedBySignal).toEqual({ titleTemplate: 1 });
    expect(diff.headline).toBe("+12 health since 28 Nov 2026: 1 title moved off a shared template");
  });

  it("lists videos that got riskier and signals that appeared", () => {
    const worse = clone(result);
    worse.summary.overallScore = 70;
    worse.summary.signalBreakdown = [
      ...worse.summary.signalBreakdown,
      { signal: "uploadBurst", label: "Upload burst", weight: 10, videosFired: 2, videosChecked: 3, averageStrength: 0.5 },
    ];
    worse.videos[2].level = "high";
    worse.videos[2].score = 60;
    const prior = clone(result);
    prior.summary.signalBreakdown = [
      ...prior.summary.signalBreakdown,
      { signal: "uploadBurst", label: "Upload burst", weight: 10, videosFired: 0, videosChecked: 3, averageStrength: 0 },
    ];
    const diff = diffScans(scan("a", "2026-11-28T10:00:00Z", prior), scan("b", "2026-12-06T10:00:00Z", worse));
    expect(diff.healthDelta).toBe(-14);
    expect(diff.worsened.map((m) => [m.videoId, m.from, m.to])).toEqual([["vid00000003", "low", "high"]]);
    expect(diff.appeared).toEqual([{ signal: "uploadBurst", label: "Upload burst", before: 0, after: 2 }]);
    expect(diff.cleared).toEqual([]);
    expect(diff.headline).toBe("-14 health since 28 Nov 2026");
  });

  it("finds videos that were not in the earlier scan", () => {
    const more = [...uploads, { ...uploads[0], videoId: "vid00000009", title: "Brand new" }];
    const diff = diffScans(before, scan("b", "2026-12-06T10:00:00Z", result, more));
    expect(diff.newUploads).toEqual([{ videoId: "vid00000009", title: "Brand new" }]);
    expect(diff.healthDelta).toBe(0);
    expect(diff.headline).toBe("No change in health since 28 Nov 2026");
  });

  it("ignores videos that are only in one scan when comparing levels", () => {
    const now = clone(result);
    now.videos = now.videos.slice(1); // vid00000001 left the uploads
    const diff = diffScans(before, scan("b", "2026-12-06T10:00:00Z", now));
    expect(diff.improved).toEqual([]);
    expect(diff.worsened).toEqual([]);
    expect(diff.fixedBySignal).toEqual({});
  });

  it("counts a fixed signal per video and only when the video was checked for it again", () => {
    const video = (id: string, signal: SignalId | null, status: "fired" | "clear" | "no-data"): VideoRisk => {
      const base = clone(result.videos[0]);
      return {
        ...base,
        videoId: id,
        reasons: signal && status === "fired" ? [{ ...base.reasons[0], signal }] : [],
        breakdown: base.breakdown.map((b) => (signal && b.signal === signal ? { ...b, status } : b)),
      };
    };
    const prior = clone(result);
    prior.videos = ["a", "b", "c", "d"].map((i) => video(i, "descriptionBoilerplate", "fired"));
    const now = clone(result);
    now.videos = [video("a", "descriptionBoilerplate", "clear"), video("b", "descriptionBoilerplate", "clear"), video("c", "descriptionBoilerplate", "fired"), video("d", "descriptionBoilerplate", "no-data")];
    const diff = diffScans(scan("a", "2026-11-28T10:00:00Z", prior, []), scan("b", "2026-12-06T10:00:00Z", now, []));
    // a and b were rewritten; c still has it; d wasn't checked this time, so it doesn't count as fixed.
    expect(diff.fixedBySignal).toEqual({ descriptionBoilerplate: 2 });
  });

  it("doesn't call a signal cleared when this scan couldn't check it (captions left out)", () => {
    const prior = clone(result);
    prior.summary.signalBreakdown = [
      ...prior.summary.signalBreakdown,
      { signal: "transcriptDuplicate", label: "Repeated script", weight: 25, videosFired: 2, videosChecked: 3, averageStrength: 0.8 },
    ];
    const now = clone(result);
    now.summary.signalBreakdown = [
      ...now.summary.signalBreakdown,
      { signal: "transcriptDuplicate", label: "Repeated script", weight: 25, videosFired: 0, videosChecked: 0, averageStrength: 0 },
    ];
    const diff = diffScans(scan("a", "2026-11-28T10:00:00Z", prior), scan("b", "2026-12-06T10:00:00Z", now));
    expect(diff.cleared).toEqual([]);
    expect(diff.notCompared).toEqual(["Repeated script"]);
  });

  it("doesn't call a signal 'appeared' when the earlier scan had no data for it", () => {
    const prior = clone(result);
    const now = clone(result);
    now.summary.signalBreakdown = [
      ...now.summary.signalBreakdown,
      { signal: "lowNarration", label: "Low narration", weight: 10, videosFired: 2, videosChecked: 3, averageStrength: 0.5 },
    ];
    expect(diffScans(scan("a", "2026-11-28T10:00:00Z", prior), scan("b", "2026-12-06T10:00:00Z", now)).appeared).toEqual([]);
  });
});

describe("headline text", () => {
  it("formats the sign and the date", () => {
    expect(healthLine(12, "28 Nov 2026")).toBe("+12 health since 28 Nov 2026");
    expect(healthLine(-3, "28 Nov 2026")).toBe("-3 health since 28 Nov 2026");
    expect(healthLine(0, "28 Nov 2026")).toBe("No change in health since 28 Nov 2026");
  });

  it("names the biggest fixes first, at most three, with singular and plural", () => {
    expect(buildHeadline(12, "28 Nov", { descriptionBoilerplate: 6, titleTemplate: 2 })).toBe(
      "+12 health since 28 Nov: 6 descriptions rewritten, 2 titles moved off a shared template",
    );
    expect(buildHeadline(5, "28 Nov", { descriptionBoilerplate: 1 })).toBe("+5 health since 28 Nov: 1 description rewritten");
    expect(buildHeadline(9, "28 Nov", { descriptionBoilerplate: 1, titleTemplate: 4, transcriptDuplicate: 3, lowNarration: 2 })).toBe(
      "+9 health since 28 Nov: 4 titles moved off a shared template, 3 repeated scripts fixed, 2 videos with more narration",
    );
    // An upload burst can clear just because time passed, so it is never credited as a fix.
    expect(buildHeadline(4, "28 Nov", { uploadBurst: 5, lowNarration: 1 })).toBe("+4 health since 28 Nov: 1 video with more narration");
    expect(buildHeadline(4, "28 Nov", { uploadBurst: 5 })).toBe("+4 health since 28 Nov");
  });

  it("leaves out fixes of zero videos", () => {
    expect(buildHeadline(0, "28 Nov", { titleTemplate: 0 })).toBe("No change in health since 28 Nov");
  });
});
