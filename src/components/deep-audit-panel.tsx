"use client";

import { useId, useState } from "react";
import { ProWaitlist } from "@/components/pro-waitlist";
import { RiskChip } from "@/components/risk-chip";
import { DEEP_AUDIT, defaultSelection, swapOptions, toggleSelection, type Candidate } from "@/lib/deepAudit";

/**
 * "Your deep audit": the 5 videos that get automatic transcripts and the AI analysis for free.
 * They are picked for the creator (the riskiest among the videos a reviewer is likely to open) and can be swapped.
 * The limit is enforced on the server, so this panel only explains it and edits the selection.
 */

export function DeepAuditPanel({
  channelId,
  candidates,
  selection,
  onChange,
}: {
  channelId: string;
  candidates: readonly Candidate[];
  selection: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const [notice, setNotice] = useState("");
  const headingId = useId();
  const options = swapOptions(candidates, selection);

  function toggle(videoId: string) {
    const change = toggleSelection(selection, videoId, candidates);
    setNotice(change.error ?? "");
    if (!change.error) onChange(change.selection);
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
      <h2 id={headingId} className="text-xl font-semibold tracking-tight">
        Your free deep audit
      </h2>
      <p className="text-sm text-muted">
        Every public video gets the free metadata findings. Automatic transcripts (for a channel you own) and the AI analysis run for{" "}
        <strong className="text-foreground">{DEEP_AUDIT.size} videos per channel</strong>, counted on your account for {DEEP_AUDIT.windowDays} days.
        We picked the riskiest ones a reviewer is likely to open; tick others to swap. The other videos show &ldquo;Deep audit — Pro (coming soon)&rdquo;.
      </p>
      <p role="status" className="text-sm font-medium">
        {selection.length} of {DEEP_AUDIT.size} selected
      </p>
      {notice && (
        <p role="alert" className="text-sm text-risk-high">
          {notice}
        </p>
      )}
      <ul aria-label="Videos for the deep audit" className="flex flex-col gap-1">
        {options.map((c) => {
          const checked = selection.includes(c.videoId);
          return (
            <li key={c.videoId} className="flex items-center gap-2 text-sm">
              <label className="flex min-w-0 flex-1 items-center gap-2">
                <input type="checkbox" checked={checked} onChange={() => toggle(c.videoId)} />
                <span className="min-w-0 break-words">{c.title}</span>
              </label>
              <RiskChip level={c.level} />
            </li>
          );
        })}
      </ul>
      <div>
        <button
          type="button"
          onClick={() => {
            setNotice("");
            onChange(defaultSelection(candidates));
          }}
          className="rounded-xl border border-border bg-surface px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Reset to the suggested {DEEP_AUDIT.size}
        </button>
      </div>
      <ProWaitlist channelId={channelId} />
      <p className="text-sm text-muted">
        Pro isn&rsquo;t available yet and nothing here takes payment. <a href="/pricing" className="font-medium text-link underline underline-offset-4">See pricing</a>.
      </p>
    </section>
  );
}
