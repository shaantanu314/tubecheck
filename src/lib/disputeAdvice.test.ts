import { describe, expect, it } from "vitest";
import { AI_LABEL_RULES, PLATFORM_ORDER } from "./aiLabelRules";
import { GATHER_CHECKLIST, disputeAdvice, disputeAdviceForAll } from "./disputeAdvice";

describe("disputeAdvice", () => {
  it("a file that carries AI signals and is auto-labelled: the label is probably right", () => {
    const a = disputeAdvice("auto-label-permanent", true);
    expect(a.kind).toBe("probably-right");
    expect(a.headline).toBe("The label is probably right: disclose and move on.");
    expect(disputeAdvice("auto-label-likely", true).kind).toBe("probably-right");
  });

  it("realistic AI content by the creator's own answers, with no signal in the file, is still probably right", () => {
    expect(disputeAdvice("must-disclose", false).kind).toBe("probably-right");
    expect(disputeAdvice("must-disclose", true).kind).toBe("probably-right");
  });

  it("no signals and plainly non-AI or a minor edit: you can appeal", () => {
    const a = disputeAdvice("no-label-needed", false);
    expect(a.kind).toBe("can-appeal");
    expect(a.headline).toBe("You can appeal.");
    expect(a.detail).toMatch(/can't promise an outcome/);
  });

  it("the file says AI but the creator says minor: check the file first, don't send them to appeal", () => {
    expect(disputeAdvice("no-label-needed", true).kind).toBe("check-file");
  });

  it("unclear verdicts and unread files: check the file first", () => {
    expect(disputeAdvice("unclear", false).kind).toBe("check-file");
    expect(disputeAdvice("unclear", null).kind).toBe("check-file");
    expect(disputeAdvice("no-label-needed", null).kind).toBe("check-file");
  });

  it("never advises removing, hiding or rewriting signals", () => {
    const kinds = [disputeAdvice("must-disclose", true), disputeAdvice("no-label-needed", false), disputeAdvice("unclear", null)];
    for (const a of kinds) expect(`${a.headline} ${a.detail}`).not.toMatch(/\b(strip|remove|hide|delete|wipe|scrub|edit the metadata)\b/i);
    expect(GATHER_CHECKLIST.join(" ")).toMatch(/source files/);
  });
});

describe("disputeAdviceForAll", () => {
  it("one platform saying the label is right outweighs one saying you can appeal", () => {
    expect(disputeAdviceForAll(["no-label-needed", "auto-label-permanent"], false).kind).toBe("probably-right");
  });

  it("can appeal only when every platform says no label is needed and there are no signals", () => {
    expect(disputeAdviceForAll(["no-label-needed", "no-label-needed"], false).kind).toBe("can-appeal");
    expect(disputeAdviceForAll(["no-label-needed", "unclear"], false).kind).toBe("check-file");
  });

  it("an empty list means check the file", () => {
    expect(disputeAdviceForAll([], null).kind).toBe("check-file");
  });
});

describe("dispute data in aiLabelRules", () => {
  it("every platform has steps, a source URL and a lastVerified date", () => {
    for (const p of PLATFORM_ORDER) {
      const d = AI_LABEL_RULES[p].disputeSteps;
      expect(d.steps.length).toBeGreaterThan(0);
      expect(d.sourceUrl).toMatch(/^https:\/\//);
      expect(d.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(d.caveat.length).toBeGreaterThan(0);
    }
  });

  it("YouTube lists the cases that can't be changed; Instagram says Meta doesn't state what evidence it wants", () => {
    expect(AI_LABEL_RULES.youtube.disputeSteps.cannotChange.join(" ")).toMatch(/C2PA/);
    expect(AI_LABEL_RULES.youtube.disputeSteps.cannotChange.join(" ")).toMatch(/manually reviewed/);
    expect(AI_LABEL_RULES.instagram.disputeSteps.caveat).toBe("Meta does not say what evidence it wants; we can't promise an outcome.");
    expect(AI_LABEL_RULES.instagram.disputeSteps.steps.join(" ")).toMatch(/Account Status/);
    expect(AI_LABEL_RULES.tiktok.disputeSteps.steps[0]).toBe("TikTok: see TikTok's own help for how to dispute a label.");
  });

  it("no platform's copy suggests stripping or hiding signals", () => {
    const text = PLATFORM_ORDER.flatMap((p) => {
      const d = AI_LABEL_RULES[p].disputeSteps;
      return [...d.steps, ...d.cannotChange, d.caveat];
    }).join(" ");
    expect(text).not.toMatch(/\b(strip|hide|wipe|scrub|remove the (label|metadata|signal))/i);
  });
});
