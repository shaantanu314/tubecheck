"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  deriveCaptionMetrics,
  deriveCaptionTexts,
  matchCaptionToVideo,
  MAX_CAPTION_FILES,
  parseCaptionFile,
  validateCaptionFile,
  type CaptionMetrics,
  type ParsedCaptions,
} from "@/lib/captions";
import { mergeTranscripts, type TranscriptItem, type TranscriptSource } from "@/lib/transcriptSources";

/**
 * Caption drop zone. Files are read with FileReader in the browser and parsed here; nothing in this
 * component makes a network request. Caption text only leaves the browser if the creator later clicks
 * "Get detailed AI analysis" in the report (see `onTexts`).
 */

type VideoOption = { videoId: string; title: string; durationSec: number };

type Entry = {
  id: number;
  name: string;
  error?: string;
  captions?: ParsedCaptions;
  /** Chosen video, or "" for none. */
  videoId: string;
};

function readAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsText(file);
  });
}

export function CaptionDropzone({
  uploads,
  onMetrics,
  onTexts,
  onFullTexts,
  fetched,
  onSources,
}: {
  /** The channel's uploads, used to match files to videos. */
  uploads: readonly VideoOption[];
  /** Called with the derived metrics whenever files or matches change. */
  onMetrics?: (metrics: CaptionMetrics[]) => void;
  /** Called with a short excerpt of each matched video's captions, kept in memory for the optional AI analysis. */
  onTexts?: (texts: Record<string, string>) => void;
  /** Called with each matched video's full transcript text, kept in memory for the in-browser "Check your next video" panel. */
  onFullTexts?: (texts: Record<string, string>) => void;
  /** Transcripts fetched from YouTube for connected channels. A file matched to the same video takes priority. */
  fetched?: readonly TranscriptItem[];
  /** Called with where each video's transcript comes from ("uploaded" or "auto") whenever that changes. */
  onSources?: (sources: Record<string, TranscriptSource>) => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const nextId = useRef(1);
  // Files already added or being read. Kept in a ref (not read from `entries`) so two drops made before the
  // first finishes reading are counted together and can't exceed the cap.
  const reserved = useRef(0);
  const inputId = useId();
  const noticeId = useId();

  async function addFiles(list: FileList | File[]) {
    const files = Array.from(list);
    if (files.length === 0) return;
    const room = Math.max(0, MAX_CAPTION_FILES - reserved.current);
    const accepted = files.slice(0, room);
    reserved.current += accepted.length;
    setNotice(
      files.length > room
        ? `Only ${MAX_CAPTION_FILES} files can be added; ${files.length - room} were skipped.`
        : "",
    );
    const added: Entry[] = await Promise.all(
      accepted.map(async (file): Promise<Entry> => {
        const id = nextId.current++;
        const problem = validateCaptionFile(file);
        if (problem) return { id, name: file.name, error: problem, videoId: "" };
        try {
          const parsed = parseCaptionFile(file.name, await readAsText(file));
          if (!parsed.ok) return { id, name: file.name, error: parsed.error, videoId: "" };
          const match = matchCaptionToVideo(file.name, uploads);
          return { id, name: file.name, captions: parsed.captions, videoId: match?.videoId ?? "" };
        } catch {
          return { id, name: file.name, error: "Could not read this file.", videoId: "" };
        }
      }),
    );
    setEntries((prev) => [...prev, ...added]);
  }

  const merged = useMemo(
    () =>
      mergeTranscripts(
        entries.flatMap((e) => (e.captions && e.videoId ? [{ videoId: e.videoId, captions: e.captions }] : [])),
        fetched ?? [],
      ),
    [entries, fetched],
  );

  useEffect(() => {
    onSources?.(merged.sources);
  }, [merged.sources, onSources]);

  const metrics = useMemo(() => deriveCaptionMetrics(merged.items, uploads), [merged.items, uploads]);

  useEffect(() => {
    onMetrics?.(metrics);
  }, [metrics, onMetrics]);

  const texts = useMemo(() => deriveCaptionTexts(merged.items), [merged.items]);

  useEffect(() => {
    onTexts?.(texts);
  }, [texts, onTexts]);

  const fullTexts = useMemo(() => deriveCaptionTexts(merged.items, Number.MAX_SAFE_INTEGER), [merged.items]);

  useEffect(() => {
    onFullTexts?.(fullTexts);
  }, [fullTexts, onFullTexts]);

  const matched = entries.filter((e) => e.captions && e.videoId).length;
  const usable = entries.filter((e) => e.captions).length;

  return (
    <section aria-labelledby={`${inputId}-h`} className="flex flex-col gap-3">
      <h2 id={`${inputId}-h`} className="text-xl font-semibold tracking-tight">
        Caption files <span className="text-sm font-normal text-muted">(optional)</span>
      </h2>
      <p className="text-sm text-muted">
        Download captions from YouTube Studio (Subtitles → ⋮ → Download) and drop them here. They are read in your
        browser. They are only sent anywhere if you click &ldquo;Get detailed AI analysis&rdquo; on the report.
      </p>

      <label
        htmlFor={inputId}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void addFiles(e.dataTransfer.files);
        }}
        className={`flex cursor-pointer flex-col items-center gap-1 rounded-2xl border-2 border-dashed px-4 py-8 text-center focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
          dragging ? "border-primary bg-primary-soft" : "border-border bg-surface"
        }`}
      >
        <span className="font-medium">Drop .srt, .vtt or .txt files, or click to choose</span>
        <span className="text-sm text-muted">Up to {MAX_CAPTION_FILES} files, 2 MB each</span>
        <input
          id={inputId}
          type="file"
          multiple
          accept=".srt,.vtt,.txt"
          className="sr-only"
          aria-describedby={noticeId}
          onChange={(e) => {
            void addFiles(e.target.files ?? []);
            e.target.value = ""; // allow choosing the same file again
          }}
        />
      </label>

      <p id={noticeId} role="status" className="min-h-5 text-sm text-risk-medium">
        {notice}
      </p>

      {entries.length > 0 && (
        <>
          <p className="text-sm text-muted" role="status">
            {matched} of {usable} readable file{usable === 1 ? "" : "s"} matched to a video.
          </p>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead className="bg-surface-muted text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">File</th>
                  <th scope="col" className="px-3 py-2 font-medium">Matched video</th>
                  <th scope="col" className="px-3 py-2 font-medium"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className="border-t border-border align-top">
                    <td className="max-w-[14rem] break-words px-3 py-2">{e.name}</td>
                    <td className="px-3 py-2">
                      {e.error ? (
                        <span className="text-risk-high">{e.error}</span>
                      ) : (
                        <select
                          aria-label={`Video for ${e.name}`}
                          value={e.videoId}
                          disabled={uploads.length === 0}
                          onChange={(ev) =>
                            setEntries((prev) => prev.map((p) => (p.id === e.id ? { ...p, videoId: ev.target.value } : p)))
                          }
                          className="w-full max-w-xs rounded-lg border border-border bg-surface px-2 py-1"
                        >
                          <option value="">{uploads.length === 0 ? "Look up a channel first" : "No match"}</option>
                          {uploads.map((u) => (
                            <option key={u.videoId} value={u.videoId}>
                              {u.title}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          reserved.current = Math.max(0, reserved.current - 1);
                          setEntries((prev) => prev.filter((p) => p.id !== e.id));
                        }}
                        className="rounded-lg px-2 py-1 text-link underline underline-offset-4"
                        aria-label={`Remove ${e.name}`}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
