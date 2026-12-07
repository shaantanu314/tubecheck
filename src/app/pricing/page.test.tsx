import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import PricingPage from "./page";

afterEach(cleanup);

describe("/pricing", () => {
  it("says it is free today, that Pro is not available, and shows no prices or checkout", () => {
    const { container } = render(<PricingPage />);
    expect(screen.getByRole("heading", { name: "Pricing" })).toBeInTheDocument();
    expect(screen.getByText(/no prices, no plans to buy and no checkout/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Pro/ })).toHaveTextContent("not available yet");
    expect(container.textContent).toMatch(/5 videos per channel/);
    expect(container.textContent).not.toMatch(/[$€£₹]\s?\d|\/month|per month|checkout\b.*button/i);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
