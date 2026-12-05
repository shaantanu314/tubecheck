import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uploads } from "@/test/reportFixture";

// Signed in: the finished report is saved automatically. What goes over the network must never include caption text.
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "user-a", email: "a@example.com" } }, isPending: false }) },
}));

import { CheckFlow } from "./check-flow";

const channel = { channelId: "UC" + "a".repeat(22), title: "Fixture Channel", uploadsPlaylistId: "UU" + "a".repeat(22) };
const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, ...init });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CheckFlow, signed in", () => {
  it("auto-saves the report, and the saved body holds no caption text or Studio export contents", async () => {
    const f = vi.fn(async (url: string) =>
      url.startsWith("/api/scans") ? json({ scanId: "64b7f0c2a1d3e4f5a6b7c8d9", channelId: channel.channelId }, { status: 201 }) : json({ channel, uploads, fetchedAt: "x", cached: false }),
    );
    vi.stubGlobal("fetch", f);
    render(<CheckFlow />);
    fireEvent.change(screen.getByLabelText("Channel URL, @handle or channel ID"), { target: { value: "@fixture" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Look up channel" }));
    });
    await screen.findByRole("button", { name: "Analyze" });

    const srt = "1\n00:00:01,000 --> 00:00:03,000\nsecret caption words here\n";
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/Drop \.srt/), { target: { files: [new File([srt], "quick_tip.srt")] } });
    });
    await screen.findByText(/\d+ of \d+ readable file/); // parsing is async; wait before adding more
    const csv = "Content,Video title,Views,Watch time (hours)\nTotal,,60,10\nvid00000001,Top 10 secret studio title,50,8\nvid00000002,Quick tip,10,2\n";
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Add Studio export"), { target: { files: [new File([csv], "Table data.csv")] } });
    });
    await screen.findByText(/2 of 2 rows matched/);
    fireEvent.click(screen.getByRole("button", { name: "Analyze" }));

    await screen.findByRole("heading", { name: "Report for Fixture Channel" });
    await waitFor(() => expect(f.mock.calls.some(([u]) => u === "/api/scans")).toBe(true));
    expect(await screen.findByText(/Saved\./)).toBeInTheDocument();

    const post = f.mock.calls.find(([u]) => u === "/api/scans") as unknown as [string, RequestInit];
    expect(post[1].method).toBe("POST");
    const sent = String(post[1].body);
    expect(JSON.parse(sent).channelId).toBe(channel.channelId);
    expect(sent).not.toContain("secret caption");
    expect(sent).not.toContain("secret studio title");
    // Exactly one save per report.
    expect(f.mock.calls.filter(([u]) => u === "/api/scans")).toHaveLength(1);
  });
});
