import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { uploads } from "@/test/reportFixture";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

import { RescanButton } from "./rescan-button";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const lookup = { channel: { channelId: "UCabc", title: "Fixture Channel", uploadsPlaylistId: "UUabc" }, uploads };

beforeEach(() => {
  push.mockReset();
  refresh.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("<RescanButton />", () => {
  it("looks the channel up, saves a new scan and goes back to the channel page", async () => {
    const f = vi.fn(async (url: string) => (url.startsWith("/api/channel") ? json(lookup) : json({ scanId: "64b7f0c2a1d3e4f5a6b7c8d9", channelId: "UCabc" }, 201)));
    vi.stubGlobal("fetch", f);
    render(<RescanButton channelId="UCabc" />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Re-scan" }));
    });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/dashboard/UCabc"));
    expect(refresh).toHaveBeenCalled();
    expect(f).toHaveBeenCalledTimes(2);
    expect(f.mock.calls[0][0]).toBe("/api/channel?input=UCabc");
    const [saveUrl, init] = f.mock.calls[1] as unknown as [string, RequestInit];
    expect(saveUrl).toBe("/api/scans");
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ channelId: "UCabc", channelTitle: "Fixture Channel" });
    expect(body.uploads).toHaveLength(uploads.length);
    expect(typeof body.result.summary.overallScore).toBe("number");
  });

  it("offers the check with the channel filled in, for adding captions or a Studio export", () => {
    render(<RescanButton channelId="UCabc" />);
    expect(screen.getByRole("link", { name: "Re-scan with captions or a Studio export" })).toHaveAttribute("href", "/check?channel=UCabc");
  });

  it("shows the lookup's own message when it fails, and saves nothing", async () => {
    const f = vi.fn(async () => json({ error: "Too many lookups. Try again in a minute." }, 429));
    vi.stubGlobal("fetch", f);
    render(<RescanButton channelId="UCabc" />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Re-scan" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many lookups. Try again in a minute.");
    expect(f).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Re-scan" })).toBeEnabled();
  });

  it("shows the save error and stays on the page", async () => {
    const f = vi.fn(async (url: string) => (url.startsWith("/api/channel") ? json(lookup) : json({ error: "You've reached your storage limit." }, 413)));
    vi.stubGlobal("fetch", f);
    render(<RescanButton channelId="UCabc" />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Re-scan" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("You've reached your storage limit.");
    expect(push).not.toHaveBeenCalled();
  });

  it("says when the network fails, and disables the button while working", async () => {
    let release!: (r: Response) => void;
    const f = vi.fn(() => new Promise<Response>((r) => (release = r)));
    vi.stubGlobal("fetch", f);
    render(<RescanButton channelId="UCabc" />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Re-scan" }));
    });
    expect(screen.getByRole("button", { name: "Re-scanning…" })).toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Re-scanning…" }));
    });
    expect(f).toHaveBeenCalledTimes(1);
    await act(async () => {
      release(json(lookup));
      vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't reach Tube Check");
  });
});
