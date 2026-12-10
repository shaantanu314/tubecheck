import { decode } from "jpeg-js";
import { dHashFromRgba } from "./thumbHash";
import type { Upload } from "./youtube";

/**
 * Server only. Downloads each video's `mqdefault` thumbnail (320×180) from i.ytimg.com, decodes it with a pure-JS
 * JPEG decoder and keeps only its dHash. No YouTube API quota is used, and nothing but the hash is stored.
 * Any failure (timeout, 404, odd image) just leaves that video without a hash.
 */

export const THUMB_CONFIG = {
  /** At most this many downloads at once. */
  parallel: 8,
  /** Time allowed for one image. */
  perImageMs: 3_000,
  /** Total time for all images; videos not reached in time are left without a hash. */
  totalMs: 6_000,
  /** Largest image we will read, in bytes (a 320×180 JPEG is about 10 KB). */
  maxBytes: 200_000,
  /** Decoder memory cap, in MB. */
  maxDecodeMb: 16,
} as const;

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export const thumbnailUrlFor = (videoId: string): string | null =>
  VIDEO_ID_RE.test(videoId) ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` : null;

export type ThumbnailHasher = (uploads: readonly Upload[]) => Promise<Upload[]>;

async function hashOne(url: string, doFetch: typeof fetch, signal: AbortSignal): Promise<string | null> {
  const res = await doFetch(url, { signal, redirect: "error" });
  if (!res.ok) return null;
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > THUMB_CONFIG.maxBytes) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length === 0 || bytes.length > THUMB_CONFIG.maxBytes) return null;
  const img = decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: THUMB_CONFIG.maxDecodeMb });
  return dHashFromRgba(img.data, img.width, img.height);
}

/** Returns the uploads with `thumbHash` set where a thumbnail could be hashed in time. Never throws. */
export function createThumbnailHasher(options: { fetch?: typeof fetch; now?: () => number } = {}): ThumbnailHasher {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  return async (uploads) => {
    const deadline = now() + THUMB_CONFIG.totalMs;
    const out = uploads.map((u) => ({ ...u }));
    let next = 0;
    const worker = async () => {
      while (next < out.length) {
        const i = next++;
        const remaining = deadline - now();
        if (remaining <= 0) return;
        const url = thumbnailUrlFor(out[i].videoId);
        if (!url) continue;
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), Math.min(THUMB_CONFIG.perImageMs, remaining));
        try {
          const hash = await hashOne(url, doFetch, ctl.signal);
          if (hash) out[i].thumbHash = hash;
        } catch {
          // Skip this one: it simply has no hash.
        } finally {
          clearTimeout(timer);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(THUMB_CONFIG.parallel, out.length) }, worker));
    return out;
  };
}
