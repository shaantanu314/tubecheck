import { describe, expect, it } from "vitest";
import {
  buildReportMarkdown,
  coverageText,
  DISCLAIMER,
  estimateText,
  filterRows,
  fixFirstText,
  levelRangesText,
  reportFileName,
  reportRows,
  reviewerRows,
} from "./report";
import type { RiskResult } from "./risk";
import { result, uploads } from "@/test/reportFixture";

describe("report rows and filters", () => {
  const rows = reportRows(uploads, result);

  it("joins results to uploads in ranked order and skips unknown videos", () => {
    expect(rows.map((r) => r.upload.videoId)).toEqual(["vid00000001", "vid00000002", "vid00000003"]);
    const extra: RiskResult = { ...result, videos: [...result.videos, { ...result.videos[2], videoId: "gone" }] };
    expect(reportRows(uploads, extra)).toHaveLength(3);
  });

  it("filters by risk and by format", () => {
    const ids = (f: ReturnType<typeof filterRows>) => f.map((r) => r.upload.videoId);
    expect(ids(filterRows(rows, "all", "all"))).toHaveLength(3);
    expect(ids(filterRows(rows, "high", "all"))).toEqual(["vid00000001"]);
    expect(ids(filterRows(rows, "reviewer", "all"))).toEqual(["vid00000001", "vid00000002"]);
    expect(ids(filterRows(rows, "all", "shorts"))).toEqual(["vid00000002"]);
    expect(ids(filterRows(rows, "all", "long"))).toEqual(["vid00000001", "vid00000003"]);
    expect(ids(filterRows(rows, "reviewer", "long"))).toEqual(["vid00000001"]);
    expect(ids(filterRows(rows, "high", "shorts"))).toEqual([]);
    expect(reviewerRows(rows)).toHaveLength(2);
  });
});

