import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  desktopMotion: false,
  create: vi.fn(),
  kill: vi.fn(),
  revert: vi.fn(),
  onLenis: vi.fn(),
  offLenis: vi.fn(),
  offScroll: vi.fn(),
  lenisOn: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@/lib/gsapSetup", () => {
  const tl: Record<string, unknown> = {};
  for (const m of ["set", "to", "fromTo"]) tl[m] = () => tl;
  return {
    gsap: {
      utils: { toArray: (s: string, root: Element) => Array.from(root.querySelectorAll(s)) },
      timeline: () => tl,
      matchMedia: () => {
        let cleanup: (() => void) | void;
        return {
          add: (_q: string, fn: () => (() => void) | void) => {
            if (h.desktopMotion) cleanup = fn();
          },
          revert: () => {
            h.revert();
            cleanup?.();
          },
        };
      },
    },
    ScrollTrigger: { create: h.create, refresh: vi.fn(), update: h.update },
    motionOff: () => false,
  };
});

vi.mock("@/lib/smoothScroll", () => ({ onLenis: h.onLenis }));

import { HowItWorks } from "./how-it-works";

const steps = [
  { title: "Paste your channel", body: "Drop in a URL." },
  { title: "Add files (optional)", body: "Upload captions." },
  { title: "Get a ranked fix list", body: "See what to change." },
];

beforeEach(() => {
  h.desktopMotion = false;
  h.create.mockReset().mockReturnValue({ kill: h.kill });
  h.kill.mockReset();
  h.revert.mockReset();
  h.offLenis.mockReset();
  h.offScroll.mockReset();
  h.lenisOn.mockReset().mockReturnValue(h.offScroll);
  h.onLenis.mockReset().mockImplementation((cb: (l: unknown) => void) => {
    cb({ on: h.lenisOn });
    return h.offLenis;
  });
});
afterEach(cleanup);

describe("<HowItWorks>", () => {
  it("renders the three steps as an ordered list inside the 'How it works' region, with no JS animation needed", () => {
    render(<HowItWorks steps={steps} />);
    const region = screen.getByRole("region", { name: /how it works/i });
    expect(region).toHaveAttribute("id", "how-it-works");
    const items = within(region).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Paste your channel");
    expect(items[2]).toHaveTextContent("Get a ranked fix list");
  });

  it("shows a small visual per step for the stacked layout and keeps the pinned device decorative", () => {
    const { container } = render(<HowItWorks steps={steps} />);
    expect(container.querySelectorAll("li [aria-hidden='true'].lg\\:hidden")).toHaveLength(3);
    const device = container.querySelector("[data-device]")!;
    expect(device).toHaveAttribute("aria-hidden", "true");
    expect(device.querySelectorAll("[data-screen]")).toHaveLength(3);
  });

  it("does not pin on mobile / tablet / reduced motion (no ScrollTrigger created)", () => {
    render(<HowItWorks steps={steps} />);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("pins once on desktop with motion, highlights the active step, and kills the trigger on cleanup", () => {
    h.desktopMotion = true;
    const { container, unmount } = render(<HowItWorks steps={steps} />);
    expect(h.create).toHaveBeenCalledTimes(1);
    const opts = h.create.mock.calls[0][0];
    expect(opts).toMatchObject({ pin: true, end: "+=220%" });
    expect(opts.start).toMatch(/^top \d+px$/);

    const items = [...container.querySelectorAll("[data-step]")];
    expect(items.map((i) => i.getAttribute("data-active"))).toEqual(["true", "false", "false"]);
    opts.onUpdate({ progress: 0.5 });
    expect(items.map((i) => i.getAttribute("data-active"))).toEqual(["false", "true", "false"]);
    opts.onUpdate({ progress: 0.99 });
    expect(items.map((i) => i.getAttribute("data-active"))).toEqual(["false", "false", "true"]);

    unmount();
    expect(h.kill).toHaveBeenCalledTimes(1);
  });

  it("syncs the pin with Lenis when created and unsubscribes on cleanup", () => {
    h.desktopMotion = true;
    const { unmount } = render(<HowItWorks steps={steps} />);
    expect(h.onLenis).toHaveBeenCalledTimes(1);
    expect(h.lenisOn).toHaveBeenCalledWith("scroll", h.update);
    expect(h.offLenis).not.toHaveBeenCalled();
    unmount();
    expect(h.offScroll).toHaveBeenCalledTimes(1);
    expect(h.offLenis).toHaveBeenCalledTimes(1);
  });

  it("does not touch Lenis when the pin is off (mobile / reduced motion)", () => {
    render(<HowItWorks steps={steps} />);
    expect(h.onLenis).not.toHaveBeenCalled();
  });
});
