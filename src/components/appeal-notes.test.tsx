import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppealNotesView } from "./appeal-notes";
import type { AppealNotes } from "@/lib/appealNotes";

afterEach(cleanup);

const notes: AppealNotes = {
  channelTitle: "My Channel",
  firstScan: { date: "28 Nov 2026", score: 72, level: "high" },
  latestScan: { date: "6 Dec 2026", score: 44, level: "medium" },
  ticked: [{ title: "Rewrite titles", ticked: "1 Dec 2026", detail: "Ticked as done on 1 Dec 2026." }],
  verified: [],
  notVerified: [{ title: "Rewrite titles", ticked: "1 Dec 2026", detail: "TubeCheck could not check this in the scan of 6 Dec 2026." }],
  buckets: [{ name: "Reused content", status: "ok", found: "TubeCheck did not find a risk signal", videos: [] }],
  bucketsAsOf: "6 Dec 2026",
};

describe("AppealNotesView", () => {
  it("shows scores then → now and the Not verified list", () => {
    render(<AppealNotesView notes={notes} backHref="/dashboard/UCa" />);
    expect(screen.getByText(/Risk score, then → now: 72 → 44/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Not verified" })).toBeTruthy();
    expect(screen.getByText(/could not check this/)).toBeTruthy();
  });

  it("copies Markdown", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<AppealNotesView notes={notes} backHref="/dashboard/UCa" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).toContain("# Appeal notes: My Channel");
  });

  it("shows the decoded email at the top once pasted", () => {
    render(<AppealNotesView notes={notes} backHref="/dashboard/UCa" />);
    fireEvent.change(screen.getByLabelText("Email text"), {
      target: { value: "Your channel is scheduled for suspension from the YouTube Partner Program because of reused content." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Decode email" }));
    expect(screen.getByRole("heading", { name: "My YouTube email" })).toBeTruthy();
  });
});
