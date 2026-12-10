import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hero } from "./hero";
import { SCAN_VIDEOS } from "@/lib/scan";

function mockMedia(reduce: boolean, pointer = false) {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: q.includes("reduce") ? reduce : q.includes("hover") ? pointer : false,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as never;
}

afterEach(cleanup);
beforeEach(() => mockMedia(false));

describe("<Hero>", () => {
  it("renders the headline, subcopy, CTA to /check and the privacy note", () => {
    render(<Hero />);
    expect(screen.getByRole("heading", { level: 1, name: /Will your videos trip YouTube's reused content review\?/ })).toBeInTheDocument();
    expect(screen.getByText(/before you apply or appeal/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /check my channel/i })).toHaveAttribute("href", "/check");
    expect(screen.getByRole("link", { name: /see how it works/i })).toHaveAttribute("href", "/#how-it-works");
    expect(screen.getByRole("link", { name: /see an example report/i })).toHaveAttribute("href", "/example");
    expect(screen.getByText("Your captions stay in your browser unless you ask for AI analysis.")).toBeInTheDocument();
  });

  it("describes the decorative scan mock in text and hides the mock itself", () => {
    const { container } = render(<Hero />);
    expect(screen.getByText(/Example scan of 5 videos/)).toBeInTheDocument();
    expect(container.querySelector("[data-scan-root] [aria-hidden='true']")).not.toBeNull();
    expect(container.querySelectorAll("[data-scan-row]")).toHaveLength(SCAN_VIDEOS.length);
  });

  it("shows risk chips as icon + label for every level", () => {
    const { container } = render(<Hero />);
    const chips = [...container.querySelectorAll("[data-risk-chip]")].map((c) => c.textContent);
    expect(chips).toEqual(expect.arrayContaining(["High risk", "Medium risk", "Low risk"]));
    for (const c of container.querySelectorAll("[data-risk-chip]")) expect(c.querySelector("svg")).not.toBeNull();
  });

  it("under reduced motion leaves the final static state (no pending rows, real scores, content visible)", () => {
    mockMedia(true);
    const { container } = render(<Hero />);
    const root = container.querySelector("[data-hero]") as HTMLElement;
    expect(root.dataset.hero).toBe("pending"); // CSS only hides it for no-preference, so it stays visible
    expect(container.querySelectorAll("[data-state='pending']")).toHaveLength(0);
    const scores = [...container.querySelectorAll("[data-score-value]")].map((n) => Number(n.textContent));
    expect(scores).toEqual(SCAN_VIDEOS.map((v) => v.score));
    expect((container.querySelector("[data-hero-word]") as HTMLElement).style.transform).toBe("");
  });

  it("with motion, starts the scan from a pending state and restores the static markup on unmount", () => {
    const { container, unmount } = render(<Hero />);
    const root = container.querySelector("[data-hero]") as HTMLElement;
    expect(root.dataset.hero).toBe("ready");
    expect(container.querySelectorAll("[data-scan-row][data-state='pending']")).toHaveLength(SCAN_VIDEOS.length);
    expect([...container.querySelectorAll("[data-score-value]")].map((n) => n.textContent)).toEqual(SCAN_VIDEOS.map(() => "0"));
    const rows = [...container.querySelectorAll("[data-scan-row]")];
    unmount();
    expect(rows.every((r) => !(r as HTMLElement).dataset.state)).toBe(true);
    expect(rows.map((r) => r.querySelector("[data-score-value]")?.textContent)).toEqual(SCAN_VIDEOS.map((v) => String(v.score)));
  });
});
