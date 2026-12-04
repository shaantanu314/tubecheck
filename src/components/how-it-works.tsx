"use client";

import { useLayoutEffect, useRef } from "react";
import { RiskChip } from "./risk-chip";
import { gsap, ScrollTrigger } from "@/lib/gsapSetup";
import { activeStep, ringOffset, typedText } from "@/lib/landing";
import { onLenis } from "@/lib/smoothScroll";
import { SCAN_VIDEOS, countUpValue, scoreLevel } from "@/lib/scan";

export type HowStep = { title: string; body: string };

const HANDLE = "@sample-channel";
const RING_SCORE = 64;
const FILES = ["captions.srt", "watch-time.csv"];
const PICKS = [...SCAN_VIDEOS].sort((a, b) => b.score - a.score).slice(0, 3);

const DESKTOP_MOTION = "(min-width: 1024px) and (prefers-reduced-motion: no-preference)";

/** Small per-step visual shown inside each card where the pinned device is not (mobile, tablet, reduced motion). */
function Mini({ i }: { i: number }) {
  const box = "mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-muted p-3 text-sm lg:hidden";
  if (i === 0)
    return (
      <div aria-hidden className={box}>
        <span className="h-2 w-2 rounded-full bg-primary" />
        <span className="font-medium">{HANDLE}</span>
      </div>
    );
  if (i === 1)
    return (
      <div aria-hidden className={box}>
        {FILES.map((f) => (
          <span key={f} className="rounded-md bg-surface px-2 py-1 text-xs font-medium">{f}</span>
        ))}
        <span className="text-xs text-muted">optional</span>
      </div>
    );
  return (
    <div aria-hidden className={box}>
      <RiskChip level="high" />
      <RiskChip level="medium" />
      <RiskChip level="low" />
    </div>
  );
}

