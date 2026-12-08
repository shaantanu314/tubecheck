"use client";

import { useEffect, useId, useMemo, useState } from "react";
import type { StudioMetrics } from "@/lib/risk";
import { joinStudioToUploads, parseStudioCsv, validateStudioFile, type StudioRow } from "@/lib/studioCsv";

/**
 * YouTube Studio CSV import. The file is read with FileReader in the browser and parsed here; nothing in this
 * component makes a network request, and the creator's analytics are never sent anywhere.
 */

type VideoOption = { videoId: string; title: string };

type Loaded = { fileName: string; rows: StudioRow[]; unrecognisedColumns: string[] };

function readAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsText(file);
  });
}

export function StudioImport({
  uploads,
  onMetrics,
  onTotalHours,
}: {
  /** The channel's uploads, used to match rows to videos. */
  uploads: readonly VideoOption[];
  /** Called with each matched video's watch share whenever the file or uploads change. */
  onMetrics?: (metrics: StudioMetrics[]) => void;
  /** Called with the total watch hours of the loaded file (or `null` with no file): a starting point for the YPP card. */
  onTotalHours?: (hours: number | null) => void;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const inputId = useId();
  const helpId = useId();

  async function onFile(file: File | undefined) {
    if (!file) return;
    const problem = validateStudioFile(file);
    if (problem) {
      setError(problem);
      return;
    }
    try {
      const parsed = parseStudioCsv(await readAsText(file));
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
      setError("");
      setLoaded({ fileName: file.name, rows: parsed.rows, unrecognisedColumns: parsed.unrecognisedColumns });
    } catch {
      setError("Could not read this file.");
    }
  }

  const join = useMemo(() => (loaded ? joinStudioToUploads(loaded.rows, uploads) : null), [loaded, uploads]);

  useEffect(() => {
    onMetrics?.(join?.metrics ?? []);
  }, [join, onMetrics]);

  useEffect(() => {
    onTotalHours?.(join && join.totalWatchHours > 0 ? join.totalWatchHours : null);
  }, [join, onTotalHours]);

  return (
    <section aria-labelledby={`${inputId}-h`} className="flex flex-col gap-3">
      <h2 id={`${inputId}-h`} className="text-xl font-semibold tracking-tight">
        Add Studio export <span className="text-sm font-normal text-muted">(optional)</span>
      </h2>
      <p id={helpId} className="text-sm text-muted">
        In YouTube Studio open Analytics → Advanced mode → Content → Export → Comma-separated values, then add the
        Table data.csv file. It is read in your browser and never uploaded.
      </p>

      <input
        id={inputId}
        type="file"
        accept=".csv,text/csv"
        aria-label="Add Studio export"
        aria-describedby={helpId}
        onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = ""; // allow choosing the same file again
        }}
        className="block w-full text-sm file:mr-3 file:rounded-lg file:border file:border-border file:bg-surface file:px-3 file:py-2 file:font-medium"
      />

      <p role="status" className="min-h-5 text-sm text-risk-high">
        {error}
      </p>

      {loaded && join && (
        <div className="flex flex-col gap-1 text-sm" role="status">
          <p>
            <span className="break-words font-medium">{loaded.fileName}</span>: {join.metrics.length} of{" "}
            {loaded.rows.length} row{loaded.rows.length === 1 ? "" : "s"} matched to a video.
            {join.unmatched.length > 0 && " Unmatched rows are ignored."}
          </p>
          {loaded.unrecognisedColumns.length > 0 && (
            <p className="text-muted">Ignored columns: {loaded.unrecognisedColumns.join(", ")}.</p>
          )}
          <button
            type="button"
            onClick={() => {
              setLoaded(null);
              setError("");
            }}
            className="self-start rounded-lg px-2 py-1 text-link underline underline-offset-4"
          >
            Remove file
          </button>
        </div>
      )}
    </section>
  );
}
