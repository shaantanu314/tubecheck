import { describe, expect, it } from "vitest";
import { activeStep, ringOffset, typedText, wavePath } from "./landing";

describe("activeStep", () => {
  it("maps scroll progress to a step, clamped", () => {
    expect(activeStep(0, 3)).toBe(0);
    expect(activeStep(0.32, 3)).toBe(0);
    expect(activeStep(0.34, 3)).toBe(1);
    expect(activeStep(0.66, 3)).toBe(1);
    expect(activeStep(0.67, 3)).toBe(2);
    expect(activeStep(1, 3)).toBe(2);
    expect(activeStep(5, 3)).toBe(2);
    expect(activeStep(-1, 3)).toBe(0);
    expect(activeStep(0.5, 0)).toBe(0);
  });
});

describe("typedText", () => {
  it("reveals the text proportionally", () => {
    expect(typedText("@sample-channel", 0)).toBe("");
    expect(typedText("@sample-channel", 1)).toBe("@sample-channel");
    expect(typedText("abcd", 0.5)).toBe("ab");
    expect(typedText("abcd", 9)).toBe("abcd");
  });
});

describe("ringOffset", () => {
  it("leaves the unfilled part of a 100-length ring", () => {
    expect(ringOffset(64)).toBe(36);
    expect(ringOffset(0)).toBe(100);
    expect(ringOffset(150)).toBe(0);
  });
});

describe("wavePath", () => {
  it("is deterministic and spans the width", () => {
    const a = wavePath(200, 40, 24, 3);
    expect(a).toBe(wavePath(200, 40, 24, 3));
    expect(a).not.toBe(wavePath(200, 40, 24, 4));
    expect(a.startsWith("M0.0 ")).toBe(true);
    expect(a).toMatch(/L200\.0 /);
    expect(a.split("L")).toHaveLength(24);
  });

  it("keeps every point inside the box", () => {
    for (const [, y] of [...wavePath(100, 30, 40, 7).matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => [m[0], Number(m[1])])) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(30);
    }
  });
});
