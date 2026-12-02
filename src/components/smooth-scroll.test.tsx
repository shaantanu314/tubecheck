import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const instances: { destroy: ReturnType<typeof vi.fn>; scrollTo: ReturnType<typeof vi.fn>; raf: ReturnType<typeof vi.fn>; opts: Record<string, unknown> }[] = [];

vi.mock("lenis", () => ({
  default: class {
    destroy = vi.fn();
    scrollTo = vi.fn();
    raf = vi.fn();
    constructor(public opts: Record<string, unknown>) {
      instances.push(this as never);
    }
  },
}));

import { SmoothScroll } from "./smooth-scroll";
import { getLenis } from "@/lib/smoothScroll";

function mockMotion(reduce: boolean) {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: q.includes("reduce") ? reduce : false,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as never;
}

beforeEach(() => {
  instances.length = 0;
  window.scrollTo = vi.fn() as never;
  document.body.innerHTML = "";
});
afterEach(cleanup);

describe("<SmoothScroll>", () => {
  it("creates one Lenis instance and destroys it on unmount", () => {
    mockMotion(false);
    const { unmount } = render(<SmoothScroll />);
    expect(instances).toHaveLength(1);
    expect(instances[0].opts).toMatchObject({ autoRaf: false, syncTouch: false, anchors: false });
    expect(getLenis()).not.toBeNull();
    unmount();
    expect(instances[0].destroy).toHaveBeenCalledTimes(1);
    expect(getLenis()).toBeNull();
  });

  it("keeps native scrolling for textareas, the mobile menu and data-lenis-prevent", () => {
    mockMotion(false);
    render(<SmoothScroll />);
    const prevent = instances[0].opts.prevent as (n: HTMLElement) => boolean;
    const ta = document.createElement("textarea");
    const menu = document.createElement("div");
    menu.id = "mobile-menu";
    const inner = document.createElement("span");
    menu.append(inner);
    const keep = document.createElement("div");
    keep.setAttribute("data-lenis-prevent", "");
    expect(prevent(ta)).toBe(true);
    expect(prevent(inner)).toBe(true);
    expect(prevent(keep)).toBe(true);
    expect(prevent(document.createElement("div"))).toBe(false);
  });

  it("does not start Lenis under prefers-reduced-motion", () => {
    mockMotion(true);
    render(<SmoothScroll />);
    expect(instances).toHaveLength(0);
    expect(getLenis()).toBeNull();
  });

  describe("section links", () => {
    function setup() {
      document.body.innerHTML = `<header style="height:64px"></header><a id="l" href="/#faq">FAQ</a><a id="x" href="/check">Check</a><section id="faq"></section>`;
      Object.defineProperty(document.querySelector("header")!, "getBoundingClientRect", { value: () => ({ height: 64 }) });
    }

    it("glides to the target with the header offset, sets the hash and focuses it", () => {
      mockMotion(false);
      setup();
      render(<SmoothScroll />);
      const ev = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
      document.getElementById("l")!.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
      expect(instances[0].scrollTo).toHaveBeenCalledWith(document.getElementById("faq"), { offset: -76 });
      expect(location.hash).toBe("#faq");
      expect(document.activeElement).toBe(document.getElementById("faq"));
    });

    it("jumps instantly when motion is reduced", () => {
      mockMotion(true);
      setup();
      render(<SmoothScroll />);
      document.getElementById("l")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
      expect(window.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: "instant" }));
    });

    it("leaves other-page links, modified clicks and unknown targets alone", () => {
      mockMotion(false);
      setup();
      render(<SmoothScroll />);
      const other = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
      document.getElementById("x")!.dispatchEvent(other);
      expect(other.defaultPrevented).toBe(false);
      const meta = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, metaKey: true });
      document.getElementById("l")!.dispatchEvent(meta);
      expect(meta.defaultPrevented).toBe(false);
      document.getElementById("faq")!.remove();
      const gone = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
      document.getElementById("l")!.dispatchEvent(gone);
      expect(gone.defaultPrevented).toBe(false);
      expect(instances[0].scrollTo).not.toHaveBeenCalled();
    });
  });
});
