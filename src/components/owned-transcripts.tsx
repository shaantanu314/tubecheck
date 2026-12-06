"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ParsedCaptions } from "@/lib/captions";
import { chunk, pickVideosToFetch, type TranscriptItem, type TranscriptSource } from "@/lib/transcriptSources";
import type { Upload } from "@/lib/youtube";

/**
 * "Fetch transcripts from YouTube": shown only to a signed-in user whose connected YouTube account owns the channel
 * being checked. The server downloads the caption tracks (POST /api/captions/fetch, 10 videos at most per request,
 * this component loops) and caches them; uploaded caption files in the drop zone stay the fallback and the override.
 */

const BATCH = 5; // videos per request: two YouTube calls each, well inside the serverless time limit
const COUNTS = [5, 10, 20] as const;
const UNITS_PER_VIDEO = 251; // videos.list share + captions.list (50) + captions.download (200), rounded up

type ApiVideo =
  | { videoId: string; status: "fetched" | "cached"; kind: "manual" | "auto"; lang: string; transcript: ParsedCaptions }
  | { videoId: string; status: string; message: string };
type ApiResult = { videos: ApiVideo[]; quotaStopped?: { message: string } };

type Row = { videoId: string; note: string; failed: boolean };

const isOk = (v: ApiVideo): v is Extract<ApiVideo, { transcript: ParsedCaptions }> => v.status === "fetched" || v.status === "cached";

async function post(channelId: string, videoIds: string[], cachedOnly: boolean): Promise<{ ok: true; body: ApiResult } | { ok: false; error: string }> {
  try {
    const res = await fetch("/api/captions/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channelId, videoIds, cachedOnly }),
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const message = (body as { error?: unknown } | null)?.error;
      return { ok: false, error: typeof message === "string" && message ? message : "Something went wrong. Please try again." };
    }
    if (!body || !Array.isArray((body as ApiResult).videos)) return { ok: false, error: "Something went wrong. Please try again." };
    return { ok: true, body: body as ApiResult };
  } catch {
    return { ok: false, error: "We couldn't reach the server. Check your connection and try again." };
  }
}

export function OwnedTranscripts({
  channelId,
  uploads,
  sources,
  onFetched,
}: {
  channelId: string;
  uploads: readonly Upload[];
  /** Where each video's transcript comes from right now (uploaded files win over fetched ones). */
  sources: Record<string, TranscriptSource>;
  onFetched: (items: TranscriptItem[]) => void;
}) {
  const [owned, setOwned] = useState(false);
  const [count, setCount] = useState<(typeof COUNTS)[number]>(5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fetched, setFetched] = useState<Record<string, ParsedCaptions & { kind: "manual" | "auto"; lang: string }>>({});
  const [rows, setRows] = useState<Record<string, Row>>({});
  const headingId = useId();
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Is the signed-in user's connected YouTube account the owner of this channel? Signed out or not connected → hide.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/youtube/connection");
        if (!res.ok) return;
        const body = (await res.json()) as { connected?: boolean; channels?: { channelId?: string }[] };
        const yes = !!body.connected && (body.channels ?? []).some((c) => c.channelId === channelId);
        if (!cancelled) setOwned(yes);
      } catch {
        // No connection info: the section simply stays hidden.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [channelId]);

  function apply(videos: ApiVideo[], withNotes: boolean) {
    const good = videos.filter(isOk);
    if (good.length > 0) {
      setFetched((prev) => {
        const next = { ...prev };
        for (const v of good) next[v.videoId] = { ...v.transcript, kind: v.kind, lang: v.lang };
        return next;
      });
    }
    if (withNotes) {
      setRows((prev) => {
        const next = { ...prev };
        for (const v of videos) next[v.videoId] = isOk(v) ? { videoId: v.videoId, note: "", failed: false } : { videoId: v.videoId, note: v.message, failed: true };
        return next;
      });
    }
  }

  // Transcripts fetched before are cached on the server: show them again for free (no YouTube calls).
  useEffect(() => {
    if (!owned) return;
    void (async () => {
      // One request (10 videos at most): every request counts toward the per-user hourly limit.
      const r = await post(channelId, pickVideosToFetch(uploads, {}, 10), true);
      if (alive.current && r.ok) apply(r.body.videos.filter(isOk), false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owned, channelId]);

  useEffect(() => {
    onFetched(Object.entries(fetched).map(([videoId, c]) => ({ videoId, captions: { text: c.text, words: c.words, spokenSeconds: c.spokenSeconds } })));
  }, [fetched, onFetched]);

  const queue = useMemo(() => pickVideosToFetch(uploads, sources, count), [uploads, sources, count]);
  const titles = useMemo(() => new Map(uploads.map((u) => [u.videoId, u.title])), [uploads]);

  async function run() {
    if (busy || queue.length === 0) return;
    setBusy(true);
    setError("");
    for (const batch of chunk(queue, BATCH)) {
      const r = await post(channelId, batch, false);
      if (!alive.current) return;
      if (!r.ok) {
        setError(r.error);
        break;
      }
      apply(r.body.videos, true);
      if (r.body.quotaStopped) {
        setError(r.body.quotaStopped.message);
        break;
      }
    }
    if (alive.current) setBusy(false);
  }

  if (!owned) return null;

  // Every video this section has touched: fetched (or cached) ones and ones that could not be fetched.
  const listed = [...new Set([...Object.keys(fetched), ...Object.values(rows).filter((r) => r.failed).map((r) => r.videoId)])];
  const label = (videoId: string, row: Row | undefined) => {
    const src = sources[videoId];
    if (src === "uploaded") return "transcript: uploaded";
    if (src === "auto") {
      const f = fetched[videoId];
      return `transcript: auto${f ? ` (${f.kind === "manual" ? "your captions" : "YouTube auto-captions"}, ${f.lang || "?"})` : ""}`;
    }
    return `transcript: none${row?.note ? `. ${row.note}` : ""}`;
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-xl font-semibold tracking-tight">
        Transcripts from YouTube <span className="text-sm font-normal text-muted">(optional)</span>
      </h2>
      <p className="text-sm text-muted">
        This channel is connected to your account, so Tube Check can download its caption tracks for you instead of you
        uploading files. Each video costs about {UNITS_PER_VIDEO} units of the app&rsquo;s daily YouTube budget; transcripts
        already fetched are re-used for free. Files you drop below always take priority.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm">
          Most viewed videos without a transcript:{" "}
          <select
            value={count}
            disabled={busy}
            onChange={(e) => setCount(Number(e.target.value) as (typeof COUNTS)[number])}
            className="rounded-lg border border-border bg-surface px-2 py-1"
          >
            {COUNTS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy || queue.length === 0}
          className="rounded-xl bg-primary px-4 py-2 font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {busy ? "Fetching…" : queue.length === 0 ? "All covered" : `Fetch ${queue.length} transcript${queue.length === 1 ? "" : "s"}`}
        </button>
      </div>
      <p role="status" className="min-h-5 text-sm text-muted">
        {busy ? "Fetching transcripts from YouTube…" : ""}
      </p>
      {error && (
        <p role="alert" className="break-words rounded-xl bg-risk-high-soft px-4 py-3 text-sm text-risk-high">
          {error}
        </p>
      )}
      {listed.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {listed.map((id) => (
            <li key={id} className="break-words">
              <span className="font-medium">{titles.get(id) ?? id}</span>: {label(id, rows[id])}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
