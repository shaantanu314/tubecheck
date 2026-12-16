import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { YppStanding } from "./ypp-standing";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-07T12:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("<YppStanding /> thresholds", () => {
  it("shows the gap to today's and the 2027 bar for each number typed", () => {
    render(<YppStanding />);
    expect(screen.getByText("Enter your numbers to see how far you are from the bar.")).toBeInTheDocument();
    type("Subscribers", "1,200");
    type("Watch hours, last 365 days", "2760");
    expect(screen.getByText("You have enough subscribers, before and after 1 Feb 2027.")).toBeInTheDocument();
    expect(screen.getByText("You need 1,240 more watch hours to apply before 1 Feb 2027; 5,240 after.")).toBeInTheDocument();
    expect(screen.getByText(/56 days until the higher bar/)).toBeInTheDocument();
  });

  it("prefills the watch hours from the Studio export and lets them be edited", () => {
    render(<YppStanding studioWatchHours={3120.4} />);
    expect(screen.getByLabelText("Watch hours, last 365 days")).toHaveValue("3120");
    expect(screen.getByText(/Filled in from your Studio export/)).toBeInTheDocument();
    type("Watch hours, last 365 days", "3500");
    expect(screen.getByLabelText("Watch hours, last 365 days")).toHaveValue("3500");
    expect(screen.queryByText(/Filled in from your Studio export/)).not.toBeInTheDocument();
    expect(screen.getByText(/You need 500 more watch hours to apply before/)).toBeInTheDocument();
  });

  it("flags text that isn't a number instead of guessing", () => {
    render(<YppStanding />);
    type("Subscribers", "lots");
    expect(screen.getByLabelText("Subscribers")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Enter a whole number, for example 1,240.")).toBeInTheDocument();
  });

  it("only talks about the new bar once it has started", () => {
    vi.setSystemTime(new Date("2027-02-02T12:00:00Z"));
    render(<YppStanding />);
    type("Watch hours, last 365 days", "5000");
    expect(screen.getByText("You need 3,000 more watch hours.")).toBeInTheDocument();
    expect(screen.queryByText(/until the higher bar/)).not.toBeInTheDocument();
  });

  it("shows when the rules were last verified and where they come from", () => {
    render(<YppStanding />);
    expect(screen.getByText(/Rules last verified 4 Dec 2026/)).toBeInTheDocument();
    expect(screen.getByText(/Not affiliated with YouTube/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /YouTube Help: YPP eligibility/ })).toHaveAttribute("href", "https://support.google.com/youtube/answer/12843009");
  });
});

describe("<YppStanding /> my rejection", () => {
  it("asks for the email date, then shows the appeal-by and reapply dates", () => {
    render(<YppStanding />);
    expect(screen.getByText("Enter the date of the email to see your appeal and reapply dates.")).toBeInTheDocument();
    type("Date of the email", "2026-12-01");
    expect(screen.getByText(/^Appeal by:/).parentElement).toHaveTextContent("Appeal by: 22 Dec 2026");
    expect(screen.getByText(/31 Dec 2026 \(30 days after the email\)/)).toBeInTheDocument();
    expect(screen.getByText(/Appeal by 22 Dec 2026 \(15 days left\)/)).toBeInTheDocument();
  });

  it("uses 90 days for a repeat rejection or a rejected appeal", () => {
    render(<YppStanding />);
    type("Date of the email", "2026-12-01");
    fireEvent.click(screen.getByLabelText("This is my first rejection"));
    expect(screen.getByText(/1 Mar 2027 \(90 days after the email\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("This is my first rejection"));
    expect(screen.getByText(/31 Dec 2026 \(30 days/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("I already appealed and the appeal was rejected"));
    expect(screen.getByText(/an appeal can't be repeated/)).toBeInTheDocument();
    expect(screen.getByText(/1 Mar 2027 \(90 days/)).toBeInTheDocument();
  });

  it("says so when the date is in the future", () => {
    render(<YppStanding />);
    type("Date of the email", "2026-12-20");
    expect(screen.getByRole("alert")).toHaveTextContent("That date is in the future");
  });

  it("adds the caution for another kind of rejection", () => {
    render(<YppStanding />);
    type("Reason in the email", "other");
    type("Date of the email", "2026-12-01");
    expect(screen.getByText(/use the deadlines in your own email/)).toBeInTheDocument();
  });
});

describe("<YppStanding /> copy as Markdown", () => {
  it("copies the numbers, gaps and dates", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<YppStanding />);
    type("Watch hours, last 365 days", "2760");
    type("Date of the email", "2026-12-01");
    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const md = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(md).toContain("You need 1,240 more watch hours to apply before 1 Feb 2027; 5,240 after.");
    expect(md).toContain("Appeal by: 22 Dec 2026");
    expect(md).toContain("Earliest reapply date: 31 Dec 2026");
    expect(await screen.findByText("Copied.")).toBeInTheDocument();
  });

  it("says when copying isn't possible", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) } });
    render(<YppStanding />);
    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    expect(await screen.findByText(/Couldn't copy/)).toBeInTheDocument();
  });
});

describe("<YppStanding /> countdown", () => {
  it("shows the Before 1 Feb 2027 checklist with a day counter and the official link", () => {
    render(<YppStanding />);
    expect(screen.getByRole("heading", { name: "Before 1 Feb 2027" })).toBeInTheDocument();
    expect(screen.getByText("56 days left")).toBeInTheDocument();
    expect(screen.getByText(/Accept the updated YPP terms in YouTube Studio by 31 Jan 2027 \(55 days left\)/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /accept the updated YPP terms/ })).toHaveAttribute("href", "https://support.google.com/youtube/answer/12843009");
  });

  it("is hidden from 1 Feb 2027", () => {
    vi.setSystemTime(new Date("2027-02-01T12:00:00Z"));
    render(<YppStanding />);
    expect(screen.queryByRole("heading", { name: /^Before 1 Feb 2027/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/days? left/)).not.toBeInTheDocument();
  });
});
