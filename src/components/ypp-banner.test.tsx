import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

import { YppBanner } from "./ypp-banner";

beforeEach(() => {
  pathname = "/";
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("<YppBanner />", () => {
  it("is shown before 1 Feb 2027 and links to /check", () => {
    vi.setSystemTime(new Date("2026-12-07T12:00:00Z"));
    render(<YppBanner />);
    expect(screen.getByText(/New applicants need 8,000 watch hours from 1 Feb 2027\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Check your channel before you apply." })).toHaveAttribute("href", "/check");
  });

  it("is still shown on the last day, and gone from 1 Feb 2027 (UTC)", () => {
    vi.setSystemTime(new Date("2027-01-31T23:59:00Z"));
    const { unmount } = render(<YppBanner />);
    expect(screen.getByRole("region", { name: "YouTube Partner Program change" })).toBeInTheDocument();
    unmount();
    vi.setSystemTime(new Date("2027-02-01T00:00:00Z"));
    const { container } = render(<YppBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it("doesn't link to the page you are already on", () => {
    vi.setSystemTime(new Date("2026-12-07T12:00:00Z"));
    pathname = "/check";
    render(<YppBanner />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText(/Check your channel before you apply\./)).toBeInTheDocument();
  });
});
