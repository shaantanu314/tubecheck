import { describe, expect, it, vi } from "vitest";
import { otherImage, templateImage } from "@/test/thumbs";
import { hammingDistance, isThumbHash } from "./thumbHash";
import { createThumbnailHasher, THUMB_CONFIG, thumbnailUrlFor } from "./thumbFetch";
import type { Upload } from "./youtube";

const id = (i: number) => `vid${String(i).padStart(8, "0")}`; // 11 characters
const upload = (i: number): Upload => ({
  videoId: id(i),
  title: `Video ${i}`,
  description: "",
  publishedAt: "2026-01-01T00:00:00Z",
  durationSec: 600,
  viewCount: 1,
  thumbnailUrl: "",
  isShort: false,
});

const ok = (bytes: Uint8Array) => new Response(bytes as BodyInit, { status: 200, headers: { "content-type": "image/jpeg" } });

describe("createThumbnailHasher", () => {
  it("downloads mqdefault from i.ytimg.com and stores only the hash", async () => {
    const f = vi.fn<typeof fetch>(async () => ok(templateImage(0)));
    const out = await createThumbnailHasher({ fetch: f })([upload(1), upload(2)]);
    expect(f.mock.calls.map((c) => String(c[0]))).toEqual([
      `https://i.ytimg.com/vi/${id(1)}/mqdefault.jpg`,
      `https://i.ytimg.com/vi/${id(2)}/mqdefault.jpg`,
    ]);
    expect(out.every((u) => isThumbHash(u.thumbHash))).toBe(true);
    expect(out[0].thumbHash).toBe(out[1].thumbHash);
    expect(Object.keys(out[0]).sort()).toEqual([...Object.keys(upload(1)), "thumbHash"].sort());
  });

  it("gives similar hashes for the same template and different ones for another layout", async () => {
    const f = vi.fn<typeof fetch>(async (input) => ok(String(input).includes(id(3)) ? otherImage(0) : templateImage(Number(String(input).includes(id(2))))));
    const [a, b, c] = await createThumbnailHasher({ fetch: f })([upload(1), upload(2), upload(3)]);
    expect(hammingDistance(a.thumbHash!, b.thumbHash!)).toBeLessThan(hammingDistance(a.thumbHash!, c.thumbHash!));
  });

  it("skips videos whose thumbnail fails (404, network error, bad bytes, oversize) instead of failing", async () => {
    const f = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes(id(2))) return new Response("nope", { status: 404 });
      if (url.includes(id(3))) throw new TypeError("network");
      if (url.includes(id(4))) return ok(new Uint8Array([1, 2, 3, 4]));
      if (url.includes(id(5))) return new Response(templateImage(0) as BodyInit, { status: 200, headers: { "content-length": String(THUMB_CONFIG.maxBytes + 1) } });
      return ok(templateImage(0));
    });
    const out = await createThumbnailHasher({ fetch: f })([1, 2, 3, 4, 5, 6].map(upload));
    expect(out.map((u) => !!u.thumbHash)).toEqual([true, false, false, false, false, true]);
  });

  it("never builds a URL from an odd video ID", async () => {
    const f = vi.fn<typeof fetch>(async () => ok(templateImage(0)));
    const bad = { ...upload(1), videoId: "../evil?x=1" };
    const out = await createThumbnailHasher({ fetch: f })([bad]);
    expect(f).not.toHaveBeenCalled();
    expect(out[0].thumbHash).toBeUndefined();
    expect(thumbnailUrlFor("../evil")).toBeNull();
  });

  it("runs at most 8 downloads at once", async () => {
    let inFlight = 0;
    let max = 0;
    const f = vi.fn<typeof fetch>(async () => {
      inFlight++;
      max = Math.max(max, inFlight);
      await new Promise((r) => setTimeout(r, 3));
      inFlight--;
      return ok(templateImage(0));
    });
    const out = await createThumbnailHasher({ fetch: f })(Array.from({ length: 30 }, (_, i) => upload(i)));
    expect(out.every((u) => u.thumbHash)).toBe(true);
    expect(max).toBeGreaterThan(1);
    expect(max).toBeLessThanOrEqual(THUMB_CONFIG.parallel);
  });

  it("aborts a slow image after the per-image timeout and stops starting new ones after the total budget", async () => {
    vi.useFakeTimers();
    try {
      let t = 0;
      const f = vi.fn<typeof fetch>(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          }),
      );
      const run = createThumbnailHasher({ fetch: f, now: () => t })(Array.from({ length: 40 }, (_, i) => upload(i)));
      await vi.advanceTimersByTimeAsync(THUMB_CONFIG.perImageMs + 10);
      t += THUMB_CONFIG.totalMs + 1; // the total budget is gone: nothing more is started
      await vi.advanceTimersByTimeAsync(THUMB_CONFIG.perImageMs + 10);
      const out = await run;
      expect(out.every((u) => u.thumbHash === undefined)).toBe(true);
      expect(f.mock.calls.length).toBeLessThan(40);
    } finally {
      vi.useRealTimers();
    }
  });
});
