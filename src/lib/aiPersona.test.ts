import { describe, expect, it } from "vitest";
import { bucketSummary } from "./bucketSummary";
import { POLICY_BUCKETS } from "./policy";
import { evidenceLines, fixFor, messageFor } from "./evidence";
import { avoidText, RISK_CONFIG, scoreChannel, type RiskResult } from "./risk";
import type { Upload } from "./youtube";

const DAY = 24 * 60 * 60 * 1000;
const BASE = Date.parse("2026-06-01T12:00:00Z");

function upload(i: number, over: Partial<Upload> = {}): Upload {
  return {
    videoId: `vid${String(i).padStart(8, "0")}`,
    title: `Title ${i}`,
    description: `Unique description ${i}`,
    publishedAt: new Date(BASE - i * 9 * DAY).toISOString(),
    durationSec: 300 + i * 37,
    viewCount: 1000,
    thumbnailUrl: "",
    isShort: false,
    ...over,
  };
}

const status = (r: RiskResult, i: number) => r.videos.find((v) => v.videoId === upload(i).videoId)!.breakdown.find((b) => b.signal === "aiPersonaSensitive")!;
const reason = (r: RiskResult, i: number) => r.videos.find((v) => v.videoId === upload(i).videoId)!.reasons.find((x) => x.signal === "aiPersonaSensitive");

const finance = { title: "Stocks to buy in 2027", description: "My picks for your portfolio." };
const gaming = { title: "Speedrunning the first dungeon", description: "Practice run, no commentary." };

