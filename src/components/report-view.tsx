"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { AboutCard } from "@/components/about-card";
import { AiPanel, AiVideoNote, type AiState } from "@/components/ai-analysis";
import { AppealPlanSection } from "@/components/appeal-plan";
import { YppStanding } from "@/components/ypp-standing";
import type { ActionItem } from "@/lib/actionItems";
import { BUCKET_STATUS_LABEL, bucketSummary, type BucketStatus } from "@/lib/bucketSummary";
import { analysisSchema, buildAnalyzeRequest, type Analysis } from "@/lib/aiTypes";
import { appealPlan, appealSummary, type RejectionType } from "@/lib/appealPlan";
import { DEEP_AUDIT, LOCKED_LABEL } from "@/lib/deepAudit";
import { evidenceLines } from "@/lib/evidence";
import {
  buildReportMarkdown,
  coverageText,
  DISCLAIMER,
  estimateText,
  filterRows,
  fixFirstText,
  INPUT_LABEL,
  LEVEL_LABEL,
  levelRangesText,
  reportFileName,
  reportRows,
  reviewerRows,
  STATUS_LABEL,
  videoUrl,
  type FormatFilter,
  type ReportRow,
  type RiskFilter,
} from "@/lib/report";
import { POLICY_BUCKETS } from "@/lib/policy";
import { SHORTS_REACH_NAME, shortsReach, shortsReachText } from "@/lib/shortsReach";
import type { Level, RiskResult, SignalBreakdown } from "@/lib/risk";
import type { Upload, UploadCoverage } from "@/lib/youtube";

/**
 * The report for one scored channel. Everything here is computed in the browser from `result`;
 * the Markdown export is built client-side and downloaded without any request.
 */

const LEVEL_CLASS: Record<Level, string> = {
  low: "bg-risk-low-soft text-risk-low",
  medium: "bg-risk-medium-soft text-risk-medium",
  high: "bg-risk-high-soft text-risk-high",
};

