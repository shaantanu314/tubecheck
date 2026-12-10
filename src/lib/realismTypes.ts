/**
 * Shared types and zod schemas for the realism check (POST /api/realism).
 *
 * Pure TypeScript: no Node, DB or network imports, so the browser (next issue) can build the request and the server
 * validates it with the very same schema. No secret is referenced here.
 */
import { z } from "zod";

const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 300 * 1024;

export const REALISM_LIMITS = {
  maxImages: MAX_IMAGES,
  /** Decoded size of one image, after the client's downscale. */
  maxImageBytes: MAX_IMAGE_BYTES,
  /** Long edge of one image in pixels, after the client's downscale. */
  maxLongEdge: 768,
  /**
   * Largest request body we read, in bytes. Derived from the per-image limit so that three valid 300 KB pictures are
   * never refused: base64 makes each 4/3 as long, plus the `data:image/jpeg;base64,` prefix and JSON quoting
   * (100 bytes per image) and 1,000 bytes for the rest of the body. About 1.2 MB, still small.
   */
  maxBodyBytes: MAX_IMAGES * (Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 100) + 1_000,
  reasonChars: 240,
} as const;

export const REALISM_KINDS = ["image", "video-frame", "thumbnail"] as const;
export type RealismKind = (typeof REALISM_KINDS)[number];

const DATA_URL = /^data:(image\/(?:jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

/** Decoded length of a base64 string without decoding it. */
export function base64DecodedBytes(b64: string): number {
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

export const realismRequestSchema = z.object({
  images: z
    .array(
      z
        .string()
        // Cheap length check first so a huge string never reaches the regex.
        .max(Math.ceil((REALISM_LIMITS.maxImageBytes * 4) / 3) + 64)
        .regex(DATA_URL),
    )
    .min(1)
    .max(REALISM_LIMITS.maxImages),
  kind: z.enum(REALISM_KINDS).optional(),
});

export type RealismRequest = z.infer<typeof realismRequestSchema>;

/** Splits a validated data URL into its MIME type and base64 payload. */
export function splitDataUrl(url: string): { mime: "image/jpeg" | "image/webp"; base64: string } | null {
  const m = DATA_URL.exec(url);
  return m ? { mime: m[1] as "image/jpeg" | "image/webp", base64: m[2] } : null;
}

/** Base64 to bytes without Buffer, so this module also works in the browser. */
export function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Reads width and height from the file header (JPEG or WebP), without decoding the picture.
 * Returns null when the bytes aren't a JPEG/WebP we can read.
 */
export function imageSize(bytes: Uint8Array, mime: "image/jpeg" | "image/webp"): { width: number; height: number } | null {
  if (mime === "image/jpeg") {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1];
      if (marker === 0xff) {
        i += 1; // padding
        continue;
      }
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      // Start-of-frame markers (not DHT 0xc4, JPG 0xc8, DAC 0xcc) carry the size.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8] };
      }
      if (len < 2) return null;
      i += 2 + len;
    }
    return null;
  }
  const ascii = (at: number, s: string) => bytes.length >= at + s.length && [...s].every((c, k) => bytes[at + k] === c.charCodeAt(0));
  if (!ascii(0, "RIFF") || !ascii(8, "WEBP") || bytes.length < 30) return null;
  if (ascii(12, "VP8 ")) {
    return { width: (bytes[26] | (bytes[27] << 8)) & 0x3fff, height: (bytes[28] | (bytes[29] << 8)) & 0x3fff };
  }
  if (ascii(12, "VP8L")) {
    if (bytes[20] !== 0x2f) return null;
    const b = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
    return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
  }
  if (ascii(12, "VP8X")) {
    return {
      width: (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1,
      height: (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1,
    };
  }
  return null;
}

/**
 * Checks what the schema can't: each picture really is the MIME type it says, is at most 300 KB and has a long edge
 * of at most 768 px. Returns the first problem, or null.
 */
export function checkImages(images: readonly string[]): string | null {
  for (const url of images) {
    const parts = splitDataUrl(url);
    if (!parts) return "images must be JPEG or WebP data URLs";
    if (base64DecodedBytes(parts.base64) > REALISM_LIMITS.maxImageBytes) return "each image must be 300 KB or smaller";
    const size = imageSize(decodeBase64(parts.base64), parts.mime);
    if (!size || size.width < 1 || size.height < 1) return "images must be valid JPEG or WebP files";
    if (Math.max(size.width, size.height) > REALISM_LIMITS.maxLongEdge) return "each image must be 768 px or smaller on its long edge";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Model output
// ---------------------------------------------------------------------------

export const REALISM_VALUES = ["photorealistic", "stylised", "borderline"] as const;
export const CONFIDENCES = ["low", "medium", "high"] as const;

/** Lenient on the reason's length (models drift: it is cut to 240 characters after validation), strict on the rest. */
export const realismAnswerSchema = z.object({
  realism: z.enum(REALISM_VALUES),
  mistakableForReal: z.boolean(),
  hasRealisticPerson: z.boolean(),
  reason: z.string().trim().min(1).max(1000),
  confidence: z.enum(CONFIDENCES),
});

export type RealismAnswer = {
  realism: (typeof REALISM_VALUES)[number];
  mistakableForReal: boolean;
  hasRealisticPerson: boolean;
  reason: string;
  confidence: (typeof CONFIDENCES)[number];
};

/** What the route returns when the model never produced a usable answer. Advisory, never a gate. */
export const UNCLEAR_ANSWER: RealismAnswer = {
  realism: "borderline",
  mistakableForReal: false,
  hasRealisticPerson: false,
  reason: "The AI couldn't give a clear answer for these pictures. Treat the content as realistic and disclose if you're unsure.",
  confidence: "low",
};

/** Response of POST /api/realism: the answer, with `unclear: true` when the model's output couldn't be used. */
export type RealismResponse = RealismAnswer & { unclear: boolean };

/** JSON Schema sent to the provider as `response_format`. Mirrors `realismAnswerSchema`. */
export const REALISM_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["realism", "mistakableForReal", "hasRealisticPerson", "reason", "confidence"],
  properties: {
    realism: { type: "string", enum: [...REALISM_VALUES] },
    mistakableForReal: { type: "boolean" },
    hasRealisticPerson: { type: "boolean" },
    reason: { type: "string" },
    confidence: { type: "string", enum: [...CONFIDENCES] },
  },
} as const;
