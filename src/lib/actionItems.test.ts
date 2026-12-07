import { describe, expect, it } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import type { RiskResult } from "./risk";
import {
  countByStatus,
  impactText,
  deriveActionItems,
  groupByImpact,
  impactBand,
  looksFixedKeys,
  problemState,
  reopenNote,
  updateActionItemSchema,
  verifyActionItems,
  type ActionItem,
} from "./actionItems";
import { buildReportMarkdown } from "./report";

describe("deriveActionItems", () => {
  const items = deriveActionItems(result, uploads);

  it("makes an item for each plan step and for the fixes of the riskiest videos", () => {
    expect(items.map((i) => i.key).sort()).toEqual(["plan:titleTemplate", "video:vid00000001"]);
    const plan = items.find((i) => i.key === "plan:titleTemplate")!;
    expect(plan).toMatchObject({ signal: "titleTemplate", videoIds: ["vid00000001"], impact: 36, title: "Many titles follow the same template" });
    expect(plan.detail).toContain("Rewrite the title");
    expect(plan.detail).toContain("Affects 1 video.");
    const video = items.find((i) => i.key === "video:vid00000001")!;
    expect(video.title).toBe("Fix “Top 10 [facts] you didn't know”");
    expect(video.detail).toContain("5 of your 8 videos are titled with the same pattern.");
    expect(video.detail).toContain("Fix: Rewrite the title.");
    expect(video.impact).toBe(36); // (72 - 0) / the 2 videos the overall score averages over
    expect(video.signals).toEqual(["titleTemplate"]);
  });

  it("skips videos with nothing to fix or that a reviewer is unlikely to see, and caps the count", () => {
    expect(items.some((i) => i.key === "video:vid00000002")).toBe(false);
    const base = result.videos[0];
    const many = { ...result, videos: Array.from({ length: 40 }, (_, i) => ({ ...base, videoId: `v${i}`, score: 60 + (i % 7) })) };
    expect(deriveActionItems(many, []).filter((i) => i.key.startsWith("video:"))).toHaveLength(15);
  });

  it("uses the same keys for the same problems across scans, whatever the order or the numbers", () => {
    const again = deriveActionItems(
      { ...result, summary: { ...result.summary, overallScore: 40, plan: [{ ...result.summary.plan[0], startWith: ["vid00000003", "vid00000001"], scoreAfter: 10 }] } },
      uploads,
    );
    expect(again.map((i) => i.key).sort()).toEqual(items.map((i) => i.key).sort());
    expect(again.find((i) => i.key === "plan:titleTemplate")!.videoIds).toEqual(["vid00000001", "vid00000003"]);
    expect(again.find((i) => i.key === "plan:titleTemplate")!.impact).toBe(30);
  });

  it("gives the second plan step only its own gain, never a negative one", () => {
    const step = result.summary.plan[0];
    const two = deriveActionItems({ ...result, summary: { ...result.summary, plan: [step, { ...step, signal: "uploadBurst", scoreAfter: 25 }] } }, uploads);
    expect(two.find((i) => i.key === "plan:uploadBurst")!.impact).toBe(0);
  });
});

describe("impact is in overall score points", () => {
  it("never exceeds the overall score, however many videos there are", () => {
    const base = result.videos[0];
    const videos = Array.from({ length: 30 }, (_, i) => ({ ...base, videoId: `v${i}`, score: 80, inReviewerSet: i < 10, plan: { ...base.plan, scoreAfter: 10 } }));
    const big: RiskResult = { ...result, summary: { ...result.summary, overallScore: 80, plan: [] }, videos };
    const items = deriveActionItems(big, []);
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) expect(i.impact).toBeLessThanOrEqual(80);
    // 10 reviewed videos: each one's own 70-point drop is 1/10 of the average.
    expect(items.find((i) => i.key === "video:v0")!.impact).toBe(7);
  });

  it("is 0 for a risky video outside the reviewer set (it doesn't move the overall score)", () => {
    const base = result.videos[0];
    const outside = { ...base, videoId: "outside", inReviewerSet: false, level: "high" as const };
    const items = deriveActionItems({ ...result, videos: [...result.videos, outside] }, uploads);
    expect(items.find((i) => i.key === "video:outside")!.impact).toBe(0);
  });

  it("averages over every video when none is in the reviewer set", () => {
    const videos = result.videos.map((v) => ({ ...v, inReviewerSet: false }));
    const items = deriveActionItems({ ...result, videos }, uploads);
    expect(items.find((i) => i.key === "video:vid00000001")!.impact).toBe(24); // 72 / 3 videos
  });

  it("describes small impacts honestly", () => {
    expect([impactText(0), impactText(0.4), impactText(1), impactText(1.4), impactText(12)]).toEqual([
      "under 1 point", "under 1 point", "about 1 point", "about 1 point", "about 12 points",
    ]);
  });
});

