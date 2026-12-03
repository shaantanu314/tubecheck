import { describe, expect, it } from "vitest";
import { RISK_CONFIG } from "./risk";
import { SCAN_VIDEOS, countUpValue, scanSummary, scoreLevel } from "./scan";

describe("scoreLevel", () => {
  it("uses the real scoring thresholds", () => {
    const { medium, high } = RISK_CONFIG.levels;
    expect(scoreLevel(0)).toBe("low");
    expect(scoreLevel(medium - 1)).toBe("low");
    expect(scoreLevel(medium)).toBe("medium");
    expect(scoreLevel(high - 1)).toBe("medium");
    expect(scoreLevel(high)).toBe("high");
    expect(scoreLevel(100)).toBe("high");
  });
});

describe("sample videos", () => {
  it("cover every risk level, with scores in range", () => {
    const levels = new Set(SCAN_VIDEOS.map((v) => scoreLevel(v.score)));
    expect(levels).toEqual(new Set(["low", "medium", "high"]));
    for (const v of SCAN_VIDEOS) {
      expect(v.score).toBeGreaterThanOrEqual(0);
      expect(v.score).toBeLessThanOrEqual(100);
    }
  });

  it("summarises the visual in words", () => {
    expect(scanSummary()).toMatch(/Example scan of 5 videos: 2 high risk, 2 medium risk, 1 low risk\./);
  });
});

describe("countUpValue", () => {
  it("counts from 0 to the score and clamps", () => {
    expect(countUpValue(80, 0)).toBe(0);
    expect(countUpValue(80, 0.5)).toBe(40);
    expect(countUpValue(80, 1)).toBe(80);
    expect(countUpValue(80, 3)).toBe(80);
    expect(countUpValue(80, -1)).toBe(0);
  });
});
