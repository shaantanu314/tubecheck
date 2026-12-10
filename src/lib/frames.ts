/**
 * Pure helpers for "Ask the AI to look": which file types have pictures to send, how big each picture may be, and
 * where in a video to take them. No DOM, no network. The canvas and <video> part lives in framesBrowser.ts.
 */
import { REALISM_LIMITS, base64DecodedBytes } from "./realismTypes";

export const FRAME_MAX_EDGE = REALISM_LIMITS.maxLongEdge; // 768 px
export const FRAME_MAX_BYTES = REALISM_LIMITS.maxImageBytes; // 300 KB

/** Where in a video the three pictures are taken, as fractions of its duration. */
export const VIDEO_FRAME_POSITIONS = [0.1, 0.5, 0.9] as const;

/** JPEG qualities to try, best first, until a picture is small enough. */
export const JPEG_QUALITIES = [0.82, 0.7, 0.55, 0.4] as const;

export type FrameSource = "image" | "video" | null;

const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif|avif)$/i;
const VIDEO_EXT = /\.(mp4|mov|m4v|webm)$/i;

/** Which files have pictures to look at. Audio (and anything else) has none. */
export function frameSourceOf(file: { name: string; type: string }): FrameSource {
  if (file.type.startsWith("image/") || IMAGE_EXT.test(file.name)) return "image";
  if (file.type.startsWith("video/") || VIDEO_EXT.test(file.name)) return "video";
  return null;
}

/** Size that fits the long edge into `maxEdge`, keeps the ratio, never enlarges and never goes below 1 px. */
export function fitWithin(width: number, height: number, maxEdge: number = FRAME_MAX_EDGE): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 1, height: 1 };
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Times in seconds at 10 %, 50 % and 90 % of the duration. Empty when the duration is unknown or zero. */
export function frameTimes(durationSec: number): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return [];
  return VIDEO_FRAME_POSITIONS.map((p) => Math.round(durationSec * p * 1000) / 1000);
}

/** Decoded size of a data URL in bytes (0 when it isn't a base64 data URL). */
export function dataUrlBytes(dataUrl: string): number {
  const i = dataUrl.indexOf(",");
  return i < 0 ? 0 : base64DecodedBytes(dataUrl.slice(i + 1));
}

export const fitsFrameBudget = (dataUrl: string) => dataUrlBytes(dataUrl) <= FRAME_MAX_BYTES;