function ScoreBadge({ level, score }: { level: Level; score: number }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${LEVEL_CLASS[level]}`}>
      {LEVEL_LABEL[level]} <span aria-hidden="true">·</span> <span>{score}</span>
      <span className="sr-only"> out of 100</span>
    </span>
  );
}

function Thumb({ url }: { url: string }) {
  // Fixed box so a slow or missing image never shifts the layout.
  return (
    <div className="h-[54px] w-24 shrink-0 overflow-hidden rounded-lg bg-surface-muted">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" width={96} height={54} loading="lazy" className="h-full w-full object-cover" />
      ) : null}
    </div>
  );
}

/** A video's thumbnail next to the 3 thumbnails that look most like it, each with how alike it is. */
function ThumbnailMatches({ upload, closest }: { upload: Upload; closest: { videoId: string; title: string; thumbnailUrl: string; alike: number }[] }) {
  // Saved scans carry the URLs they were stored with; only show https images.
  const safe = (url: string) => (url.startsWith("https://") ? url : "");
  return (
    <ul aria-label="Thumbnails that look alike" className="mt-2 flex flex-wrap gap-3">
      <li className="flex flex-col gap-1 text-xs">
        <Thumb url={safe(upload.thumbnailUrl)} />
        <span className="font-medium">This video</span>
      </li>
      {closest.map((c) => (
        <li key={c.videoId} className="flex w-24 flex-col gap-1 text-xs">
          <Thumb url={safe(c.thumbnailUrl)} />
          <span className="break-words text-muted">
            {Math.round(c.alike * 100)}% alike<span className="sr-only">: {c.title}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function VideoTitle({ upload }: { upload: Upload }) {
  return (
    <a
      href={videoUrl(upload.videoId)}
      target="_blank"
      rel="noopener noreferrer"
      className="min-w-0 break-words font-medium text-link underline underline-offset-4"
    >
      {upload.title}
      <span className="sr-only"> (opens YouTube in a new tab)</span>
    </a>
  );
}

const BUCKET_ICON: Record<BucketStatus, string> = { risk: "▲", ok: "✓", "not-checked": "?" };

/** One row per YouTube policy bucket: status, the bucket's own score, the videos driving it and what to check by hand. */
function RulesSection({ result, rows }: { result: RiskResult; rows: readonly ReportRow[] }) {
  const buckets = useMemo(() => bucketSummary(result, POLICY_BUCKETS), [result]);
  const reach = useMemo(() => shortsReach(result, rows.map((r) => r.upload)), [result, rows]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.upload.videoId, r.upload])), [rows]);
  return (
    <section aria-labelledby="rules-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
      <h3 id="rules-h" className="text-lg font-semibold">
        Against YouTube&apos;s rules
      </h3>
      <p className="text-sm text-muted">YouTube&apos;s own four categories: what we found, what we could not check, and what to look at yourself.</p>
      <ul className="flex flex-col gap-3">
        {buckets.map((b) => (
          <li key={b.id} className="flex flex-col gap-2 rounded-xl border border-border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{b.name}</span>
              <span className={b.status === "risk" ? "font-semibold text-risk-high" : "text-muted"}>
                <span aria-hidden="true">{BUCKET_ICON[b.status]} </span>
                {BUCKET_STATUS_LABEL[b.status]}
                <span className="text-muted"> · score {b.score === null ? "—" : `${b.score}/100`}</span>
              </span>
            </div>
            {b.drivingVideoIds.length > 0 && (
              <p className="break-words">
                Driving it:{" "}
                {b.drivingVideoIds.map((id, i) => {
                  const u = byId.get(id);
                  return u ? (
                    <span key={id}>
                      {i > 0 && ", "}
                      <a href={videoUrl(id)} target="_blank" rel="noopener noreferrer" className="text-link underline underline-offset-4">
                        {u.title}
                        <span className="sr-only"> (opens YouTube in a new tab)</span>
                      </a>
                    </span>
                  ) : null;
                })}
              </p>
            )}
            {b.status === "not-checked" && b.unlockedBy && <p className="text-muted">To check it: {b.unlockedBy}</p>}
            <div>
              <p className="font-medium">{b.status === "not-checked" ? "Check this yourself" : "Still check yourself"}</p>
              <ul className="list-disc pl-5 text-muted">
                {b.checkYourself.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
            <Link href={b.href} className="text-link underline underline-offset-4">
              What YouTube says about this
            </Link>
          </li>
        ))}
        {reach && (
          <li className="flex flex-col gap-2 rounded-xl border border-border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{SHORTS_REACH_NAME}</span>
              <span className={reach.status === "risk" ? "font-semibold text-risk-high" : "text-muted"}>
                <span aria-hidden="true">{BUCKET_ICON[reach.status]} </span>
                {BUCKET_STATUS_LABEL[reach.status]}
              </span>
            </div>
            <p className="text-muted">About reach, not payment. {shortsReachText(reach)}</p>
            {reach.drivingVideoIds.length > 0 && (
              <p className="break-words">
                Driving it:{" "}
                {reach.drivingVideoIds.map((id, i) => {
                  const u = byId.get(id);
                  return u ? (
                    <span key={id}>
                      {i > 0 && ", "}
                      <a href={videoUrl(id)} target="_blank" rel="noopener noreferrer" className="text-link underline underline-offset-4">
                        {u.title}
                        <span className="sr-only"> (opens YouTube in a new tab)</span>
                      </a>
                    </span>
                  ) : null;
                })}
              </p>
            )}
            <div>
              <p className="font-medium">Check this yourself</p>
              <ul className="list-disc pl-5 text-muted">
                {reach.checkYourself.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
            <Link href={reach.href} className="text-link underline underline-offset-4">
              What we know about Shorts reach
            </Link>
          </li>
        )}
      </ul>
    </section>
  );
}

const STATUS_ICON: Record<SignalBreakdown["status"], string> = { fired: "▲", clear: "✓", "no-data": "–" };

/** The score split into the signals that make it up. Status is shown as an icon and a word, not only colour. */
function BreakdownTable({ breakdown, score }: { breakdown: SignalBreakdown[]; score: number }) {
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full text-left text-xs">
        <caption className="pb-1 text-left text-sm font-semibold">Why this score ({score} out of 100)</caption>
        <thead className="text-muted">
          <tr>
            <th scope="col" className="py-1 pr-2 font-medium">Signal</th>
            <th scope="col" className="py-1 pr-2 font-medium">Result</th>
            <th scope="col" className="py-1 text-right font-medium">Points</th>
          </tr>
        </thead>
        <tbody>
          {breakdown.map((b) => (
            <tr key={b.signal} className="border-t border-border align-top">
              <th scope="row" className="py-1.5 pr-2 font-medium">{b.label}</th>
              <td className="py-1.5 pr-2">
                <span className={b.status === "fired" ? "font-semibold text-risk-high" : "text-muted"}>
                  <span aria-hidden="true">{STATUS_ICON[b.status]}</span> {STATUS_LABEL[b.status]}
                </span>
                {b.status === "no-data" && b.unlockedBy ? <span className="block text-muted">{b.unlockedBy}</span> : null}
                {b.status !== "no-data" && b.maxPoints > 0 ? (
                  <span aria-hidden="true" className="mt-1 block h-1.5 w-full max-w-40 overflow-hidden rounded-full bg-surface-muted">
                    <span
                      className={`block h-full rounded-full ${b.status === "fired" ? "bg-risk-high" : "bg-risk-low"}`}
                      style={{ width: `${Math.round((b.points / b.maxPoints) * 100)}%` }}
                    />
                  </span>
                ) : null}
              </td>
              <td className="py-1.5 text-right tabular-nums">
                {b.status === "no-data" ? "n/a" : `${b.points} / ${b.maxPoints}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FilterGroup<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-full border px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            value === o.value
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-surface text-foreground"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function VideoCard({ row, ai, locked = false }: { row: ReportRow; ai?: Analysis["videos"][number]; locked?: boolean }) {
  const { upload, risk } = row;
  return (
    <li className="rounded-2xl border border-border bg-surface p-3">
      <div className="flex items-start gap-3">
        <Thumb url={upload.thumbnailUrl} />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <VideoTitle upload={upload} />
          <div className="flex flex-wrap items-center gap-2">
            <ScoreBadge level={risk.level} score={risk.score} />
            {upload.isShort && <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs text-muted">Short</span>}
            {upload.older && <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs text-muted">Older video</span>}
            {risk.inReviewerSet && (
              <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent-text">Reviewer set</span>
            )}
          </div>
        </div>
      </div>
      {ai ? <AiVideoNote item={ai} /> : null}
      {locked ? (
        <p className="mt-2 rounded-xl bg-surface-muted px-3 py-2 text-sm text-muted">
          <span aria-hidden="true">🔒 </span>
          {LOCKED_LABEL}
        </p>
      ) : null}
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer rounded-lg py-1 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          {risk.reasons.length === 0
            ? "No issues found"
            : `${risk.reasons.length} reason${risk.reasons.length === 1 ? "" : "s"} and fixes`}
        </summary>
        <BreakdownTable breakdown={risk.breakdown} score={risk.score} />
        {fixFirstText(risk) ? <p className="mt-2 font-medium">{fixFirstText(risk)}</p> : null}
        {risk.reasons.length === 0 ? (
          <p className="mt-1 text-muted">Nothing in the data we checked stands out for this video.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-3">
            {risk.reasons.map((r) => (
              <li key={r.signal} className="break-words">
                <p>{r.message}</p>
                <p className="text-muted">
                  <span className="font-medium text-foreground">Fix:</span> {r.fix}
                </p>
                {r.evidence.signal === "thumbnailTemplate" ? <ThumbnailMatches upload={upload} closest={r.evidence.closest} /> : null}
                <details className="mt-1 text-xs">
                  <summary className="cursor-pointer rounded-lg py-1 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                    See evidence
                  </summary>
                  <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-5 text-muted">
                    {evidenceLines(r.evidence).map((line, i) => (
                      <li key={i} className="break-words">
                        {line}
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
        )}
      </details>
    </li>
  );
}

export function ReportView({
  channelTitle,
  uploads,
  result,
  actionItems,
  captionTexts,
  channelId,
  studioWatchHours,
  deepAudit,
  focus,
  about,
  coverage,
  hideAi = false,
}: {
  channelTitle: string;
  uploads: readonly Upload[];
  result: RiskResult;
  /** Saved action items (dashboard): the open ones are included in the Markdown export. */
  actionItems?: readonly ActionItem[];
  /** videoId → caption text loaded in this browser. Sent only when the creator clicks the AI button. */
  captionTexts?: Readonly<Record<string, string>>;
  /** Used to fill in the channel URL in the appeal video plan. */
  channelId?: string;
  /** Total watch hours of the Studio export, when one was added: prefills "Where you stand". */
  studioWatchHours?: number | null;
  /**
   * The free deep audit of this channel: the AI analysis covers only these videos (the server enforces 5 per channel
   * every 30 days), and every other video shows a locked row. Without it the report shows no lock rows.
   */
  deepAudit?: { channelId: string; selected: readonly string[] };
  /** Narrows "All videos" to the videos behind one dashboard metric. */
  focus?: { label: string; videoIds: readonly string[]; clearHref: string };
  /**
   * The channel's About text from the lookup. Pass `{}` when the lookup has none (a channel cached before About was
   * stored): the card then asks for a re-scan. Leave it out (saved reports) and no About card is shown.
   */
  about?: { description?: string };
  /** What the lookup covered; when it didn't cover every video, the report says so above the reviewer set. */
  coverage?: UploadCoverage;
  /** Leaves out the AI analysis panel (the /example report makes no network calls at all). */
  hideAi?: boolean;
}) {
  const [riskFilter, setRiskFilter] = useState<RiskFilter>("all");
  const [format, setFormat] = useState<FormatFilter>("all");

  const rows = useMemo(() => reportRows(uploads, result), [uploads, result]);
  const reviewer = useMemo(() => reviewerRows(rows), [rows]);
  const focusIds = useMemo(() => (focus ? new Set(focus.videoIds) : null), [focus]);
  const visible = useMemo(
    () => filterRows(rows, riskFilter, format).filter((r) => !focusIds || focusIds.has(r.upload.videoId)),
    [rows, riskFilter, format, focusIds],
  );
  const { summary } = result;

  const [rejectionType, setRejectionType] = useState<RejectionType>("reused");
  const [alreadyAppealed, setAlreadyAppealed] = useState(false);
  const appeal = useMemo(
    () => appealPlan(appealSummary({ channelTitle, channelId, uploads, result }), rejectionType, { alreadyAppealed }),
    [channelTitle, channelId, uploads, result, rejectionType, alreadyAppealed],
  );

  const [ai, setAi] = useState<AiState>({ status: "idle" });
  const aiRequest = useRef(0);
  const aiVideos = useMemo(
    () => (ai.status === "done" ? new Map(ai.analysis.videos.map((v) => [v.videoId, v])) : null),
    [ai],
  );
  const selected = useMemo(() => new Set(deepAudit?.selected ?? []), [deepAudit]);
  // With a deep audit only its videos are sent (in the order of the selection's risk); otherwise the 30 riskiest.
  const aiRows = useMemo(() => (deepAudit ? rows.filter((r) => selected.has(r.upload.videoId)).slice(0, DEEP_AUDIT.size) : rows.slice(0, 30)), [rows, deepAudit, selected]);
  const sendCount = aiRows.length;
  const captionCount = aiRows.filter((r) => captionTexts?.[r.upload.videoId]).length;

  async function runAi() {
    if (ai.status === "loading") return;
    const mine = ++aiRequest.current;
    setAi({ status: "loading" });
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildAnalyzeRequest({ channelId: deepAudit?.channelId, channelTitle, rows: aiRows, captionTexts })),
      });
      const body: unknown = await res.json().catch(() => null);
      if (mine !== aiRequest.current) return;
      const analysis = (body as { analysis?: unknown } | null)?.analysis;
      const parsed = res.ok ? analysisSchema.safeParse(analysis) : null;
      if (parsed?.success) {
        setAi({ status: "done", analysis: parsed.data });
        return;
      }
      const message = (body as { error?: unknown } | null)?.error;
      setAi({
        status: "error",
        message:
          typeof message === "string" && message
            ? message
            : "The AI analysis didn't work this time. Your report is unchanged; try again in a moment.",
      });
    } catch {
      if (mine !== aiRequest.current) return;
      setAi({
        status: "error",
        message: "We couldn't reach the AI analysis. Your report is unchanged; check your connection and try again.",
      });
    }
  }

  function exportMarkdown() {
    const md = buildReportMarkdown({
      channelTitle,
      uploads,
      result,
      generatedOn: new Date().toISOString().slice(0, 10),
      actionItems,
      ai: ai.status === "done" ? ai.analysis : null,
      appeal,
    });
    const url = URL.createObjectURL(new Blob([md], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = reportFileName(channelTitle);
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Safari (including iOS) starts the download asynchronously, so revoking right away can make it fail.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section aria-labelledby="report-h" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="report-h" className="min-w-0 break-words text-2xl font-semibold tracking-tight">
          Report for {channelTitle}
        </h2>
        <button
          type="button"
          onClick={exportMarkdown}
          className="rounded-xl border border-border bg-surface px-4 py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Export report
        </button>
      </div>

      <p className="rounded-xl bg-surface-muted px-4 py-3 text-sm text-muted">{DISCLAIMER}</p>

      <div aria-labelledby="summary-h" role="region" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
        <h3 id="summary-h" className="text-lg font-semibold">
          Summary
        </h3>
        <div className="flex flex-wrap items-center gap-3">
          <ScoreBadge level={summary.overallLevel} score={summary.overallScore} />
          <span className="text-sm text-muted">
            Inputs used: {summary.inputsUsed.map((i) => INPUT_LABEL[i]).join(", ")}
          </span>
        </div>
        <p className="text-sm text-muted">{summary.inputsNote}</p>
        <div>
          <h4 className="text-sm font-semibold">How the score is made</h4>
          <p className="mt-1 text-sm text-muted">{summary.scoreExplanation}</p>
          <p className="mt-1 text-sm">Levels: {levelRangesText(summary.levels)}.</p>
          <ul className="mt-2 flex flex-col gap-1 text-sm" aria-label="Signals across the channel">
            {summary.signalBreakdown.map((sig) => (
              <li key={sig.signal} className="flex flex-wrap justify-between gap-x-3">
                <span className="font-medium">{sig.label}</span>
                <span className="text-muted">
                  weight {sig.weight} · flagged on {sig.videosFired} of {sig.videosChecked} checked
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4 className="text-sm font-semibold">What we noticed</h4>
          {summary.findings.length === 0 ? (
            <p className="text-sm text-muted">No widespread issues found.</p>
          ) : (
            <ol className="mt-1 flex list-decimal flex-col gap-2 pl-5 text-sm">
              {summary.findings.map((f) => (
                <li key={f.signal} className="break-words">
                  <p>
                    {f.headline}
                    {f.formatNote ? <span className="text-muted"> {f.formatNote}</span> : null}
                  </p>
                  {f.examples.length > 0 && (
                    <p className="text-muted">
                      Look at:{" "}
                      {f.examples.map((id, i) => {
                        const u = uploads.find((x) => x.videoId === id);
                        return u ? (
                          <span key={id}>
                            {i > 0 ? ", " : ""}
                            <VideoTitle upload={u} />
                          </span>
                        ) : null;
                      })}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>

      <YppStanding studioWatchHours={studioWatchHours} />

      {hideAi ? null : <AiPanel state={ai} videoCount={sendCount} captionCount={captionCount} deepAudit={!!deepAudit} onRun={() => void runAi()} />}

      <RulesSection result={result} rows={rows} />

      <section aria-labelledby="plan-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
        <h3 id="plan-h" className="text-lg font-semibold">
          What to do, in order
        </h3>
        {summary.plan.length === 0 ? (
          <p className="text-sm text-muted">Nothing to fix: no signal added to any score.</p>
        ) : (
          <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm">
            {summary.plan.map((step) => (
              <li key={step.signal} className="break-words">
                <p className="font-medium">
                  {step.headline} ({step.videosAffected} video{step.videosAffected === 1 ? "" : "s"})
                </p>
                <p className="text-muted">{step.action}</p>
                {step.startWith.length > 0 && (
                  <p>
                    <span className="font-medium">Start with: </span>
                    {step.startWith.map((id, i) => {
                      const u = uploads.find((x) => x.videoId === id);
                      return u ? (
                        <span key={id}>
                          {i > 0 ? ", " : ""}
                          <VideoTitle upload={u} />
                        </span>
                      ) : null;
                    })}
                  </p>
                )}
                <p className="text-muted">Overall score after this step: {estimateText(summary.overallScore, step)}</p>
              </li>
            ))}
          </ol>
        )}
      </section>

      <AppealPlanSection
        plan={appeal}
        rejectionType={rejectionType}
        onRejectionType={setRejectionType}
        alreadyAppealed={alreadyAppealed}
        onAlreadyAppealed={setAlreadyAppealed}
      />

      <section aria-labelledby="avoid-h" className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4">
        <h3 id="avoid-h" className="text-lg font-semibold">
          Keep avoiding
        </h3>
        {summary.avoid.length === 0 ? (
          <p className="text-sm text-muted">Nothing flagged. Keep titles, descriptions and lengths varied.</p>
        ) : (
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {summary.avoid.map((a) => (
              <li key={a.signal} className="break-words">
                {a.text}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold">Reviewer is likely to look at these first</h3>
        {coverageText(coverage) ? <p className="text-sm text-muted">{coverageText(coverage)}</p> : null}
        {reviewer.length === 0 ? (
          <p className="text-sm text-muted">No videos picked.</p>
        ) : (
          <ul className="flex flex-col gap-3" aria-label="Reviewer set">
            {reviewer.map((r) => (
              <li key={r.upload.videoId} className="flex items-start gap-3 rounded-2xl border border-border bg-surface p-3">
                <Thumb url={r.upload.thumbnailUrl} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <VideoTitle upload={r.upload} />
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <ScoreBadge level={r.risk.level} score={r.risk.score} />
                    <span>{r.risk.reviewerReasons.join(", ")}</span>
                    {r.upload.older ? <span className="rounded-full bg-surface-muted px-2 py-0.5">Older video</span> : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {about ? <AboutCard description={about.description} uploads={uploads} /> : null}

      <div id="videos" className="flex scroll-mt-4 flex-col gap-3">
        <h3 className="text-lg font-semibold">All videos, riskiest first</h3>
        {focus ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-accent-soft px-4 py-2 text-sm text-accent-text">
            <span>Only the videos behind “{focus.label}”.</span>
            <Link href={focus.clearHref} className="font-medium underline underline-offset-4">
              Show all videos
            </Link>
          </p>
        ) : null}
        <div className="flex flex-col gap-2">
          <FilterGroup<RiskFilter>
            label="Filter by risk"
            value={riskFilter}
            onChange={setRiskFilter}
            options={[
              { value: "all", label: "All" },
              { value: "high", label: "High" },
              { value: "reviewer", label: "Reviewer set" },
            ]}
          />
          <FilterGroup<FormatFilter>
            label="Filter by format"
            value={format}
            onChange={setFormat}
            options={[
              { value: "all", label: "Long-form and Shorts" },
              { value: "long", label: "Long-form" },
              { value: "shorts", label: "Shorts" },
            ]}
          />
        </div>
        <p role="status" className="text-sm text-muted">
          Showing {visible.length} of {rows.length} video{rows.length === 1 ? "" : "s"}.
        </p>
        {visible.length === 0 ? (
          <p className="text-sm text-muted">No videos match these filters.</p>
        ) : (
          <ul className="flex flex-col gap-3" aria-label="Ranked videos">
            {visible.map((r) => (
              <VideoCard key={r.upload.videoId} row={r} ai={aiVideos?.get(r.upload.videoId)} locked={!!deepAudit && !selected.has(r.upload.videoId)} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
