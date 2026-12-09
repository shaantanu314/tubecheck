import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import PolicyPage, { metadata } from "./page";
import { POLICY_BUCKETS } from "@/lib/policy";

afterEach(cleanup);

describe("/policy", () => {
  it("has its own metadata and one section per bucket", () => {
    expect(String(metadata.title)).toMatch(/inauthentic content/);
    expect(metadata.description.length).toBeGreaterThan(40);
    render(<PolicyPage />);
    for (const b of POLICY_BUCKETS) expect(screen.getByRole("heading", { name: b.name })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "What Tube Check checks" })).toHaveLength(4);
    expect(screen.getAllByRole("heading", { name: /What we can.t check/ })).toHaveLength(4);
    expect(screen.getByRole("heading", { name: "What reviewers look at" })).toBeInTheDocument();
    // Every bucket has at least one signal now.
    expect(screen.queryAllByText(/Nothing yet. Tube Check does not check this one/)).toHaveLength(0);
  });

  it("links to /check and carries the disclaimer", () => {
    render(<PolicyPage />);
    expect(screen.getByRole("link", { name: "Check my channel" })).toHaveAttribute("href", "/check");
    expect(screen.getByText("Not affiliated with YouTube. Not a guarantee.")).toBeInTheDocument();
  });
});
