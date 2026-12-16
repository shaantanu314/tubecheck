import { describe, expect, it } from "vitest";
import { AI_LABEL_RULES, PLATFORM_ORDER, PROFILE_LABEL_VERIFIED } from "./aiLabelRules";
import { PROFILE_OUTCOME_DETAIL, PROFILE_OUTCOME_LABELS, profileOutcome, type ProfileOutcome } from "./profileLabel";
import { verdict } from "./aiLabelVerdict";
import { buildSignals } from "./provenance";

describe("profileOutcome", () => {
  it("is null until both questions are answered", () => {
    expect(profileOutcome({ aiPerson: null, yourself: null })).toBeNull();
    expect(profileOutcome({ aiPerson: true, yourself: null })).toBeNull();
    expect(profileOutcome({ aiPerson: null, yourself: false })).toBeNull();
  });

  it("AI person and not yourself: label needed", () => {
    expect(profileOutcome({ aiPerson: true, yourself: false })).toBe("label-needed");
  });

  it("yourself with AI tools only: not needed", () => {
    expect(profileOutcome({ aiPerson: false, yourself: true })).toBe("not-needed");
  });

  it("answers that fit neither case are unclear", () => {
    expect(profileOutcome({ aiPerson: true, yourself: true })).toBe("unclear");
    expect(profileOutcome({ aiPerson: false, yourself: false })).toBe("unclear");
  });

  it("uses the three outcome wordings from the spec", () => {
    expect(PROFILE_OUTCOME_LABELS).toEqual({
      "label-needed": "label needed",
      "not-needed": "not needed (AI tools only)",
      unclear: "unclear (describe: AI avatar/host)",
    });
  });

  it("never suggests removing or hiding AI signals", () => {
    for (const o of Object.keys(PROFILE_OUTCOME_DETAIL) as ProfileOutcome[]) {
      expect(PROFILE_OUTCOME_DETAIL[o]).not.toMatch(/\b(strip|hide|hiding|scrub|erase|delete|remov\w*)\b/i);
    }
  });
});

describe("profile label data", () => {
  it("Instagram and Facebook carry a profileLabel note with a source and date; the other platforms don't", () => {
    for (const id of PLATFORM_ORDER) {
      const n = AI_LABEL_RULES[id].profileLabel;
      if (id === "instagram" || id === "facebook") {
        expect(n?.sourceUrl).toMatch(/^https:\/\//);
        expect(n?.lastVerified).toBe(PROFILE_LABEL_VERIFIED);
      } else {
        expect(n).toBeUndefined();
      }
    }
  });

  it("Instagram says where to switch it on, where to look, and that an appeal exists", () => {
    const n = AI_LABEL_RULES.instagram.profileLabel!;
    expect(n.switchOn).toBe("Instagram → Edit profile → toggle “AI-generated profile”");
    expect(n.notified).toMatch(/Account Status/);
    expect(n.appeal).toMatch(/appeal/i);
    expect(AI_LABEL_RULES.facebook.profileLabel!.text).toMatch(/AI-generated Page/);
  });

  it("promises no reinstated reach and doesn't say labels never affect reach", () => {
    for (const id of ["instagram", "facebook"] as const) {
      const n = AI_LABEL_RULES[id].profileLabel!;
      expect(n.caveat).toMatch(/can't promise/);
      expect(n.caveat).toMatch(/avoids/);
      expect(JSON.stringify(n)).not.toMatch(/never affect|restored|guarantee/i);
    }
  });

  it("the pre-publish notice and “Captured with a camera” are reported items, with no rules", () => {
    for (const id of ["instagram", "facebook"] as const) {
      const r = AI_LABEL_RULES[id].reported!;
      expect(r).toHaveLength(2);
      expect(r[0].text).toMatch(/warn before posting/);
      expect(r[1].text).toMatch(/Captured with a camera/);
      for (const item of r) {
        expect(item.text).toMatch(/Reported by TechCrunch, no rules published/);
        expect(item.reportedBy).toBe("TechCrunch");
      }
    }
  });

  it("reported items don't change any verdict", () => {
    const answers = { role: "fully-ai", mistakable: true, realPerson: false, voice: "none", music: "no" } as const;
    const v = verdict(buildSignals(null, null), answers, "instagram");
    expect(`${v.reason}`).not.toMatch(/Captured with a camera|warn before posting/);
  });
});
