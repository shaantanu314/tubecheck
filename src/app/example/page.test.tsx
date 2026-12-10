import { cleanup, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import ExamplePage, { metadata } from "./page";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("/example", () => {
  it("renders the real report for the made-up channel under a clear banner linking to /check", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(<ExamplePage />);
    const banner = screen.getByRole("note", { name: "Example report" });
    expect(banner).toHaveTextContent("Example report for a made-up channel.");
    expect(within(banner).getByRole("link", { name: /Check your own/ })).toHaveAttribute("href", "/check");
    expect(screen.getByRole("heading", { name: /Report for Bramble & Thistle Garden Facts \(example\)/ })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Reviewer set" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "About section" })).toHaveTextContent("uploaded daily");
    expect(screen.getAllByText(/Fired/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/No data/).length).toBeGreaterThan(0);
    // No AI button (it would call the server), and nothing was fetched while rendering.
    expect(screen.queryByRole("button", { name: /analy[sz]e with ai/i })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(metadata.title).toMatch(/Example report/);
  });

  it("shows the thumbnail signal without any image: empty boxes, no <img>, no remote URL", () => {
    const { container } = render(<ExamplePage />);
    expect(screen.getAllByRole("list", { name: "Thumbnails that look alike" }).length).toBeGreaterThan(0);
    expect(container.querySelectorAll("img")).toHaveLength(0);
    expect(container.innerHTML).not.toMatch(/ytimg|https:\/\/i\./);
  });

  it("makes no YouTube or database call: the page and its fixture import neither", () => {
    for (const file of ["src/app/example/page.tsx", "src/lib/exampleChannel.ts"]) {
      // Type-only imports are erased at build time, so they can't make a call.
      const src = read(file).replace(/^import type .*$/gm, "");
      expect(src, file).not.toMatch(/from "mongodb"|@\/lib\/db|\.\/db"|\/youtube"|googleapis|\bfetch\(|process\.env|cookies\(|headers\(|searchParams|unstable_noStore|connection\(/);
    }
  });

  it("is linked from the landing hero and the /check page", () => {
    expect(read("src/components/hero.tsx")).toContain('href="/example"');
    expect(read("src/app/check/page.tsx")).toContain('href="/example"');
  });
});
