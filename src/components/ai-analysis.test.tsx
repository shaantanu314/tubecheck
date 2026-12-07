import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import { ReportView } from "./report-view";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const answer = {
  videos: [
    { videoId: "vid00000001", assessment: "Uses the same skeleton as four other titles.", changes: ["Name the topic.", "Add a fresh intro."] },
  ],
  summary: {
    patterns: [{ title: "Template titles", detail: "Five of eight titles share a skeleton." }],
    plan: ["Retitle the five template videos."],
    dataNote: "Only 3 videos were sent, so this is a thin sample.",
  },
};

const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("AI analysis in the report", () => {
  it("explains what is sent and does not call the API until the button is clicked", () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} captionTexts={{ vid00000001: "secret words" }} />);
    const panel = within(screen.getByRole("region", { name: "Detailed AI analysis" }));
    expect(panel.getByText(/What is sent/)).toBeInTheDocument();
    expect(panel.getByText(/1,500 characters of the caption text you added for 1 of them/)).toBeInTheDocument();
    expect(panel.getByRole("button", { name: "Get detailed AI analysis" })).toBeInTheDocument();
    expect(panel.getByText(/We don't store it\. It is processed by our AI provider, OpenRouter/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing is stored/)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("says no caption text is sent when none was added", () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    expect(screen.getByText(/No caption text is sent/)).toBeInTheDocument();
  });

  it("sends titles, evidence and caption text on click, then shows labelled results in the summary and the video card", async () => {
    const f = vi.fn(async () => jsonRes({ analysis: answer }));
    vi.stubGlobal("fetch", f);
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} captionTexts={{ vid00000001: "secret words" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Get detailed AI analysis" }));
    expect(screen.getByRole("button", { name: "Analyzing…" })).toBeDisabled();

    expect(await screen.findByText("The biggest patterns")).toBeInTheDocument();
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/analyze");
    const sent = JSON.parse(init.body as string);
    expect(sent.videos[0].captionExcerpt).toBe("secret words");
    expect(JSON.stringify(sent)).toContain("you didnt know");

    const panel = within(screen.getByRole("region", { name: "Detailed AI analysis" }));
    expect(panel.getAllByText("AI-written, check before acting").length).toBeGreaterThan(0);
    expect(panel.getByText("Retitle the five template videos.")).toBeInTheDocument();
    expect(panel.getByText(/thin sample/)).toBeInTheDocument();

    const list = screen.getByRole("list", { name: "Ranked videos" });
    expect(within(list).getByText("Uses the same skeleton as four other titles.")).toBeInTheDocument();
    expect(within(list).getByText("Add a fresh intro.")).toBeInTheDocument();
    // The heuristic level is untouched.
    expect(within(list).getAllByText("High").length).toBeGreaterThan(0);
  });

  it("shows the server's error and keeps the heuristic report working when the call fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ error: "AI analysis isn't switched on yet. Your report works as before." }, 503)));
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    fireEvent.click(screen.getByRole("button", { name: "Get detailed AI analysis" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("isn't switched on yet");
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(screen.getByRole("list", { name: "Ranked videos" })).toBeInTheDocument();
    expect(screen.getByText(/5 of your 8 videos share the title pattern/)).toBeInTheDocument();
  });

  it("shows a friendly message on network failure or an unusable response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    fireEvent.click(screen.getByRole("button", { name: "Get detailed AI analysis" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't reach the AI analysis");

    vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ analysis: { nope: true } })));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("didn't work this time"));
  });

  it("includes the AI text in the Markdown export", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ analysis: answer })));
    let exported = "";
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => { void b.text().then((t) => (exported = t)); return "blob:x"; }, revokeObjectURL: () => {} }));
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    fireEvent.click(screen.getByRole("button", { name: "Get detailed AI analysis" }));
    await screen.findByText("The biggest patterns");
    fireEvent.click(screen.getByRole("button", { name: "Export report" }));
    await waitFor(() => expect(exported).toContain("Detailed AI analysis (AI-written, check before acting)"));
    expect(exported).toContain("Uses the same skeleton as four other titles.");
  });
});

describe("AI analysis with the free deep audit", () => {
  const selected = [uploads[0].videoId];

  it("sends only the selected videos and the channel id, and says so", async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => jsonRes({ analysis: answer }));
    vi.stubGlobal("fetch", f);
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} deepAudit={{ channelId: "UCabcdefghijklmnopqrstuv", selected }} />);
    expect(screen.getByText(/the 1 deep-audit video, the title/)).toBeInTheDocument();
    expect(screen.getByText(/5 videos per channel every 30 days/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Get detailed AI analysis" }));
    await waitFor(() => expect(f).toHaveBeenCalled());
    const sent = JSON.parse(String(f.mock.calls[0][1]!.body));
    expect(sent.channelId).toBe("UCabcdefghijklmnopqrstuv");
    expect(sent.videos.map((v: { videoId: string }) => v.videoId)).toEqual(selected);
  });

  it("shows a locked row on every video outside the selection, and none on the selected one", () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} deepAudit={{ channelId: "UCabcdefghijklmnopqrstuv", selected }} />);
    expect(screen.getAllByText(/Deep audit — Pro \(coming soon\)/)).toHaveLength(uploads.length - 1);
    const cards = within(screen.getByRole("list", { name: "Ranked videos" })).getAllByRole("listitem").filter((li) => li.matches("ul > li") && li.textContent?.includes(uploads[0].title));
    expect(cards[0].textContent).not.toContain("Pro (coming soon)");
  });

  it("shows the server's sign-in or locked message instead of a result", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ error: "Sign in to run the deep audit.", code: "sign_in" }, 401)));
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} deepAudit={{ channelId: "UCabcdefghijklmnopqrstuv", selected }} />);
    fireEvent.click(screen.getByRole("button", { name: "Get detailed AI analysis" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign in to run the deep audit.");
  });

  it("shows no locks and sends no channel id when the report has no deep audit", async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => jsonRes({ analysis: answer }));
    vi.stubGlobal("fetch", f);
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    expect(screen.queryByText(/Pro \(coming soon\)/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Get detailed AI analysis" }));
    await waitFor(() => expect(f).toHaveBeenCalled());
    expect(JSON.parse(String(f.mock.calls[0][1]!.body))).not.toHaveProperty("channelId");
  });
});
