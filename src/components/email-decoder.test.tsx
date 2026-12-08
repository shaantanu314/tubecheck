import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmailDecoder } from "./email-decoder";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function decode(text: string, date = "2026-12-05") {
  fireEvent.change(screen.getByLabelText("Email text"), { target: { value: text } });
  fireEvent.change(screen.getByLabelText("Email date"), { target: { value: date } });
  fireEvent.click(screen.getByRole("button", { name: "Decode email" }));
}

describe("EmailDecoder", () => {
  it("shows an urgent banner at the top for a scheduled suspension with under 3 days left, and links to /policy", () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    render(<EmailDecoder />);
    expect(screen.getByRole("button", { name: "Decode email" })).toBeDisabled();
    decode("Your channel is scheduled for suspension: reused content.");
    const region = screen.getByRole("region", { name: "Decoded email" });
    expect(region.firstElementChild).toHaveTextContent(/Urgent: 2 days left to appeal this scheduled suspension \(by 12 Dec 2026\)/);
    expect(screen.getByRole("link", { name: "Reused content" })).toHaveAttribute("href", "/policy#reused-h");
    expect(region).toHaveTextContent("Another appeal possible: no");
    expect(f).not.toHaveBeenCalled(); // the email text goes nowhere
  });

  it("shows type, deadline and reapply date for a suspension", () => {
    render(<EmailDecoder />);
    decode("Your channel has been suspended. Generic or repetitive content.", "2026-12-01");
    const region = screen.getByRole("region", { name: "Decoded email" });
    expect(region).toHaveTextContent("Type: Suspended");
    expect(region).toHaveTextContent("by 22 Dec 2026 (12 days left)");
    expect(region).toHaveTextContent("Earliest reapply date: 1 Mar 2027");
    expect(screen.queryByText(/Urgent/)).toBeNull();
  });

  it("falls back to the manual form when nothing matches", () => {
    render(<EmailDecoder embedded />);
    decode("Hello, here are growth tips.");
    expect(screen.getByRole("region", { name: "Decoded email" })).toHaveTextContent(/couldn.t match.*My rejection form below/);
  });

  it("reports a future date and copies the result as Markdown", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<EmailDecoder />);
    decode("Your channel has been suspended.", "2026-12-20");
    expect(screen.getByRole("alert")).toHaveTextContent(/in the future/);
    decode("Your channel has been suspended: reused content.", "2026-12-01");
    fireEvent.click(screen.getByRole("button", { name: "Copy email result as Markdown" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Type: Suspended")));
  });
});
