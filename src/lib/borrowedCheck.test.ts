import { describe, expect, it } from "vitest";
import { assessBorrowed, borrowedToMarkdown, type BorrowedAnswers } from "./borrowedCheck";

const base: BorrowedAnswers = { share: "quarter", ownCommentary: true, changeBeyondBasic: true, sameRecipe: false };

describe("assessBorrowed", () => {
  it("looks original with a small share and real changes", () => {
    const r = assessBorrowed(base);
    expect(r.outcome).toBe("looks-original");
    expect(r.reasons).toHaveLength(4);
  });

  it("looks original when nothing is borrowed, whatever else is answered", () => {
    expect(assessBorrowed({ share: "none", ownCommentary: false, changeBeyondBasic: false, sameRecipe: true }).outcome).toBe(
      "looks-original",
    );
  });

  it("is borderline with most footage borrowed but real changes", () => {
    const r = assessBorrowed({ ...base, share: "most" });
    expect(r.outcome).toBe("borderline");
    expect(r.label).toBe("Borderline");
  });

  it("looks like reused content with half borrowed, no commentary and only minor edits", () => {
    const r = assessBorrowed({ share: "half", ownCommentary: false, changeBeyondBasic: false, sameRecipe: false });
    expect(r.outcome).toBe("looks-reused");
    expect(r.label).toBe("Looks like reused content");
    expect(r.reasons[2]).toMatch(/minor technical edits/);
  });

  it("flags a bulk template", () => {
    const r = assessBorrowed({ ...base, sameRecipe: true });
    expect(r.reasons[3]).toMatch(/template-based bulk changes/);
  });
});

describe("borrowedToMarkdown", () => {
  it("lists the answers, the result and the self-check note", () => {
    const a: BorrowedAnswers = { ...base, share: "half" };
    const md = borrowedToMarkdown(a, assessBorrowed(a));
    expect(md).toContain("Share of borrowed footage: about half");
    expect(md).toContain("Own voice or on-screen commentary: yes");
    expect(md).toMatch(/self-check against YouTube's published wording, not a prediction/);
  });
});
