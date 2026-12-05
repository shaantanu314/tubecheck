import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { result, uploads } from "@/test/reportFixture";

let session: { data: { user: Record<string, unknown> } | null; isPending: boolean };
vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => session } }));

import { SaveScan } from "./save-scan";

const report = { result, uploads, title: "Fixture Channel" };
const jsonRes = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

beforeEach(() => {
  session = { data: { user: { id: "u1" } }, isPending: false };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("<SaveScan />", () => {
  it("invites signed-out visitors to sign in and makes no request", () => {
    session = { data: null, isPending: false };
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    render(<SaveScan channelId="UCabc" report={report} />);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in?next=%2Fcheck");
    expect(screen.getByText(/never needs an account/)).toBeInTheDocument();
    expect(f).not.toHaveBeenCalled();
  });

  it("shows nothing while the session loads", () => {
    session = { data: null, isPending: true };
    const { container } = render(<SaveScan channelId="UCabc" report={report} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("saves automatically once for a signed-in user and links to the dashboard", async () => {
    const f = vi.fn(async () => jsonRes({ scanId: "64b7f0c2a1d3e4f5a6b7c8d9", channelId: "UCabc" }, 201));
    vi.stubGlobal("fetch", f);
    const { rerender } = render(<SaveScan channelId="UCabc" report={report} />);
    expect(await screen.findByText(/Saved\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View it in your dashboard" })).toHaveAttribute("href", "/dashboard/UCabc");
    rerender(<SaveScan channelId="UCabc" report={report} />);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/scans");
    const sent = JSON.parse(init.body as string);
    expect(sent.channelId).toBe("UCabc");
    expect(sent.channelTitle).toBe("Fixture Channel");
    expect(sent).not.toHaveProperty("captions");
  });

  it("saves again for a new report", async () => {
    const f = vi.fn(async () => jsonRes({ scanId: "x", channelId: "UCabc" }, 201));
    vi.stubGlobal("fetch", f);
    const { rerender } = render(<SaveScan channelId="UCabc" report={report} />);
    await screen.findByText(/Saved\./);
    rerender(<SaveScan channelId="UCabc" report={{ ...report }} />);
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2));
  });

  it("shows the error and lets the user retry with Save scan", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(jsonRes({ error: "You can keep up to 50 channels. Remove one to add another." }, 409))
      .mockResolvedValueOnce(jsonRes({ scanId: "x", channelId: "UCabc" }, 201));
    vi.stubGlobal("fetch", f);
    render(<SaveScan channelId="UCabc" report={report} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("up to 50 channels");
    fireEvent.click(screen.getByRole("button", { name: "Save scan" }));
    expect(await screen.findByText(/Saved\./)).toBeInTheDocument();
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("reports a network failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    render(<SaveScan channelId="UCabc" report={report} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't reach");
  });
});
