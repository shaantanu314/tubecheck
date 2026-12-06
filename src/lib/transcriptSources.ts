import type { ParsedCaptions } from "./captions";
import type { Upload } from "./youtube";

/** Pure helpers for combining caption files the creator uploaded with transcripts fetched from YouTube. Browser-safe. */

export type TranscriptItem = { videoId: string; captions: ParsedCaptions };
/** "uploaded" = a file the creator dropped in; "auto" = fetched from YouTube automatically. */
export type TranscriptSource = "uploaded" | "auto";

/**
 * One transcript per video. A file the creator uploaded always wins over a fetched one for the same video,
 * so manual uploads stay the fallback AND the override. Order: uploaded items first, then fetched ones.
 */
export function mergeTranscripts(
  uploaded: readonly TranscriptItem[],
  fetched: readonly TranscriptItem[],
): { items: TranscriptItem[]; sources: Record<string, TranscriptSource> } {
  const sources: Record<string, TranscriptSource> = {};
  const items: TranscriptItem[] = [];
  for (const it of uploaded) {
    sources[it.videoId] = "uploaded";
    items.push(it);
  }
  for (const it of fetched) {
    if (sources[it.videoId]) continue;
    sources[it.videoId] = "auto";
    items.push(it);
  }
  return { items, sources };
}

/** The `count` most viewed uploads that have no transcript yet (ties: newest first), as video ids. */
export function pickVideosToFetch(
  uploads: readonly Pick<Upload, "videoId" | "viewCount" | "publishedAt">[],
  have: Record<string, unknown>,
  count: number,
): string[] {
  return uploads
    .filter((u) => !have[u.videoId])
    .sort((a, b) => b.viewCount - a.viewCount || Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || a.videoId.localeCompare(b.videoId))
    .slice(0, Math.max(0, count))
    .map((u) => u.videoId);
}

export function chunk<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
