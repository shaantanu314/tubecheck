import { describe, expect, it } from "vitest";
import sitemap from "./sitemap";
import robots from "./robots";

describe("sitemap and robots", () => {
  it("lists public pages and excludes private ones", () => {
    const urls = sitemap().map((e) => new URL(e.url).pathname);
    for (const p of ["/", "/check", "/label-check", "/will-it-get-an-ai-label", "/policy", "/example"]) expect(urls).toContain(p);
    expect(urls.some((u) => u.startsWith("/api") || u.startsWith("/dashboard"))).toBe(false);
  });
  it("sitemap includes /privacy", () => {
    const urls = sitemap().map((e) => new URL(e.url).pathname);
    expect(urls).toContain("/privacy");
  });
  it("sitemap still excludes /api and /dashboard", () => {
    const urls = sitemap().map((e) => new URL(e.url).pathname);
    expect(urls.some((u) => u.startsWith("/api") || u.startsWith("/dashboard"))).toBe(false);
  });
  it("robots disallows /api and /dashboard and points at the sitemap", () => {
    const r = robots();
    expect(r.rules).toMatchObject({ disallow: ["/api", "/dashboard"] });
    expect(r.sitemap).toMatch(/\/sitemap\.xml$/);
  });
});
