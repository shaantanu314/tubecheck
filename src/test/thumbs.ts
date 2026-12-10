import { encode } from "jpeg-js";

/** Tiny synthetic 320×180 JPEG thumbnails for the dHash tests: no real pictures, no binary files in the repo. */

type Rgb = [number, number, number];

export function jpeg(fn: (x: number, y: number) => Rgb, width = 320, height = 180): Uint8Array {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return new Uint8Array(encode({ data, width, height }, 80).data);
}

const grey = (v: number): Rgb => [v, v, v];

/** Brightness rises left to right with a dark "character" block in the middle: the channel's template. */
export function templateImage(variant = 0): Uint8Array {
  return jpeg((x, y) => {
    const inBlock = x > 120 && x < 190 && y > 40 && y < 150;
    if (inBlock) return grey(25 + variant);
    // A little deterministic noise and a small tint change per variant, like a different title on the same layout.
    const noise = ((x * 7 + y * 13 + variant * 31) % 9) - 4;
    return grey(Math.max(0, Math.min(255, 40 + (x / 320) * 190 + noise + variant)));
  });
}

/** Brightness falls left to right with a bright bar near the right edge: a different layout. */
export function otherImage(kind: 0 | 1 | 2 = 0): Uint8Array {
  if (kind === 0) {
    return jpeg((x, y) => (x > 230 && x < 290 && y > 20 ? grey(250) : grey(230 - (x / 320) * 200)));
  }
  if (kind === 1) return jpeg((x) => (Math.floor(x / 20) % 2 === 0 ? grey(230) : grey(20)));
  return jpeg((x, y) => (y > 90 ? grey(40 + (x / 320) * 60) : grey(200 - (x / 320) * 150)));
}
