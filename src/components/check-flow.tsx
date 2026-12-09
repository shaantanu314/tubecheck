"use client";

import { useCallback, useId, useRef, useState, type FormEvent } from "react";
import { CaptionDropzone } from "@/components/caption-dropzone";
import { DeepAuditPanel } from "@/components/deep-audit-panel";
import { NextVideoCheck } from "@/components/next-video-check";
import { OwnedTranscripts } from "@/components/owned-transcripts";
import { OwnedWatchTime } from "@/components/owned-watch-time";
import { ReportView } from "@/components/report-view";
import { SaveScan } from "@/components/save-scan";
import { StudioImport } from "@/components/studio-import";
import { candidatesFrom, defaultSelection, type Candidate } from "@/lib/deepAudit";
import { scoreChannel, type CaptionMetrics, type RiskResult, type StudioMetrics } from "@/lib/risk";
import type { TranscriptItem, TranscriptSource } from "@/lib/transcriptSources";
import type { Channel, Upload, UploadCoverage } from "@/lib/youtube";

/**
 * The /check flow: look up a channel (GET /api/channel), optionally add caption files and a Studio export
 * (both parsed in the browser), then score everything client-side and show the report.
 */

type Lookup = { channel: Channel; uploads: Upload[]; coverage?: UploadCoverage };
type Status = "idle" | "loading" | "error" | "loaded";

const NETWORK_ERROR = "We couldn't reach Tube Check. Check your connection and try again.";
const GENERIC_ERROR = "Something went wrong. Please try again.";

/** Reads the friendly `error` text from a failed /api/channel response (400, 404, 429, 5xx all use it). */
async function errorText(res: Response): Promise<string> {
  try {
    const body: unknown = await res.json();
    if (body && typeof body === "object" && "error" in body && typeof body.error === "string" && body.error) {
      return body.error;
    }
  } catch {
    // Not JSON: fall through.
  }
  return GENERIC_ERROR;
}

function isLookup(x: unknown): x is Lookup {
  if (!x || typeof x !== "object") return false;
  const o = x as { channel?: { title?: unknown }; uploads?: unknown };
  return typeof o.channel?.title === "string" && Array.isArray(o.uploads);
}

