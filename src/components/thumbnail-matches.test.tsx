import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import type { RiskResult } from "@/lib/risk";
import { ReportView } from "./report-view";

afterEach(cleanup);

function withThumbnailReason(): RiskResult {
  const videos = result.videos.map((v, i) =>
    i !== 0
      ? v
      : {
          ...v,
          reasons: [
            ...v.reasons,
            {
              signal: "thumbnailTemplate" as const,
              strength: 0.6,
              message: "This thumbnail looks like 5 of your 9 other thumbnails (56%).",
              fix: "Vary the layout.",
              evidence: {
                signal: "thumbnailTemplate" as const,
                share: 0.56,
                matches: 5,
                hashed: 10,
                closest: [
                  { videoId: "a", title: "Alpha", thumbnailUrl: "https://i.ytimg.com/vi/a/hqdefault.jpg", alike: 0.97 },
                  { videoId: "b", title: "Beta", thumbnailUrl: "https://i.ytimg.com/vi/b/hqdefault.jpg", alike: 0.91 },
                  { videoId: "c", title: "Gamma", thumbnailUrl: "javascript:alert(1)", alike: 0.88 },
                ],
              },
            },
          ],
        },
  );
  return { ...result, videos };
}

describe("thumbnail matches in the report", () => {
  it("shows the video's thumbnail next to its closest matches with the percentage alike", () => {
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={withThumbnailReason()} />);
    const list = screen.getByRole("list", { name: "Thumbnails that look alike" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(within(items[0]).getByText("This video")).toBeInTheDocument();
    expect(items[1]).toHaveTextContent("97% alike");
    expect(items[2]).toHaveTextContent("91% alike");
    expect(items[3]).toHaveTextContent("88% alike");
    // Only https images are rendered; a stored non-https URL is dropped.
    const srcs = [...list.querySelectorAll("img")].map((i) => i.getAttribute("src"));
    expect(srcs).toContain("https://i.ytimg.com/vi/a/hqdefault.jpg");
    expect(srcs.some((s) => s?.startsWith("javascript:"))).toBe(false);
  });

  it("shows nothing extra when the signal did not fire", () => {
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    expect(screen.queryByRole("list", { name: "Thumbnails that look alike" })).toBeNull();
  });
});
