/**
 * Pure helpers + a tiny instance registry for site-wide smooth scrolling (Lenis).
 *
 * Syncing with GSAP ScrollTrigger (for later animation work):
 *   import { onLenis } from "@/lib/smoothScroll";
 *   useEffect(() => onLenis((lenis) => lenis.on("scroll", ScrollTrigger.update)), []);
 * The provider already drives Lenis from `gsap.ticker`, so pins/scrubs stay in step.
 */
import type Lenis from "lenis";

let current: Lenis | null = null;
const listeners = new Set<(l: Lenis) => void>();

export function setLenis(l: Lenis | null) {
  current = l;
  if (l) listeners.forEach((cb) => cb(l));
}

export function getLenis() {
  return current;
}

/** Runs `cb` now (if Lenis is running) and whenever a new instance starts. Returns an unsubscribe. */
export function onLenis(cb: (l: Lenis) => void) {
  listeners.add(cb);
  if (current) cb(current);
  return () => {
    listeners.delete(cb);
  };
}

/**
 * Returns the target element id when `href` is a link to a section on the page we are
 * already on (`#faq`, or `/#faq` while on `/`); null for anything else (other pages,
 * external links, plain `#`, mailto:, …).
 */
export function sameDocumentAnchor(
  href: string | null | undefined,
  loc: { origin: string; pathname: string },
): string | null {
  if (!href) return null;
  let url: URL;
  try {
    url = new URL(href, loc.origin + loc.pathname);
  } catch {
    return null;
  }
  if (url.origin !== loc.origin) return null;
  if (url.pathname !== loc.pathname) return null;
  const id = decodeURIComponent(url.hash.slice(1));
  return id ? id : null;
}

/** Scroll offset (negative = up) that leaves a sticky header's height plus a little air above the target. */
export function anchorOffset(headerHeight: number, gap = 12) {
  return -(Math.max(0, headerHeight) + gap);
}

/** Elements inside which scrolling must stay native. */
export const PREVENT_SELECTOR = "textarea, select, [data-lenis-prevent], #mobile-menu";
