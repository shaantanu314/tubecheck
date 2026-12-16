import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import { ReportView } from "./report-view";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The score badge's text is split over several spans, so match on the badge element's full text. */
const badge = (text: string) => (_: string, el: Element | null) =>
  el?.tagName === "SPAN" && el.textContent === text;

function ranked() {
  return within(screen.getByRole("list", { name: "Ranked videos" }));
}

/** The top-level video cards (not the reasons nested inside them). */
function videoCards() {
  const list = screen.getByRole("list", { name: "Ranked videos" });
  return within(list)
    .getAllByRole("listitem")
    .filter((li) => li.parentElement === list);
}

describe("ReportView", () => {
  it("shows an Against YouTube's rules row per bucket, linking to /policy", () => {
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    const section = within(screen.getByRole("region", { name: "Against YouTube's rules" }));
    expect(section.getAllByRole("listitem").filter((li) => li.textContent?.includes("What YouTube says"))).toHaveLength(4);
    expect(section.getByText("Generic or repetitive content")).toBeInTheDocument();
    expect(section.getAllByText(/Risk found/)).toHaveLength(1);
    expect(section.getAllByText(/Not checked/)).toHaveLength(3);
    const links = section.getAllByRole("link", { name: "What YouTube says about this" });
    expect(links.map((a) => a.getAttribute("href"))).toContain("/policy#reused-h");
  });

  it("adds a Shorts reach row only when at least half of the uploads are Shorts", () => {
    const { unmount } = render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    expect(screen.queryByText("Shorts reach (recommendations)")).not.toBeInTheDocument();
    unmount();
    const shorts = uploads.map((u) => ({ ...u, isShort: true }));
    render(<ReportView channelTitle="My Channel" uploads={shorts} result={result} />);
    const section = within(screen.getByRole("region", { name: "Against YouTube's rules" }));
    expect(section.getByText("Shorts reach (recommendations)")).toBeInTheDocument();
    expect(section.getByText(/About reach, not payment/)).toBeInTheDocument();
    expect(section.getByText("Did you add your own voice or commentary?")).toBeInTheDocument();
    expect(section.getByRole("link", { name: "What we know about Shorts reach" })).toHaveAttribute("href", "/policy#shorts-reach-h");
  });

  it("renders the summary card, reviewer set, ranked list and disclaimer", () => {
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    expect(screen.getByRole("heading", { name: "Report for My Channel" })).toBeInTheDocument();
    expect(
      screen.getByText("Estimate based on YouTube's published policies. Not affiliated with YouTube; not a monetization decision."),
    ).toBeInTheDocument();

    const summary = within(screen.getByRole("region", { name: "Summary" }));
    expect(summary.getByText(badge("High · 56 out of 100"))).toBeInTheDocument();
    expect(summary.getByText(/Inputs used: public upload data, caption files/)).toBeInTheDocument();
    expect(summary.getByText(/5 of your 8 videos share the title pattern/)).toBeInTheDocument();
    expect(summary.getByText("Only your long-form videos are affected (5 of 6).")).toBeInTheDocument();

    const reviewer = within(screen.getByRole("list", { name: "Reviewer set" }));
    expect(reviewer.getAllByRole("listitem")).toHaveLength(2);
    expect(reviewer.getByText("most viewed")).toBeInTheDocument();

    const items = videoCards();
    expect(items).toHaveLength(3);
    const link = within(items[0]).getByRole("link", { name: /Top 10 \[facts\] you didn't know/ });
    expect(link).toHaveAttribute("href", "https://www.youtube.com/watch?v=vid00000001");
    expect(within(items[0]).getByText(badge("High · 72 out of 100"))).toBeInTheDocument();
    expect(within(items[0]).getByText("1 reason and fixes")).toBeInTheDocument();
    expect(within(items[0]).getByText("Rewrite the title.")).toBeInTheDocument();
  });

  it("explains the score, shows the plan with links and the avoid list", () => {
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    const summary = within(screen.getByRole("region", { name: "Summary" }));
    expect(summary.getByText(/average of the 2 videos a reviewer is most likely to open first/)).toBeInTheDocument();
    expect(summary.getByText("Levels: Low 0–29, Medium 30–54, High 55–100.")).toBeInTheDocument();
    expect(summary.getByText(/weight 25 · flagged on 1 of 3 checked/)).toBeInTheDocument();

    const plan = within(screen.getByRole("heading", { name: "What to do, in order" }).closest("section")!);
    expect(plan.getByText(/Many titles follow the same template \(1 video\)/)).toBeInTheDocument();
    expect(plan.getByRole("link", { name: /Top 10 \[facts\] you didn't know/ })).toHaveAttribute(
      "href",
      "https://www.youtube.com/watch?v=vid00000001",
    );
    expect(plan.getByText("Overall score after this step: about 56 → 20 (Low)")).toBeInTheDocument();

    const avoid = within(screen.getByRole("heading", { name: "Keep avoiding" }).closest("section")!);
    expect(avoid.getByText(/Don't build more than 2 titles from the same template/)).toBeInTheDocument();
  });

  it("shows a 'Why this score' breakdown and the fix-first line on each video, with text as well as colour", () => {
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    const items = videoCards();
    const first = within(items[0]);
    expect(first.getByRole("table", { name: "Why this score (72 out of 100)" })).toBeInTheDocument();
    const rows = first.getAllByRole("row");
    expect(rows).toHaveLength(11); // header + ten signals
    expect(within(rows[1]).getByText(/Fired/)).toBeInTheDocument();
    expect(within(rows[1]).getByText("72 / 100")).toBeInTheDocument();
    expect(within(rows[4]).getByText(/No data/)).toBeInTheDocument();
    expect(within(rows[4]).getByText("Add caption files for this video.")).toBeInTheDocument();
    expect(within(rows[4]).getByText("n/a")).toBeInTheDocument();
    expect(first.getByText("Fix Title template first: could drop from High 72 to about Low 0.")).toBeInTheDocument();
  });

  it("shows the evidence behind each reason as text, collapsed until opened", () => {
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    const first = within(videoCards()[0]);
    const evidence = first.getByText("See evidence").closest("details")!;
    expect(evidence).not.toHaveAttribute("open");
    expect(within(evidence).getByText("Pattern: “top [number] […] you didnt know” (5 of 8 videos)")).toBeInTheDocument();
    expect(within(evidence).getByText("Same pattern: “Top 7 *Dogs* You Didn't Know”")).toBeInTheDocument();
    expect(first.getByText("5 of your 8 videos are titled with the same pattern.")).toBeInTheDocument();
    // Rendered as text: nothing in the title becomes markup.
    expect(evidence.querySelector("b, a, em")).toBeNull();
  });

  it("links the example videos under each finding", () => {
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    const summary = within(screen.getByRole("region", { name: "Summary" }));
    expect(summary.getByText(/Look at:/)).toBeInTheDocument();
    expect(summary.getByRole("link", { name: /Top 10 \[facts\] you didn't know/ })).toHaveAttribute(
      "href",
      "https://www.youtube.com/watch?v=vid00000001",
    );
  });

  it("filters by risk and by format", () => {
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    const count = () => ranked().getAllByRole("link").length;
    expect(count()).toBe(3);

    fireEvent.click(screen.getByRole("button", { name: "High" }));
    expect(screen.getByRole("button", { name: "High" })).toHaveAttribute("aria-pressed", "true");
    expect(count()).toBe(1);
    expect(screen.getByText("Showing 1 of 3 videos.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reviewer set" }));
    expect(count()).toBe(2);

    fireEvent.click(screen.getByRole("button", { name: "Shorts" }));
    expect(count()).toBe(1);
    expect(ranked().getByRole("link", { name: /Quick tip/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "High" }));
    expect(screen.getByText("No videos match these filters.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByRole("button", { name: "Long-form" }));
    expect(count()).toBe(2);
  });

  it("downloads a Markdown file with the summary, top videos and disclaimer, built in the browser", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    let blob: Blob | undefined;
    URL.createObjectURL = vi.fn((b: Blob | MediaSource) => {
      blob = b as Blob;
      return "blob:fake";
    });
    URL.revokeObjectURL = vi.fn();
    const clicked: { download: string; href: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ download: this.download, href: this.href });
    });

    vi.useFakeTimers();
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    fireEvent.click(screen.getByRole("button", { name: "Export report" }));

    // The object URL must outlive the click: Safari starts the download asynchronously.
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(999);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:fake");
    vi.useRealTimers();

    expect(clicked).toEqual([{ download: "tubecheck-my-channel.md", href: "blob:fake" }]);
    expect(blob).toBeDefined();
    const text = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsText(blob!);
    });
    await waitFor(() => expect(text).toContain("## Summary"));
    expect(text).toContain("**Overall level:** High (56/100)");
    expect(text).toContain("Top 10");
    expect(text).toContain("## What to do, in order");
    expect(text).toContain("Why this score:");
    expect(text).toContain("Not affiliated with YouTube; not a monetization decision.");
    expect(f).not.toHaveBeenCalled();
  });

  it("shows friendly empty states", () => {
    render(
      <ReportView
        channelTitle="Quiet"
        uploads={uploads}
        result={{ videos: [result.videos[2]], summary: { ...result.summary, findings: [], plan: [], avoid: [] } }}
      />,
    );
    expect(screen.getByText("No widespread issues found.")).toBeInTheDocument();
    expect(screen.getByText("Nothing to fix: no signal added to any score.")).toBeInTheDocument();
    expect(screen.getByText("No videos picked.")).toBeInTheDocument();
    expect(screen.getByText("No issues found")).toBeInTheDocument();
  });
});

describe("ReportView appeal plan", () => {
  it("shows the appeal video plan and switches the policy wording", () => {
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} channelId="UC1234567890" />);
    const section = within(screen.getByRole("region", { name: "Appeal video plan" }));
    expect(section.getByRole("heading", { name: "Appeal video plan" })).toBeInTheDocument();
    expect(section.getByText(/https:\/\/www\.youtube\.com\/channel\/UC1234567890/)).toBeInTheDocument();
    expect(section.getByText(/copied from other creators/)).toBeInTheDocument();
    fireEvent.click(section.getByRole("radio", { name: "Inauthentic content" }));
    expect(section.getByText(/mass-produced or repetitive videos/)).toBeInTheDocument();
    expect(section.getByText(/Don't delete or make private any video before a first appeal/)).toBeInTheDocument();
    expect(section.getByText(/not a guarantee/)).toBeInTheDocument();
  });
});
