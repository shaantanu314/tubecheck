import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import Home from "./page";

afterEach(cleanup);

describe("landing page", () => {
  it("shows the headline, the 3 steps, privacy line, disclaimer and CTA", () => {
    render(<Home />);
    expect(
      screen.getByRole("heading", { level: 1, name: /reused content review/i }),
    ).toBeInTheDocument();
    const steps = screen.getByRole("region", { name: /how it works/i });
    expect(within(steps).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText(/never\s+uploaded/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Not affiliated with YouTube\. A risk estimate, not YouTube's\s+decision\./),
    ).toBeInTheDocument();
    const ctas = screen.getAllByRole("link", { name: /check my channel/i });
    expect(ctas.length).toBeGreaterThanOrEqual(2);
    for (const a of ctas) expect(a).toHaveAttribute("href", "/check");
  });

  it("has the nav anchor targets and the 'what we look at' grid", () => {
    const { container } = render(<Home />);
    for (const id of ["how-it-works", "privacy", "faq"]) {
      expect(container.querySelector(`#${id}`)).not.toBeNull();
    }
    const grid = screen.getByRole("region", { name: /what we look at/i });
    expect(within(grid).getAllByRole("article")).toHaveLength(4);
  });

  it("has the FAQ as native details elements", () => {
    const { container } = render(<Home />);
    const items = container.querySelectorAll("#faq details");
    expect(items).toHaveLength(3);
    expect(screen.getByText("Is this official YouTube advice?")).toBeInTheDocument();
    expect(screen.getByText("Do you store my captions?")).toBeInTheDocument();
    expect(screen.getByText("Do I need to sign in?")).toBeInTheDocument();
  });
});
