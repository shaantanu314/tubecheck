import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ off: true, set: vi.fn(), batch: vi.fn(), create: vi.fn(), revert: vi.fn() }));

vi.mock("@/lib/gsapSetup", () => {
  const tl: Record<string, unknown> = { play: vi.fn() };
  for (const m of ["from", "to", "fromTo"]) tl[m] = () => tl;
  return {
    gsap: {
      utils: { toArray: (s: string) => Array.from(document.querySelectorAll(s)) },
      context: (fn: () => void) => {
        fn();
        return { revert: h.revert };
      },
      set: h.set,
      to: vi.fn(),
      timeline: () => tl,
    },
    ScrollTrigger: { batch: h.batch, create: h.create, refresh: vi.fn() },
    motionOff: () => h.off,
  };
});

import { Bento } from "./bento";
import { LandingMotion } from "./landing-motion";
import { Marquee } from "./marquee";

const signals = [
  { title: "Repeated titles", body: "a" },
  { title: "Similar spoken content", body: "b" },
  { title: "Watch time", body: "c" },
  { title: "Reviewer sample", body: "d" },
];

beforeEach(() => {
  h.off = true;
  for (const f of [h.set, h.batch, h.create, h.revert]) f.mockReset();
});
afterEach(cleanup);

describe("<Bento>", () => {
  it("renders one article per signal with different tile sizes and a graphic each", () => {
    const { container } = render(<Bento signals={signals} />);
    const tiles = screen.getAllByRole("article");
    expect(tiles).toHaveLength(4);
    const spans = new Set(tiles.map((t) => /lg:col-span-(\d)/.exec(t.className)?.[1]));
    expect(spans.size).toBeGreaterThan(1);
    expect(container.querySelector("[data-bar]")).not.toBeNull();
    expect(container.querySelector("[data-wave]")).not.toBeNull();
    expect(container.querySelector("[data-donut]")).not.toBeNull();
    expect(container.querySelector("[data-pick]")).not.toBeNull();
    for (const t of tiles) expect(within(t).getByRole("heading", { level: 3 })).toBeInTheDocument();
  });

  it("creates no scroll triggers when motion is off", () => {
    render(<Bento signals={signals} />);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("with motion, creates a one-shot trigger per animated tile and reverts on unmount", () => {
    h.off = false;
    const { unmount } = render(<Bento signals={signals} />);
    expect(h.create).toHaveBeenCalledTimes(4);
    for (const [opts] of h.create.mock.calls) expect(opts.once).toBe(true);
    unmount();
    expect(h.revert).toHaveBeenCalledTimes(1);
  });
});

describe("<Marquee>", () => {
  it("lists the red-flag phrases once for assistive tech (the looped copy is aria-hidden)", () => {
    const { container } = render(<Marquee />);
    expect(screen.getAllByText("same intro")).toHaveLength(2);
    const lists = container.querySelectorAll("ul");
    expect(lists).toHaveLength(2);
    expect(lists[1]).toHaveAttribute("aria-hidden", "true");
    expect(lists[0]).not.toHaveAttribute("aria-hidden");
  });

  it("uses only contrast-safe text styles (text-safe gradient or muted, never the low-contrast ones)", () => {
    const { container } = render(<Marquee />);
    const html = container.innerHTML;
    expect(html).toContain("bg-brand-text");
    expect(html).toContain("text-muted");
    expect(html).not.toMatch(/bg-brand(?!-text)[^"]*bg-clip-text/);
    expect(html).not.toContain("text-foreground/25");
  });

  it("animates with CSS, pauses on hover and goes static for reduced motion", () => {
    const { container } = render(<Marquee />);
    const track = container.querySelector(".animate-marquee")!;
    expect(track.className).toContain("hover:[animation-play-state:paused]");
    expect(track.className).toContain("motion-reduce:animate-none");
    expect(container.querySelectorAll("ul")[1].className).toContain("motion-reduce:hidden");
  });
});

describe("<LandingMotion>", () => {
  function addReveal(top: number) {
    const el = document.createElement("div");
    el.setAttribute("data-reveal", "");
    el.getBoundingClientRect = () => ({ top }) as DOMRect;
    document.body.append(el);
    return el;
  }
  afterEach(() => (document.body.innerHTML = ""));

  it("does nothing when motion is off", () => {
    addReveal(5000);
    render(<LandingMotion />);
    expect(h.set).not.toHaveBeenCalled();
    expect(h.batch).not.toHaveBeenCalled();
  });

  it("with motion, hides and batch-reveals only elements below the fold", () => {
    h.off = false;
    const visible = addReveal(100);
    const below = addReveal(5000);
    const { unmount } = render(<LandingMotion />);
    expect(h.set).toHaveBeenCalledWith([below], expect.objectContaining({ opacity: 0 }));
    expect(h.set.mock.calls[0][0]).not.toContain(visible);
    expect(h.batch).toHaveBeenCalledWith([below], expect.objectContaining({ once: true }));
    unmount();
    expect(h.revert).toHaveBeenCalled();
  });
});
