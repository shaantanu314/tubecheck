import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Home from "./page";

describe("landing page", () => {
  it("shows the headline, the 3 steps, privacy line, disclaimer and CTA", () => {
    render(<Home />);
    expect(
      screen.getByRole("heading", { level: 1, name: /reused content review/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText(/never\s+uploaded/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Not affiliated with YouTube\. A risk estimate, not YouTube's\s+decision\./),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /check my channel/i })).toHaveAttribute(
      "href",
      "/check",
    );
  });
});