describe("aiPersonaSensitive signal", () => {
  it("fires when a finance video has an AI host (checkbox)", () => {
    const r = scoreChannel({ uploads: [upload(0, finance), upload(1, gaming), upload(2, gaming)], aiHost: true });
    expect(status(r, 0).status).toBe("fired");
    const hit = reason(r, 0)!;
    expect(hit.evidence).toMatchObject({ signal: "aiPersonaSensitive", aiHost: "checkbox", sensitiveVideos: 1, total: 3 });
    expect(hit.message).toContain("finance");
    expect(hit.fix).toMatch(/real, named person/);
    expect(hit.fix).toMatch(/cite your sources on screen and in the description/);
  });

  it("fires from a description marker with no checkbox, and names the marker", () => {
    const r = scoreChannel({
      uploads: [upload(0, { ...finance, description: "Narrated by AI. Not financial advice." }), upload(1, gaming)],
    });
    expect(status(r, 0).status).toBe("fired");
    expect(reason(r, 0)!.evidence).toMatchObject({ aiHost: "description", marker: "narrated by AI" });
    // The other video has no marker and the creator didn't say: nothing to check.
    expect(status(r, 1).status).toBe("no-data");
  });

  it("is clear for finance when the creator says there is no AI host", () => {
    const r = scoreChannel({ uploads: [upload(0, finance), upload(1, gaming)], aiHost: false });
    expect(status(r, 0).status).toBe("clear");
    expect(reason(r, 0)).toBeUndefined();
  });

  it("is clear for an AI voice on a gaming video", () => {
    const r = scoreChannel({ uploads: [upload(0, { ...gaming, description: "Commentary by an AI voice." }), upload(1, gaming)], aiHost: true });
    expect(status(r, 0).status).toBe("clear");
    expect(status(r, 1).status).toBe("clear");
  });

  it("reports no-data, not clear, with no checkbox and no markers, and says what to do", () => {
    const r = scoreChannel({ uploads: [upload(0, finance), upload(1, gaming)] });
    for (const i of [0, 1]) {
      expect(status(r, i).status).toBe("no-data");
      expect(status(r, i).points).toBe(0);
      expect(status(r, i).maxPoints).toBe(0);
    }
    expect(status(r, 0).unlockedBy).toMatch(/AI voice, avatar or host/);
  });

  it("matches whole words only: taxi is not tax", () => {
    const r = scoreChannel({
      uploads: [upload(0, { title: "Riding a taxi through Lisbon", description: "A new taxicab driver's day." }), upload(1, gaming)],
      aiHost: true,
    });
    expect(status(r, 0).status).toBe("clear");
    const real = scoreChannel({ uploads: [upload(0, { title: "How to file your tax return", description: "" }), upload(1, gaming)], aiHost: true });
    expect(status(real, 0).status).toBe("fired");
  });

  it("matches case-insensitively, finds each topic, and accepts AI generated / AI-generated alike", () => {
    const cases: [string, string][] = [
      ["Do these SYMPTOMS mean diabetes?", "health"],
      ["Know YOUR RIGHTS when a lawyer calls", "legal"],
      ["Who will win the election?", "politics"],
      ["Best investing strategy", "finance"],
    ];
    for (const [title, topic] of cases) {
      const r = scoreChannel({ uploads: [upload(0, { title, description: "" }), upload(1, gaming)], aiHost: true });
      const ev = reason(r, 0)?.evidence;
      expect(ev && ev.signal === "aiPersonaSensitive" && ev.topics.map((t) => t.topic)).toContain(topic);
    }
    for (const d of ["All visuals are AI generated.", "all visuals are ai-generated."]) {
      const r = scoreChannel({ uploads: [upload(0, { ...finance, description: d }), upload(1, gaming)] });
      expect(status(r, 0).status).toBe("fired");
    }
  });

  it("scales strength with the share of the channel's videos on sensitive topics", () => {
    const few = scoreChannel({ uploads: [upload(0, finance), ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => upload(i, gaming))], aiHost: true });
    const many = scoreChannel({ uploads: [...[0, 1, 2, 3, 4].map((i) => upload(i, finance)), ...[5, 6, 7, 8, 9].map((i) => upload(i, gaming))], aiHost: true });
    expect(reason(few, 0)!.strength).toBe(RISK_CONFIG.aiPersona.minStrength);
    expect(reason(many, 0)!.strength).toBe(1);
    expect(status(many, 0).points).toBeGreaterThan(status(few, 0).points);
  });

  it("adds nothing to a channel's score when it has no data", () => {
    const r = scoreChannel({ uploads: [upload(0, finance), upload(1, gaming), upload(2, gaming)] });
    for (const v of r.videos) {
      const b = v.breakdown.find((x) => x.signal === "aiPersonaSensitive")!;
      expect(b).toMatchObject({ status: "no-data", points: 0, maxPoints: 0 });
      expect(v.breakdown.reduce((a, x) => a + x.maxPoints, 0)).toBe(100);
    }
  });

  it("is a channel finding, a plan step and an avoid rule when it fires", () => {
    const r = scoreChannel({ uploads: [upload(0, finance), upload(1, finance), upload(2, gaming)], aiHost: true });
    expect(r.summary.findings.some((f) => f.signal === "aiPersonaSensitive" && /AI voice or host/.test(f.headline))).toBe(true);
    expect(r.summary.plan.some((p) => p.signal === "aiPersonaSensitive")).toBe(true);
    expect(r.summary.avoid.find((a) => a.signal === "aiPersonaSensitive")?.text).toBe(avoidText("aiPersonaSensitive"));
    expect(avoidText("aiPersonaSensitive")).toMatch(/real, named person/);
  });

  it("writes evidence lines and fix text for the export and AI analysis", () => {
    const r = scoreChannel({ uploads: [upload(0, finance), upload(1, gaming)], aiHost: true });
    const ev = reason(r, 0)!.evidence;
    expect(evidenceLines(ev).join("\n")).toMatch(/Sensitive topic: finance \(matched “stocks to buy”\)/);
    expect(messageFor(ev)).toContain("1 of your 2 videos");
    expect(fixFor(ev)).toMatch(/real, named person/);
  });

  it("feeds the AI-personas bucket: Not checked without AI-host info, then Risk found or Looks OK", () => {
    const row = (r: RiskResult) => bucketSummary(r, POLICY_BUCKETS).find((b) => b.id === "ai-persona")!;
    const uploads = [upload(0, finance), upload(1, gaming)];
    const none = row(scoreChannel({ uploads }));
    expect(none).toMatchObject({ status: "not-checked", score: null });
    expect(none.unlockedBy).toMatch(/AI voice, avatar or host/);
    expect(row(scoreChannel({ uploads, aiHost: true }))).toMatchObject({ status: "risk", drivingVideoIds: [upload(0).videoId] });
    expect(row(scoreChannel({ uploads: [upload(0, gaming), upload(1, gaming)], aiHost: true })).status).toBe("ok");
  });
});
