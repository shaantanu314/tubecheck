import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import Page, { metadata } from "./page";
import { AI_LABEL_RULES } from "@/lib/aiLabelRules";

afterEach(cleanup);

describe("/will-it-get-an-ai-label", () => {
  it("has its own metadata and canonical", () => {
    expect(String(metadata.title)).toMatch(/AI label/);
    expect(metadata.alternates.canonical).toBe("/will-it-get-an-ai-label");
  });
  it("renders the H1, the rules from the data file and the link to /label-check", () => {
    const { container } = render(<Page />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/AI label/);
    for (const id of ["youtube", "instagram", "tiktok"] as const) {
      expect(screen.getByText(AI_LABEL_RULES[id].rule)).toBeInTheDocument();
      expect(screen.getAllByText(`Last verified ${AI_LABEL_RULES[id].lastVerified}`).length).toBeGreaterThan(0);
    }
    expect(screen.getByRole("link", { name: "Check your file privately" })).toHaveAttribute("href", "/label-check");
    expect(container.querySelector('script[type="application/ld+json"]')?.textContent).toContain("WebApplication");
    expect(container.textContent?.toLowerCase()).not.toContain("remove ai label");
  });
});
