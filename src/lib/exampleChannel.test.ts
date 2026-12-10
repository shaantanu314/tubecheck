import { describe, expect, it } from "vitest";
import { RISK_CONFIG } from "./risk";
import { hammingDistance, isThumbHash } from "./thumbHash";
import { EXAMPLE_CAPTIONS, EXAMPLE_CHANNEL_ID, EXAMPLE_CHANNEL_TITLE, EXAMPLE_UPLOADS, exampleResult } from "./exampleChannel";

describe("example channel fixture", () => {
  const result = exampleResult();

  it("runs through the real scoring without errors and is deterministic", () => {
    expect(EXAMPLE_UPLOADS).toHaveLength(40);
    expect(result.videos).toHaveLength(40);
    expect(exampleResult()).toEqual(result);
    expect(result.summary.overallScore).toBeGreaterThanOrEqual(0);
  });

  it("produces at least one high, one medium and one low video", () => {
    const levels = new Set(result.videos.map((v) => v.level));
    expect(levels).toEqual(new Set(["high", "medium", "low"]));
  });

  it("makes several signals fire, leaves some clear and has one with no data", () => {
    const by = Object.fromEntries(result.summary.signalBreakdown.map((s) => [s.signal, s]));
    const fired = Object.values(by).filter((s) => s.videosFired > 0);
    const clear = Object.values(by).filter((s) => s.videosFired === 0 && s.videosChecked > 0);
    const noData = Object.values(by).filter((s) => s.videosChecked === 0);
    expect(fired.length).toBeGreaterThanOrEqual(5);
    expect(by.reusedMarkers.videosFired).toBeGreaterThan(0); // the credit/disclaimer line on the templated videos
    expect(clear.length).toBeGreaterThanOrEqual(1);
    expect(noData.map((s) => s.signal)).toEqual(["aiPersonaSensitive"]);
    // Invented thumbnail hashes (no images): most look alike, a few do not.
    expect(by.thumbnailTemplate.videosChecked).toBe(40);
    expect(by.thumbnailTemplate.videosFired).toBeGreaterThan(0);
    // The caption signals have data because the fixture carries sample caption metrics.
    expect(EXAMPLE_CAPTIONS).toHaveLength(40);
    expect(by.transcriptDuplicate.videosChecked).toBe(40);
    expect(by.transcriptDuplicate.videosFired).toBeGreaterThan(0);
    expect(by.lowNarration.videosChecked).toBe(40);
  });

  it("is clearly fictional: an obviously fake channel id, invented video ids, no thumbnails, no real addresses", () => {
    expect(EXAMPLE_CHANNEL_ID).toBe("UCEXAMPLE_FICTIONAL_0000");
    expect(EXAMPLE_CHANNEL_TITLE).toMatch(/example/i);
    const text = JSON.stringify({ EXAMPLE_UPLOADS, EXAMPLE_CAPTIONS });
    // No real-world channel id (UC + 22 characters) appears anywhere in the data.
    expect(text.match(/UC[A-Za-z0-9_-]{22}/g) ?? []).toEqual([]);
    for (const u of EXAMPLE_UPLOADS) {
      expect(u.videoId).toMatch(/^exmpl_\d{5}$/);
      expect(u.thumbnailUrl).toBe("");
      expect(u.description).not.toMatch(/https?:\/\//);
    }
    expect(new Set(EXAMPLE_UPLOADS.map((u) => u.videoId)).size).toBe(40);
  });

  it("has valid invented thumbnail hashes and no thumbnail images", () => {
    expect(EXAMPLE_UPLOADS.every((u) => isThumbHash(u.thumbHash ?? ""))).toBe(true);
    expect(EXAMPLE_UPLOADS.every((u) => u.thumbnailUrl === "")).toBe(true);
    const hashes = EXAMPLE_UPLOADS.map((u) => u.thumbHash as string);
    expect(new Set(hashes).size).toBeGreaterThan(20);
    // Some thumbnails look like no other, so the report shows both a matched and an unmatched case.
    const lonely = hashes.filter((h) => hashes.every((o) => o === h || hammingDistance(o, h) > RISK_CONFIG.thumbnail.maxDistance));
    expect(lonely.length).toBeGreaterThan(0);
    expect(result.summary.signalBreakdown.find((x) => x.signal === "thumbnailTemplate")!.videosFired).toBeLessThan(40);
  });
});
