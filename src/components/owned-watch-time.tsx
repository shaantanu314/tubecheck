"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { StudioMetrics } from "@/lib/risk";

/**
 * Watch time from YouTube Analytics for a channel the signed-in user has connected and owns (POST
 * /api/youtube/watch-time, cached on the server for 24 hours). Loads by itself when the channel qualifies; hidden
 * otherwise, in which case the Studio CSV import below stays the way to add watch time.
 */

type Summary = { videos: number; totalHours: number; windowDays: number; fetchedAt: string; cached: boolean; truncated: boolean };

function isResult(x: unknown): x is Summary & { metrics: StudioMetrics[] } {
  const o = x as { metrics?: unknown; videos?: unknown; totalHours?: unknown; windowDays?: unknown; fetchedAt?: unknown } | null;
  return !!o && Array.isArray(o.metrics) && typeof o.videos === "number" && typeof o.totalHours === "number" && typeof o.windowDays === "number" && typeof o.fetchedAt === "string";
}

const formatWhen = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function OwnedWatchTime({
  channelId,
  onMetrics,
  overriddenByCsv = false,
}: {
  channelId: string;
  /** Called with each video's share of the channel's watch time (empty until loaded). */
  onMetrics: (metrics: StudioMetrics[]) => void;
  /** True when the creator also added a Studio CSV, which then takes priority. */
  overriddenByCsv?: boolean;
}) {
  const [owned, setOwned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const headingId = useId();
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(
    async (refresh: boolean) => {
      setBusy(true);
      setError("");
      try {
        const res = await fetch("/api/youtube/watch-time", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channelId, refresh }),
        });
        const body: unknown = await res.json().catch(() => null);
        if (!alive.current) return;
        if (!res.ok || !isResult(body)) {
          const message = (body as { error?: unknown } | null)?.error;
          setError(typeof message === "string" && message ? message : "Something went wrong. Please try again.");
          return;
        }
        setSummary(body);
        onMetrics(body.metrics);
      } catch {
        if (alive.current) setError("We couldn't reach the server. Check your connection and try again.");
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [channelId, onMetrics],
  );

  // Signed out, not connected, or another channel than the connected one → hidden, nothing is requested.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/youtube/connection");
        if (!res.ok) return;
        const body = (await res.json()) as { connected?: boolean; channels?: { channelId?: string }[] };
        if (cancelled || !body.connected || !(body.channels ?? []).some((c) => c.channelId === channelId)) return;
        setOwned(true);
        void load(false);
      } catch {
        // No connection info: the section simply stays hidden.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [channelId, load]);

  if (!owned) return null;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-xl font-semibold tracking-tight">
        Watch time from YouTube <span className="text-sm font-normal text-muted">(automatic)</span>
      </h2>
      <p className="text-sm text-muted">
        This channel is connected to your account, so the report uses its watch time from YouTube Analytics (last 365 days)
        instead of a Studio export.
        {overriddenByCsv && " The Studio export you added takes priority."}
      </p>
      <p role="status" className="text-sm">
        {busy && "Loading watch time from YouTube Analytics…"}
        {!busy && summary && summary.videos > 0 && (
          <>
            Watch time from YouTube Analytics (last {summary.windowDays} days): {summary.videos} video{summary.videos === 1 ? "" : "s"},{" "}
            {Math.round(summary.totalHours).toLocaleString("en-GB")} hours. Fetched {formatWhen(summary.fetchedAt)}.
            {summary.truncated && " Only the most-watched videos are included."}
          </>
        )}
        {!busy && summary && summary.videos === 0 && "YouTube Analytics has no watch time for this channel yet."}
      </p>
      {error && (
        <p role="alert" className="break-words rounded-xl bg-risk-high-soft px-4 py-3 text-sm text-risk-high">
          {error}
        </p>
      )}
      <div>
        <button
          type="button"
          onClick={() => void load(true)}
          disabled={busy}
          className="rounded-xl border border-border bg-surface px-4 py-2 font-medium hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          Refresh
        </button>
      </div>
    </section>
  );
}
