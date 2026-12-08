import { describe, expect, it } from "vitest";
import { bucketHref, bucketSummary, MAX_DRIVING_VIDEOS } from "./bucketSummary";
import { POLICY_BUCKETS, type PolicyBucket } from "./policy";
import type { RiskResult, SignalBreakdown, SignalId, VideoRisk } from "./risk";

const IDS: SignalId[] = ["titleTemplate", "descriptionBoilerplate", "durationUniformity", "transcriptDuplicate", "lowNarration", "uploadBurst"];
const CAPTION: SignalId[] = ["transcriptDuplicate", "lowNarration"];

type Spec = Partial<Record<SignalId, { status: SignalBreakdown["status"]; points?: number }>>;

/** Signals not listed are "clear" with 0 points, except the caption signals which default to "no-data". */
function video(videoId: string, spec: Spec, opts: { reviewer?: boolean; score?: number } = {}): VideoRisk {
  const breakdown: SignalBreakdown[] = IDS.map((signal) => {
    const s = spec[signal] ?? { status: CAPTION.includes(signal) ? "no-data" : "clear" };
    return {
      signal,
      label: signal,
      status: s.status,
      points: s.points ?? 0,
      maxPoints: s.status === "no-data" ? 0 : 20,
      ...(s.status === "no-data" ? { unlockedBy: "Add caption files for this video." } : {}),
    };
  });
  const score = opts.score ?? breakdown.reduce((n, b) => n + b.points, 0);
  return {
    videoId,
    score,
    level: "low",
    reasons: [],
    breakdown,
    plan: { fixFirst: [], scoreAfter: score, levelAfter: "low" },
    inReviewerSet: opts.reviewer ?? true,
    reviewerReasons: [],
  };
}

const resultOf = (videos: VideoRisk[]): RiskResult => ({ videos, summary: {} as RiskResult["summary"] });
const byId = (r: ReturnType<typeof bucketSummary>, id: PolicyBucket["id"]) => r.find((b) => b.id === id)!;

describe("bucketSummary", () => {
  it("has one row per policy bucket, with a link to it on /policy", () => {
    const rows = bucketSummary(resultOf([video("a", {})]), POLICY_BUCKETS);
    expect(rows.map((r) => r.id)).toEqual(POLICY_BUCKETS.map((b) => b.id));
    expect(byId(rows, "reused").href).toBe("/policy#reused-h");
    expect(bucketHref("ai-persona")).toBe("/policy#ai-persona-h");
  });

  it("marks a bucket Looks OK with score 0 when all its signals are clear", () => {
    const rows = bucketSummary(resultOf([video("a", {}), video("b", {})]), POLICY_BUCKETS);
    expect(byId(rows, "generic-repetitive")).toMatchObject({ status: "ok", score: 0, drivingVideoIds: [] });
  });

  it("marks a bucket Risk found with its score and the videos driving it", () => {
    const videos = [
      video("a", { titleTemplate: { status: "fired", points: 30 } }),
      video("b", { titleTemplate: { status: "fired", points: 10 }, uploadBurst: { status: "fired", points: 5 } }),
      video("c", {}),
    ];
    const rows = bucketSummary(resultOf(videos), POLICY_BUCKETS);
    const g = byId(rows, "generic-repetitive");
    expect(g.status).toBe("risk");
    expect(g.score).toBe(15); // (30 + 15 + 0) / 3
    expect(g.drivingVideoIds).toEqual(["a", "b"]);
  });

  it("names at most three driving videos, biggest first", () => {
    const videos = ["a", "b", "c", "d", "e"].map((id, i) => video(id, { titleTemplate: { status: "fired", points: 10 + i } }));
    const g = byId(bucketSummary(resultOf(videos), POLICY_BUCKETS), "generic-repetitive");
    expect(g.drivingVideoIds).toEqual(["e", "d", "c"]);
    expect(g.drivingVideoIds).toHaveLength(MAX_DRIVING_VIDEOS);
  });

  it("scores over the reviewer-facing videos only", () => {
    const videos = [
      video("a", { titleTemplate: { status: "fired", points: 40 } }, { reviewer: true }),
      video("b", { titleTemplate: { status: "fired", points: 10 } }, { reviewer: false }),
    ];
    const g = byId(bucketSummary(resultOf(videos), POLICY_BUCKETS), "generic-repetitive");
    expect(g.score).toBe(40);
    expect(g.drivingVideoIds).toEqual(["a", "b"]);
  });

  it("falls back to all videos when no reviewer-facing video has data for the bucket", () => {
    const videos = [
      video("a", { transcriptDuplicate: { status: "no-data" }, lowNarration: { status: "no-data" } }, { reviewer: true }),
      video("b", { transcriptDuplicate: { status: "fired", points: 20 }, lowNarration: { status: "clear" } }, { reviewer: false }),
    ];
    const r = byId(bucketSummary(resultOf(videos), POLICY_BUCKETS), "reused");
    expect(r).toMatchObject({ status: "risk", score: 20, drivingVideoIds: ["b"] });
  });

  it("reports Not checked with no score for a bucket with no related signals", () => {
    const rows = bucketSummary(resultOf([video("a", { titleTemplate: { status: "fired", points: 50 } })]), POLICY_BUCKETS);
    const off = byId(rows, "off-putting");
    expect(off).toMatchObject({ status: "not-checked", score: null, drivingVideoIds: [] });
    expect(off.checkYourself.length).toBeGreaterThan(0);
    expect(off.unlockedBy).toBeUndefined();
  });

  it("reports Not checked, and what unlocks it, when there is no caption data", () => {
    const rows = bucketSummary(resultOf([video("a", {}), video("b", {})]), POLICY_BUCKETS);
    expect(byId(rows, "reused")).toMatchObject({ status: "not-checked", score: null, unlockedBy: "Add caption files for this video." });
  });

  it("reports Not checked for every bucket when there are no videos", () => {
    const rows = bucketSummary(resultOf([]), POLICY_BUCKETS);
    expect(rows.every((r) => r.status === "not-checked" && r.score === null)).toBe(true);
  });

  it("uses a bucket's new signals as soon as policy.ts maps them", () => {
    const policy: PolicyBucket[] = POLICY_BUCKETS.map((b) => (b.id === "off-putting" ? { ...b, signals: ["uploadBurst"] } : b));
    const rows = bucketSummary(resultOf([video("a", { uploadBurst: { status: "fired", points: 8 } })]), policy);
    expect(byId(rows, "off-putting")).toMatchObject({ status: "risk", score: 8, drivingVideoIds: ["a"] });
  });
});