describe("looks fixed", () => {
  const item = (key: string, signal: ActionItem["signal"], over: Partial<ActionItem> = {}) => ({ key, signal, status: "todo" as const, ...over });
  const clear = (v: RiskResult["videos"][number]) => ({ ...v, reasons: [] });

  it("flags a video item when the video is in the latest scan and none of its signals fire any more", () => {
    const latest: RiskResult = { ...result, videos: [clear(result.videos[0]), ...result.videos.slice(1)] };
    expect([...looksFixedKeys([item("video:vid00000001", "titleTemplate")], latest)]).toEqual(["video:vid00000001"]);
  });

  it("does not flag a video that is still risky, even when it would fall outside the top 15 items", () => {
    const base = result.videos[0];
    const videos = Array.from({ length: 20 }, (_, i) => ({ ...base, videoId: `v${i}`, score: 90 - i }));
    const latest: RiskResult = { ...result, videos };
    const derivedKeys = deriveActionItems(latest, []).map((i) => i.key);
    expect(derivedKeys).not.toContain("video:v19"); // the 20th is not an item in this scan...
    expect([...looksFixedKeys([item("video:v19", "titleTemplate")], latest)]).toEqual([]); // ...but it is still risky
  });

  it("does not flag a video that isn't in the latest scan at all", () => {
    expect([...looksFixedKeys([item("video:gone", "titleTemplate")], result)]).toEqual([]);
  });

  it("checks every signal of a video item, not just the first", () => {
    const v = { ...result.videos[0], reasons: [{ ...result.videos[0].reasons[0], signal: "uploadBurst" as const }] };
    const latest: RiskResult = { ...result, videos: [v] };
    expect([...looksFixedKeys([item("video:vid00000001", "titleTemplate", { signals: ["titleTemplate", "uploadBurst"] })], latest)]).toEqual([]);
    expect([...looksFixedKeys([item("video:vid00000001", "titleTemplate", { signals: ["titleTemplate"] })], latest)]).toEqual(["video:vid00000001"]);
  });

  it("flags a plan item only when its signal fired on no video in the latest scan", () => {
    const quiet: RiskResult = { ...result, summary: { ...result.summary, signalBreakdown: result.summary.signalBreakdown.map((s) => ({ ...s, videosFired: 0 })) } };
    expect([...looksFixedKeys([item("plan:titleTemplate", "titleTemplate")], quiet)]).toEqual(["plan:titleTemplate"]);
    expect([...looksFixedKeys([item("plan:titleTemplate", "titleTemplate")], result)]).toEqual([]); // still fires on 1 video
    expect([...looksFixedKeys([item("plan:uploadBurst", "uploadBurst")], result)]).toEqual([]); // signal not reported: leave alone
  });

  it("only ever considers to do items", () => {
    const quiet: RiskResult = { ...result, summary: { ...result.summary, signalBreakdown: result.summary.signalBreakdown.map((s) => ({ ...s, videosFired: 0 })) } };
    const stored = [
      item("plan:titleTemplate", "titleTemplate", { status: "done" as never }),
      item("plan:titleTemplate", "titleTemplate", { status: "wont_fix" as never }),
    ];
    expect([...looksFixedKeys(stored, quiet)]).toEqual([]);
  });
});

describe("grouping and counts", () => {
  const mk = (impact: number, createdAt: string, status: ActionItem["status"] = "todo") => ({ impact, createdAt, status }) as ActionItem;

  it("bands by impact, biggest first, oldest first within an impact", () => {
    expect([impactBand(10), impactBand(9), impactBand(4), impactBand(3)]).toEqual(["high", "medium", "medium", "low"]);
    const groups = groupByImpact([mk(2, "b"), mk(30, "z"), mk(30, "a"), mk(5, "c")]);
    expect(groups.map((g) => g.band)).toEqual(["high", "medium", "low"]);
    expect(groups[0].items.map((i) => i.createdAt)).toEqual(["a", "z"]);
    expect(groupByImpact([mk(1, "a")]).map((g) => g.band)).toEqual(["low"]);
    expect(groupByImpact([])).toEqual([]);
  });

  it("counts by status", () => {
    expect(countByStatus([mk(1, "a"), mk(1, "a", "done"), mk(1, "a", "done"), mk(1, "a", "wont_fix")])).toEqual({ todo: 1, done: 2, wont_fix: 1 });
  });
});

describe("updateActionItemSchema", () => {
  it("accepts a status, a note or both, and nothing else", () => {
    expect(updateActionItemSchema.safeParse({ status: "wont_fix" }).success).toBe(true);
    expect(updateActionItemSchema.safeParse({ note: "" }).success).toBe(true);
    expect(updateActionItemSchema.safeParse({ status: "done", note: "x" }).success).toBe(true);
    expect(updateActionItemSchema.safeParse({}).success).toBe(false);
    expect(updateActionItemSchema.safeParse({ status: "later" }).success).toBe(false);
    expect(updateActionItemSchema.safeParse({ status: "done", userId: "u" }).success).toBe(false);
  });
});

