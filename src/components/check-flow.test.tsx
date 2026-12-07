import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uploads } from "@/test/reportFixture";

// Signed out: the report area shows the sign-in invitation and the flow makes no extra requests.
vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => ({ data: null, isPending: false }) } }));

import { CheckFlow } from "./check-flow";

const channel = { channelId: "UC" + "a".repeat(22), title: "Fixture Channel", uploadsPlaylistId: "UU" + "a".repeat(22) };

function json(body: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, ...init });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function lookUp(value = "@fixture") {
  fireEvent.change(screen.getByLabelText("Channel URL, @handle or channel ID"), { target: { value } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Look up channel" }));
  });
}

describe("CheckFlow", () => {
  it("starts with the channel filled in when the page was opened from a re-scan link", () => {
    render(<CheckFlow initialInput="UCabc" />);
    expect(screen.getByLabelText("Channel URL, @handle or channel ID")).toHaveValue("UCabc");
  });

  it("shows a loading state, then the optional inputs and an Analyze button", async () => {
    let release!: (r: Response) => void;
    const f = vi.fn(() => new Promise<Response>((r) => (release = r)));
    vi.stubGlobal("fetch", f);
    render(<CheckFlow />);

    expect(screen.getByRole("button", { name: "Look up channel" })).toBeDisabled(); // empty input
    await lookUp("https://www.youtube.com/@fixture");
    expect(f).toHaveBeenCalledWith("/api/channel?input=https%3A%2F%2Fwww.youtube.com%2F%40fixture");
    expect(screen.getByRole("button", { name: "Looking up…" })).toBeDisabled();
    expect(screen.getByText(/Looking up your channel/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Analyze" })).not.toBeInTheDocument();

    await act(async () => release(json({ channel, uploads, fetchedAt: "2026-12-02T00:00:00Z", cached: false })));
    expect(await screen.findByText("Fixture Channel")).toBeInTheDocument();
    expect(screen.getByLabelText(/Drop \.srt/)).toBeInTheDocument();
    expect(screen.getByLabelText("Add Studio export")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Analyze" })).toBeInTheDocument();
  });

  it("suggests the deep-audit videos right after the lookup, and a swap changes the selection", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ channel, uploads, fetchedAt: "2026-12-02T00:00:00Z", cached: false })));
    render(<CheckFlow />);
    await lookUp();
    expect(await screen.findByRole("heading", { name: "Your free deep audit" })).toBeInTheDocument();
    expect(screen.getByText(`${uploads.length} of 5 selected`)).toBeInTheDocument(); // fewer than 5 videos: all of them
    fireEvent.click(screen.getByRole("checkbox", { name: uploads[0].title }));
    expect(screen.getByText(`${uploads.length - 1} of 5 selected`)).toBeInTheDocument();
  });

  it.each([
    [404, { error: "We couldn't find that channel. Check the URL or handle and try again." }],
    [429, { error: "Daily limit reached, try again tomorrow", retryAfterSec: 3600 }],
    [503, { error: "YouTube lookups are not configured yet" }],
  ])("shows the friendly error text from a %i response", async (status, body) => {
    vi.stubGlobal("fetch", vi.fn(async () => json(body, { status })));
    render(<CheckFlow />);
    await lookUp();
    expect(await screen.findByRole("alert")).toHaveTextContent(body.error);
    expect(screen.queryByRole("button", { name: "Analyze" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Look up channel" })).toBeEnabled();
  });

  it("falls back to generic messages for non-JSON failures and network errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>oops</html>", { status: 502 })));
    render(<CheckFlow />);
    await lookUp();
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong. Please try again.");

    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    await lookUp();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/couldn't reach Tube Check/));
  });

  it("tells the creator when a channel has no public videos", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ channel, uploads: [], fetchedAt: "x", cached: true })));
    render(<CheckFlow />);
    await lookUp();
    expect(await screen.findByRole("alert")).toHaveTextContent("no public videos");
  });

  it("scores in the browser on Analyze and shows the report, with only the channel lookup going over the network", async () => {
    const f = vi.fn<(url: string) => Promise<Response>>(async () => json({ channel, uploads, fetchedAt: "x", cached: false }));
    vi.stubGlobal("fetch", f);
    render(<CheckFlow />);
    await lookUp();
    await screen.findByRole("button", { name: "Analyze" });

    // A caption file and a Studio export are added; their contents must never be sent anywhere.
    const srt = "1\n00:00:01,000 --> 00:00:03,000\nsecret caption words here\n";
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/Drop \.srt/), { target: { files: [new File([srt], "quick_tip.srt")] } });
    });
    // The file is read asynchronously: wait until it is matched, or Analyze can run without the captions.
    await screen.findByText(/1 of 1 readable file matched to a video/);
    const csv = "Content,Video title,Views,Watch time (hours)\nTotal,,60,10\nvid00000001,Top 10,50,8\nvid00000002,Quick tip,10,2\n";
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Add Studio export"), { target: { files: [new File([csv], "Table data.csv")] } });
    });
    await screen.findByText(/2 of 2 rows matched/);

    // Let the components pass the parsed metrics up (an effect) before analyzing.
    await act(async () => {});

    expect(screen.queryByRole("heading", { name: /Report for/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Analyze" }));

    expect(await screen.findByRole("heading", { name: "Report for Fixture Channel" })).toBeInTheDocument();
    expect(await screen.findByText(/Inputs used: public upload data, caption files, Studio export/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Ranked videos" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Check your next video" })).toBeInTheDocument();
    expect(screen.getByText(/Not affiliated with YouTube; not a monetization decision/)).toBeInTheDocument();

    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in?next=%2Fcheck");
    // Only the channel lookup and the "is this my connected channel?" checks (body-less GETs, one each from the
    // owned-transcripts and owned-watch-time sections) go over the network.
    expect(f.mock.calls.map((c) => String(c[0]).split("?")[0]).sort()).toEqual([
      "/api/channel",
      "/api/youtube/connection",
      "/api/youtube/connection",
    ]);
    expect(JSON.stringify(f.mock.calls)).not.toContain("secret caption");

    // Changing an input makes the old report stale, so it is hidden until Analyze is pressed again.
    fireEvent.click(screen.getByRole("button", { name: "Remove file" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: /Report for/ })).not.toBeInTheDocument());
  });
});
