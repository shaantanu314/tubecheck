/**
 * Browser only: turns an image or a video file into up to 3 small JPEG data URLs, using a canvas and (for video) a
 * hidden <video>. Nothing here uses the network. The pure size/time maths is in frames.ts. Excluded from unit tests
 * because jsdom has no canvas or media decoding.
 */
import { FRAME_MAX_EDGE, JPEG_QUALITIES, dataUrlBytes, fitWithin, frameSourceOf, frameTimes, FRAME_MAX_BYTES } from "./frames";
import type { RealismKind } from "./realismTypes";

export class FrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FrameError";
  }
}

export type Frames = { kind: RealismKind; images: string[] };

const UNDECODABLE =
  "This browser can't open this file to take pictures from it. You can answer the question yourself, or try Chrome or Safari.";

/** Draws a source to a canvas no larger than the edge limit and encodes it as a JPEG of at most 300 KB. */
function encode(source: CanvasImageSource, width: number, height: number): string {
  let edge: number = FRAME_MAX_EDGE;
  for (let shrink = 0; shrink < 4; shrink++, edge = Math.round(edge * 0.75)) {
    const size = fitWithin(width, height, edge);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new FrameError(UNDECODABLE);
    ctx.fillStyle = "#fff"; // transparent PNGs would turn black as JPEG
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(source, 0, 0, size.width, size.height);
    for (const q of JPEG_QUALITIES) {
      const url = canvas.toDataURL("image/jpeg", q);
      if (!url.startsWith("data:image/jpeg")) throw new FrameError(UNDECODABLE);
      if (dataUrlBytes(url) <= FRAME_MAX_BYTES) return url;
    }
  }
  throw new FrameError(UNDECODABLE);
}

async function imageFrame(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new FrameError(UNDECODABLE);
    }
    return encode(img, img.naturalWidth, img.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const once = (el: HTMLMediaElement, ok: string, ms: number) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new FrameError(UNDECODABLE)), ms);
    el.addEventListener(ok, () => (clearTimeout(timer), resolve()), { once: true });
    el.addEventListener("error", () => (clearTimeout(timer), reject(new FrameError(UNDECODABLE))), { once: true });
  });

async function videoFrames(file: File): Promise<string[]> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    await once(video, "loadedmetadata", 15_000);
    const times = frameTimes(video.duration);
    if (times.length === 0 || !video.videoWidth || !video.videoHeight) throw new FrameError(UNDECODABLE);
    const out: string[] = [];
    for (const t of times) {
      const seeked = once(video, "seeked", 15_000);
      video.currentTime = Math.min(t, Math.max(0, video.duration - 0.05));
      await seeked;
      out.push(encode(video, video.videoWidth, video.videoHeight));
    }
    return out;
  } finally {
    video.removeAttribute("src");
    video.load(); // release the decoder before the file handle goes
    URL.revokeObjectURL(url);
  }
}

export async function extractFrames(file: File): Promise<Frames> {
  const source = frameSourceOf(file);
  if (source === "image") return { kind: "image", images: [await imageFrame(file)] };
  if (source === "video") return { kind: "video-frame", images: await videoFrames(file) };
  throw new FrameError("There are no pictures to take from this kind of file.");
}
