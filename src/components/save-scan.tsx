"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { buildSaveScanInput } from "@/lib/scanTypes";
import type { RiskResult } from "@/lib/risk";
import type { Upload } from "@/lib/youtube";

/**
 * Under a finished report: signed-in users get the scan saved automatically (with a "Save scan" retry if that
 * fails); signed-out visitors are invited to sign in. Caption text is never part of what is saved, only the report.
 */

type Report = { result: RiskResult; uploads: Upload[]; title: string };
type State = { status: "idle" | "saving" | "saved" | "error"; message?: string };

export function SaveScan({ channelId, report, deepAudit }: { channelId: string; report: Report; deepAudit: readonly string[] }) {
  const { data, isPending } = authClient.useSession();
  const signedIn = !!data?.user;
  const [state, setState] = useState<State>({ status: "idle" });
  const saved = useRef<Report | null>(null);
  // The latest selection, read when saving; and the saved scan's id, so a later swap can update it.
  const selection = useRef(deepAudit);
  useEffect(() => {
    selection.current = deepAudit;
  }, [deepAudit]);
  const scanId = useRef<string | null>(null);
  const savedSelection = useRef("");

  const save = useCallback(async () => {
    saved.current = report;
    scanId.current = null;
    const chosen = [...selection.current];
    savedSelection.current = chosen.join(",");
    setState({ status: "saving" });
    try {
      const res = await fetch("/api/scans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildSaveScanInput({ channelId, channelTitle: report.title, uploads: report.uploads, result: report.result, deepAudit: chosen })),
      });
      if (saved.current !== report) return; // a newer report replaced this one
      if (res.ok) {
        const created: unknown = await res.json().catch(() => null);
        const id = (created as { scanId?: unknown } | null)?.scanId;
        scanId.current = typeof id === "string" ? id : null;
        setState({ status: "saved" });
        return;
      }
      const body: unknown = await res.json().catch(() => null);
      const message = (body as { error?: unknown } | null)?.error;
      setState({ status: "error", message: typeof message === "string" ? message : "We couldn't save this scan." });
    } catch {
      if (saved.current === report) setState({ status: "error", message: "We couldn't reach Tube Check to save this scan." });
    }
  }, [channelId, report]);

  // Swapping videos after the scan was saved updates the selection stored with it (not a new scan).
  const key = deepAudit.join(",");
  useEffect(() => {
    const id = scanId.current;
    if (state.status !== "saved" || !id || key === savedSelection.current) return;
    savedSelection.current = key;
    void fetch(`/api/scans/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deepAudit: key ? key.split(",") : [] }),
    }).catch(() => undefined);
  }, [key, state.status]);

  // Auto-save once per report, as soon as we know the visitor is signed in.
  useEffect(() => {
    if (signedIn && saved.current !== report) void save();
  }, [signedIn, report, save]);

  if (isPending) return null;
  if (!signedIn) {
    return (
      <p className="rounded-xl bg-surface-muted px-4 py-3 text-sm">
        <Link href="/sign-in?next=%2Fcheck" className="font-medium text-link underline underline-offset-4">
          Sign in
        </Link>{" "}
        to save scans and see your score change over time. You will come back to the check page, so run the check again after
        signing in; this report is not kept. Checking a channel never needs an account.
      </p>
    );
  }
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-surface-muted px-4 py-3 text-sm">
      {state.status === "saving" && <span>Saving this scan…</span>}
      {state.status === "saved" && (
        <span>
          Saved.{" "}
          <Link href={`/dashboard/${encodeURIComponent(channelId)}`} className="font-medium text-link underline underline-offset-4">
            View it in your dashboard
          </Link>
        </span>
      )}
      {state.status === "error" && (
        <>
          <span role="alert" className="text-risk-high">
            {state.message}
          </span>
          <button type="button" onClick={() => void save()} className="rounded-lg border border-border bg-surface px-3 py-1.5 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            Save scan
          </button>
        </>
      )}
    </div>
  );
}
