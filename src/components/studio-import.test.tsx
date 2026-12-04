import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudioImport } from "./studio-import";

const uploads = [
  { videoId: "dQw4w9WgXcQ", title: "How I Fixed My Leaking Tap" },
  { videoId: "abcdefghijk", title: "Sourdough Starter Guide" },
];

// Synthetic, hand-written to match YouTube Studio's Table data.csv shape.
const CSV =
  "Content,Video title,Views,Watch time (hours),Weird column\n" +
  "Total,,100,10,x\n" +
  "dQw4w9WgXcQ,How I Fixed My Leaking Tap,60,7.5,x\n" +
  "abcdefghijk,Sourdough Starter Guide,40,2.5,x\n";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function choose(file: File) {
  const input = screen.getByLabelText("Add Studio export") as HTMLInputElement;
  return act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
}

describe("StudioImport", () => {
  it("shows a one-line how-to, parses the CSV, reports watch shares and sends no network request", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const xhr = vi.fn();
    vi.stubGlobal("XMLHttpRequest", xhr);
    const beacon = vi.fn();
    Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });

    const onMetrics = vi.fn();
    render(<StudioImport uploads={uploads} onMetrics={onMetrics} />);
    expect(screen.getByText(/Analytics → Advanced mode → Content → Export/)).toBeTruthy();

    await choose(new File([CSV], "Table data.csv", { type: "text/csv" }));

    await waitFor(() => expect(screen.getByText(/2 of 2 rows matched to a video/)).toBeTruthy());
    expect(screen.getByText(/Ignored columns: Weird column/)).toBeTruthy();
    // The metrics are passed up from an effect that runs after the "matched" text appears, so wait for them.
    const lastMetrics = () => onMetrics.mock.calls.at(-1)?.[0] as { videoId: string; watchShare: number }[] | undefined;
    await waitFor(() => expect(lastMetrics()?.length).toBe(2));
    const last = lastMetrics()!;
    expect(last.find((m) => m.videoId === "dQw4w9WgXcQ")!.watchShare).toBeCloseTo(75, 6);
    expect(last.find((m) => m.videoId === "abcdefghijk")!.watchShare).toBeCloseTo(25, 6);

    expect(f).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
  });

  it("shows a clear error for a wrong or unreadable file and keeps metrics empty", async () => {
    const onMetrics = vi.fn();
    render(<StudioImport uploads={uploads} onMetrics={onMetrics} />);

    await choose(new File(["a,b\n1,2\n"], "other.csv"));
    await waitFor(() => expect(screen.getByText(/couldn't find the video and watch time columns/)).toBeTruthy());

    await choose(new File(["x"], "notes.txt"));
    expect(screen.getByText(/isn't a \.csv file/)).toBeTruthy();
    expect(onMetrics.mock.calls.every(([m]) => m.length === 0)).toBe(true);
  });

  it("clears the metrics when the file is removed", async () => {
    const onMetrics = vi.fn();
    render(<StudioImport uploads={uploads} onMetrics={onMetrics} />);
    await choose(new File([CSV], "Table data.csv"));
    await waitFor(() => expect(onMetrics.mock.calls.at(-1)![0]).toHaveLength(2));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove file" }));
    });
    expect(onMetrics.mock.calls.at(-1)![0]).toEqual([]);
    expect(screen.queryByText(/rows matched/)).toBeNull();
  });
});
