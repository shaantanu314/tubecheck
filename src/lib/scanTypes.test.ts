import { describe, expect, it } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import { scoreChannel } from "./risk";
import { buildSaveScanInput, channelIdSchema, readSavedResult, SCAN_LIMITS, saveScanSchema, scanIdSchema } from "./scanTypes";

const input = () => buildSaveScanInput({ channelId: "UCabc_123-x", channelTitle: " My Channel ", uploads, result });

describe("buildSaveScanInput / saveScanSchema", () => {
  it("builds a body the schema accepts, trimming the title", () => {
    const body = input();
    expect(body.channelTitle).toBe("My Channel");
    expect(saveScanSchema.safeParse(body).success).toBe(true);
    expect(body.uploads).toHaveLength(3);
  });

  it("accepts a result from the real scorer, with caption metrics, and keeps extra fields such as evidence", () => {
    const real = scoreChannel({
      uploads,
      captions: [{ videoId: "vid00000001", wordsPerMinute: 20, transcriptNeighbour: 0.9 }],
    });
    // Pretend a newer scorer added evidence to a reason: it must pass through the schema untouched.
    const withEvidence = structuredClone(real);
    const v = withEvidence.videos.find((x) => x.reasons.length > 0);
    if (v) (v.reasons[0] as Record<string, unknown>).evidence = { signal: v.reasons[0].signal, count: 3 };
    const parsed = saveScanSchema.parse(buildSaveScanInput({ channelId: "UCx", channelTitle: "C", uploads, result: withEvidence }));
    if (v) expect((parsed.result.videos.find((x) => x.videoId === v.videoId)!.reasons[0] as Record<string, unknown>).evidence).toEqual({ signal: v.reasons[0].signal, count: 3 });
  });

  it("stores only the fields it names: unknown top-level fields and upload extras are dropped, so a stray caption field can't ride along", () => {
    const real = scoreChannel({ uploads, captions: [{ videoId: "vid00000001", wordsPerMinute: 12, transcriptNeighbour: 0.2 }] });
    const dirty = { ...uploads[0], transcript: "secret caption words" } as unknown as (typeof uploads)[number];
    const body = buildSaveScanInput({ channelId: "UCx", channelTitle: "C", uploads: [dirty], result: real });
    expect(JSON.stringify(body)).not.toContain("secret caption");
    expect(Object.keys(body).sort()).toEqual(["channelId", "channelTitle", "result", "uploads"]);
  });

  it("trims descriptions and drops non-https thumbnails", () => {
    const long = { ...uploads[0], description: "x".repeat(5000), thumbnailUrl: "http://insecure.example/a.jpg" };
    const body = buildSaveScanInput({ channelId: "UCx", channelTitle: "C", uploads: [long], result });
    expect(body.uploads[0].description).toHaveLength(SCAN_LIMITS.descriptionChars);
    expect(body.uploads[0].thumbnailUrl).toBe("");
    expect(saveScanSchema.safeParse(body).success).toBe(true);
  });

  it("checks the channel plan steps that action items are built from", () => {
    const ok = input();
    const step = ok.result.summary.plan[0];
    const withStep = (patch: Record<string, unknown>) => ({ ...ok, result: { ...ok.result, summary: { ...ok.result.summary, plan: [{ ...step, ...patch }] } } });
    expect(saveScanSchema.safeParse(withStep({})).success).toBe(true);
    expect(saveScanSchema.safeParse(withStep({ headline: "x".repeat(301) })).success).toBe(false);
    expect(saveScanSchema.safeParse(withStep({ action: 5 })).success).toBe(false);
    expect(saveScanSchema.safeParse(withStep({ videosAffected: -1 })).success).toBe(false);
    expect(saveScanSchema.safeParse(withStep({ videosAffected: 1.5 })).success).toBe(false);
    expect(saveScanSchema.safeParse(withStep({ startWith: Array(11).fill("v") })).success).toBe(false);
    expect(saveScanSchema.safeParse(withStep({ startWith: [{ $ne: 1 }] })).success).toBe(false);
    expect(saveScanSchema.safeParse(withStep({ scoreAfter: 101 })).success).toBe(false);
    expect(saveScanSchema.safeParse(withStep({ levelAfter: "extreme" })).success).toBe(false);
  });

  it("accepts the newest 200 plus a few older most viewed videos, and keeps the older flag", () => {
    const ok = input();
    const many = Array.from({ length: 205 }, (_, i) => ({ ...ok.uploads[0], older: i >= 200 ? true : undefined }));
    const parsed = saveScanSchema.safeParse({ ...ok, uploads: many });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.uploads.filter((u) => u.older)).toHaveLength(5);
  });

  it("keeps a valid thumbnail hash on saved uploads and rejects a malformed one", () => {
    const ok = input();
    const good = saveScanSchema.safeParse({ ...ok, uploads: [{ ...ok.uploads[0], thumbHash: "0123456789abcdef" }] });
    expect(good.success).toBe(true);
    if (good.success) expect(good.data.uploads[0].thumbHash).toBe("0123456789abcdef");
    expect(saveScanSchema.safeParse({ ...ok, uploads: [{ ...ok.uploads[0], thumbHash: "nope" }] }).success).toBe(false);
  });

  it("rejects bad ids, empty or oversized lists and malformed results", () => {
    const ok = input();
    expect(saveScanSchema.safeParse({ ...ok, channelId: "../etc" }).success).toBe(false);
    expect(saveScanSchema.safeParse({ ...ok, channelId: { $ne: "x" } }).success).toBe(false);
    expect(saveScanSchema.safeParse({ ...ok, uploads: [] }).success).toBe(false);
    expect(saveScanSchema.safeParse({ ...ok, uploads: Array(SCAN_LIMITS.maxUploads + 1).fill(ok.uploads[0]) }).success).toBe(false);
    expect(saveScanSchema.safeParse({ ...ok, channelTitle: " " }).success).toBe(false);
    expect(saveScanSchema.safeParse({ ...ok, result: { videos: [], summary: {} } }).success).toBe(false);
    expect(saveScanSchema.safeParse({ ...ok, result: { ...ok.result, summary: { ...ok.result.summary, overallScore: 400 } } }).success).toBe(false);
    expect(saveScanSchema.safeParse({ ...ok, uploads: [{ ...ok.uploads[0], thumbnailUrl: "javascript:alert(1)" }] }).success).toBe(false);
  });

  it("validates channel and scan ids", () => {
    expect(channelIdSchema.safeParse("UC1234567890abcdefghij").success).toBe(true);
    expect(channelIdSchema.safeParse("a b").success).toBe(false);
    expect(scanIdSchema.safeParse("64b7f0c2a1d3e4f5a6b7c8d9").success).toBe(true);
    expect(scanIdSchema.safeParse("64B7F0C2A1D3E4F5A6B7C8D9").success).toBe(false);
    expect(scanIdSchema.safeParse("nope").success).toBe(false);
  });
});

describe("report rehydration", () => {
  it("returns the saved result unchanged for the report view", () => {
    const stored = structuredClone(saveScanSchema.parse(input()).result);
    const back = readSavedResult({ result: stored });
    expect(back).toEqual(result);
  });

  it("returns null for a stored result that no longer fits", () => {
    expect(readSavedResult({ result: { videos: "old" } })).toBeNull();
    expect(readSavedResult({ result: null })).toBeNull();
  });
});