export function CheckFlow({ initialInput = "" }: { initialInput?: string } = {}) {
  const [input, setInput] = useState(initialInput);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [captions, setCaptions] = useState<CaptionMetrics[]>([]);
  const [studio, setStudio] = useState<StudioMetrics[]>([]);
  const [analytics, setAnalytics] = useState<StudioMetrics[]>([]);
  const [captionTexts, setCaptionTexts] = useState<Record<string, string>>({});
  const [studioHours, setStudioHours] = useState<number | null>(null);
  const [fullTexts, setFullTexts] = useState<Record<string, string>>({});
  const [fetchedTranscripts, setFetchedTranscripts] = useState<TranscriptItem[]>([]);
  const [sources, setSources] = useState<Record<string, TranscriptSource>>({});
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [deepAudit, setDeepAudit] = useState<string[]>([]);
  const [aiHost, setAiHost] = useState(false);
  const aiHostId = useId();
  const [reportKey, setReportKey] = useState(0);
  const [report, setReport] = useState<{
    result: RiskResult;
    uploads: Upload[];
    title: string;
    studio: StudioMetrics[];
    studioSource: "csv" | "analytics";
    aiHost: boolean;
  } | null>(null);
  const requestId = useRef(0);
  const inputId = useId();
  const errorId = useId();

  // New files or matches make an old report stale, so hide it until the creator analyzes again.
  const onCaptions = useCallback((m: CaptionMetrics[]) => {
    setCaptions(m);
    setReport(null);
  }, []);
  const onCaptionTexts = useCallback((t: Record<string, string>) => setCaptionTexts(t), []);
  const onFullTexts = useCallback((t: Record<string, string>) => setFullTexts(t), []);
  const onFetchedTranscripts = useCallback((items: TranscriptItem[]) => {
    setFetchedTranscripts(items);
    setReport(null);
  }, []);
  const onStudio = useCallback((m: StudioMetrics[]) => {
    setStudio(m);
    setReport(null);
  }, []);

  const onAnalytics = useCallback((m: StudioMetrics[]) => {
    setAnalytics(m);
    setReport(null);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const value = input.trim();
    if (!value || status === "loading") return;
    const mine = ++requestId.current;
    setStatus("loading");
    setError("");
    try {
      const res = await fetch(`/api/channel?input=${encodeURIComponent(value)}`);
      if (mine !== requestId.current) return;
      if (!res.ok) {
        const message = await errorText(res);
        if (mine !== requestId.current) return;
        setError(message);
        setStatus("error");
        return;
      }
      const body: unknown = await res.json();
      if (mine !== requestId.current) return;
      if (!isLookup(body)) {
        setError(GENERIC_ERROR);
        setStatus("error");
        return;
      }
      if (body.uploads.length === 0) {
        setError("This channel has no public videos to check yet.");
        setStatus("error");
        return;
      }
      // The suggested deep audit comes from a first score of the public data; the creator can swap videos afterwards.
      const first = candidatesFrom(body.uploads, scoreChannel({ uploads: body.uploads, captions: [], studio: [] }));
      setCandidates(first);
      setDeepAudit(defaultSelection(first));
      setLookup(body);
      setCaptions([]);
      setCaptionTexts({});
      setFullTexts({});
      setFetchedTranscripts([]);
      setSources({});
      setStudio([]);
      setAnalytics([]);
      setAiHost(false);
      setReport(null);
      setStatus("loaded");
    } catch {
      if (mine !== requestId.current) return;
      setError(NETWORK_ERROR);
      setStatus("error");
    }
  }

  function analyze() {
    if (!lookup) return;
    setReportKey((k) => k + 1); // a fresh report starts without the previous AI analysis
    // A Studio CSV the creator added wins over the watch time fetched from YouTube Analytics.
    const useCsv = studio.length > 0 || analytics.length === 0;
    setReport({
      result: scoreChannel({
        uploads: lookup.uploads,
        captions,
        studio: useCsv ? studio : analytics,
        studioSource: useCsv ? "csv" : "analytics",
        // Only ever `true` or "not told": an unticked box doesn't tell us the videos have no AI host.
        ...(aiHost ? { aiHost: true } : {}),
      }),
      uploads: lookup.uploads,
      title: lookup.channel.title,
      studio: useCsv ? studio : analytics,
      studioSource: useCsv ? "csv" : "analytics",
      aiHost,
    });
  }

  const loading = status === "loading";

  return (
    <div className="flex flex-col gap-8">
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <label htmlFor={inputId} className="font-medium">
          Channel URL, @handle or channel ID
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={inputId}
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="@yourchannel"
            maxLength={200}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-invalid={status === "error"}
            aria-describedby={status === "error" ? errorId : undefined}
            className="min-w-0 flex-1 rounded-xl border border-border bg-surface px-4 py-3 text-base"
          />
          <button
            type="submit"
            disabled={loading || input.trim() === ""}
            className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
          >
            {loading ? "Looking up…" : "Look up channel"}
          </button>
        </div>
        <p role="status" className="min-h-5 text-sm text-muted">
          {loading ? "Looking up your channel and its public videos…" : ""}
        </p>
        {status === "error" && (
          <p id={errorId} role="alert" className="break-words rounded-xl bg-risk-high-soft px-4 py-3 text-sm text-risk-high">
            {error}
          </p>
        )}
      </form>

      {lookup && (
        // Keyed by channel so switching channels starts the optional inputs from scratch.
        <div key={lookup.channel.channelId} className="flex flex-col gap-8">
          <p className="break-words">
            Found <span className="font-semibold">{lookup.channel.title}</span> with {lookup.uploads.length} public video
            {lookup.uploads.length === 1 ? "" : "s"}. Add the optional files below for a more accurate result, then analyze.
          </p>
          <DeepAuditPanel
            channelId={lookup.channel.channelId}
            candidates={candidates}
            selection={deepAudit}
            onChange={setDeepAudit}
          />
          <OwnedTranscripts
            channelId={lookup.channel.channelId}
            uploads={lookup.uploads}
            selection={deepAudit}
            sources={sources}
            onFetched={onFetchedTranscripts}
          />
          <CaptionDropzone
            uploads={lookup.uploads}
            onMetrics={onCaptions}
            onTexts={onCaptionTexts}
            onFullTexts={onFullTexts}
            fetched={fetchedTranscripts}
            onSources={setSources}
          />
          <OwnedWatchTime channelId={lookup.channel.channelId} onMetrics={onAnalytics} overriddenByCsv={studio.length > 0} />
          <StudioImport uploads={lookup.uploads} onMetrics={onStudio} onTotalHours={setStudioHours} />
          <div className="flex items-start gap-3">
            <input
              id={aiHostId}
              type="checkbox"
              checked={aiHost}
              onChange={(e) => setAiHost(e.target.checked)}
              className="mt-1 size-4 accent-primary"
            />
            <label htmlFor={aiHostId} className="flex flex-col text-sm">
              <span className="font-medium">My videos use an AI voice, avatar or AI host</span>
              <span className="text-muted">
                Lets us check the rule on AI personas giving advice on health, money, law or politics. Without it we only look for AI
                mentions in your descriptions.
              </span>
            </label>
          </div>
          <div>
            <button
              type="button"
              onClick={analyze}
              className="rounded-xl bg-primary px-6 py-3 font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Analyze
            </button>
          </div>
          {report && (
            <ReportView
              key={reportKey}
              channelTitle={report.title}
              uploads={report.uploads}
              result={report.result}
              captionTexts={captionTexts}
              channelId={lookup.channel.channelId}
              studioWatchHours={studioHours}
              deepAudit={{ channelId: lookup.channel.channelId, selected: deepAudit }}
              about={{ description: lookup.channel.description }}
              coverage={lookup.coverage}
            />
          )}
          {report && (
            <NextVideoCheck
              key={`next-video-${reportKey}`}
              scan={{
                uploads: report.uploads,
                transcripts: fullTexts,
                studio: report.studio,
                studioSource: report.studioSource,
                aiHost: report.aiHost,
              }}
            />
          )}
          {report && <SaveScan channelId={lookup.channel.channelId} report={report} deepAudit={deepAudit} />}
        </div>
      )}
    </div>
  );
}
