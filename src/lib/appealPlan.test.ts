import { describe, expect, it } from "vitest";
import {
  APPEAL_FIRST_WARNING,
  APPEAL_MAX_SECONDS,
  appealPlan,
  appealPlanMarkdown,
  appealSummary,
  clock,
  planSuggestsRemoval,
  type AppealScanSummary,
} from "./appealPlan";
import { buildReportMarkdown } from "./report";
import type { RiskResult, VideoRisk } from "./risk";
import type { Upload } from "./youtube";

function upload(n: number, title: string): Upload {
  const id = `vid0000000${n}`;
  return {
    videoId: id,
    title,
    description: "",
    publishedAt: `2026-01-0${n}T00:00:00Z`,
    durationSec: 600,
    viewCount: 100 * n,
    thumbnailUrl: "",
    isShort: false,
  };
}

const uploads = [upload(1, "Alpha video"), upload(2, "Beta video"), upload(3, "Gamma video"), upload(4, "Delta video")];

function video(n: number, extra: Partial<VideoRisk> = {}): VideoRisk {
  return {
    videoId: `vid0000000${n}`,
    score: 80 - n,
    level: "high",
    reasons: [],
    breakdown: [],
    plan: { fixFirst: [], scoreAfter: 10, levelAfter: "low" },
    inReviewerSet: true,
    reviewerReasons: [],
    ...extra,
  };
}

function dup(n: number, neighbour: number, similarity: number): VideoRisk["reasons"][number] {
  return {
    signal: "transcriptDuplicate",
    strength: similarity,
    message: "m",
    fix: "f",
    evidence: {
      signal: "transcriptDuplicate",
      similarity,
      neighbour: { videoId: `vid0000000${neighbour}`, title: uploads[neighbour - 1].title },
    },
  };
}

function result(videos: VideoRisk[], plan: { headline: string; action: string }[] = []): RiskResult {
  return {
    videos,
    summary: { plan: plan.map((p) => ({ signal: "uploadBurst", ...p })) },
  } as unknown as RiskResult;
}

const summary: AppealScanSummary = {
  channelTitle: "My Channel",
  channelUrl: "https://www.youtube.com/channel/UC123",
  reviewerVideos: [
    { videoId: "a", title: "Alpha video" },
    { videoId: "b", title: "Beta video" },
    { videoId: "c", title: "Gamma video" },
  ],
  pairs: [
    { a: { videoId: "a", title: "Alpha video" }, b: { videoId: "b", title: "Beta video" }, kind: "script", similarity: 0.91 },
    { a: { videoId: "c", title: "Gamma video" }, b: { videoId: "d", title: "Delta video" }, kind: "title", similarity: null },
  ],
  planRemovesVideos: false,
};

