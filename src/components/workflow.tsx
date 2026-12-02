"use client";

import { gsap } from "gsap";
import { useEffect, useRef, type ReactNode } from "react";

export type WorkflowStep = { title: string; body: string };

const icons: ReactNode[] = [
  // link / paste a channel
  <path key="a" d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  // file upload
  <path key="b" d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 17v-6M9.5 13.5 12 11l2.5 2.5" />,
  // ranked list
  <path key="c" d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />,
];

/**
 * "How it works" as a live workflow: nodes reveal in sequence, connectors draw,
 * then a pulse travels along them on a loop. The DOM is a plain ordered list and the
 * default (no JS / reduced motion) state is the finished static diagram.
 */
export function Workflow({ steps }: { steps: WorkflowStep[] }) {
  const root = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el || typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;

    let observer: IntersectionObserver | undefined;
    const mm = gsap.matchMedia();

    mm.add(
      { motion: "(prefers-reduced-motion: no-preference)", desktop: "(min-width: 768px)" },
      (ctx) => {
        const { motion, desktop } = ctx.conditions as { motion: boolean; desktop: boolean };
        if (!motion) return; // reduced motion: leave the static diagram as is

        const nodes = gsap.utils.toArray<HTMLElement>("[data-node]", el);
        const lines = gsap.utils.toArray<HTMLElement>("[data-line]", el);
        const dots = gsap.utils.toArray<HTMLElement>("[data-pulse]", el);
        const axis = desktop ? "scaleX" : "scaleY";
        const prop = desktop ? "left" : "top";

        gsap.set(nodes, { opacity: 0, y: 24 });
        gsap.set(lines, { [axis]: 0 });

        const tl = gsap.timeline({ paused: true, defaults: { ease: "power2.out" } });
        nodes.forEach((node, i) => {
          tl.to(node, { opacity: 1, y: 0, duration: 0.5 }, i === 0 ? 0 : ">-0.05");
          if (lines[i]) tl.to(lines[i], { [axis]: 1, duration: 0.5 }, ">-0.1");
        });

        const loop = gsap.timeline({ repeat: -1, repeatDelay: 0.8 });
        dots.forEach((dot, i) => {
          loop
            .set(dot, { opacity: 1, [prop]: "0%" }, i === 0 ? 0 : ">")
            .to(dot, { [prop]: "100%", duration: 0.9, ease: "none" })
            .to(dot, { opacity: 0, duration: 0.2 });
        });
        tl.add(loop, ">0.2");

        observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((e) => e.isIntersecting)) {
              tl.play();
              observer?.disconnect();
            }
          },
          { threshold: 0.3 },
        );
        observer.observe(el);

        return () => {
          observer?.disconnect();
          tl.kill();
          loop.kill();
        };
      },
    );

    return () => {
      observer?.disconnect();
      mm.revert();
    };
  }, []);

  return (
    <ol ref={root} className="mt-8 flex flex-col gap-6 md:grid md:grid-cols-3">
      {steps.map((step, i) => (
        <li
          key={step.title}
          data-node
          className="relative flex gap-4 rounded-xl border border-border bg-surface p-5 shadow-sm"
        >
          <div className="flex shrink-0 flex-col items-center gap-2">
            <span
              aria-hidden
              className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground"
            >
              {i + 1}
            </span>
            <svg
              aria-hidden
              focusable="false"
              viewBox="0 0 24 24"
              className="h-6 w-6 text-accent-text"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {icons[i % icons.length]}
            </svg>
          </div>
          <div className="flex flex-col gap-1">
            <h3 className="font-medium">{step.title}</h3>
            <p className="text-muted">{step.body}</p>
          </div>

          {i < steps.length - 1 && (
            <span
              aria-hidden
              className="absolute left-9 top-full h-6 w-0.5 md:left-full md:top-1/2 md:h-0.5 md:w-6"
            >
              <span
                data-line
                className="block h-full w-full origin-top bg-gradient-to-b from-primary to-accent md:origin-left md:bg-gradient-to-r"
              />
              <span
                data-pulse
                className="absolute left-1/2 top-0 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent opacity-0 shadow-[0_0_10px_var(--accent)] md:left-0 md:top-1/2"
              />
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}
