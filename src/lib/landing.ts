/** Pure helpers for the landing-page scroll visuals. */

/** Which step (0-based) is active at scroll progress 0..1 of a pinned sequence with `count` equal steps. */
export function activeStep(progress: number, count: number): number {
  if (count <= 0) return 0;
  const p = Math.min(1, Math.max(0, progress));
  return Math.min(count - 1, Math.floor(p * count));
}

/** The first part of `text` revealed at `progress` 0..1 (used for the typing effect). */
export function typedText(text: string, progress: number): string {
  const p = Math.min(1, Math.max(0, progress));
  return text.slice(0, Math.round(text.length * p));
}

/** SVG `stroke-dashoffset` for a ring drawn with `pathLength="100"` that should show `score` percent. */
export function ringOffset(score: number): number {
  return 100 - Math.min(100, Math.max(0, score));
}

/**
 * Deterministic pseudo-waveform as an SVG path (`M x y L x y …`) across `width` × `height`.
 * Same `seed` → same path, so server and client render identically.
 */
export function wavePath(width: number, height: number, points: number, seed: number): string {
  let s = (seed * 9301 + 49297) % 233280;
  const next = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  const mid = height / 2;
  const n = Math.max(2, points);
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * width;
    const envelope = Math.sin((i / (n - 1)) * Math.PI); // quiet at both ends
    const y = mid + (next() - 0.5) * 2 * mid * 0.9 * (0.35 + 0.65 * envelope);
    parts.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return parts.join(" ");
}
