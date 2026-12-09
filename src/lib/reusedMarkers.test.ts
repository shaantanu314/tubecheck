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

const status = (r: RiskResult, i: number) => r.videos.find((v) => v.videoId === upload(i).videoId)!.breakdown.find((b) => b.signal === "reusedMarkers")!;
const reason = (r: RiskResult, i: number) => r.videos.find((v) => v.videoId === upload(i).videoId)!.reasons.find((x) => x.signal === "reusedMarkers");
const strength = (r: RiskResult, i: number) => reason(r, i)?.strength ?? 0;

const tutorial = { title: "How to set up a Next.js project", description: "In this tutorial I show the steps I use at work. Chapters below." };

describe("reusedMarkers signal", () => {
  it("fires on a compilation title and quotes the matched phrase", () => {
    const r = scoreChannel({ uploads: [upload(0, { title: "Funniest Moments COMPILATION #4" }), upload(1, tutorial), upload(2, tutorial)] });
    expect(status(r, 0).status).toBe("fired");
    const hit = reason(r, 0)!;
    expect(hit.evidence).toMatchObject({ signal: "reusedMarkers", markedVideos: 1, total: 3 });
    expect(hit.message).toContain("“COMPILATION”");
    expect(hit.message).toContain("1 of your 3 videos");
    expect(hit.message).toMatch(/not a judgment of the video/);
  });

  it("matches each compilation word, case-insensitively, as whole words", () => {
    for (const title of ["Best Moments of the week", "TOP 10 CLIPS ever", "Full episode 12", "Stream highlights", "Season highlights"]) {
      const r = scoreChannel({ uploads: [upload(0, { title }), upload(1, tutorial)] });
      expect(status(r, 0).status, title).toBe("fired");
    }
    // "compilations" of code is not a word match for "compilation"; neither is a word that merely contains one.
    const r = scoreChannel({ uploads: [upload(0, { title: "Understanding incompilation errors" }), upload(1, tutorial)] });
    expect(status(r, 0).status).toBe("clear");
  });

  it("fires on a fair-use disclaimer in the description", () => {
    const r = scoreChannel({
      uploads: [upload(0, { description: "Copyright Disclaimer under Section 107: allowing for fair use." }), upload(1, tutorial)],
    });
    expect(status(r, 0).status).toBe("fired");
    const e = reason(r, 0)!.evidence;
    expect(e.signal === "reusedMarkers" && e.markers.map((m) => m.phrase.toLowerCase()).sort()).toEqual(["copyright disclaimer", "fair use"]);
  });

  it("detects credit lines and a source link to another YouTube channel", () => {
    const text = "Credit to the original creator. All rights belong to them. No copyright infringement intended.\nSource: https://www.youtube.com/@someone";
    const r = scoreChannel({ uploads: [upload(0, { description: text }), upload(1, tutorial)] });
    const e = reason(r, 0)!.evidence;
    expect(e.signal).toBe("reusedMarkers");
    if (e.signal !== "reusedMarkers") return;
    expect(e.markers.map((m) => m.kind)).toEqual(["credit", "credit", "credit", "credit"]);
    expect(e.markers.map((m) => m.phrase.toLowerCase())).toEqual(
      expect.arrayContaining(["credit to", "all rights belong to", "no copyright infringement intended"]),
    );
    expect(e.markers.some((m) => m.phrase.startsWith("Source: https://www.youtube.com/@someone"))).toBe(true);
  });

  it("detects a music collection only with a track list or two music words in the title", () => {
    const tracks = "Tracklist:\n0:00 Daft Punk - One More Time\n3:20 Justice - D.A.N.C.E.\n6:40 Air - Sexy Boy\nEnjoy these songs.";
    const withTracks = scoreChannel({ uploads: [upload(0, { title: "Chill mix", description: tracks }), upload(1, tutorial)] });
    expect(status(withTracks, 0).status).toBe("fired");
    const e = reason(withTracks, 0)!.evidence;
    expect(e.signal === "reusedMarkers" && e.markers.map((m) => m.phrase.toLowerCase()).sort()).toEqual(["mix", "songs"]);

    const twoWords = scoreChannel({ uploads: [upload(0, { title: "Lofi playlist, 1 hour" }), upload(1, tutorial)] });
    expect(status(twoWords, 0).status).toBe("fired");

    // One music word alone, a tutorial "in 2 hours", or a few dash lines without a music word do not fire.
    for (const over of [
      { title: "Make your own mix of paint colours" },
      { title: "Learn Python in 2 hours" },
      { title: "Weekly update", description: "Links:\nMy site - example.com\nMy shop - example.com/shop\nMy chat - example.com/chat" },
    ]) {
      expect(status(scoreChannel({ uploads: [upload(0, over), upload(1, tutorial)] }), 0).status).toBe("clear");
    }
  });

  it("grows with the number of distinct markers", () => {
    const one = scoreChannel({ uploads: [upload(0, { title: "Funny compilation" }), upload(1, tutorial)] });
    const two = scoreChannel({ uploads: [upload(0, { title: "Funny compilation", description: "Credit to the owners." }), upload(1, tutorial)] });
    const three = scoreChannel({
      uploads: [upload(0, { title: "Funny compilation, best moments", description: "Credit to the owners." }), upload(1, tutorial)],
    });
    expect(strength(one, 0)).toBeCloseTo(1 / RISK_CONFIG.reusedMarkers.fullAt);
    expect(strength(two, 0)).toBeGreaterThan(strength(one, 0));
    expect(strength(three, 0)).toBe(1);
    // The same phrase twice is still one marker.
    const repeated = scoreChannel({ uploads: [upload(0, { title: "compilation", description: "Compilation. compilation!" }), upload(1, tutorial)] });
    expect(strength(repeated, 0)).toBeCloseTo(1 / RISK_CONFIG.reusedMarkers.fullAt);
  });

  it("weights a reaction with one source link below a pure compilation", () => {
    const reaction = upload(0, { title: "My reaction to the finale", description: "Source: https://youtu.be/abc123XYZ" });
    const pure = upload(1, { title: "Full episode compilation", description: "Credit to the studio. No copyright infringement intended." });
    const r = scoreChannel({ uploads: [reaction, pure, upload(2, tutorial)] });
    expect(status(r, 0).status).toBe("fired");
    expect(reason(r, 0)!.evidence).toMatchObject({ commentary: true });
    expect(reason(r, 0)!.message).toMatch(/counts for less/);
    expect(strength(r, 0)).toBeLessThan(strength(r, 1));
    expect(strength(r, 0)).toBeCloseTo((1 / RISK_CONFIG.reusedMarkers.fullAt) * RISK_CONFIG.reusedMarkers.commentaryFactor);
  });

  it("leaves a normal tutorial clear, and clear videos get no reason", () => {
    const r = scoreChannel({ uploads: [upload(0, tutorial), upload(1, tutorial), upload(2, tutorial)] });
    for (const i of [0, 1, 2]) {
      expect(status(r, i).status).toBe("clear");
      expect(reason(r, i)).toBeUndefined();
    }
    expect(r.summary.avoid.map((a) => a.signal)).not.toContain("reusedMarkers");
  });

  it("always has data to check, even for a single video, and never crashes on empty text or non-English text", () => {
    const r = scoreChannel({ uploads: [upload(0, { title: "", description: "" }), upload(1, { title: "Лучшие моменты — подборка", description: "日本語の説明 😀" })] });
    expect(r.videos.every((v) => v.breakdown.find((b) => b.signal === "reusedMarkers")!.status === "clear")).toBe(true);
    expect(scoreChannel({ uploads: [upload(0, { title: "Compilation" })] }).videos[0].breakdown.find((b) => b.signal === "reusedMarkers")!.status).toBe("fired");
  });

  it("adds a channel finding with the share of videos and the most common phrase", () => {
    const uploads = [
      upload(0, { title: "Best moments 1" }),
      upload(1, { title: "Best moments 2" }),
      upload(2, { title: "Funny compilation" }),
      upload(3, tutorial),
    ];
    const r = scoreChannel({ uploads });
    const f = r.summary.findings.find((x) => x.signal === "reusedMarkers")!;
    expect(f.videosAffected).toBe(3);
    expect(f.headline).toContain("3 of your 4 videos (75%)");
    expect(f.headline).toMatch(/most common is “Best moments/);
    expect(r.summary.avoid.find((a) => a.signal === "reusedMarkers")!.text).toBe(avoidText("reusedMarkers"));
  });

  it("fix names the allowed path and says a disclaimer does not make reused content allowed", () => {
    const r = scoreChannel({ uploads: [upload(0, { title: "Compilation", description: "No copyright infringement intended" }), upload(1, tutorial)] });
    const e = reason(r, 0)!.evidence;
    const fix = fixFor(e);
    expect(fix).toMatch(/commentary or critique/);
    expect(fix).toMatch(/you on screen/);
    expect(fix).toMatch(/original narration|your own narration/);
    expect(fix).toMatch(/does not make reused content allowed/);
    expect(avoidText("reusedMarkers")).toMatch(/does not make reused content allowed/);
    expect(evidenceLines(e).join("\n")).toContain("Found “Compilation”");
    expect(messageFor(e)).toContain("No copyright infringement intended");
  });

  it("maps to the Reused content bucket", () => {
    const bucket = POLICY_BUCKETS.find((b) => b.signals.includes("reusedMarkers"))!;
    expect(bucket.id).toBe("reused");
    const r = scoreChannel({ uploads: [upload(0, { title: "Compilation" }), upload(1, tutorial)] });
    const row = bucketSummary(r, POLICY_BUCKETS).find((b) => b.id === "reused")!;
    expect(row.status).toBe("risk");
    expect(row.drivingVideoIds).toContain(upload(0).videoId);
  });
});
