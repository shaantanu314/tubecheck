"use client";

import { useLayoutEffect, useRef } from "react";
import { gsap, ScrollTrigger, motionOff } from "@/lib/gsapSetup";
import { ringOffset, wavePath } from "@/lib/landing";

export type Signal = { title: string; body: string };

const SHARE = 68;
const TITLES = [
  { head: "Top 10 AI tools", tail: "you didn't know #7" },
  { head: "Top 10 AI tools", tail: "you didn't know #8" },
  { head: "Top 10 AI tools", tail: "you didn't know #9" },
  { head: "Why my edit changed", tail: "(full story)" },
];
const WAVE_A = wavePath(220, 56, 46, 3);
const WAVE_B = wavePath(220, 56, 46, 3); // near-duplicate script: same shape...
const WAVE_C = wavePath(220, 56, 46, 11); // ...versus a genuinely different video

const tile = "group relative flex flex-col overflow-hidden rounded-3xl border border-border bg-surface p-6 transition duration-300 hover:-translate-y-1 hover:border-primary/60 hover:shadow-xl hover:shadow-glow/15";

/** Tiny illustration per signal. All decorative. */
function Art({ i }: { i: number }) {
  if (i === 0)
    return (
      <div aria-hidden className="mt-5 space-y-2">
        {TITLES.map((t, n) => (
          <div key={n} className="flex items-center gap-2 text-xs sm:text-sm">
            <span data-bar className="origin-left rounded bg-primary-soft px-2 py-1 font-semibold text-link">{t.head}</span>
            <span className="truncate text-muted">{t.tail}</span>
          </div>
        ))}
        <p className="pt-1 text-xs font-medium text-risk-high">Template found in 3 of 4 titles</p>
      </div>
    );
  if (i === 1)
    return (
      <svg aria-hidden viewBox="0 0 220 112" className="mt-5 h-auto w-full">
        <path data-wave d={WAVE_A} fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinejoin="round" pathLength={1} strokeDasharray={1} />
        <path data-wave d={WAVE_B} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" pathLength={1} strokeDasharray={1} strokeOpacity={0.8} transform="translate(0 1.5)" />
        <path data-wave d={WAVE_C} fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeLinejoin="round" pathLength={1} strokeDasharray={1} transform="translate(0 56)" />
      </svg>
    );
  if (i === 2)
    return (
      <div aria-hidden className="mt-5 flex items-center gap-4">
        <svg viewBox="0 0 36 36" className="h-24 w-24 shrink-0 -rotate-90">
          <circle cx="18" cy="18" r="15.9155" fill="none" stroke="var(--border)" strokeWidth="4" />
          <circle data-donut cx="18" cy="18" r="15.9155" fill="none" stroke="var(--primary)" strokeWidth="4" strokeLinecap="round" pathLength={100} strokeDasharray={100} strokeDashoffset={ringOffset(SHARE)} />
        </svg>
        <div>
          <p className="text-3xl font-bold tabular-nums">{SHARE}%</p>
          <p className="text-xs text-muted">of watch time on the most repetitive videos</p>
        </div>
      </div>
    );
  return (
    <div aria-hidden className="relative mt-5 h-32">
      {[0, 1, 2].map((n) => (
        <div
          key={n}
          data-pick
          className="absolute left-0 right-0 flex items-center gap-3 rounded-xl border border-border bg-surface-muted px-3 py-2 shadow-sm"
          style={{ top: n * 22, transform: `scale(${1 - n * 0.04})`, zIndex: 3 - n, opacity: 1 - n * 0.12 }}
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{n + 1}</span>
          <span className="h-2 flex-1 rounded bg-foreground/15" />
          <span className="h-2 w-10 rounded bg-primary/40" />
        </div>
      ))}
    </div>
  );
}

const spans = ["lg:col-span-4", "lg:col-span-2", "lg:col-span-2", "lg:col-span-4"];

/**
 * "What we look at" as a bento grid: four different-sized tiles, each with a small graphic that draws
 * in once when it scrolls into view. Without motion / JS the graphics are simply in their final state.
 */
export function Bento({ signals }: { signals: Signal[] }) {
  const root = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || motionOff()) return;

    const ctx = gsap.context(() => {
      el.querySelectorAll<HTMLElement>("[data-tile]").forEach((tileEl) => {
        const bars = tileEl.querySelectorAll("[data-bar]");
        const waves = tileEl.querySelectorAll("[data-wave]");
        const donut = tileEl.querySelector("[data-donut]");
        const picks = tileEl.querySelectorAll("[data-pick]");
        if (!bars.length && !waves.length && !donut && !picks.length) return;

        const tl = gsap.timeline({ paused: true, defaults: { ease: "power3.out" } });
        if (bars.length) tl.from(bars, { scaleX: 0, opacity: 0, duration: 0.7, stagger: 0.12 });
        if (waves.length) tl.from(waves, { strokeDashoffset: 1, duration: 1.4, stagger: 0.2, ease: "power2.inOut" });
        if (donut) tl.from(donut, { strokeDashoffset: 100, duration: 1.2, ease: "power2.out" });
        if (picks.length) tl.from(picks, { y: 30, opacity: 0, scale: 0.9, duration: 0.7, stagger: 0.12 });

        // `from` tweens render their start state immediately; tiles already in view play right away.
        ScrollTrigger.create({ trigger: tileEl, start: "top 85%", once: true, onEnter: () => void tl.play() });
        if (tileEl.getBoundingClientRect().top <= window.innerHeight * 0.85) tl.play();
      });
    }, el);

    return () => ctx.revert();
  }, []);

  return (
    <div ref={root} className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 lg:grid-cols-6">
      {signals.map((s, i) => (
        <article key={s.title} data-tile data-reveal className={`${tile} ${spans[i] ?? "lg:col-span-3"} ${i === 0 ? "sm:col-span-2" : ""} ${i === 3 ? "sm:col-span-2" : ""}`}>
          <h3 className="text-lg font-semibold">{s.title}</h3>
          <p className="mt-2 text-sm text-muted">{s.body}</p>
          <Art i={i} />
        </article>
      ))}
    </div>
  );
}
