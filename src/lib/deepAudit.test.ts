import { describe, expect, it } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import {
  candidatesFrom,
  DEEP_AUDIT,
  deepAuditSelectionSchema,
  defaultSelection,
  sanitizeSelection,
  swapOptions,
  swapSelection,
  toggleSelection,
  type Candidate,
} from "./deepAudit";

const cand = (n: number, score: number, inReviewerSet: boolean, viewCount = 100): Candidate => ({
  videoId: `video${String(n).padStart(6, "0")}`,
  title: `Video ${n}`,
  score,
  level: score >= 60 ? "high" : score >= 30 ? "medium" : "low",
  viewCount,
  inReviewerSet,
});
const id = (n: number) => `video${String(n).padStart(6, "0")}`;

describe("defaultSelection", () => {
  it("takes the 5 highest-risk videos of the reviewer set, riskiest first", () => {
    const list = [cand(1, 10, true), cand(2, 90, true), cand(3, 50, true), cand(4, 70, true), cand(5, 20, true), cand(6, 80, true), cand(7, 99, false)];
    expect(defaultSelection(list)).toEqual([id(2), id(6), id(4), id(3), id(5)]);
  });

  it("never prefers a risky video outside the reviewer set while the set has enough videos", () => {
    const list = [...Array.from({ length: 5 }, (_, i) => cand(i + 1, 5, true)), cand(9, 100, false)];
    expect(defaultSelection(list)).not.toContain(id(9));
  });

  it("fills up with the riskiest of the rest when the reviewer set is smaller than 5", () => {
    const list = [cand(1, 40, true), cand(2, 10, false), cand(3, 60, false), cand(4, 30, false), cand(5, 20, false), cand(6, 50, false)];
    expect(defaultSelection(list)).toEqual([id(1), id(3), id(6), id(4), id(5)]);
  });

  it("breaks ties by views, then id, and handles small or empty channels", () => {
    expect(defaultSelection([cand(2, 50, true, 10), cand(1, 50, true, 10), cand(3, 50, true, 99)])).toEqual([id(3), id(1), id(2)]);
    expect(defaultSelection([])).toEqual([]);
    expect(defaultSelection([cand(1, 1, true)])).toEqual([id(1)]);
  });

  it("builds candidates from a scored scan", () => {
    const list = candidatesFrom(uploads, result);
    expect(list.map((c) => c.videoId).sort()).toEqual(uploads.map((u) => u.videoId).sort());
    expect(list.find((c) => c.videoId === uploads[0].videoId)?.title).toBe(uploads[0].title);
    expect(defaultSelection(list).length).toBe(Math.min(DEEP_AUDIT.size, list.length));
  });
});

describe("changing the selection", () => {
  const list = Array.from({ length: 8 }, (_, i) => cand(i + 1, 80 - i, i < 6));
  const five = [1, 2, 3, 4, 5].map(id);

  it("adds a video while there is room and removes a selected one", () => {
    expect(toggleSelection([id(1)], id(2), list)).toEqual({ selection: [id(1), id(2)] });
    expect(toggleSelection([id(1), id(2)], id(1), list)).toEqual({ selection: [id(2)] });
  });

  it("refuses a 6th video with an explanation and leaves the selection unchanged", () => {
    const r = toggleSelection(five, id(6), list);
    expect(r.selection).toEqual(five);
    expect(r.error).toMatch(/covers 5 videos/);
  });

  it("ignores videos that are not in this scan", () => {
    expect(toggleSelection([], "nope", list)).toEqual({ selection: [], error: "That video isn't in this scan." });
  });

  it("swaps one video for another in the same place, with the rules checked", () => {
    expect(swapSelection(five, id(2), id(7), list).selection).toEqual([id(1), id(7), id(3), id(4), id(5)]);
    expect(swapSelection(five, id(9), id(7), list).error).toBeTruthy(); // not selected
    expect(swapSelection(five, id(2), id(3), list).error).toBeTruthy(); // already selected
    expect(swapSelection(five, id(2), "nope", list).error).toBeTruthy(); // unknown
    expect(swapSelection(five, id(2), id(2), list)).toEqual({ selection: five });
  });

  it("offers the reviewer set first and always includes what is selected", () => {
    const many = Array.from({ length: 40 }, (_, i) => cand(i + 1, 40 - i, i < 3));
    const options = swapOptions(many, [id(40)], 10).map((c) => c.videoId);
    expect(options.slice(0, 3)).toEqual([id(1), id(2), id(3)]);
    expect(options).toContain(id(40));
    expect(options.length).toBe(11);
  });

  it("sanitizes a selection to known, distinct ids, at most 5", () => {
    const known = Array.from({ length: 9 }, (_, i) => id(i + 1));
    expect(sanitizeSelection([id(1), id(1), "ghost", id(2), id(3), id(4), id(5), id(6), id(7)], known)).toEqual([id(1), id(2), id(3), id(4), id(5)]);
  });
});

describe("deepAuditSelectionSchema", () => {
  it("accepts up to 5 distinct ids and rejects more, duplicates and odd characters", () => {
    expect(deepAuditSelectionSchema.safeParse([]).success).toBe(true);
    expect(deepAuditSelectionSchema.safeParse(["a", "b", "c", "d", "e"]).success).toBe(true);
    expect(deepAuditSelectionSchema.safeParse(["a", "b", "c", "d", "e", "f"]).success).toBe(false);
    expect(deepAuditSelectionSchema.safeParse(["a", "a"]).success).toBe(false);
    expect(deepAuditSelectionSchema.safeParse(["a$b"]).success).toBe(false);
    expect(deepAuditSelectionSchema.safeParse([{ $ne: "x" }]).success).toBe(false);
  });
});
