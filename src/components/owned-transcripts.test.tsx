import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OwnedTranscripts } from "./owned-transcripts";
import type { TranscriptItem, TranscriptSource } from "@/lib/transcriptSources";
import type { Upload } from "@/lib/youtube";

const UC = "UCabcdefghijklmnopqrstuv";
const upload = (n: number, views: number): Upload => ({
  videoId: `aaaaaaaaa${String(n).padStart(2, "0")}`,
  title: `Video ${n}`,
  description: "",
  publishedAt: "2026-01-01T00:00:00Z",
  durationSec: 600,
  viewCount: views,
  thumbnailUrl: "",
  isShort: false,
});
const uploads = Array.from({ length: 12 }, (_, i) => upload(i, 1000 - i));
const ids = (n: number) => uploads.slice(0, n).map((u) => u.videoId);
const SEL = ids(5); // the free deep audit: 5 videos

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Call = { url: string; body?: { videoIds: string[]; cachedOnly: boolean } };

function stub(opts: { connection?: unknown; connectionStatus?: number; captions?: (b: Call["body"]) => { status?: number; body: unknown } }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/youtube/connection") {
        return new Response(JSON.stringify(opts.connection ?? { connected: true, channels: [{ channelId: UC }] }), { status: opts.connectionStatus ?? 200 });
      }
      const body = JSON.parse(String(init?.body));
      calls.push({ url, body });
      const r = opts.captions?.(body) ?? { body: { videos: [], unitsSpent: 0 } };
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
    }),
  );
  return calls;
}

const ok = (videoId: string, kind: "manual" | "auto" = "auto") => ({
  videoId,
  status: "fetched",
  kind,
  lang: "en",
  transcript: { text: `words for ${videoId} here`, words: 4, spokenSeconds: 3 },
});

function Harness({
  sources = {} as Record<string, TranscriptSource>,
  onFetched,
  selection = SEL,
}: {
  sources?: Record<string, TranscriptSource>;
  onFetched?: (i: TranscriptItem[]) => void;
  selection?: string[];
}) {
  const [, force] = useState(0);
  void force;
  return <OwnedTranscripts channelId={UC} uploads={uploads} selection={selection} sources={sources} onFetched={onFetched ?? (() => {})} />;
}