describe("buildReportMarkdown", () => {
  const md = buildReportMarkdown({ channelTitle: "My *Channel*", uploads, result, generatedOn: "2026-12-02" });

  it("has an Against YouTube's rules section with every bucket, its score and what to check", () => {
    expect(md).toContain("## Against YouTube's rules");
    expect(md).toContain("### Generic or repetitive content: Risk found");
    expect(md).toContain("- **Bucket score:** 36/100");
    expect(md).toContain("- **Videos driving it:** [Top 10 \\[facts\\] you didn't know](https://www.youtube.com/watch?v=vid00000001)");
    expect(md).toContain("### Reused content: Not checked");
    expect(md).toContain("- **To check it:** Add caption files for this video.");
    expect(md).toContain("### Unsatisfying or off-putting content: Not checked");
    expect(md).toContain("- **Bucket score:** —");
    expect(md).toContain("- **Check this yourself:**");
    expect(md).toContain("- More: /policy#off-putting-h");
    expect(md).toContain("### AI personas related to sensitive topics: Not checked");
  });

  it("adds a Shorts reach row to the export only for Shorts-heavy channels", () => {
    expect(md).not.toContain("Shorts reach");
    const shorts = uploads.map((u) => ({ ...u, isShort: true }));
    const out = buildReportMarkdown({ channelTitle: "C", uploads: shorts, result, generatedOn: "2026-12-02" });
    expect(out).toContain("### Shorts reach (recommendations): Risk found");
    expect(out).toContain("About reach, not payment.");
    expect(out).toContain("may be recommended less");
    expect(out).toContain("- More: /policy#shorts-reach-h");
  });

  it("contains the summary, reviewer set, ranked videos with fixes and the disclaimer", () => {
    expect(md).toContain("# Tube Check report: My \\*Channel\\*");
    expect(md).toContain("**Overall level:** High (56/100)");
    expect(md).toContain("**Inputs used:** public upload data, caption files");
    expect(md).toContain("### What we noticed");
    // Square brackets in the pattern are escaped so they can't turn into a Markdown link.
    expect(md).toContain("1. 5 of your 8 videos share the title pattern “top \\[number\\] \\[…\\] you didnt know”. Only your long-form videos are affected (5 of 6).");
    expect(md).toContain("   - Examples: [Top 10 \\[facts\\] you didn't know](https://www.youtube.com/watch?v=vid00000001)");
    expect(md).toContain("## Reviewer is likely to look at these first");
    expect(md).toContain("(most viewed)");
    expect(md).toContain("### 1. [Top 10 \\[facts\\] you didn't know](https://www.youtube.com/watch?v=vid00000001)");
    expect(md).toContain("Score 72/100 (High)");
    expect(md).toContain("- 5 of your 8 videos are titled with the same pattern.");
    expect(md).toContain("  - Fix: Rewrite the title.");
    expect(md).toContain("  - Evidence:");
    expect(md).toContain("    - Same pattern: “Top 7 \\*Dogs\\* You Didn't Know”");
    expect(md).toContain("Score 40/100 (Medium), Short");
    expect(md).toContain("No issues found for this video.");
  });

  it("explains the score, lists the steps in order and what to keep avoiding", () => {
    expect(md).toContain("### How the score is made");
    expect(md).toContain("Levels: Low 0–29, Medium 30–54, High 55–100.");
    expect(md).toContain("| Title template | 25 | 1 of 3 checked |");
    expect(md).toContain("## What to do, in order");
    expect(md).toContain("1. **Many titles follow the same template** (1 video).");
    expect(md).toContain("   - Start with: [Top 10 \\[facts\\] you didn't know](https://www.youtube.com/watch?v=vid00000001)");
    expect(md).toContain("   - Overall score after this step: about 56 → 20 (Low)");
    expect(md).toContain("## Keep avoiding");
    expect(md).toContain("- Don't build more than 2 titles from the same template");
  });

  it("shows each video's breakdown and what to fix first", () => {
    expect(md).toContain("Why this score:");
    expect(md).toContain("- Title template: 72 of 100 points, fired");
    expect(md).toContain("- Repeated script: no data (Add caption files for this video.)");
    expect(md).toContain("Fix Title template first: could drop from High 72 to about Low 0.");
  });

  it("shows the disclaimer at the top and the bottom", () => {
    expect(md.split(DISCLAIMER)).toHaveLength(3);
    expect(DISCLAIMER).toBe(
      "Estimate based on YouTube's published policies. Not affiliated with YouTube; not a monetization decision.",
    );
  });

  it("says so when there are no issues or reviewer picks", () => {
    const empty = buildReportMarkdown({
      channelTitle: "X",
      uploads,
      result: { videos: [result.videos[2]], summary: { ...result.summary, findings: [] } },
    });
    expect(empty).toContain("No widespread issues found.");
    expect(empty).toContain("No videos picked.");
  });

  it("says so when there is nothing to fix or avoid", () => {
    const clean = buildReportMarkdown({
      channelTitle: "X",
      uploads,
      result: { videos: [result.videos[2]], summary: { ...result.summary, plan: [], avoid: [] } },
    });
    expect(clean).toContain("Nothing to fix: no signal added to any score.");
    expect(clean).toContain("Nothing flagged. Keep titles, descriptions and lengths varied.");
  });
});

