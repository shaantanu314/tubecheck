import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { result, uploads } from "@/test/reportFixture";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

import { DeleteButton } from "./delete-button";
import { SavedReport } from "./saved-report";
import { Sparkline } from "./sparkline";
import { buildSaveScanInput, saveScanSchema, type SavedScan } from "@/lib/scanTypes";
import { formatScanDate } from "@/lib/scanFormat";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  push.mockClear();
  refresh.mockClear();
});

describe("<Sparkline />", () => {
  it("has a text alternative with the scores", () => {
    render(<Sparkline scores={[61, 48, 30]} />);
    expect(screen.getByRole("img", { name: "Score history, oldest to newest: 61, 48, 30" })).toBeInTheDocument();
  });
  it("draws a single dot (no line) for one scan", () => {
    const { container } = render(<Sparkline scores={[50]} />);
    expect(container.querySelector("polyline")).toBeNull();
    expect(container.querySelector("circle")).not.toBeNull();
  });
});

describe("<DeleteButton />", () => {
  it("asks first, then calls DELETE and refreshes", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    render(<DeleteButton url="/api/scans/abc" label="Delete scan" confirmLabel="Delete this scan" afterDelete="/dashboard" />);
    fireEvent.click(screen.getByRole("button", { name: "Delete scan" }));
    expect(f).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete this scan" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(f).toHaveBeenCalledWith("/api/scans/abc", { method: "DELETE" });
    expect(push).toHaveBeenCalledWith("/dashboard");
  });

  it("can be cancelled, and shows an error if the delete fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    render(<DeleteButton url="/api/scans/abc" label="Delete scan" confirmLabel="Delete this scan" />);
    fireEvent.click(screen.getByRole("button", { name: "Delete scan" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Delete scan" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete scan" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete this scan" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't delete");
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("<SavedReport />", () => {
  const scan = (over: Partial<SavedScan> = {}): SavedScan => {
    const body = saveScanSchema.parse(buildSaveScanInput({ channelId: "UCabc", channelTitle: "Saved Channel", uploads, result }));
    return { id: "x", channelId: "UCabc", channelTitle: "Saved Channel", scannedAt: "2026-12-04T10:00:00.000Z", score: 56, level: "high", uploads: body.uploads as SavedScan["uploads"], result: body.result as unknown as SavedScan["result"], ...over };
  };

  it("rehydrates a stored scan into the existing report view", () => {
    render(<SavedReport scan={scan()} />);
    expect(screen.getByRole("heading", { name: "Report for Saved Channel" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Ranked videos" })).toBeInTheDocument();
  });

  it("shows a notice, not a crash, for a scan that no longer fits", () => {
    render(<SavedReport scan={scan({ result: { videos: "old" } as unknown as SavedScan["result"] })} />);
    expect(screen.getByRole("alert")).toHaveTextContent("older version");
  });

  it("shows the notice for a stored result with missing signal fields", () => {
    const bad = scan();
    (bad.result.summary as unknown as Record<string, unknown>).signalBreakdown = [{ ...bad.result.summary.signalBreakdown[0], label: undefined, weight: undefined }];
    render(<SavedReport scan={bad} />);
    expect(screen.getByRole("alert")).toHaveTextContent("older version");
  });

  it("shows the notice if rendering throws on an odd stored shape", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<SavedReport scan={scan({ uploads: null as unknown as SavedScan["uploads"] })} />);
    expect(screen.getByRole("alert")).toHaveTextContent("older version");
  });
});

describe("formatScanDate", () => {
  it("formats in UTC and tolerates bad input", () => {
    expect(formatScanDate("2026-12-04T23:30:00.000Z")).toBe("4 Dec 2026");
    expect(formatScanDate("nope")).toBe("unknown date");
  });
});
