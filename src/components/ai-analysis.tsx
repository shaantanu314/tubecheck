"use client";

import type { Analysis } from "@/lib/aiTypes";
import { AI_LABEL } from "@/lib/report";

/** UI pieces for the optional AI analysis. Presentational: ReportView owns the request and the state. */

export type AiState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "done"; analysis: Analysis };

export function AiBadge() {
  return (
    <span className="inline-flex shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent-text">
      {AI_LABEL}
    </span>
  );
}

export function AiPanel({
  state,
  videoCount,
  captionCount,
  deepAudit = false,
  onRun,
}: {
  state: AiState;
  /** How many videos would be sent (at most 30). */
  videoCount: number;
  /** How many of them have caption text the creator loaded. */
  captionCount: number;
  /** True when the free deep audit picks the videos (up to 5 per channel, for signed-in users). */
  deepAudit?: boolean;
  onRun: () => void;
}) {
  const busy = state.status === "loading";
  return (
    <section aria-labelledby="ai-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="ai-h" className="text-lg font-semibold">
          Detailed AI analysis
        </h3>
        {state.status === "done" && <AiBadge />}
      </div>

      {state.status !== "done" && (
        <>
          <p className="text-sm text-muted">
            Get a specific read of each video and a plan, written from your own titles and descriptions. The risk
            levels above stay as they are; the AI only explains them.
          </p>
          <p className="text-sm text-muted">
            <span className="font-medium text-foreground">What is sent</span> to our server and an AI provider when you
            click: your channel name and, for {deepAudit ? "the" : "your"} {videoCount} {deepAudit ? "deep-audit" : "riskiest"} video{videoCount === 1 ? "" : "s"}, the title,
            the first 600 characters of the description, length, date and the reasons found.{" "}
            {captionCount > 0
              ? `It also sends up to 1,500 characters of the caption text you added for ${captionCount} of them.`
              : "No caption text is sent, because you haven't added any."}{" "}
            We don&apos;t store it. It is processed by our AI provider, OpenRouter, and the model provider behind it.
          </p>
          {deepAudit && (
            <p className="text-sm text-muted">
              This is part of your free deep audit (5 videos per channel every 30 days) and needs you to be signed in. Videos outside it keep the
              free findings above.
            </p>
          )}
          <div>
            <button
              type="button"
              onClick={onRun}
              disabled={busy}
              className="rounded-xl bg-primary px-5 py-2.5 font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            >
              {busy ? "Analyzing…" : state.status === "error" ? "Try again" : "Get detailed AI analysis"}
            </button>
          </div>
        </>
      )}

      <p role="status" className="text-sm text-muted">
        {busy ? "Reading your videos. This can take up to a minute." : ""}
      </p>
      {state.status === "error" && (
        <p role="alert" className="break-words rounded-xl bg-risk-high-soft px-4 py-3 text-sm text-risk-high">
          {state.message}
        </p>
      )}

      {state.status === "done" && <AiSummary analysis={state.analysis} />}
    </section>
  );
}

function AiSummary({ analysis }: { analysis: Analysis }) {
  const { summary } = analysis;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-muted">{AI_LABEL}. It can be wrong, and it only saw the data listed above.</p>
      {summary.dataNote ? <p className="rounded-xl bg-surface-muted px-3 py-2">{summary.dataNote}</p> : null}
      <div>
        <h4 className="font-semibold">The biggest patterns</h4>
        <ol className="mt-1 flex list-decimal flex-col gap-2 pl-5">
          {summary.patterns.map((p, i) => (
            <li key={i} className="break-words">
              <span className="font-medium">{p.title}.</span> {p.detail}
            </li>
          ))}
        </ol>
      </div>
      <div>
        <h4 className="font-semibold">Plan, in order</h4>
        <ol className="mt-1 flex list-decimal flex-col gap-1 pl-5">
          {summary.plan.map((step, i) => (
            <li key={i} className="break-words">
              {step}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** The AI's read of one video, shown inside its card. */
export function AiVideoNote({ item }: { item: Analysis["videos"][number] }) {
  return (
    <div className="mt-2 rounded-xl border border-border bg-surface-muted p-3 text-sm">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="font-semibold">AI analysis</span>
        <AiBadge />
      </div>
      <p className="break-words">{item.assessment}</p>
      <p className="mt-2 font-medium">Changes to make</p>
      <ul className="flex list-disc flex-col gap-0.5 pl-5">
        {item.changes.map((c, i) => (
          <li key={i} className="break-words">
            {c}
          </li>
        ))}
      </ul>
    </div>
  );
}
