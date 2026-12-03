"use client";

import { useLayoutEffect } from "react";
import { gsap, ScrollTrigger, motionOff } from "@/lib/gsapSetup";

/**
 * Renders nothing. Reveals every `[data-reveal]` element as it scrolls into view (staggered in batches).
 * Elements already on screen are left alone, so nothing blinks, and without JS or with reduced motion
 * everything simply stays visible. Mount it after the sections so its triggers are created last.
 */
export function LandingMotion() {
  useLayoutEffect(() => {
    if (motionOff()) return;
    const ctx = gsap.context(() => {
      const below = gsap.utils.toArray<HTMLElement>("[data-reveal]").filter((e) => e.getBoundingClientRect().top > window.innerHeight);
      if (!below.length) return;
      gsap.set(below, { opacity: 0, y: 36 });
      ScrollTrigger.batch(below, {
        start: "top 88%",
        once: true,
        onEnter: (batch) => void gsap.to(batch, { opacity: 1, y: 0, duration: 0.9, stagger: 0.12, ease: "power3.out", overwrite: true }),
      });
    });
    void document.fonts?.ready.then(() => ScrollTrigger.refresh());
    return () => ctx.revert();
  }, []);
  return null;
}
