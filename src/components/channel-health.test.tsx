import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { buildHealth, type HealthScan } from "@/lib/health";
import { scoreChannel, type CaptionMetrics } from "@/lib/risk";
import type { Upload } from "@/lib/youtube";
import { ChannelHealthPanel } from "./channel-health";
import { ReportView } from "./report-view";
import { TrendLine } from "./trend-line";

afterEach(cleanup);

const NOW = Date.parse("2026-12-01T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const up = (i: number, over: Partial<Upload> = {}): Upload => ({
  videoId: `vid${String(i).padStart(8, "0")}`,
  title: `Top ${i + 3} things You Didn't Know`,
  description: "Subscribe for more!\nFollow us on everything\nAll clips belong to their owners",
  publishedAt: new Date(NOW - i * 3600_000).toISOString(),
  durationSec: 600,
  viewCount: 100 - i,
  thumbnailUrl: "",
  isShort: false,
  ...over,
});
const risky = Array.from({ length: 8 }, (_, i) => up(i));
const varied = Array.from({ length: 8 }, (_, i) =>
  up(i, { title: `Different title number ${i} about ${["tap", "bread", "bikes", "cello", "radio", "maps", "tides", "shelves"][i]}`, description: `Own words ${i}`, durationSec: 200 + i * 130, publishedAt: new Date(NOW - i * 9 * DAY).toISOString() }),
);
const caps = (u: Upload[]): CaptionMetrics[] => u.map((x) => ({ videoId: x.videoId, wordsPerMinute: 150, transcriptNeighbour: 0.1 }));
const scan = (id: string, at: string, u: Upload[], c?: CaptionMetrics[]): HealthScan => ({ id, scannedAt: at, uploads: u, result: scoreChannel({ uploads: u, captions: c }) });

const a = scan("a".repeat(24), "2026-11-28T10:00:00Z", risky);
const b = scan("b".repeat(24), "2026-12-04T10:00:00Z", varied, caps(varied));

describe("ChannelHealthPanel", () => {
  it("first scan: shows the score, an empty-state hint and no trend", () => {
    const h = buildHealth([a], a.id)!;
    render(<ChannelHealthPanel health={h} channelId="UC123" />);
    expect(screen.getByText(String(h.health))).toBeInTheDocument();
    expect(screen.getByText("Scan again after fixing things to see progress.")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /Health across saved scans/ })).not.toBeInTheDocument();
    const tiles = within(screen.getByRole("list", { name: "Health metrics" }));
    expect(tiles.getAllByRole("listitem")).toHaveLength(7);
    expect(tiles.getAllByText("Upload captions or connect YouTube to see this.")).toHaveLength(2);
  });

  it("second scan: delta since the previous scan, trend lines and tile changes", () => {
    const h = buildHealth([a, b], b.id)!;
    render(<ChannelHealthPanel health={h} channelId="UC123" />);
    expect(screen.getByText(new RegExp(`Up ${h.delta} since 28 Nov 2026`))).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Health across saved scans, oldest to newest: \d+, \d+/ })).toBeInTheDocument();
    expect(screen.getAllByText("Down from 100%: better", { exact: false }).length).toBeGreaterThan(0);
  });

  it("each tile links to the videos behind it", () => {
    const h = buildHealth([a], a.id)!;
    render(<ChannelHealthPanel health={h} channelId="UC123" />);
    const tile = h.tiles.find((t) => t.id === "titleTemplate")!;
    const n = tile.videoIds.length;
    expect(n).toBeGreaterThan(0);
    const link = screen.getByRole("link", { name: new RegExp(`Show the ${n} videos? behind Videos on a shared title template`) });
    expect(link).toHaveAttribute("href", `/dashboard/UC123?scan=${a.id}&focus=titleTemplate#videos`);
  });
});

describe("change arrows", () => {
  const withWpm = (id: string, at: string, wpm: number) =>
    scan(id.repeat(24), at, varied, caps(varied).map((c) => ({ ...c, wordsPerMinute: wpm })));
  const slow = withWpm("c", "2026-11-28T10:00:00Z", 60);
  const fast = withWpm("d", "2026-12-04T10:00:00Z", 150);
  const line = (container: HTMLElement, text: string) => [...container.querySelectorAll("p")].find((p) => p.textContent?.includes(text))!;

  it("narration going up is an improvement: ▲ in the better colour, matching the words \"Up from … better\"", () => {
    const h = buildHealth([slow, fast], fast.id)!;
    const change = h.tiles.find((t) => t.id === "narration")!.change!;
    expect(change).toMatchObject({ direction: "better", moved: "up" });
    expect(change.text).toBe("Up from 60 words/min: better");
    const { container } = render(<ChannelHealthPanel health={h} channelId="UC123" />);
    const p = line(container, change.text);
    expect(p.textContent).toContain("▲");
    expect(p.textContent).not.toContain("▼");
    expect(p.className).toContain("text-risk-low");
  });

  it("narration going down is a regression: ▼ in the worse colour, matching \"Down from … worse\"", () => {
    const h = buildHealth([fast, slow], slow.id)!;
    const change = h.tiles.find((t) => t.id === "narration")!.change!;
    expect(change).toMatchObject({ direction: "worse", moved: "down" });
    expect(change.text).toBe("Down from 150 words/min: worse");
    const { container } = render(<ChannelHealthPanel health={h} channelId="UC123" />);
    const p = line(container, change.text);
    expect(p.textContent).toContain("▼");
    expect(p.className).toContain("text-risk-high");
  });
});

describe("TrendLine", () => {
  it("has a text alternative listing the values", () => {
    render(<TrendLine values={[10, 20, 15]} label="Thing" />);
    expect(screen.getByRole("img", { name: "Thing, oldest to newest: 10, 20, 15" })).toBeInTheDocument();
  });
  it("draws a single value without a line", () => {
    const { container } = render(<TrendLine values={[40]} label="One" domain={[0, 100]} />);
    expect(container.querySelector("polyline")).toBeNull();
    expect(container.querySelector("circle")).not.toBeNull();
  });
});

describe("ReportView focus", () => {
  it("narrows the video list to the focused videos and offers a way back", () => {
    const wanted = a.result.videos.slice(0, 2).map((v) => v.videoId);
    render(
      <ReportView
        channelTitle="C"
        uploads={a.uploads}
        result={a.result}
        focus={{ label: "Duplicate things", videoIds: wanted, clearHref: "/dashboard/UC123?scan=x#videos" }}
      />,
    );
    expect(screen.getByText(/Only the videos behind “Duplicate things”/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Show all videos" })).toHaveAttribute("href", "/dashboard/UC123?scan=x#videos");
    expect(screen.getByText("Showing 2 of 8 videos.")).toBeInTheDocument();
  });
});
