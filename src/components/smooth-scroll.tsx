"use client";

import { gsap } from "gsap";
import Lenis from "lenis";
import { useEffect } from "react";
import { anchorOffset, PREVENT_SELECTOR, sameDocumentAnchor, setLenis } from "@/lib/smoothScroll";

const REDUCED = "(prefers-reduced-motion: reduce)";

/**
 * Mounts inertial smooth scrolling once for the whole site and makes same-page section links
 * glide (with the sticky header offset). Renders nothing. Native scrolling is kept for reduced
 * motion, touch (syncTouch off), textareas, the mobile menu and `[data-lenis-prevent]` areas.
 */
export function SmoothScroll() {
  useEffect(() => {
    const mql = window.matchMedia(REDUCED);
    let lenis: Lenis | null = null;
    let tick: ((time: number) => void) | null = null;

    const start = () => {
      if (lenis) return;
      lenis = new Lenis({
        autoRaf: false, // driven by gsap.ticker below
        anchors: false, // we handle anchors ourselves (header offset, focus, hash)
        syncTouch: false,
        duration: 1.1,
        prevent: (node) => Boolean(node.closest?.(PREVENT_SELECTOR)),
      });
      const l = lenis;
      tick = (time: number) => l.raf(time * 1000);
      gsap.ticker.add(tick);
      gsap.ticker.lagSmoothing(0);
      setLenis(l);
    };
    const stop = () => {
      if (tick) gsap.ticker.remove(tick);
      tick = null;
      lenis?.destroy();
      lenis = null;
      setLenis(null);
    };

    const onMotionChange = () => (mql.matches ? stop() : start());
    if (!mql.matches) start();
    mql.addEventListener?.("change", onMotionChange);

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const id = sameDocumentAnchor(a.getAttribute("href"), window.location);
      if (!id) return;
      const target = document.getElementById(id);
      if (!target) return;

      e.preventDefault(); // also stops next/link from doing its own instant jump
      const header = document.querySelector("header");
      const offset = anchorOffset(header?.getBoundingClientRect().height ?? 0);
      if (lenis) {
        lenis.scrollTo(target, { offset });
      } else {
        // reduced motion: instant jump
        window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY + offset, behavior: "instant" });
      }
      history.pushState(null, "", `#${encodeURIComponent(id)}`);
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    };
    document.addEventListener("click", onClick, true);

    return () => {
      document.removeEventListener("click", onClick, true);
      mql.removeEventListener?.("change", onMotionChange);
      stop();
    };
  }, []);

  return null;
}
