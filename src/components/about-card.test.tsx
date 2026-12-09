import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import { AboutCard } from "./about-card";
import { ReportView } from "./report-view";

afterEach(cleanup);

describe("AboutCard", () => {
  it("asks for a re-scan when the About text is not available", () => {
    render(<AboutCard description={undefined} uploads={uploads} />);
    expect(screen.getByText(/Not available for this scan\. Re-scan the channel to check it\./)).toBeInTheDocument();
  });

  it("shows the text, each finding with its fix, and the outline", () => {
    render(<AboutCard description="AI-generated stories uploaded daily" uploads={uploads} />);
    const card = within(screen.getByRole("region", { name: "About section" }));
    expect(card.getByText("AI-generated stories uploaded daily")).toBeInTheDocument();
    const findings = within(card.getByRole("list", { name: "About section findings" }));
    expect(findings.getAllByRole("listitem").length).toBeGreaterThanOrEqual(2);
    expect(findings.getAllByText(/^Fix: /).length).toBeGreaterThanOrEqual(2);
    expect(card.getByText("A suggested outline")).toBeInTheDocument();
    expect(card.getByText(/not part of the 0–100 score/)).toBeInTheDocument();
  });

  it("handles an empty About and non-English text", () => {
    const { rerender } = render(<AboutCard description="" uploads={uploads} />);
    expect(screen.getAllByText(/About section is empty/).length).toBeGreaterThan(0);
    rerender(<AboutCard description="毎日更新！面白い動画をお届けします。" uploads={uploads} />);
    expect(screen.getByText(/only cover English text/)).toBeInTheDocument();
  });
});

describe("ReportView About card", () => {
  it("shows it only when the lookup passes About data", () => {
    const { rerender } = render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} />);
    expect(screen.queryByRole("region", { name: "About section" })).toBeNull();
    rerender(<ReportView channelTitle="My Channel" uploads={uploads} result={result} about={{}} />);
    expect(screen.getByRole("region", { name: "About section" })).toBeInTheDocument();
  });
});
