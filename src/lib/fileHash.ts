/**
 * SHA-256 of a file, computed in the browser. The file is never uploaded.
 *
 * `crypto.subtle.digest` only takes the whole input at once, so it is used for files up to `SUBTLE_MAX_BYTES`.
 * Larger files go through an incremental SHA-256 (below) that reads the file in chunks and yields to the page
 * between chunks, so the tab stays responsive and can show progress for a 500 MB video.
 */

export const SUBTLE_MAX_BYTES = 32 * 1024 * 1024;
export const CHUNK_BYTES = 4 * 1024 * 1024;

// Round constants: first 32 bits of the fractional parts of the cube roots of the first 64 primes.
// Initial hash: same for the square roots of the first 8 primes. Tests compare the output with Node's crypto.
function firstPrimes(n: number): number[] {
  const out: number[] = [];
  for (let c = 2; out.length < n; c++) {
    if (out.every((p) => c % p !== 0)) out.push(c);
  }
  return out;
}
const frac32 = (x: number) => Math.floor((x - Math.floor(x)) * 2 ** 32) >>> 0;
const K = Uint32Array.from(firstPrimes(64).map((p) => frac32(Math.cbrt(p))));
const H0 = Uint32Array.from(firstPrimes(8).map((p) => frac32(Math.sqrt(p))));

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

/** Incremental SHA-256. `update` any number of times, then `digestHex` once. */
export class Sha256 {
  private h = Uint32Array.from(H0);
  private w = new Uint32Array(64);
  private block = new Uint8Array(64);
  private blockLen = 0;
  private total = 0;
  private done = false;

  update(data: Uint8Array): this {
    if (this.done) throw new Error("Sha256 already finished");
    this.total += data.length;
    let i = 0;
    if (this.blockLen > 0) {
      const take = Math.min(64 - this.blockLen, data.length);
      this.block.set(data.subarray(0, take), this.blockLen);
      this.blockLen += take;
      i = take;
      if (this.blockLen === 64) {
        this.compress(this.block, 0);
        this.blockLen = 0;
      }
    }
    for (; i + 64 <= data.length; i += 64) this.compress(data, i);
    if (i < data.length) {
      this.block.set(data.subarray(i), 0);
      this.blockLen = data.length - i;
    }
    return this;
  }

  digestHex(): string {
    if (this.done) throw new Error("Sha256 already finished");
    this.done = true;
    const bits = this.total * 8;
    const pad = new Uint8Array(this.blockLen < 56 ? 64 : 128);
    pad.set(this.block.subarray(0, this.blockLen), 0);
    pad[this.blockLen] = 0x80;
    const view = new DataView(pad.buffer);
    view.setUint32(pad.length - 8, Math.floor(bits / 2 ** 32));
    view.setUint32(pad.length - 4, bits >>> 0);
    for (let o = 0; o < pad.length; o += 64) this.compress(pad, o);
    return Array.from(this.h, (v) => v.toString(16).padStart(8, "0")).join("");
  }

  private compress(b: Uint8Array, o: number): void {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const j = o + i * 4;
      w[i] = (b[j] << 24) | (b[j + 1] << 16) | (b[j + 2] << 8) | b[j + 3];
    }
    for (let i = 16; i < 64; i++) {
      const x15 = w[i - 15];
      const x2 = w[i - 2];
      const s0 = rotr(x15, 7) ^ rotr(x15, 18) ^ (x15 >>> 3);
      const s1 = rotr(x2, 17) ^ rotr(x2, 19) ^ (x2 >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b2, c, d, e, f, g, h] = this.h as unknown as number[];
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b2) ^ (a & c) ^ (b2 & c))) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b2;
      b2 = a;
      a = (t1 + t2) | 0;
    }
    const s = this.h;
    s[0] += a;
    s[1] += b2;
    s[2] += c;
    s[3] += d;
    s[4] += e;
    s[5] += f;
    s[6] += g;
    s[7] += h;
  }
}

export type HashOptions = {
  onProgress?: (doneBytes: number, totalBytes: number) => void;
  signal?: AbortSignal;
  /** Files up to this size use `crypto.subtle`. Mainly for tests. */
  subtleMaxBytes?: number;
  chunkBytes?: number;
};

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (v) => v.toString(16).padStart(2, "0")).join("");
}

/** Lowercase hex SHA-256 of `file`. Rejects with an `AbortError` when `signal` aborts. */
export async function sha256File(file: Blob, opts: HashOptions = {}): Promise<string> {
  const { onProgress, signal, subtleMaxBytes = SUBTLE_MAX_BYTES, chunkBytes = CHUNK_BYTES } = opts;
  const abortError = () => new DOMException("Hashing was cancelled.", "AbortError");
  if (signal?.aborted) throw abortError();

  const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;
  if (subtle && file.size <= subtleMaxBytes) {
    const digest = toHex(await subtle.digest("SHA-256", await file.arrayBuffer()));
    onProgress?.(file.size, file.size);
    return digest;
  }

  const hash = new Sha256();
  for (let offset = 0; offset < file.size; offset += chunkBytes) {
    if (signal?.aborted) throw abortError();
    hash.update(new Uint8Array(await file.slice(offset, offset + chunkBytes).arrayBuffer()));
    onProgress?.(Math.min(offset + chunkBytes, file.size), file.size);
    await tick(); // let the page paint and handle clicks between chunks
  }
  if (signal?.aborted) throw abortError();
  return hash.digestHex();
}

/** Where a file's hash is, for the page. */
export type HashState =
  | { status: "hashing"; doneBytes: number; totalBytes: number }
  | { status: "done"; sha256: string }
  | { status: "error" };