describe("Markdown escaping of the creator's own text", () => {
  const tricky = "Top 10 *bold* [link](http://evil.example) | pipe `code` <b>x</b>";
  const upload = { ...uploads[0], title: tricky };
  const res: RiskResult = {
    ...result,
    videos: [
      {
        ...result.videos[0],
        reasons: [
          {
            signal: "uploadBurst",
            strength: 1,
            message: `5 videos went up within 24 hours of this one, including ${tricky}.`,
            fix: `Hold back ${tricky}.`,
            evidence: {
              signal: "uploadBurst",
              count: 5,
              others: [{ videoId: "x", title: tricky, publishedAt: "2026-06-01T00:00:00Z" }],
              from: "2026-06-01",
              to: "2026-06-01",
            },
          },
        ],
      },
    ],
    summary: {
      ...result.summary,
      findings: [{ signal: "uploadBurst", headline: `Bursts such as ${tricky}`, formatNote: null, examples: ["vid00000001"], videosAffected: 1 }],
    },
  };
  const md = buildReportMarkdown({ channelTitle: "X", uploads: [upload], result: res });
  const escaped = "Top 10 \\*bold\\* \\[link\\](http://evil.example) \\| pipe \\`code\\` \\<b\\>x\\</b\\>";

  it("escapes emphasis, links, pipes, code and HTML in messages, fixes, evidence and findings", () => {
    expect(md).toContain(`including ${escaped}.`);
    expect(md).toContain(`  - Fix: Hold back ${escaped}.`);
    expect(md).toContain(`    - 2026-06-01: “${escaped}”`);
    expect(md).toContain(`1. Bursts such as ${escaped}`);
    expect(md).not.toMatch(/(^|[^\\])\[link\]\(/m);
    expect(md).not.toMatch(/(^|[^\\])<b>/m);
  });

  it("keeps ordinary punctuation readable", () => {
    expect(md).toContain("within 24 hours of this one");
    expect(md).not.toContain("24\\ hours");
  });
});

describe("report text helpers", () => {
  it("formats level ranges and estimates", () => {
    expect(levelRangesText(result.summary.levels)).toBe("Low 0–29, Medium 30–54, High 55–100");
    expect(estimateText(41, { scoreAfter: 22, levelAfter: "low" })).toBe("about 41 → 22 (Low)");
  });

  it("writes the fix-first sentence, joining several signals", () => {
    const v = result.videos[0];
    expect(fixFirstText(v)).toBe("Fix Title template first: could drop from High 72 to about Low 0.");
    const two = { ...v, plan: { ...v.plan, fixFirst: ["titleTemplate", "uploadBurst"] as const } };
    expect(fixFirstText({ ...two, plan: { ...two.plan, fixFirst: [...two.plan.fixFirst] } })).toContain(
      "Fix Title template and Upload burst first",
    );
    expect(fixFirstText(result.videos[1])).toBe("");
  });
});

describe("reportFileName", () => {
  it("makes a safe file name", () => {
    expect(reportFileName("My Channel! / 2026")).toBe("tubecheck-my-channel-2026.md");
    expect(reportFileName("???")).toBe("tubecheck-report.md");
  });
});

describe("Markdown export with the AI analysis", () => {
  const ai = {
    videos: [{ videoId: "vid00000001", assessment: "Reads like *template* output.", changes: ["Name the topic."] }],
    summary: { patterns: [{ title: "Template titles", detail: "Five share a skeleton." }], plan: ["Retitle first."], dataNote: "" },
  };

  it("adds a labelled AI section and per-video notes only when an analysis is given", () => {
    const without = buildReportMarkdown({ channelTitle: "C", uploads, result });
    expect(without).not.toContain("AI-written");
    const md = buildReportMarkdown({ channelTitle: "C", uploads, result, ai });
    expect(md).toContain("## Detailed AI analysis (AI-written, check before acting)");
    expect(md).toContain("Template titles");
    expect(md).toContain("Retitle first.");
    expect(md).toContain("AI analysis (AI-written, check before acting): Reads like \\*template\\* output.");
    expect(md).toContain("- Name the topic.");
  });
});

describe("coverageText", () => {
  it("says nothing when every video was scanned or coverage is unknown", () => {
    expect(coverageText(undefined)).toBe("");
    expect(coverageText({ total: 150, listed: 150, newest: 150, extra: 0 })).toBe("");
    expect(coverageText({ total: 200, listed: 200, newest: 200, extra: 0 })).toBe("");
  });

  it("names the newest scanned, the total and the all-time most viewed added", () => {
    expect(coverageText({ total: 1234, listed: 1000, newest: 200, extra: 5 }, 5)).toBe(
      "Scanned the newest 200 of 1,234 videos, plus your 5 most viewed of the newest 1,000.",
    );
    expect(coverageText({ total: 450, listed: 450, newest: 200, extra: 5 }, 5)).toBe(
      "Scanned the newest 200 of 450 videos, plus your 5 most viewed of all time.",
    );
  });

  it("handles most viewed videos that were already among the newest", () => {
    expect(coverageText({ total: 450, listed: 450, newest: 200, extra: 2 }, 5)).toBe(
      "Scanned the newest 200 of 450 videos, plus 2 older videos from your 5 most viewed of all time.",
    );
    expect(coverageText({ total: 450, listed: 450, newest: 200, extra: 0 }, 5)).toBe(
      "Scanned the newest 200 of 450 videos. Your 5 most viewed are already among them.",
    );
  });
});