/** The browser-style frame that stays pinned while the three screens change with scroll. Decorative. */
function Device() {
  return (
    <div aria-hidden data-device className="hidden w-full max-w-xl justify-self-center rounded-2xl border border-border bg-surface shadow-2xl shadow-glow/15 lg:block">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-primary/70" />
        <span className="h-2.5 w-2.5 rounded-full bg-accent/70" />
        <span className="h-2.5 w-2.5 rounded-full bg-risk-low/70" />
        <span className="ml-3 flex-1 truncate rounded-full bg-surface-muted px-3 py-1 text-xs text-muted">tubecheck / check</span>
      </div>

      <div className="relative h-80">
        {/* Screen 1: type the channel, uploads appear */}
        <div data-screen="1" className="pointer-events-none absolute inset-0 p-5 opacity-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Channel</p>
          <div className="mt-2 flex h-11 items-center rounded-xl border border-primary bg-background px-3 text-sm font-medium">
            <span data-typed>{HANDLE}</span>
            <span className="ml-0.5 h-4 w-px animate-pulse bg-foreground" />
          </div>
          <div className="mt-4 space-y-2">
            {SCAN_VIDEOS.slice(0, 4).map((v) => (
              <div key={v.title} data-upload className="flex items-center gap-3 rounded-lg bg-surface-muted px-3 py-2">
                <span className="h-7 w-12 rounded bg-brand opacity-40" />
                <span className="min-w-0 flex-1 truncate text-xs font-medium">{v.title}</span>
                <span className="text-xs text-muted">{v.meta.split(" · ")[0]}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Screen 2: optional files drop in */}
        <div data-screen="2" className="pointer-events-none absolute inset-0 p-5 opacity-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Optional extras</p>
          <div className="mt-2 flex h-28 flex-col items-center justify-center rounded-xl border-2 border-dashed border-border text-sm text-muted">
            Drop caption files or a Studio export
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            {FILES.map((f) => (
              <span key={f} data-chip className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm font-medium">
                <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4 text-accent-text" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5" />
                </svg>
                {f}
                <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[0.65rem] font-semibold text-accent-text">Optional</span>
              </span>
            ))}
          </div>
          <p className="mt-4 text-xs text-muted">Read in your browser. Sent only if you ask for the AI analysis.</p>
        </div>

        {/* Screen 3: ranked fix list (the default, final state) */}
        <div data-screen="3" className="pointer-events-none absolute inset-0 p-5">
          <div className="flex items-center gap-4">
            <div className="relative h-20 w-20 shrink-0">
              <svg viewBox="0 0 36 36" className="h-full w-full -rotate-90">
                <circle cx="18" cy="18" r="15.9155" fill="none" stroke="var(--border)" strokeWidth="3.5" />
                <circle
                  data-ring
                  cx="18"
                  cy="18"
                  r="15.9155"
                  fill="none"
                  stroke="var(--primary)"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  pathLength={100}
                  strokeDasharray={100}
                  strokeDashoffset={ringOffset(RING_SCORE)}
                />
              </svg>
              <span data-ring-score className="absolute inset-0 flex items-center justify-center text-lg font-bold tabular-nums">{RING_SCORE}</span>
            </div>
            <div>
              <p className="font-semibold">Channel risk: {scoreLevel(RING_SCORE)}</p>
              <p className="text-sm text-muted">Fix these first</p>
            </div>
          </div>
          <div className="mt-4 space-y-2">
            {PICKS.map((v, i) => (
              <div key={v.title} data-pick className="flex items-center gap-3 rounded-lg bg-surface-muted px-3 py-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate text-xs font-medium">{v.title}</span>
                <RiskChip level={scoreLevel(v.score)} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * "How it works". On desktop with motion the section pins and the three steps play out in the device
 * frame as you scroll (scrubbed GSAP timeline). Everywhere else (mobile, tablet, reduced motion, no JS)
 * it is three plain stacked cards with a small visual each; the content is the same HTML either way.
 */
export function HowItWorks({ steps }: { steps: HowStep[] }) {
  const root = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof window.matchMedia !== "function") return;

    const mm = gsap.matchMedia();
    mm.add(DESKTOP_MOTION, () => {
      const q = <T extends Element>(s: string) => gsap.utils.toArray<T>(s, el);
      const [s1, s2, s3] = ["1", "2", "3"].map((n) => el.querySelector(`[data-screen="${n}"]`));
      const typed = el.querySelector("[data-typed]");
      const ringScore = el.querySelector("[data-ring-score]");
      const cards = q<HTMLElement>("[data-step]");
      if (!s1 || !s2 || !s3) return;

      const typing = { p: 0 };
      const score = { p: 0 };
      const tl = gsap.timeline({ defaults: { ease: "none" } });
      tl.set(s1, { opacity: 1 }, 0)
        .set([s2, s3], { opacity: 0 }, 0)
        .to(typing, { p: 1, duration: 0.4, onUpdate: () => void (typed && (typed.textContent = typedText(HANDLE, typing.p))) }, 0)
        .fromTo(q("[data-upload]"), { opacity: 0, y: 12 }, { opacity: 1, y: 0, stagger: 0.08, duration: 0.2 }, 0.35)
        .to(s1, { opacity: 0, y: -16, duration: 0.12 }, 0.88)
        .fromTo(s2, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.12 }, 1)
        .fromTo(q("[data-chip]"), { opacity: 0, y: -28, scale: 0.9 }, { opacity: 1, y: 0, scale: 1, stagger: 0.15, duration: 0.25, ease: "back.out(2)" }, 1.1)
        .to(s2, { opacity: 0, y: -16, duration: 0.12 }, 1.88)
        .fromTo(s3, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.12 }, 2)
        .fromTo(q("[data-pick]"), { opacity: 0, x: 28 }, { opacity: 1, x: 0, stagger: 0.1, duration: 0.2 }, 2.15)
        .fromTo("[data-ring]", { strokeDashoffset: 100 }, { strokeDashoffset: ringOffset(RING_SCORE), duration: 0.5, ease: "power2.out" }, 2.15)
        .fromTo(score, { p: 0 }, { p: 1, duration: 0.5, onUpdate: () => void (ringScore && (ringScore.textContent = String(countUpValue(RING_SCORE, score.p)))) }, 2.15)
        .set({}, {}, 3);

      const setActive = (i: number) => cards.forEach((c, n) => c.setAttribute("data-active", String(n === i)));
      setActive(0);

      const header = document.querySelector("header")?.getBoundingClientRect().height ?? 64;
      const trigger = ScrollTrigger.create({
        trigger: el,
        start: `top ${Math.round(header)}px`,
        end: "+=220%",
        pin: true,
        scrub: 0.6,
        animation: tl,
        refreshPriority: 1,
        onUpdate: (self) => setActive(activeStep(self.progress, steps.length)),
      });
      void document.fonts?.ready.then(() => ScrollTrigger.refresh());

      // Keep the pin in step with Lenis (smooth scrolling runs on every page).
      let offScroll: (() => void) | undefined;
      const offLenis = onLenis((l) => {
        offScroll?.();
        offScroll = l.on("scroll", ScrollTrigger.update);
      });

      return () => {
        offLenis();
        offScroll?.();
        trigger.kill();
        cards.forEach((c) => c.removeAttribute("data-active"));
        if (typed) typed.textContent = HANDLE;
        if (ringScore) ringScore.textContent = String(RING_SCORE);
      };
    });

    return () => mm.revert();
  }, [steps.length]);

  return (
    <section id="how-it-works" aria-labelledby="how-it-works-title" className="scroll-mt-24">
      <div ref={root} className="mx-auto w-full max-w-6xl px-5 py-14 lg:flex lg:h-[calc(100svh-4rem)] lg:flex-col lg:justify-center lg:py-6">
        <h2 id="how-it-works-title" className="text-2xl font-bold tracking-tight sm:text-4xl">
          How it works
        </h2>
        <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-center lg:gap-14">
          <ol className="flex flex-col gap-4">
            {steps.map((s, i) => (
              <li
                key={s.title}
                data-step
                data-reveal
                className="rounded-2xl border border-border bg-surface p-5 transition-colors duration-300 data-[active=true]:border-primary data-[active=true]:bg-primary-soft"
              >
                <div className="flex gap-4">
                  <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-sm font-bold text-primary-foreground">
                    {i + 1}
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-semibold">{s.title}</h3>
                    <p className="mt-1 text-sm text-muted">{s.body}</p>
                    <Mini i={i} />
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <Device />
        </div>
      </div>
    </section>
  );
}
