"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { scoreChannel } from "@/lib/risk";
import { buildSaveScanInput } from "@/lib/scanTypes";
import type { Upload } from "@/lib/youtube";

/**
 * "Re-scan" on a channel's page: looks the channel up again, scores its public videos and saves a new scan, so the page
 * can show what changed. Captions and a Studio export live only in the browser during a check and are never stored, so
 * a quick re-scan can't reuse them: the link next to the button opens the check with the channel filled in, where they
 * can be added again (that check saves a scan too, with the same comparison).
 */

type Status = { state: "idle" | "working" | "error"; message?: string };

const GENERIC = "Something went wrong. Please try again.";

function parseLookup(x: unknown): { title: string; uploads: Upload[] } | null {
  if (!x || typeof x !== "object") return null;
  const o = x as { channel?: { title?: unknown }; uploads?: unknown };
  if (typeof o.channel?.title !== "string" || !Array.isArray(o.uploads)) return null;
  return { title: o.channel.title, uploads: o.uploads as Upload[] };
}

async function errorText(res: Response): Promise<string> {
  const body: unknown = await res.json().catch(() => null);
  const message = (body as { error?: unknown } | null)?.error;
  return typeof message === "string" && message ? message : GENERIC;
}

/** `compact` is the one-line form for a table row: it refreshes the page in place instead of opening the channel. */
export function RescanButton({ channelId, compact = false, name }: { channelId: string; compact?: boolean; name?: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>({ state: "idle" });
  const running = useRef(false);

  async function rescan() {
    if (running.current) return;
    running.current = true;
    setStatus({ state: "working" });
    try {
      const lookupRes = await fetch(`/api/channel?input=${encodeURIComponent(channelId)}`);
      if (!lookupRes.ok) {
        setStatus({ state: "error", message: await errorText(lookupRes) });
        return;
      }
      const lookup = parseLookup(await lookupRes.json().catch(() => null));
      if (!lookup || lookup.uploads.length === 0) {
        setStatus({ state: "error", message: lookup ? "This channel has no public videos to check." : GENERIC });
        return;
      }
      const result = scoreChannel({ uploads: lookup.uploads });
      const saveRes = await fetch("/api/scans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildSaveScanInput({ channelId, channelTitle: lookup.title, uploads: lookup.uploads, result })),
      });
      if (!saveRes.ok) {
        setStatus({ state: "error", message: await errorText(saveRes) });
        return;
      }
      setStatus({ state: "idle" });
      if (!compact) router.push(`/dashboard/${encodeURIComponent(channelId)}`);
      router.refresh();
    } catch {
      setStatus({ state: "error", message: "We couldn't reach Tube Check. Check your connection and try again." });
    } finally {
      running.current = false;
    }
  }

  if (compact) {
    return (
      <div className="flex flex-col items-start gap-1">
        <button
          type="button"
          onClick={() => void rescan()}
          disabled={status.state === "working"}
          aria-label={`Re-scan ${name ?? channelId}`}
          className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {status.state === "working" ? "Re-scanning…" : "Re-scan"}
        </button>
        {status.state === "error" ? (
          <p role="alert" className="max-w-56 break-words text-xs text-risk-high">
            {status.message}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void rescan()}
          disabled={status.state === "working"}
          className="rounded-xl bg-primary px-5 py-2.5 font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {status.state === "working" ? "Re-scanning…" : "Re-scan"}
        </button>
        <Link href={`/check?channel=${encodeURIComponent(channelId)}`} className="text-sm font-medium text-link underline underline-offset-4">
          Re-scan with captions or a Studio export
        </Link>
      </div>
      <p role="status" className="text-sm text-muted">
        {status.state === "working"
          ? "Looking up your latest videos and saving a new scan…"
          : "Checks your public videos again, then shows what changed since the last scan."}
      </p>
      {status.state === "error" ? (
        <p role="alert" className="break-words rounded-xl bg-risk-high-soft px-4 py-3 text-sm text-risk-high">
          {status.message}
        </p>
      ) : null}
    </div>
  );
}
