"use client";

import { gsap } from "gsap";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";

/** True for devices with a real hover pointer and no reduced-motion preference. */
export function canUsePointerFx(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return (
    window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** `next/link` that leans toward the pointer on desktop. Plain link on touch / reduced motion. */
export function MagneticLink({
  href,
  className,
  strength = 0.3,
  children,
}: {
  href: string;
  className?: string;
  strength?: number;
  children: ReactNode;
}) {
  const ref = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !canUsePointerFx()) return;
    const x = gsap.quickTo(el, "x", { duration: 0.5, ease: "power3.out" });
    const y = gsap.quickTo(el, "y", { duration: 0.5, ease: "power3.out" });
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      x((e.clientX - (r.left + r.width / 2)) * strength);
      y((e.clientY - (r.top + r.height / 2)) * strength);
    };
    const leave = () => {
      x(0);
      y(0);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      gsap.killTweensOf(el);
      gsap.set(el, { clearProps: "x,y" });
    };
  }, [strength]);

  return (
    <Link ref={ref} href={href} className={className}>
      {children}
    </Link>
  );
}
