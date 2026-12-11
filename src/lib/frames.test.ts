import { describe, expect, it } from "vitest";
import { FRAME_MAX_BYTES, dataUrlBytes, fitWithin, fitsFrameBudget, frameSourceOf, frameTimes } from "./frames";
import { buildLabelCheckMarkdown, verdict, EMPTY_ANSWERS, type Answers } from "./aiLabelVerdict";
import { buildSignals } from "./provenance";
import { prefillAnswers, toAiLook } from "./realismUi";
import type { RealismResponse } from "./realismTypes";

describe("fitWithin", () => {
  it("shrinks the long edge to 768 and keeps the ratio", () => {
    expect(fitWithin(1920, 1080)).toEqual({ width: 768, height: 432 });
    expect(fitWithin(1080, 1920)).toEqual({ width: 432, height: 768 });
    expect(fitWithin(4000, 4000)).toEqual({ width: 768, height: 768 });
  });
  it("never enlarges, and never returns 0", () => {
    expect(fitWithin(640, 360)).toEqual({ width: 640, height: 360 });
    expect(fitWithin(10_000, 3)).toEqual({ width: 768, height: 1 });
    expect(fitWithin(0, 100)).toEqual({ width: 1, height: 1 });
    expect(fitWithin(NaN, 100)).toEqual({ width: 1, height: 1 });
  });
  it("accepts another edge for the size-shrink retries", () => {
    expect(fitWithin(1920, 1080, 576)).toEqual({ width: 576, height: 324 });
  });
});

describe("frameTimes", () => {
  it("picks 10 %, 50 % and 90 % of the duration", () => {
    expect(frameTimes(100)).toEqual([10, 50, 90]);
    expect(frameTimes(7.5)).toEqual([0.75, 3.75, 6.75]);
  });
  it("is empty when the duration is unknown", () => {
    expect(frameTimes(0)).toEqual([]);
    expect(frameTimes(NaN)).toEqual([]);
    expect(frameTimes(Infinity)).toEqual([]);
    expect(frameTimes(-3)).toEqual([]);
  });
});

describe("frameSourceOf", () => {
  it("tells images, videos and audio apart", () => {
    expect(frameSourceOf({ name: "a.jpg", type: "image/jpeg" })).toBe("image");
    expect(frameSourceOf({ name: "a.HEIC", type: "" })).toBe("image");
    expect(frameSourceOf({ name: "a.mp4", type: "video/mp4" })).toBe("video");
    expect(frameSourceOf({ name: "a.mov", type: "" })).toBe("video");
    expect(frameSourceOf({ name: "a.mp3", type: "audio/mpeg" })).toBeNull();
    expect(frameSourceOf({ name: "a.wav", type: "" })).toBeNull();
  });
});

describe("size budget", () => {
  it("counts the decoded bytes of a data URL against 300 KB", () => {
    expect(dataUrlBytes("data:image/jpeg;base64,QUJD")).toBe(3);
    expect(dataUrlBytes("nonsense")).toBe(0);
    const big = `data:image/jpeg;base64,${"A".repeat(Math.ceil(((FRAME_MAX_BYTES + 10) * 4) / 3))}`;
    expect(fitsFrameBudget(big)).toBe(false);
    expect(fitsFrameBudget("data:image/jpeg;base64,QUJD")).toBe(true);
  });
});

const res = (over: Partial<RealismResponse> = {}): RealismResponse => ({
  realism: "photorealistic",
  mistakableForReal: true,
  hasRealisticPerson: true,
  reason: "r",
  confidence: "high",
  unclear: false,
  ...over,
});

describe("prefillAnswers", () => {
  it("photorealistic pre-selects the AI's two answers", () => {
    expect(prefillAnswers(EMPTY_ANSWERS, res({ hasRealisticPerson: false }))).toMatchObject({ mistakable: true, realPerson: false });
  });
  it("stylised pre-selects No / No", () => {
    expect(prefillAnswers(EMPTY_ANSWERS, res({ realism: "stylised", mistakableForReal: false }))).toMatchObject({ mistakable: false, realPerson: false });
  });
  it("borderline and unclear leave answers alone and flag the borderline note", () => {
    const mine: Answers = { ...EMPTY_ANSWERS, role: "fully-ai", realPerson: true };
    for (const r of [res({ realism: "borderline" }), res({ unclear: true })]) {
      const out = prefillAnswers(mine, r);
      expect(out).toMatchObject({ role: "fully-ai", mistakable: null, realPerson: true, aiLookBorderline: true });
    }
  });
  it("a later definite answer clears the borderline flag", () => {
    const flagged = prefillAnswers(EMPTY_ANSWERS, res({ realism: "borderline" }));
    expect(prefillAnswers(flagged, res()).aiLookBorderline).toBeUndefined();
  });
});

describe("verdict with a borderline AI look", () => {
  const none = buildSignals(null, null);
  it("says unclear: treat as realistic and disclose if unsure, while mistakable is unanswered", () => {
    const a = { ...EMPTY_ANSWERS, role: "fully-ai" as const, aiLookBorderline: true };
    expect(verdict(none, a, "youtube")).toMatchObject({ verdict: "unclear" });
    expect(verdict(none, a, "youtube").reason).toMatch(/Treat it as realistic and disclose if you're unsure/);
  });
  it("the user's own answer wins", () => {
    const a = { ...EMPTY_ANSWERS, role: "fully-ai" as const, aiLookBorderline: true, mistakable: true, realPerson: false, voice: "none" as const, music: "no" as const };
    expect(verdict(none, a, "youtube").verdict).toBe("must-disclose");
  });
});

describe("Markdown export", () => {
  const base = { fileName: "a.mp4", summary: "s", signals: buildSignals(null, null), answers: EMPTY_ANSWERS };
  it("has no AI look line unless it was run", () => {
    expect(buildLabelCheckMarkdown(base)).not.toContain("AI look");
  });
  it("escapes the model's reason and keeps it to one line", () => {
    const md = buildLabelCheckMarkdown({ ...base, aiLook: toAiLook(res({ realism: "borderline", reason: "line one\n## injected *bold*" })) });
    const line = md.split("\n").filter((l) => l.includes("**AI look:**"));
    expect(line).toHaveLength(1);
    expect(line[0]).toContain("borderline, reason: line one ## injected \\*bold\\*");
    expect(md).not.toContain("\n## injected");
  });
  it("notes an unusable answer", () => {
    expect(buildLabelCheckMarkdown({ ...base, aiLook: toAiLook(res({ unclear: true })) })).toContain("**AI look:** no clear answer");
  });
});
