import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import type { SavedScan } from "@/lib/scanTypes";
import { SavedReport } from "./saved-report";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const scan = (over: Partial<SavedScan> = {}): SavedScan => ({
  id: "64b7f0c2a1d3e4f5a6b7c8d9",
  channelId: "UCabcdefghijklmnopqrstuv",
  channelTitle: "Fixture Channel",
  scannedAt: "2026-12-05T00:00:00.000Z",
  score: 40,
  level: "medium",
  uploads,
  result,
  ...over,
});

describe("<SavedReport /> and the deep audit", () => {
  it("locks every video outside the selection saved with the scan", () => {
    render(<SavedReport scan={scan({ deepAudit: [uploads[1].videoId, uploads[2].videoId] })} />);
    expect(screen.getAllByText(/Deep audit — Pro \(coming soon\)/)).toHaveLength(uploads.length - 2);
  });

  it("falls back to the suggested selection for scans saved before the deep audit existed", () => {
    render(<SavedReport scan={scan()} />);
    // Three videos and room for five: nothing is locked.
    expect(screen.queryByText(/Pro \(coming soon\)/)).toBeNull();
  });
});
