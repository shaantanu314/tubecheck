import { describe, expect, it, vi } from "vitest";
import { anchorOffset, getLenis, onLenis, sameDocumentAnchor, setLenis } from "./smoothScroll";

const home = { origin: "https://tubecheck.test", pathname: "/" };

describe("sameDocumentAnchor", () => {
  it("accepts #id and /#id on the same page", () => {
    expect(sameDocumentAnchor("#faq", home)).toBe("faq");
    expect(sameDocumentAnchor("/#how-it-works", home)).toBe("how-it-works");
    expect(sameDocumentAnchor("https://tubecheck.test/#privacy", home)).toBe("privacy");
  });

  it("ignores other pages, external links, empty hashes and odd schemes", () => {
    expect(sameDocumentAnchor("/#faq", { ...home, pathname: "/check" })).toBeNull();
    expect(sameDocumentAnchor("/check", home)).toBeNull();
    expect(sameDocumentAnchor("https://example.com/#faq", home)).toBeNull();
    expect(sameDocumentAnchor("#", home)).toBeNull();
    expect(sameDocumentAnchor("", home)).toBeNull();
    expect(sameDocumentAnchor(null, home)).toBeNull();
    expect(sameDocumentAnchor("mailto:a@b.co", home)).toBeNull();
  });
});

describe("anchorOffset", () => {
  it("leaves the header height plus a gap above the target", () => {
    expect(anchorOffset(64)).toBe(-76);
    expect(anchorOffset(64, 0)).toBe(-64);
    expect(anchorOffset(-5, 10)).toBe(-10);
  });
});

describe("lenis registry", () => {
  it("notifies subscribers now and on later instances", () => {
    const a = { id: "a" } as never;
    const b = { id: "b" } as never;
    setLenis(a);
    const cb = vi.fn();
    const off = onLenis(cb);
    expect(cb).toHaveBeenCalledWith(a);
    setLenis(b);
    expect(cb).toHaveBeenLastCalledWith(b);
    off();
    setLenis(a);
    expect(cb).toHaveBeenCalledTimes(2);
    setLenis(null);
    expect(getLenis()).toBeNull();
  });
});