describe("appealPlan", () => {
  it("builds five timed steps that end before 5 minutes", () => {
    const plan = appealPlan(summary, "reused");
    expect(plan.steps.map((s) => s.range)).toEqual(["0:00–0:30", "0:30–1:30", "1:30–3:30", "3:30–4:30", "4:30–4:55"]);
    expect(plan.steps.map((s) => s.range)).toHaveLength(5);
    expect(plan.totalSec).toBeLessThan(APPEAL_MAX_SECONDS);
    for (let i = 1; i < plan.steps.length; i++) expect(plan.steps[i].startSec).toBe(plan.steps[i - 1].endSec);
  });

  it("fills in the channel name, URL, top 3 titles and the similar pairs", () => {
    const plan = appealPlan(summary, "reused");
    const [intro, , process, similar] = plan.steps;
    expect(intro.points.join(" ")).toContain('"My Channel"');
    expect(intro.points.join(" ")).toContain("https://www.youtube.com/channel/UC123");
    expect(process.points).toHaveLength(3);
    expect(process.points[0]).toContain('"Alpha video"');
    expect(process.points[2]).toContain('"Gamma video"');
    expect(similar.points).toHaveLength(2);
    expect(similar.points[0]).toContain("91% alike");
    expect(similar.points[1]).toContain("same title pattern");
    expect(plan.notes).toEqual([]);
  });

  it("handles fewer than 3 reviewer videos", () => {
    const plan = appealPlan({ ...summary, reviewerVideos: summary.reviewerVideos.slice(0, 1) }, "reused");
    const process = plan.steps[2].points.join("\n");
    expect(process).toContain('"Alpha video"');
    expect(process).not.toContain("Beta video");
    expect(process).toContain("most viewed");
    expect(plan.notes[0]).toMatch(/Only 1 video could be picked/);
    expect(plan.totalSec).toBeLessThan(APPEAL_MAX_SECONDS);

    const none = appealPlan({ ...summary, reviewerVideos: [] }, "reused");
    expect(none.steps[2].points).toHaveLength(1);
    expect(none.notes[0]).toMatch(/3 most viewed/);
  });

  it("handles a scan with no similar pairs", () => {
    const plan = appealPlan({ ...summary, pairs: [] }, "reused");
    expect(plan.steps[3].points).toHaveLength(1);
    expect(plan.steps[3].points[0]).toMatch(/no near-identical videos/);
    expect(plan.notes.some((n) => /no pair of videos/.test(n))).toBe(true);
  });

  it("words the policy step differently for reused and inauthentic", () => {
    const reused = appealPlan(summary, "reused").steps[1];
    const inauthentic = appealPlan(summary, "inauthentic").steps[1];
    expect(reused.title).toMatch(/reused content/);
    expect(reused.points.join(" ")).toMatch(/copied from other creators/);
    expect(inauthentic.title).toMatch(/inauthentic content/);
    expect(inauthentic.points.join(" ")).toMatch(/mass-produced/);
    expect(reused.points).not.toEqual(inauthentic.points);
  });

  it("includes the before-you-record checklist and never promises success", () => {
    const plan = appealPlan(summary, "reused");
    const text = plan.checklist.join("\n");
    expect(text).toMatch(/unlisted/);
    expect(text).toMatch(/under 5 minutes/);
    expect(text).toMatch(/first 30 seconds/);
    expect(text).toMatch(/not auto-generated/);
    expect(text).toMatch(/Don't delete or make private any video before a first appeal/);
    expect(text).toMatch(/project files, scripts/);
    expect(plan.disclaimer).toMatch(/Not affiliated with YouTube.*not a guarantee/);
  });

  it("warns to appeal first only when the plan removes videos and no appeal was made", () => {
    const removing = { ...summary, planRemovesVideos: true };
    expect(appealPlan(removing, "reused").warning).toBe(APPEAL_FIRST_WARNING);
    expect(appealPlan(removing, "reused", { alreadyAppealed: true }).warning).toBeNull();
    expect(appealPlan(summary, "reused").warning).toBeNull();
  });

  it("falls back to a generic channel URL step when the id is unknown", () => {
    const plan = appealPlan({ ...summary, channelUrl: null }, "reused");
    expect(plan.steps[0].points.join(" ")).toMatch(/address bar is visible/);
  });
});

describe("planSuggestsRemoval", () => {
  it("spots unlist, remove, merge, delete and private", () => {
    expect(planSuggestsRemoval([{ headline: "h", action: "Spread uploads out, and unlist or remove low-effort filler." }])).toBe(true);
    expect(planSuggestsRemoval([{ headline: "h", action: "Merge it with the video it duplicates." }])).toBe(true);
    expect(planSuggestsRemoval([{ headline: "Delete the old ones", action: "x" }])).toBe(true);
    expect(planSuggestsRemoval([{ headline: "h", action: "Rewrite the title." }])).toBe(false);
    expect(planSuggestsRemoval([])).toBe(false);
  });
});

describe("appealSummary", () => {
  it("takes the top 3 reviewer videos, script pairs first by similarity, without duplicates", () => {
    const r = result(
      [
        video(1, { reasons: [dup(1, 2, 0.7)] }),
        video(2, { reasons: [dup(2, 1, 0.7)] }),
        video(3, { reasons: [dup(3, 4, 0.95)] }),
        video(4, { inReviewerSet: false }),
      ],
      [{ headline: "Spread uploads", action: "unlist or remove filler" }],
    );
    const s = appealSummary({ channelTitle: "My Channel", channelId: "UC123", uploads, result: r });
    expect(s.channelUrl).toBe("https://www.youtube.com/channel/UC123");
    expect(s.reviewerVideos.map((v) => v.title)).toEqual(["Alpha video", "Beta video", "Gamma video"]);
    expect(s.pairs).toHaveLength(2);
    expect(s.pairs[0].similarity).toBe(0.95);
    expect(s.pairs[0].a.title).toBe("Gamma video");
    expect(s.pairs[1].similarity).toBe(0.7);
    expect(s.planRemovesVideos).toBe(true);
  });

  it("uses title patterns when there are no captions, and ignores a bad channel id", () => {
    const r = result([
      video(1, {
        reasons: [
          {
            signal: "titleTemplate",
            strength: 0.8,
            message: "m",
            fix: "f",
            evidence: {
              signal: "titleTemplate",
              pattern: "p",
              count: 3,
              total: 4,
              examples: [{ videoId: "vid00000002", title: "Beta video" }],
              distinct: [],
            },
          },
        ],
      }),
    ]);
    const s = appealSummary({ channelTitle: "C", channelId: "bad id/../", uploads, result: r });
    expect(s.channelUrl).toBeNull();
    expect(s.pairs).toEqual([
      { a: { videoId: "vid00000001", title: "Alpha video" }, b: { videoId: "vid00000002", title: "Beta video" }, kind: "title", similarity: null },
    ]);
    expect(s.planRemovesVideos).toBe(false);
  });
});

describe("Markdown export", () => {
  it("renders the plan, escaping titles", () => {
    const plan = appealPlan(
      { ...summary, reviewerVideos: [{ videoId: "a", title: "Top [10] *tips*" }], planRemovesVideos: true },
      "inauthentic",
    );
    const text = appealPlanMarkdown(plan).join("\n");
    expect(text).toContain("## Appeal video plan (inauthentic content)");
    expect(text).toContain(`> ${APPEAL_FIRST_WARNING}`);
    expect(text).toContain("- [ ] Upload a new video as unlisted");
    expect(text).toContain("**1:30–3:30");
    expect(text).toContain("Top \\[10\\] \\*tips\\*");
    expect(text).toContain("not a guarantee");
    expect(clock(295)).toBe("4:55");
  });

  it("is part of the full report export", () => {
    const r = result([video(1), video(2)]);
    const md = buildReportMarkdown({
      channelTitle: "My Channel",
      uploads,
      result: {
        ...r,
        summary: {
          ...r.summary,
          overallLevel: "high",
          overallScore: 70,
          inputsUsed: ["uploads"],
          inputsNote: "n",
          scoreExplanation: "s",
          levels: [],
          signalBreakdown: [],
          findings: [],
          avoid: [],
        },
      } as unknown as RiskResult,
    });
    expect(md).toContain("## Appeal video plan (reused content)");
    expect(md.indexOf("## Appeal video plan")).toBeLessThan(md.indexOf("## All videos, riskiest first"));
  });
});
