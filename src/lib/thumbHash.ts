/**
 * 64-bit difference hash (dHash) of a thumbnail, as 16 hex characters, and the distance between two of them.
 *
 * Pure TypeScript with no Node, DB or network imports, so it runs in the browser next to the scoring. Only the
 * hash is ever stored, never the image. Two thumbnails with the same layout, background and character land a few
 * bits apart; unrelated pictures land about 32 bits apart.
 */

export const HASH_BITS = 64;
const COLS = 9;
const ROWS = 8;

/** A `thumbHash` is exactly 16 lowercase hex characters. */
export const isThumbHash = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{16}$/.test(x);

/**
 * dHash of RGBA pixels: shrink to 9×8 grey by averaging boxes, then each of the 64 bits says whether a cell is
 * brighter than the one to its right. Returns null for an image that is too small to hash.
 */
export function dHashFromRgba(data: Uint8Array | Uint8ClampedArray, width: number, height: number): string | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < COLS || height < ROWS) return null;
  if (data.length < width * height * 4) return null;

  const grey: number[] = [];
  for (let cy = 0; cy < ROWS; cy++) {
    const y0 = Math.floor((cy * height) / ROWS);
    const y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * height) / ROWS));
    for (let cx = 0; cx < COLS; cx++) {
      const x0 = Math.floor((cx * width) / COLS);
      const x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * width) / COLS));
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * width + x) * 4;
          sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          n++;
        }
      }
      grey.push(sum / n);
    }
  }

  let hex = "";
  for (let y = 0; y < ROWS; y++) {
    let byte = 0;
    for (let x = 0; x < COLS - 1; x++) byte = (byte << 1) | (grey[y * COLS + x] > grey[y * COLS + x + 1] ? 1 : 0);
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

const POPCOUNT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

/** Number of differing bits (0..64) between two hashes. Returns 64 (as different as possible) when either is invalid. */
export function hammingDistance(a: string, b: string): number {
  if (!isThumbHash(a) || !isThumbHash(b)) return HASH_BITS;
  let d = 0;
  for (let i = 0; i < 16; i++) d += POPCOUNT[parseInt(a[i], 16) ^ parseInt(b[i], 16)];
  return d;
}

/** 0..1: how alike two hashes are (1 = identical). */
export const alike = (a: string, b: string): number => 1 - hammingDistance(a, b) / HASH_BITS;
