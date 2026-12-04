/**
 * Caption file parsing and matching for Tube Check. Pure TypeScript: no Node, DB or network imports.
 * It runs in the browser only, so caption text never leaves the device.
 */
import type { CaptionMetrics } from "./risk";
import { estimateSimilarity, jaccard, minhash, normalize, shingles, type Signature } from "./similarity";

export type { CaptionMetrics };

export const MAX_CAPTION_FILES = 300;
export const MAX_CAPTION_BYTES = 2 * 1024 * 1024; // 2 MB per file
export const TITLE_MATCH_MIN = 0.6;

const EXTENSIONS = ["srt", "vtt", "txt"] as const;
type Extension = (typeof EXTENSIONS)[number];

export type ParsedCaptions = {
  /** Spoken text only, joined with single spaces. */
  text: string;
  words: number;
  /** Total time with something being said (srt/vtt only; overlapping cues counted once). `null` for plain text. */
  spokenSeconds: number | null;
};

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

const TIMING_RE =
  /^\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;
const TAG_RE = /<[^>]*>/g; // <c>, <i>, <v Speaker>, <00:00:01.000>
const ASS_RE = /\{\\[^}]*\}/g; // {\an8}
const BRACKET_RE = /\[[^\]]*\]/g; // [Music], [Applause]
const MUSIC_RE = /[♪♫♬]+/g;
const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " ", "&lrm;": "", "&rlm;": "" };
const WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;

function seconds(h: string | undefined, m: string, s: string, frac: string): number {
  return Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(frac.padEnd(3, "0")) / 1000;
}

function cleanLine(line: string): string {
  return line
    .replace(TAG_RE, "") // inline tags sit inside words and punctuation: <c>channel</c>.
    .replace(ASS_RE, " ")
    .replace(BRACKET_RE, " ")
    .replace(MUSIC_RE, " ")
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp|lrm|rlm);/g, (e) => ENTITIES[e] ?? e)
    .replace(/\s+/g, " ")
    .trim();
}

function extensionOf(fileName: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(fileName);
  return m ? m[1].toLowerCase() : "";
}

/** Sum of the union of [start, end] intervals. */
function unionLength(intervals: [number, number][]): number {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curStart = -1;
  let curEnd = -1;
  for (const [s, e] of sorted) {
    if (curEnd < 0 || s > curEnd) {
      if (curEnd >= 0) total += curEnd - curStart;
      curStart = s;
      curEnd = e;
    } else if (e > curEnd) curEnd = e;
  }
  if (curEnd >= 0) total += curEnd - curStart;
  return total;
}

/** Parses .srt, .vtt or plain .txt (decided by the file's extension, then by content for unknown ones). */
export function parseCaptions(fileName: string, raw: string): ParsedCaptions {
  const content = raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const ext = extensionOf(fileName);
  const looksTimed = /-->/.test(content);
  const timed = ext === "srt" || ext === "vtt" || (ext !== "txt" && looksTimed);
  const lines = content.split("\n");

  const pieces: string[] = [];
  if (!timed) {
    for (const line of lines) {
      const c = cleanLine(line);
      if (c) pieces.push(c);
    }
    return finish(pieces, null);
  }

  const intervals: [number, number][] = [];
  let i = 0;
  while (i < lines.length) {
    const m = TIMING_RE.exec(lines[i]);
    if (!m) {
      i++; // header, NOTE/STYLE blocks, cue numbers and cue ids all fall through here
      continue;
    }
    const start = seconds(m[1], m[2], m[3], m[4]);
    const end = seconds(m[5], m[6], m[7], m[8]);
    i++;
    const cue: string[] = [];
    while (i < lines.length && lines[i].trim() !== "") {
      if (TIMING_RE.test(lines[i])) break;
      const c = cleanLine(lines[i]);
      if (c) cue.push(c);
      i++;
    }
    // An srt cue number for the next cue sits right before its timing line; drop it.
    if (cue.length > 0 && /^\d+$/.test(cue[cue.length - 1]) && i < lines.length && TIMING_RE.test(lines[i])) cue.pop();
    if (cue.length > 0) {
      pieces.push(...cue);
      if (end > start) intervals.push([start, end]);
    }
  }
  return finish(pieces, intervals.length > 0 ? unionLength(intervals) : 0);
}

