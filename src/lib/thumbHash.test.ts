import { decode } from "jpeg-js";
import { describe, expect, it } from "vitest";
import { otherImage, templateImage } from "@/test/thumbs";
import { alike, dHashFromRgba, hammingDistance, isThumbHash } from "./thumbHash";
import { RISK_CONFIG } from "./risk";

function hashOf(bytes: Uint8Array): string {
  const img = decode(bytes, { useTArray: true, formatAsRGBA: true });
  return dHashFromRgba(img.data, img.width, img.height)!;
}

describe("dHash", () => {
  it("makes a 16-character hex hash, the same for the same picture", () => {
    const h = hashOf(templateImage(0));
    expect(isThumbHash(h)).toBe(true);
    expect(hashOf(templateImage(0))).toBe(h);
    expect(hammingDistance(h, h)).toBe(0);
    expect(alike(h, h)).toBe(1);
  });

  it("keeps near-identical thumbnails within the matching threshold", () => {
    const base = hashOf(templateImage(0));
    for (const variant of [1, 3, 6]) {
      expect(hammingDistance(base, hashOf(templateImage(variant)))).toBeLessThanOrEqual(RISK_CONFIG.thumbnail.maxDistance);
    }
  });

  it("puts different layouts outside the threshold", () => {
    const base = hashOf(templateImage(0));
    for (const kind of [0, 1, 2] as const) {
      expect(hammingDistance(base, hashOf(otherImage(kind)))).toBeGreaterThan(RISK_CONFIG.thumbnail.maxDistance);
    }
  });

  it("is symmetric, and treats invalid hashes as completely different", () => {
    const a = hashOf(templateImage(0));
    const b = hashOf(otherImage(0));
    expect(hammingDistance(a, b)).toBe(hammingDistance(b, a));
    expect(hammingDistance("zz", a)).toBe(64);
    expect(hammingDistance("0000000000000000", "ffffffffffffffff")).toBe(64);
    expect(isThumbHash("0123456789ABCDEF")).toBe(false);
  });

  it("returns null for an image too small or too short to hash", () => {
    expect(dHashFromRgba(new Uint8Array(4 * 4 * 4), 4, 4)).toBeNull();
    expect(dHashFromRgba(new Uint8Array(10), 320, 180)).toBeNull();
  });
});
