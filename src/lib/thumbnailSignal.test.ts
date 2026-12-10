import { describe, expect, it } from "vitest";
import { POLICY_BUCKETS } from "./policy";
import { RISK_CONFIG, scoreChannel, type Reason } from "./risk";
import { evidenceLines, fixFor, messageFor } from "./evidence";
import { hammingDistance } from "./thumbHash";
import { upload } from "@/test/channels";
import type { Upload } from "./youtube";

/** A hash with `bits` low bits flipped from the template hash. */
const TEMPLATE = "3c3c7e7e66667e3c";
function flip(hash: string, bits: number): string {
  const nibbles = hash.split("");
  for (let b = 0; b < bits; b++) {
    const k = nibbles.length - 1 - Math.floor(b / 4);
    nibbles[k] = (parseInt(nibbles[k], 16) ^ (1 << (b % 4))).toString(16);
  }
  return nibbles.join("");
}
/** Unrelated hashes: far from the template and from each other. */
const OTHERS = ["a5a55a5aa5a55a5a", "0f0f0f0ff0f0f0f0", "ffff0000ffff0000", "00ff00ff00ff00ff", "123456789abcdef0", "fedcba9876543210", "81c3e7ff7ee3c181", "0000ffff0000ffff"];

const thumbOf = (r: ReturnType<typeof scoreChannel>, i: number): Reason | undefined =>
  r.videos.find((v) => v.videoId === upload(i).videoId)!.reasons.find((x) => x.signal === "thumbnailTemplate");
const statusOf = (r: ReturnType<typeof scoreChannel>, i: number) =>
  r.videos.find((v) => v.videoId === upload(i).videoId)!.breakdown.find((b) => b.signal === "thumbnailTemplate")!;

function channel(hashes: (string | undefined)[]): Upload[] {
  return hashes.map((h, i) => upload(i, { thumbHash: h, thumbnailUrl: `https://i.ytimg.com/vi/${upload(i).videoId}/hqdefault.jpg` }));
}

describe("thumbnailTemplate signal", () => {
  it("test hashes are what the tests say they are", () => {
    expect(hammingDistance(TEMPLATE, flip(TEMPLATE, 4))).toBe(4);
    expect(hammingDistance(TEMPLATE, OTHERS[0])).toBeGreaterThan(RISK_CONFIG.thumbnail.maxDistance);
  });

  it("fires on videos whose thumbnails mostly look alike, with the 3 closest matches and how alike they are", () => {
    // 6 near-identical thumbnails and 4 different ones.
    const hashes = [TEMPLATE, flip(TEMPLATE, 1), flip(TEMPLATE, 2), flip(TEMPLATE, 3), flip(TEMPLATE, 5), flip(TEMPLATE, 8), ...OTHERS.slice(0, 4)];
    const r = scoreChannel({ uploads: channel(hashes) });
    const fired = thumbOf(r, 0)!;
    expect(fired).toBeDefined();
    expect(fired.evidence.signal).toBe("thumbnailTemplate");
    if (fired.evidence.signal !== "thumbnailTemplate") return;
    expect(fired.evidence.matches).toBe(5);
    expect(fired.evidence.hashed).toBe(10);
    expect(fired.evidence.share).toBeCloseTo(5 / 9);
    expect(fired.evidence.closest).toHaveLength(3);
    expect(fired.evidence.closest.map((c) => c.videoId)).toEqual([upload(1).videoId, upload(2).videoId, upload(3).videoId]);
    expect(fired.evidence.closest[0].alike).toBeCloseTo(1 - 1 / 64, 1);
    expect(fired.evidence.closest[0].thumbnailUrl).toMatch(/^https:\/\/i\.ytimg\.com\//);
    expect(fired.strength).toBeGreaterThan(0);
    expect(statusOf(r, 0).status).toBe("fired");
    // The different thumbnails are clear.
    expect(thumbOf(r, 8)).toBeUndefined();
    expect(statusOf(r, 8).status).toBe("clear");
    // Text, fix and evidence lines are written from the evidence.
    expect(messageFor(fired.evidence)).toMatch(/looks like 5 of your 9 other thumbnails/);
    expect(fixFor(fired.evidence)).toMatch(/brand element is fine/);
    expect(evidenceLines(fired.evidence)[1]).toMatch(/^98% alike/);
    // Channel finding.
    expect(r.summary.signalBreakdown.find((s) => s.signal === "thumbnailTemplate")).toMatchObject({ videosFired: 6, videosChecked: 10 });
    expect(r.summary.findings.find((f) => f.signal === "thumbnailTemplate")?.headline).toMatch(/6 of your 10 videos/);
  });

  it("stays clear when thumbnails are all different", () => {
    const r = scoreChannel({ uploads: channel([...OTHERS, "55aa55aa55aa55aa", "99669966aabbccdd"]) });
    expect(r.videos.every((v) => v.reasons.every((x) => x.signal !== "thumbnailTemplate"))).toBe(true);
    expect(statusOf(r, 0).status).toBe("clear");
  });

  it("needs more than the configured share and at least minMatches look-alikes", () => {
    // Only one look-alike pair among ten: 1 of 9 others (11%) is below the 30% share.
    const r = scoreChannel({ uploads: channel([TEMPLATE, flip(TEMPLATE, 2), ...OTHERS]) });
    expect(thumbOf(r, 0)).toBeUndefined();
    expect(statusOf(r, 0).status).toBe("clear");
  });

  it("is no-data when hashes are missing: a failed fetch, or too few thumbnails to compare", () => {
    const missing = scoreChannel({ uploads: channel([undefined, TEMPLATE, ...OTHERS]) });
    expect(statusOf(missing, 0)).toMatchObject({ status: "no-data", maxPoints: 0 });
    expect(statusOf(missing, 0).unlockedBy).toMatch(/Re-scan/);
    expect(statusOf(missing, 1).status).not.toBe("no-data");

    const tooFew = scoreChannel({ uploads: channel([TEMPLATE, flip(TEMPLATE, 1), flip(TEMPLATE, 2)]) });
    expect(tooFew.videos.every((v) => v.breakdown.find((b) => b.signal === "thumbnailTemplate")!.status === "no-data")).toBe(true);

    const none = scoreChannel({ uploads: channel(Array(10).fill(undefined)) });
    expect(none.videos.every((v) => v.breakdown.find((b) => b.signal === "thumbnailTemplate")!.status === "no-data")).toBe(true);
  });

  it("raises the score of a templated channel compared with the same channel without hashes", () => {
    const hashes = [TEMPLATE, flip(TEMPLATE, 1), flip(TEMPLATE, 2), flip(TEMPLATE, 3), flip(TEMPLATE, 5), flip(TEMPLATE, 8), ...OTHERS.slice(0, 4)];
    const withHashes = scoreChannel({ uploads: channel(hashes) });
    const without = scoreChannel({ uploads: channel(hashes.map(() => undefined)) });
    const a = withHashes.videos.find((v) => v.videoId === upload(0).videoId)!;
    const b = without.videos.find((v) => v.videoId === upload(0).videoId)!;
    expect(a.score).toBeGreaterThan(b.score);
  });

  it("maps to the Generic or repetitive bucket", () => {
    const bucket = POLICY_BUCKETS.find((b) => b.signals.includes("thumbnailTemplate"));
    expect(bucket?.id).toBe("generic-repetitive");
  });
});
