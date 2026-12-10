"use client";

import { gsap } from "gsap";
import Link from "next/link";
import { useLayoutEffect, useRef } from "react";
import { MagneticLink, canUsePointerFx } from "./magnetic-link";
import { ScanMock } from "./scan-mock";
import { countUpValue } from "@/lib/scan";

const HEADLINE = "Will your videos trip YouTube's reused content review?";
/** Words from this index on get the brand gradient. */
const HIGHLIGHT_FROM = 5;

const ctaClass =
  "inline-flex h-12 w-full items-center justify-center rounded-full bg-primary px-7 font-semibold text-primary-foreground shadow-lg shadow-glow/30 transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:w-auto";
const ghostClass =
  "inline-flex h-12 w-full items-center justify-center rounded-full border border-border bg-surface/60 px-7 font-medium text-foreground backdrop-blur transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:w-auto";

const prefersReducedMotion = () =>
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Landing hero. The markup is complete and readable without JS (and under reduced motion);
 * with motion, `data-hero="pending"` hides the reveal targets via CSS until this layout effect
 * has set their start state, then flips to "ready" so nothing flashes.
 */
export function Hero() {
  const root = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || prefersReducedMotion()) return;

    const scoreEls = new Map<Element, { node: Element | null; score: number }>();
    el.querySelectorAll("[data-scan-row]").forEach((row) => {
      scoreEls.set(row, {
        node: row.querySelector("[data-score-value]"),
        score: Number((row as HTMLElement).dataset.score ?? 0),
      });
    });
    const setScore = (row: Element, v: number) => {
      const s = scoreEls.get(row);
      if (s?.node) s.node.textContent = String(v);
    };

    const ctx = gsap.context(() => {
      const words = gsap.utils.toArray<HTMLElement>("[data-hero-word]");
      const reveals = gsap.utils.toArray<HTMLElement>("[data-hero-reveal]");
      const rows = gsap.utils.toArray<HTMLElement>("[data-scan-row]");
      const line = el.querySelector<HTMLElement>("[data-scan-line]");
      const list = el.querySelector<HTMLElement>("[data-scan-list]");

      gsap.set(words, { yPercent: 115 });
      gsap.set(reveals, { opacity: 0, y: 28 });
      rows.forEach((r) => {
        r.dataset.state = "pending";
        setScore(r, 0);
      });
      el.dataset.hero = "ready";

      gsap
        .timeline({ defaults: { ease: "power4.out" } })
        .to(words, { yPercent: 0, duration: 1.1, stagger: 0.07 })
        .to(reveals, { opacity: 1, y: 0, duration: 0.9, stagger: 0.12 }, "-=0.7");

      // The scan: a line sweeps down the list, each row flips to its risk chip and counts up.
      if (line && list && rows.length) {
        const D = 3.4;
        const scan = gsap.timeline({ repeat: -1, repeatDelay: 2.6, delay: 1.5 });
        scan.call(
          () =>
            rows.forEach((r) => {
              r.dataset.state = "pending";
              setScore(r, 0);
            }),
          [],
          0,
        );
        scan.set(line, { opacity: 1, y: 0 }, 0);
        scan.to(line, { y: () => list.clientHeight, duration: D, ease: "none" }, 0);
        scan.to(line, { opacity: 0, duration: 0.3 }, D);
        rows.forEach((row, i) => {
          const t = ((i + 0.5) / rows.length) * D;
          const chip = row.querySelector("[data-risk-chip]");
          const progress = { p: 0 };
          scan.call(() => void (row.dataset.state = "done"), [], t);
          if (chip) scan.fromTo(chip, { scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.45, ease: "back.out(2.4)" }, t);
          scan.fromTo(
            progress,
            { p: 0 },
            {
              p: 1,
              duration: 0.8,
              ease: "power2.out",
              onUpdate: () => setScore(row, countUpValue(scoreEls.get(row)?.score ?? 0, progress.p)),
            },
            t,
          );
        });
      }

      // Slow ambient drift on the background glows.
      gsap.utils.toArray<HTMLElement>("[data-glow]").forEach((g, i) => {
        gsap.to(g, { x: i % 2 ? -50 : 50, y: i % 2 ? 30 : -30, duration: 9 + i * 2, ease: "sine.inOut", yoyo: true, repeat: -1 });
      });

      // Desktop pointer only: spotlight follows the cursor and the scan card tilts toward it.
      if (canUsePointerFx()) {
        const tilt = el.querySelector<HTMLElement>("[data-tilt]");
        const mx = gsap.quickTo(el, "--mx", { duration: 0.7, ease: "power3.out" });
        const my = gsap.quickTo(el, "--my", { duration: 0.7, ease: "power3.out" });
        const rx = tilt ? gsap.quickTo(tilt, "rotationX", { duration: 0.8, ease: "power3.out" }) : null;
        const ry = tilt ? gsap.quickTo(tilt, "rotationY", { duration: 0.8, ease: "power3.out" }) : null;
        if (tilt) gsap.set(tilt, { transformPerspective: 1100 });
        const move = (e: PointerEvent) => {
          const r = el.getBoundingClientRect();
          const px = (e.clientX - r.left) / r.width;
          const py = (e.clientY - r.top) / r.height;
          mx(e.clientX - r.left);
          my(e.clientY - r.top);
          ry?.((px - 0.5) * 10);
          rx?.(-(py - 0.5) * 8);
        };
        const leave = () => {
          ry?.(0);
          rx?.(0);
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerleave", leave);
        return () => {
          el.removeEventListener("pointermove", move);
          el.removeEventListener("pointerleave", leave);
        };
      }
    }, el);

    return () => {
      ctx.revert();
      scoreEls.forEach((s, row) => {
        delete (row as HTMLElement).dataset.state;
        if (s.node) s.node.textContent = String(s.score);
      });
    };
  }, []);

  const words = HEADLINE.split(" ");

  return (
    <section
      ref={root}
      data-hero="pending"
      aria-labelledby="hero-title"
      className="hero relative isolate overflow-hidden"
    >
      <div aria-hidden className="hero-grid pointer-events-none absolute inset-0 -z-10" />
      <div aria-hidden className="hero-spot pointer-events-none absolute inset-0 -z-10" />
      <div aria-hidden data-glow className="pointer-events-none absolute -left-24 top-10 -z-10 h-80 w-80 rounded-full bg-glow/25 blur-3xl" />
      <div aria-hidden data-glow className="pointer-events-none absolute -right-20 bottom-0 -z-10 h-96 w-96 rounded-full bg-accent/20 blur-3xl" />

      <div className="mx-auto grid min-h-[calc(100svh-4rem)] w-full max-w-6xl grid-cols-[minmax(0,1fr)] items-center gap-12 px-5 py-14 sm:py-20 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:gap-8">
        <div className="flex flex-col items-start gap-6">
          <p data-hero-reveal className="inline-flex items-center gap-2 rounded-full border border-border bg-surface/70 px-3 py-1 text-sm font-medium text-link backdrop-blur">
            <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-primary" />
            Free · no sign-in
          </p>

          <h1 id="hero-title" aria-label={HEADLINE} className="text-balance text-[2.6rem] font-bold leading-[1.04] tracking-tight sm:text-6xl xl:text-7xl">
            {words.map((w, i) => (
              <span key={i}>
                <span className="-mb-[0.14em] inline-block overflow-hidden pb-[0.14em] align-bottom">
                  <span
                    data-hero-word
                    className={`inline-block will-change-transform ${i >= HIGHLIGHT_FROM ? "bg-brand-text bg-clip-text text-transparent" : ""}`}
                  >
                    {w}
                  </span>
                </span>
                {i < words.length - 1 ? " " : null}
              </span>
            ))}
          </h1>

          <p data-hero-reveal className="max-w-xl text-lg leading-8 text-muted">
            Find which of your videos will trip YouTube&apos;s inauthentic / reused
            content review, before you apply or appeal. It checks your channel against YouTube&apos;s generic/repetitive and
            reused-content rules (
            <Link href="/policy" className="font-medium text-link underline underline-offset-4">
              what each rule means
            </Link>
            ).
          </p>

          <div data-hero-reveal className="flex w-full flex-col items-start gap-4">
            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
              <MagneticLink href="/check" className={ctaClass}>
                Check my channel
              </MagneticLink>
              <Link href="/#how-it-works" className={ghostClass}>
                See how it works
              </Link>
            </div>
            <p className="text-sm text-muted">
              <Link href="/example" className="font-medium text-link underline underline-offset-4">
                See an example report
              </Link>{" "}
              for a made-up channel, no sign-in needed.
            </p>
            <p className="text-sm text-muted">Your captions stay in your browser unless you ask for AI analysis.</p>
            <p className="text-sm text-muted">
              Posting AI-made video or images?{" "}
              <Link href="/label-check" className="font-medium text-link underline underline-offset-4">
                Check which AI labels your file carries
              </Link>
              .
            </p>
          </div>
        </div>

        <div data-hero-reveal className="flex justify-center lg:justify-end">
          <div data-tilt className="w-full max-w-md will-change-transform">
            <ScanMock />
          </div>
        </div>
      </div>
    </section>
  );
}