describe("OwnedTranscripts", () => {
  it("renders nothing when signed out, not connected, or the channel isn't the connected one", async () => {
    for (const s of [
      { connectionStatus: 401, connection: { error: "Sign in" } },
      { connection: { connected: false, channels: [] } },
      { connection: { connected: true, channels: [{ channelId: "UCotherotherotherother1" }] } },
    ]) {
      stub(s);
      const { container } = render(<Harness />);
      await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/youtube/connection"));
      await new Promise((r) => setTimeout(r, 10));
      expect(container).toBeEmptyDOMElement();
      cleanup();
    }
  });

  it("fetches the 5 selected videos in one batch and reports them as transcript: auto", async () => {
    const calls = stub({ captions: (b) => ({ body: { videos: b!.cachedOnly ? [] : b!.videoIds.map((id) => ok(id)), unitsSpent: 1255 } }) });
    const onFetched = vi.fn();
    render(<Harness onFetched={onFetched} sources={{}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Fetch 5 transcripts" }));
    await waitFor(() => expect(screen.getByText(/Video 0/)).toBeInTheDocument());
    const real = calls.filter((c) => !c.body!.cachedOnly);
    expect(real).toHaveLength(1);
    expect(real[0].body!.videoIds).toHaveLength(5);
    expect(real[0].body!.videoIds[0]).toBe(uploads[0].videoId);
    await waitFor(() => expect(onFetched).toHaveBeenLastCalledWith(expect.arrayContaining([{ videoId: uploads[0].videoId, captions: { text: `words for ${uploads[0].videoId} here`, words: 4, spokenSeconds: 3 } }])));
    expect(onFetched.mock.lastCall![0]).toHaveLength(5);
  });

  it("labels each video by where its transcript comes from: auto, uploaded, or none with the reason", async () => {
    const a = uploads[0].videoId;
    const b = uploads[1].videoId;
    const c = uploads[2].videoId;
    stub({
      captions: (body) => ({
        body: {
          videos: body!.cachedOnly
            ? []
            : [ok(a), ok(b, "manual"), { videoId: c, status: "forbidden", message: "YouTube didn't allow downloading this video's captions." }],
          unitsSpent: 0,
        },
      }),
    });
    const { rerender } = render(<OwnedTranscripts channelId={UC} uploads={uploads} selection={SEL} sources={{}} onFetched={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /Fetch 5 transcripts/ }));
    await screen.findByText(/YouTube didn.t allow downloading/);
    rerender(<OwnedTranscripts channelId={UC} uploads={uploads} selection={SEL} sources={{ [a]: "uploaded", [b]: "auto" }} onFetched={() => {}} />);
    expect(screen.getByText(/Video 0/).parentElement).toHaveTextContent("transcript: uploaded");
    expect(screen.getByText(/Video 1/).parentElement).toHaveTextContent("transcript: auto (your captions, en)");
    expect(screen.getByText(/Video 2/).parentElement).toHaveTextContent("transcript: none. YouTube didn't allow downloading");
  });

  it("fetches only the selected videos, in the order of the selection, not the most viewed", async () => {
    const picked = [uploads[7].videoId, uploads[3].videoId];
    const calls = stub({ captions: (b) => ({ body: { videos: b!.cachedOnly ? [] : b!.videoIds.map((id) => ok(id)), unitsSpent: 0 } }) });
    render(<Harness selection={picked} />);
    fireEvent.click(await screen.findByRole("button", { name: "Fetch 2 transcripts" }));
    await waitFor(() => expect(calls.filter((c) => !c.body!.cachedOnly)).toHaveLength(1));
    expect(calls.filter((c) => !c.body!.cachedOnly)[0].body!.videoIds).toEqual(picked);
  });

  it("shows the server's locked message when the channel's deep-audit places are used up", async () => {
    const [first] = SEL;
    stub({
      captions: (b) => ({
        body: { videos: b!.cachedOnly ? [] : [{ videoId: first, status: "locked", message: "Deep audit — Pro (coming soon). The free deep audit covers 5 videos." }], unitsSpent: 0 },
      }),
    });
    render(<Harness selection={[first]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Fetch 1 transcript" }));
    expect(await screen.findByText(/Deep audit — Pro \(coming soon\)/)).toBeInTheDocument();
  });

  it("loops over batches of 5 for 10 videos and stops with a message when the budget runs out", async () => {
    const calls = stub({
      captions: (b) => {
        if (b!.cachedOnly) return { body: { videos: [], unitsSpent: 0 } };
        const first = b!.videoIds[0] === uploads[0].videoId;
        return {
          body: first
            ? { videos: b!.videoIds.map((id) => ok(id)), unitsSpent: 1255 }
            : {
                videos: b!.videoIds.map((id) => ({ videoId: id, status: "skipped", message: "Skipped" })),
                unitsSpent: 0,
                quotaStopped: { message: "YouTube's daily quota for this app is used up. Try again after 06 Dec, 1:30 pm IST." },
              },
        };
      },
    });
    render(<Harness selection={ids(10)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Fetch 10 transcripts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again after");
    expect(calls.filter((c) => !c.body!.cachedOnly)).toHaveLength(2);
  });

  it("shows a server error and keeps what was fetched", async () => {
    stub({ captions: (b) => (b!.cachedOnly ? { body: { videos: [] } } : { status: 403, body: { error: "That channel isn't owned by the Google account you connected." } }) });
    render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: /Fetch 5 transcripts/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("isn't owned");
  });

  it("re-shows transcripts already cached on the server without spending anything", async () => {
    const calls = stub({ captions: (b) => ({ body: { videos: b!.cachedOnly ? [{ ...ok(uploads[0].videoId), status: "cached" }] : [], unitsSpent: 0 } }) });
    const onFetched = vi.fn();
    render(<Harness onFetched={onFetched} sources={{}} />);
    await waitFor(() => expect(onFetched.mock.lastCall?.[0]).toHaveLength(1));
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.body!.cachedOnly)).toBe(true);
    expect(calls).toHaveLength(1); // one request, so it costs a single use of the hourly limit
    expect(calls[0].body!.videoIds).toEqual(SEL); // only the selection is looked up
  });

  it("disables the button when every video already has a transcript", async () => {
    stub({});
    const sources = Object.fromEntries(uploads.map((u) => [u.videoId, "uploaded" as const]));
    render(<Harness sources={sources} />);
    expect(await screen.findByRole("button", { name: "All covered" })).toBeDisabled();
  });
});
