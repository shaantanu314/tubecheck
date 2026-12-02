import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(__dirname, "globals.css"), "utf8");

function block(re: RegExp): Record<string, string> {
  const m = css.match(re);
  if (!m) throw new Error(`block not found: ${re}`);
  const out: Record<string, string> = {};
  for (const [, k, v] of m[1].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out[k] = v;
  return out;
}

const light = block(/:root\s*\{([^}]*)\}/);
const dark = { ...light, ...block(/prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}/) };

function lum(hex: string) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a: string, b: string) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const tokens = [
  "background", "foreground", "surface", "surface-muted", "border", "muted",
  "primary", "primary-hover", "primary-foreground", "primary-soft", "link",
  "accent", "accent-soft", "accent-text",
  "risk-low", "risk-low-soft", "risk-medium", "risk-medium-soft", "risk-high", "risk-high-soft",
  "glow",
];

describe("theme tokens", () => {
  it("defines every token for light and dark and exposes it to Tailwind", () => {
    for (const t of tokens) {
      expect(light[t], `light --${t}`).toBeDefined();
      expect(dark[t], `dark --${t}`).toBeDefined();
      expect(css).toContain(`--color-${t}: var(--${t})`);
    }
  });

  it("exposes the brand gradient and glow for animation work", () => {
    expect(css).toMatch(/--gradient-brand:\s*linear-gradient/);
    expect(css).toContain("--background-image-brand: var(--gradient-brand)");
    expect(css).toContain("--color-glow: var(--glow)");
  });

  it("uses a YouTube-style red primary on charcoal in dark mode", () => {
    const hue = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      return { r, g, b };
    };
    for (const p of [light, dark]) {
      const c = hue(p.primary);
      expect(c.r).toBeGreaterThan(180);
      expect(c.g).toBeLessThan(40);
      expect(c.b).toBeLessThan(60);
    }
    expect(lum(dark.background)).toBeLessThan(0.02);
  });

  it("keeps high risk visually distinct from the brand red", () => {
    expect(light["risk-high"]).not.toBe(light.primary);
    expect(dark["risk-high"]).not.toBe(dark.primary);
    expect(contrast(dark["risk-high"], dark.primary)).toBeGreaterThan(1.5);
  });

  it("is no longer plain black and white", () => {
    expect(light.background).not.toBe("#ffffff");
    expect(light.primary).not.toBe(light.foreground);
  });

  for (const [name, p] of [["light", light], ["dark", dark]] as const) {
    it(`meets WCAG AA contrast in ${name} mode`, () => {
      expect(contrast(p.foreground, p.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.muted, p.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.muted, p.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["primary-foreground"], p.primary)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["primary-foreground"], p["primary-hover"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.link, p["primary-soft"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["accent-text"], p["accent-soft"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.muted, p["accent-soft"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.link, p.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.link, p.surface)).toBeGreaterThanOrEqual(4.5);
      for (const r of ["low", "medium", "high"]) {
        expect(contrast(p[`risk-${r}`], p[`risk-${r}-soft`])).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
