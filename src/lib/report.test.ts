import { describe, expect, it } from "vitest";
import { buildReportMarkdown, DISCLAIMER, filterRows, reportFileName, reportRows, reviewerRows } from "./report";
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

  it("contains the summary, reviewer set, ranked videos with fixes and the disclaimer", () => {
    expect(md).toContain("# Tube Check report: My \\*Channel\\*");
    expect(md).toContain("**Overall level:** High (56/100)");
    expect(md).toContain("**Inputs used:** public upload data, caption files");
    expect(md).toContain("1. Many titles follow the same template (3 of 3 videos).");
    expect(md).toContain("## Reviewer is likely to look at these first");
    expect(md).toContain("(most viewed)");
    expect(md).toContain("### 1. [Top 10 \\[facts\\] you didn't know](https://www.youtube.com/watch?v=vid00000001)");
    expect(md).toContain("Score 72/100 (High)");
    expect(md).toContain("  - Fix: Rewrite the title.");
    expect(md).toContain("Score 40/100 (Medium), Short");
    expect(md).toContain("No issues found for this video.");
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
      result: { videos: [result.videos[2]], summary: { ...result.summary, topIssues: [] } },
    });
    expect(empty).toContain("No widespread issues found.");
    expect(empty).toContain("No videos picked.");
  });
});

describe("reportFileName", () => {
  it("makes a safe file name", () => {
    expect(reportFileName("My Channel! / 2026")).toBe("tubecheck-my-channel-2026.md");
    expect(reportFileName("???")).toBe("tubecheck-report.md");
  });
});