function finish(pieces: string[], spokenSeconds: number | null): ParsedCaptions {
  const text = pieces.join(" ");
  return { text, words: text.match(WORD_RE)?.length ?? 0, spokenSeconds };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** Returns why a file can't be used, or null if it's fine. Checked before the file is read. */
export function validateCaptionFile(file: { name: string; size: number }): string | null {
  const ext = extensionOf(file.name);
  if (!(EXTENSIONS as readonly string[]).includes(ext as Extension)) return "Only .srt, .vtt and .txt files are supported.";
  if (file.size === 0) return "This file is empty.";
  if (file.size > MAX_CAPTION_BYTES) return "This file is larger than 2 MB.";
  return null;
}

/** Parses and checks that there is something to analyse. Returns an error message for unusable content. */
export function parseCaptionFile(
  fileName: string,
  raw: string,
): { ok: true; captions: ParsedCaptions } | { ok: false; error: string } {
  const captions = parseCaptions(fileName, raw);
  if (captions.words === 0) return { ok: false, error: "No spoken text found in this file." };
  return { ok: true, captions };
}

// ---------------------------------------------------------------------------
// Matching files to videos
// ---------------------------------------------------------------------------

type VideoRef = { videoId: string; title: string };

export type CaptionMatch = { videoId: string; method: "id" | "title"; similarity: number };

/** "My video [dQw4w9WgXcQ].en-US.srt" -> "My video" (extension, language suffix and ID removed). */
function titleFromFileName(fileName: string, uploads: readonly VideoRef[]): string {
  let base = fileName.replace(/^.*[\\/]/, "").replace(/\.(?:srt|vtt|txt)$/i, "");
  base = base.replace(/\.[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,4})?$/, ""); // .en, .en-US, .pt-BR
  for (const u of uploads) base = base.split(u.videoId).join(" ");
  return base.replace(/[_]+/g, " ");
}

/**
 * Matches a caption file to a video: first by an 11-character video ID in the file name,
 * then by the best normalised-title similarity (word-set Jaccard, at least 0.6). Otherwise null.
 */
export function matchCaptionToVideo(fileName: string, uploads: readonly VideoRef[]): CaptionMatch | null {
  for (const u of uploads) {
    if (u.videoId.length === 11 && fileName.includes(u.videoId)) return { videoId: u.videoId, method: "id", similarity: 1 };
  }
  const name = titleFromFileName(fileName, uploads);
  const nameWords = shingles(name, 1);
  if (nameWords.size === 0) return null;
  const nameNorm = normalize(name);
  let best: CaptionMatch | null = null;
  for (const u of uploads) {
    const sim = normalize(u.title) === nameNorm ? 1 : jaccard(nameWords, shingles(u.title, 1));
    if (sim >= TITLE_MATCH_MIN && (!best || sim > best.similarity)) best = { videoId: u.videoId, method: "title", similarity: sim };
  }
  return best;
}

// ---------------------------------------------------------------------------
// Derived metrics
// ---------------------------------------------------------------------------

/**
 * One entry per distinct matched video. If several files match the same video, the one with the most words wins.
 */
export function deriveCaptionMetrics(
  items: readonly { videoId: string; captions: ParsedCaptions }[],
  uploads: readonly { videoId: string; durationSec: number }[],
): CaptionMetrics[] {
  const durations = new Map(uploads.map((u) => [u.videoId, u.durationSec]));
  const chosen = new Map<string, ParsedCaptions>();
  for (const it of items) {
    const prev = chosen.get(it.videoId);
    if (!prev || it.captions.words > prev.words) chosen.set(it.videoId, it.captions);
  }
  const sigs = new Map<string, Signature>();
  for (const [id, c] of chosen) sigs.set(id, minhash(c.text));

  return [...chosen.entries()].map(([videoId, c]) => {
    const dur = durations.get(videoId) ?? 0;
    let neighbour: number | null = null;
    let neighbourId: string | null = null;
    for (const [otherId, sig] of sigs) {
      if (otherId === videoId) continue;
      const s = estimateSimilarity(sigs.get(videoId)!, sig);
      if (neighbour === null || s > neighbour || (s === neighbour && neighbourId !== null && otherId < neighbourId)) {
        neighbour = s;
        neighbourId = otherId;
      }
    }
    return {
      videoId,
      wordsPerMinute: dur > 0 ? c.words / (dur / 60) : null,
      transcriptNeighbour: neighbour,
      transcriptNeighbourId: neighbourId,
    };
  });
}

/**
 * The caption text to offer for the optional AI analysis: one excerpt (the start of the transcript) per matched
 * video, the file with the most words winning as in `deriveCaptionMetrics`. It stays in the browser until the
 * creator clicks "Get detailed AI analysis".
 */
export function deriveCaptionTexts(
  items: readonly { videoId: string; captions: ParsedCaptions }[],
  maxChars = 1500,
): Record<string, string> {
  const chosen = new Map<string, ParsedCaptions>();
  for (const it of items) {
    const prev = chosen.get(it.videoId);
    if (!prev || it.captions.words > prev.words) chosen.set(it.videoId, it.captions);
  }
  const out: Record<string, string> = {};
  for (const [id, c] of chosen) out[id] = c.text.slice(0, maxChars);
  return out;
}
