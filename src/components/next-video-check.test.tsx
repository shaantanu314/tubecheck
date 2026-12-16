import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextVideoCheck } from "./next-video-check";
import type { DraftScan } from "@/lib/draft";
import type { Upload } from "@/lib/youtube";

const upload = (i: number, title: string, description: string): Upload => ({
  videoId: `vid${String(i).padStart(8, "0")}`,
  title,
  description,
  publishedAt: `2026-0${i + 1}-01T00:00:00Z`,
  durationSec: 300 + i * 111,
  viewCount: 10,
  thumbnailUrl: "",
  isShort: false,
});

const SCRIPT =
  "Welcome back everyone today we take a long careful look at fixing a leaking tap in an old bathroom and the surprising mistakes along the way";

const scan: DraftScan = {
  uploads: [
    upload(0, "Fixing a leaking tap", "A walkthrough of the repair."),
    upload(1, "Why sourdough fails in winter", "Notes on starters."),
  ],
  transcripts: { vid00000000: SCRIPT },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("NextVideoCheck", () => {
  it("disables the button until something is entered", () => {
    render(<NextVideoCheck scan={scan} />);
    expect(screen.getByRole("button", { name: "Check draft" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Draft title"), { target: { value: "Hello" } });
    expect(screen.getByRole("button", { name: "Check draft" })).toBeEnabled();
  });

  it("shows similarity, projected score and suggestions without any network request", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(<NextVideoCheck scan={scan} />);
    fireEvent.change(screen.getByLabelText("Draft title"), { target: { value: "Fixing a leaking tap" } });
    fireEvent.change(screen.getByLabelText(/Draft script/), { target: { value: SCRIPT } });
    fireEvent.click(screen.getByRole("button", { name: "Check draft" }));
    const region = screen.getByRole("region", { name: "Draft check result" });
    expect(region).toHaveTextContent(/Channel risk score:/);
    expect(region).toHaveTextContent(/100% similar to “Fixing a leaking tap”/);
    expect(region).toHaveTextContent(/Change the angle or the structure, not just the words/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("says so when no transcripts exist for the channel", () => {
    render(<NextVideoCheck scan={{ ...scan, transcripts: {} }} />);
    fireEvent.change(screen.getByLabelText("Draft title"), { target: { value: "Something new" } });
    fireEvent.change(screen.getByLabelText(/Draft script/), { target: { value: "some words in a script" } });
    fireEvent.click(screen.getByRole("button", { name: "Check draft" }));
    expect(screen.getByText(/Not checked: no transcripts for your channel were added/)).toBeInTheDocument();
    expect(screen.getByLabelText("Limits of this check")).toHaveTextContent(/title and description only/);
  });

  it("loads a .srt file into the script box and rejects other files", async () => {
    render(<NextVideoCheck scan={scan} />);
    const input = screen.getByLabelText(/Or choose a .txt, .srt or .vtt file/) as HTMLInputElement;
    const srt = new File(["1\n00:00:00,000 --> 00:00:02,000\nHello there friends\n"], "draft.srt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [srt] } });
    await waitFor(() => expect((screen.getByLabelText(/Draft script/) as HTMLTextAreaElement).value).toBe("Hello there friends"));
    fireEvent.change(input, { target: { files: [new File(["x"], "draft.pdf")] } });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/Only .srt, .vtt and .txt/));
  });

  it("copies the result as Markdown", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<NextVideoCheck scan={scan} />);
    fireEvent.change(screen.getByLabelText("Draft title"), { target: { value: "A fresh idea about gardens" } });
    fireEvent.click(screen.getByRole("button", { name: "Check draft" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("# Draft check")));
  });

  describe("borrowed footage questions", () => {
    const fill = () => fireEvent.change(screen.getByLabelText("Draft title"), { target: { value: "A fresh idea about gardens" } });

    it("shows no questions and no borrowed result while the switch is off", () => {
      render(<NextVideoCheck scan={scan} />);
      expect(screen.queryByLabelText(/What share of the video is borrowed/)).toBeNull();
      fill();
      fireEvent.click(screen.getByRole("button", { name: "Check draft" }));
      expect(screen.queryByRole("region", { name: "Borrowed footage result" })).toBeNull();
    });

    it("asks four questions with YouTube's examples and shows the outcome, reasons and /policy link", () => {
      render(<NextVideoCheck scan={scan} />);
      fireEvent.click(screen.getByLabelText(/Does this use someone else/));
      fireEvent.change(screen.getByLabelText(/What share of the video is borrowed/), { target: { value: "half" } });
      fireEvent.click(screen.getByLabelText(/own voice or on-screen commentary/));
      fireEvent.click(screen.getByLabelText(/more than a trim, crop, filter or speed/));
      expect(screen.getByText(/voice-over that only describes what is on screen/)).toBeInTheDocument();
      expect(screen.getByText(/minor technical edits/)).toBeInTheDocument();
      expect(screen.getByText(/template-based bulk changes/)).toBeInTheDocument();
      fill();
      fireEvent.click(screen.getByRole("button", { name: "Check draft" }));
      const r = screen.getByRole("region", { name: "Borrowed footage result" });
      expect(r).toHaveTextContent("Looks like reused content");
      expect(r).toHaveTextContent(/not a prediction/);
      expect(within(r).getAllByRole("listitem")).toHaveLength(4);
      expect(within(r).getByRole("link")).toHaveAttribute("href", "/policy");
    });

    it("includes the answers in the copied Markdown and makes no network request", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);
      render(<NextVideoCheck scan={scan} />);
      fireEvent.click(screen.getByLabelText(/Does this use someone else/));
      fireEvent.change(screen.getByLabelText(/What share of the video is borrowed/), { target: { value: "most" } });
      fill();
      fireEvent.click(screen.getByRole("button", { name: "Check draft" }));
      fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Share of borrowed footage: most of it")));
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });
});
