import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OwnedWatchTime } from "./owned-watch-time";

const UC = "UCabcdefghijklmnopqrstuv";
const result = { metrics: [{ videoId: "a", watchShare: 60 }, { videoId: "b", watchShare: 40 }], videos: 2, totalHours: 1234.4, windowDays: 365, fetchedAt: "2026-12-05T20:00:00.000Z", cached: false, truncated: false };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stub(connection: { status?: number; body: unknown }, watch: (body: { channelId: string; refresh: boolean }) => { status?: number; body: unknown }) {
  const calls: { channelId: string; refresh: boolean }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/youtube/connection") return new Response(JSON.stringify(connection.body), { status: connection.status ?? 200 });
      const b = JSON.parse(String(init?.body));
      calls.push(b);
      const r = watch(b);
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
    }),
  );
  return calls;
}

const connected = { body: { connected: true, channels: [{ channelId: UC }] } };

describe("OwnedWatchTime", () => {
  it("loads watch time by itself for a connected, owned channel and says where it comes from", async () => {
    const calls = stub(connected, () => ({ body: result }));
    const onMetrics = vi.fn();
    render(<OwnedWatchTime channelId={UC} onMetrics={onMetrics} />);
    expect(await screen.findByText(/Watch time from YouTube Analytics \(last 365 days\): 2 videos, 1,234 hours/)).toBeInTheDocument();
    expect(onMetrics).toHaveBeenCalledWith(result.metrics);
    expect(calls).toEqual([{ channelId: UC, refresh: false }]);
  });

  it("Refresh asks the server to bypass its cache", async () => {
    const calls = stub(connected, () => ({ body: result }));
    render(<OwnedWatchTime channelId={UC} onMetrics={() => {}} />);
    await screen.findByText(/2 videos/);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toEqual({ channelId: UC, refresh: true });
  });

  it("stays hidden and asks for nothing when signed out, not connected, or for another channel", async () => {
    for (const c of [
      { status: 401, body: { error: "Sign in" } },
      { body: { connected: false, channels: [] } },
      { body: { connected: true, channels: [{ channelId: "UCotherotherotherother1" }] } },
    ]) {
      const calls = stub(c, () => ({ body: result }));
      const { container } = render(<OwnedWatchTime channelId={UC} onMetrics={() => {}} />);
      await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/youtube/connection"));
      await new Promise((r) => setTimeout(r, 10));
      expect(container).toBeEmptyDOMElement();
      expect(calls).toHaveLength(0);
      cleanup();
    }
  });

  it("shows the server's error when the scope is missing", async () => {
    stub(connected, () => ({ status: 403, body: { error: "YouTube access wasn't granted. Connect again and allow both YouTube permissions." } }));
    const onMetrics = vi.fn();
    render(<OwnedWatchTime channelId={UC} onMetrics={onMetrics} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("allow both YouTube permissions");
    expect(onMetrics).not.toHaveBeenCalled();
  });

  it("says so when there is no watch time yet, and notes that an uploaded Studio export takes priority", async () => {
    stub(connected, () => ({ body: { ...result, metrics: [], videos: 0, totalHours: 0 } }));
    render(<OwnedWatchTime channelId={UC} onMetrics={() => {}} overriddenByCsv />);
    expect(await screen.findByText(/no watch time for this channel yet/)).toBeInTheDocument();
    expect(screen.getByText(/Studio export you added takes priority/)).toBeInTheDocument();
  });
});
