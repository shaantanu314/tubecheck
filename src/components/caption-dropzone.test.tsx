import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaptionDropzone } from "./caption-dropzone";

const uploads = [
  { videoId: "dQw4w9WgXcQ", title: "How I Fixed My Leaking Tap", durationSec: 600 },
  { videoId: "abcdefghijk", title: "Sourdough Starter Guide", durationSec: 300 },
];

const SRT = "1\n00:00:01,000 --> 00:00:03,000\nsecret caption words here\n";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function chooseFiles(files: File[]) {
  const input = screen.getByLabelText(/Drop \.srt/i) as HTMLInputElement;
  return act(async () => {
    fireEvent.change(input, { target: { files } });
  });
}

describe("CaptionDropzone", () => {
  it("lists files with a matched video, lets you fix and clear the match, and sends no network request", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const xhr = vi.fn();
    vi.stubGlobal("XMLHttpRequest", xhr);
    const beacon = vi.fn();
    Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });

    const onMetrics = vi.fn();
    render(<CaptionDropzone uploads={uploads} onMetrics={onMetrics} />);
    await chooseFiles([
      new File([SRT], "how_i_fixed_my_leaking_tap.srt"),
      new File([SRT], "mystery.srt"),
      new File(["x"], "notes.pdf"),
      new File([""], "empty.txt"),
    ]);

    await waitFor(() => expect(screen.getByText("how_i_fixed_my_leaking_tap.srt")).toBeInTheDocument());
    const matched = screen.getByLabelText("Video for how_i_fixed_my_leaking_tap.srt") as HTMLSelectElement;
    expect(matched.value).toBe("dQw4w9WgXcQ");
    const unmatched = screen.getByLabelText("Video for mystery.srt") as HTMLSelectElement;
    expect(unmatched.value).toBe("");
    expect(screen.getByText(/Only \.srt, \.vtt and \.txt/)).toBeInTheDocument();
    expect(screen.getByText(/This file is empty/)).toBeInTheDocument();
    expect(screen.getByText(/1 of 2 readable files matched/)).toBeInTheDocument();

    // Fix a match, then clear one.
    fireEvent.change(unmatched, { target: { value: "abcdefghijk" } });
    expect(screen.getByText(/2 of 2 readable files matched/)).toBeInTheDocument();
    fireEvent.change(matched, { target: { value: "" } });
    expect(screen.getByText(/1 of 2 readable files matched/)).toBeInTheDocument();

    const last = onMetrics.mock.calls.at(-1)![0];
    expect(last).toHaveLength(1);
    expect(last[0]).toMatchObject({ videoId: "abcdefghijk" });
    expect(last[0].wordsPerMinute).toBeCloseTo(4 / 5, 5);

    // Remove a row.
    fireEvent.click(screen.getByRole("button", { name: "Remove mystery.srt" }));
    expect(screen.queryByText("mystery.srt")).not.toBeInTheDocument();

    // Nothing left the device.
    expect(f).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
  });

  it("rejects oversize files without reading them", async () => {
    render(<CaptionDropzone uploads={uploads} />);
    const big = new File(["x"], "big.srt");
    Object.defineProperty(big, "size", { value: 3 * 1024 * 1024 });
    await chooseFiles([big]);
    const row = (await screen.findByText("big.srt")).closest("tr")!;
    expect(within(row).getByText("This file is larger than 2 MB.")).toBeInTheDocument();
  });

  it("accepts at most 300 files and says so", async () => {
    render(<CaptionDropzone uploads={uploads} />);
    const files = Array.from({ length: 302 }, (_, i) => new File([SRT], `f${i}.srt`));
    await chooseFiles(files);
    await waitFor(() => expect(screen.getByText(/Only 300 files can be added; 2 were skipped/)).toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(301)); // header + 300
  });

  it("keeps the 300 file cap when two drops are made before the first finishes reading", async () => {
    render(<CaptionDropzone uploads={uploads} />);
    const input = screen.getByLabelText(/Drop \.srt/i) as HTMLInputElement;
    const batch = (prefix: string) => Array.from({ length: 200 }, (_, i) => new File([SRT], `${prefix}${i}.srt`));
    await act(async () => {
      fireEvent.change(input, { target: { files: batch("a") } });
      fireEvent.change(input, { target: { files: batch("b") } }); // made while the first is still being read
    });
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(301)); // header + 300
    expect(screen.getByText(/Only 300 files can be added; 100 were skipped/)).toBeInTheDocument();
  });

  it("explains that a channel lookup is needed when there are no uploads to match", async () => {
    render(<CaptionDropzone uploads={[]} />);
    await chooseFiles([new File([SRT], "a.srt")]);
    const select = (await screen.findByLabelText("Video for a.srt")) as HTMLSelectElement;
    expect(select).toBeDisabled();
    expect(within(select).getByText("Look up a channel first")).toBeInTheDocument();
  });
  it("merges transcripts fetched from YouTube: they count as metrics and texts, and an uploaded file for the same video wins", async () => {
    const fetched = [
      { videoId: "dQw4w9WgXcQ", captions: { text: "fetched words for the tap video", words: 6, spokenSeconds: 5 } },
      { videoId: "abcdefghijk", captions: { text: "fetched words for the sourdough video", words: 6, spokenSeconds: 5 } },
    ];
    const onMetrics = vi.fn();
    const onTexts = vi.fn();
    const onSources = vi.fn();
    render(<CaptionDropzone uploads={uploads} onMetrics={onMetrics} onTexts={onTexts} onSources={onSources} fetched={fetched} />);
    await waitFor(() => expect(onSources).toHaveBeenLastCalledWith({ dQw4w9WgXcQ: "auto", abcdefghijk: "auto" }));
    expect(onMetrics.mock.lastCall![0]).toHaveLength(2);
    expect(onTexts.mock.lastCall![0].abcdefghijk).toBe("fetched words for the sourdough video");

    await chooseFiles([new File([SRT], "how_i_fixed_my_leaking_tap.srt")]);
    await waitFor(() => expect(onSources).toHaveBeenLastCalledWith({ dQw4w9WgXcQ: "uploaded", abcdefghijk: "auto" }));
    expect(onTexts.mock.lastCall![0].dQw4w9WgXcQ).toBe("secret caption words here");
    expect(onTexts.mock.lastCall![0].abcdefghijk).toBe("fetched words for the sourdough video");
  });
});
