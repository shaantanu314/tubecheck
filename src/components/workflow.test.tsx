import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  motion: true,
  timeline: vi.fn(),
  set: vi.fn(),
  io: vi.fn(),
}));

vi.mock("gsap", () => {
  const tl = () => {
    const t: Record<string, unknown> = {};
    for (const m of ["to", "set", "add"]) t[m] = () => t;
    t.play = vi.fn();
    t.kill = vi.fn();
    return t;
  };
  return {
    gsap: {
      utils: { toArray: (_s: string, root: Element) => Array.from(root.querySelectorAll(_s)) },
      set: h.set,
      timeline: (...a: unknown[]) => {
        h.timeline(...a);
        return tl();
      },
      matchMedia: () => ({
        add: (_c: unknown, fn: (ctx: { conditions: Record<string, boolean> }) => unknown) =>
          fn({ conditions: { motion: h.motion, desktop: true } }),
        revert: vi.fn(),
      }),
    },
  };
});

import { Workflow } from "./workflow";

const steps = [
  { title: "Paste your channel", body: "Drop in your channel URL." },
  { title: "Add captions", body: "Upload caption files." },
  { title: "Get a ranked fix list", body: "See which videos look reused." },
];

beforeEach(() => {
  h.motion = true;
  h.timeline.mockClear();
  h.set.mockClear();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe = h.io;
      disconnect = vi.fn();
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("<Workflow />", () => {
  it("renders the steps as an ordered list with their text", () => {
    render(<Workflow steps={steps} />);
    const list = screen.getByRole("list");
    expect(list.tagName).toBe("OL");
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    for (const s of steps) {
      expect(screen.getByRole("heading", { level: 3, name: s.title })).toBeInTheDocument();
      expect(screen.getByText(s.body)).toBeInTheDocument();
    }
  });

  it("hides connectors and icons from assistive tech and draws 2 connectors", () => {
    const { container } = render(<Workflow steps={steps} />);
    expect(container.querySelectorAll("[data-line]")).toHaveLength(2);
    expect(container.querySelectorAll("[data-pulse]")).toHaveLength(2);
    for (const el of container.querySelectorAll("[data-line]")) {
      expect(el.closest("[aria-hidden]")).not.toBeNull();
    }
    for (const svg of container.querySelectorAll("svg")) {
      expect(svg).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("builds an animation timeline when motion is allowed", () => {
    render(<Workflow steps={steps} />);
    expect(h.timeline).toHaveBeenCalled();
    expect(h.io).toHaveBeenCalled();
  });

  it("creates no timeline and leaves the static diagram with reduced motion", () => {
    h.motion = false;
    render(<Workflow steps={steps} />);
    expect(h.timeline).not.toHaveBeenCalled();
    expect(h.set).not.toHaveBeenCalled();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });
});
