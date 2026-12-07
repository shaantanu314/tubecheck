import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SiteFooter } from "./site-footer";

afterEach(cleanup);

describe("<SiteFooter />", () => {
  it("renders a contentinfo landmark with links, disclaimer, privacy line and year", () => {
    render(<SiteFooter year={2031} />);
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Check my channel" })).toHaveAttribute("href", "/check");
    expect(screen.getByRole("link", { name: "YouTube rules" })).toHaveAttribute("href", "/policy");
    expect(screen.getByRole("link", { name: "How it works" })).toHaveAttribute("href", "/#how-it-works");
    expect(screen.getByText(/Not affiliated with YouTube/)).toBeInTheDocument();
    expect(screen.getByText(/only if you click the optional AI analysis/)).toBeInTheDocument();
    expect(screen.getByText(/© 2031 Tube Check/)).toBeInTheDocument();
  });
});