describe("Markdown export of action items", () => {
  const item = (over: Partial<ActionItem>): ActionItem => ({
    id: "1", channelId: "UC", key: "plan:titleTemplate", signal: "titleTemplate", videoIds: ["vid00000001"],
    title: "Retitle", detail: "Rewrite the title.", impact: 12, status: "todo", note: "", createdAt: "a", updatedAt: "a", ...over,
  });

  it("lists only open items, biggest first, with videos and notes", () => {
    const md = buildReportMarkdown({
      channelTitle: "C", uploads, result,
      actionItems: [item({ id: "2", title: "Small one", impact: 2 }), item({ note: "started" }), item({ id: "3", title: "Already done", status: "done" }), item({ id: "4", title: "Skipped", status: "wont_fix" })],
    });
    const section = md.slice(md.indexOf("## Open action items"), md.indexOf("## Reviewer"));
    expect(section.indexOf("Retitle")).toBeLessThan(section.indexOf("Small one"));
    expect(section).toContain("- [ ] **Retitle** (about 12 points).");
    expect(section).toContain("Videos: [Top 10");
    expect(section).toContain("Note: started");
    expect(section).not.toContain("Already done");
    expect(section).not.toContain("Skipped");
  });

  it("says so when nothing is open, and has no section without items (fresh reports)", () => {
    expect(buildReportMarkdown({ channelTitle: "C", uploads, result, actionItems: [item({ status: "done" })] })).toContain("Nothing left to do.");
    expect(buildReportMarkdown({ channelTitle: "C", uploads, result })).not.toContain("Open action items");
  });
});

describe("verifyActionItems and problemState", () => {
  const stored = (key: string, signal: "titleTemplate" | "uploadBurst", over: Record<string, unknown> = {}) =>
    ({ key, signal, signals: [signal], status: "todo", ...over }) as never;
  const quiet: RiskResult = {
    ...result,
    summary: { ...result.summary, signalBreakdown: result.summary.signalBreakdown.map((s) => ({ ...s, videosFired: 0 })) },
    videos: result.videos.map((v) => ({ ...v, reasons: [] })),
  };

  it("verifies to do items whose problem cleared, and nothing else", () => {
    const items = [
      stored("plan:titleTemplate", "titleTemplate"),
      stored("video:vid00000001", "titleTemplate"),
      stored("video:gone", "titleTemplate"), // not in the scan: can't tell
      stored("plan:uploadBurst", "uploadBurst"), // signal not reported: can't tell
    ];
    expect(verifyActionItems(items, quiet)).toEqual({ verify: ["plan:titleTemplate", "video:vid00000001"], reopen: [] });
    expect(verifyActionItems(items, result)).toEqual({ verify: [], reopen: [] }); // still there
  });

  it("never verifies a signal this scan had no data for", () => {
    const noData: RiskResult = {
      ...quiet,
      summary: { ...quiet.summary, signalBreakdown: quiet.summary.signalBreakdown.map((s) => ({ ...s, videosChecked: 0 })) },
      videos: quiet.videos.map((v) => ({ ...v, breakdown: v.breakdown.map((b) => ({ ...b, status: "no-data" as const })) })),
    };
    expect(problemState(stored("plan:titleTemplate", "titleTemplate"), noData)).toBe("unknown");
    expect(problemState(stored("video:vid00000001", "titleTemplate"), noData)).toBe("unknown");
    expect(verifyActionItems([stored("plan:titleTemplate", "titleTemplate")], noData).verify).toEqual([]);
  });

  it("reopens only items Tube Check verified itself, when the problem is back", () => {
    const items = [
      stored("plan:titleTemplate", "titleTemplate", { status: "done", verifiedAt: "2026-11-28T10:00:00Z" }),
      stored("video:vid00000001", "titleTemplate", { status: "done" }), // marked done by the user
      stored("video:vid00000001", "titleTemplate", { status: "wont_fix", verifiedAt: "2026-11-28T10:00:00Z" }),
    ];
    expect(verifyActionItems(items, result)).toEqual({ verify: [], reopen: ["plan:titleTemplate"] });
    expect(verifyActionItems(items, quiet)).toEqual({ verify: [], reopen: [] }); // still fixed: stays done
  });

  it("adds a dated note when an item is reopened, keeping the user's note and the length limit", () => {
    expect(reopenNote("", "7 Dec 2026")).toBe("Problem came back in the scan of 7 Dec 2026.");
    expect(reopenNote("  retitled  ", "7 Dec 2026")).toBe("retitled Problem came back in the scan of 7 Dec 2026.");
    expect(reopenNote("x".repeat(600), "7 Dec 2026").length).toBeLessThanOrEqual(500);
  });
});
