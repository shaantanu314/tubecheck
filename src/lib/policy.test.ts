import { describe, expect, it } from "vitest";
import { POLICY_BUCKETS, checkedBuckets } from "./policy";
import { RISK_CONFIG, type SignalId } from "./risk";

const SIGNAL_IDS = Object.keys(RISK_CONFIG.weights) as SignalId[];

describe("policy buckets", () => {
  it("has the four buckets, each with a source URL and lastVerified date", () => {
    expect(POLICY_BUCKETS.map((b) => b.name)).toEqual([
      "Generic or repetitive content",
      "Reused content",
      "Unsatisfying or off-putting content",
      "AI personas related to sensitive topics",
    ]);
    for (const b of POLICY_BUCKETS) {
      expect(b.source).toMatch(/^https:\/\//);
      expect(b.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(b.summary.length).toBeGreaterThan(10);
      expect(b.notAllowed.length).toBeGreaterThan(0);
    }
  });

  it("only lists signal ids that exist in risk.ts", () => {
    for (const b of POLICY_BUCKETS) for (const s of b.signals) expect(SIGNAL_IDS).toContain(s);
  });

  it("maps every signal id to at least one bucket", () => {
    const covered = new Set(POLICY_BUCKETS.flatMap((b) => b.signals));
    for (const id of SIGNAL_IDS) expect(covered.has(id)).toBe(true);
  });

  it("claims to check only buckets that have signals", () => {
    expect(checkedBuckets().map((b) => b.id)).toEqual(["generic-repetitive", "reused", "off-putting", "ai-persona"]);
  });
});
