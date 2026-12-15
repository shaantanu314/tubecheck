/**
 * Report helpers for Tube Check: joins risk results to uploads, filters them and builds the Markdown export.
 * Pure TypeScript with no Node, DB or network imports, so it runs in the browser and nothing leaves the device.
 */
import { impactText, type ActionItem } from "./actionItems";
import { appealPlan, appealPlanMarkdown, appealSummary, type AppealPlan } from "./appealPlan";
import { BUCKET_STATUS_LABEL, bucketSummary } from "./bucketSummary";
import { POLICY_BUCKETS } from "./policy";
import { SHORTS_REACH_NAME, shortsReach, shortsReachText } from "./shortsReach";
import { RISK_CONFIG } from "./risk";
import { evidenceLines } from "./evidence";
import type { Analysis } from "./aiTypes";
import type { Level, PlanStep, RiskResult, SignalBreakdown, VideoRisk } from "./risk";
import type { Upload, UploadCoverage } from "./youtube";

export const DISCLAIMER =
  "Estimate based on YouTube's published policies. Not affiliated with YouTube; not a monetization decision.";

/** Shown wherever AI-written text appears (screen and export). */
export const AI_LABEL = "AI-written, check before acting";

export type ReportRow = { upload: Upload; risk: VideoRisk };

export type RiskFilter = "all" | "high" | "reviewer";
export type FormatFilter = "all" | "long" | "shorts";

export const LEVEL_LABEL: Record<Level, string> = { low: "Low", medium: "Medium", high: "High" };

export const INPUT_LABEL = {
  uploads: "public upload data",
  captions: "caption files",
  studio: "Studio export",
  analytics: "watch time from YouTube Analytics (last 365 days)",
} as const;

export const STATUS_LABEL: Record<SignalBreakdown["status"], string> = {
  fired: "Fired",
  clear: "Clear",
  "no-data": "No data",
};

/** "Low 0–29, Medium 30–54, High 55–100". */
export function levelRangesText(levels: RiskResult["summary"]["levels"]): string {
  return levels.map((l) => `${LEVEL_LABEL[l.level]} ${l.from}–${l.to}`).join(", ");
}

/** "about 41 → 22 (Low)". */
export function estimateText(before: number, step: Pick<PlanStep, "scoreAfter" | "levelAfter">): string {
  return `about ${before} → ${step.scoreAfter} (${LEVEL_LABEL[step.levelAfter]})`;
}

/** "Fix Title template and Repeated script first: could drop from High 61 to about Low 24." Empty when nothing fired. */
export function fixFirstText(risk: VideoRisk): string {
  const { fixFirst, scoreAfter, levelAfter } = risk.plan;
  if (fixFirst.length === 0) return "";
  const labels = fixFirst.map((id) => risk.breakdown.find((b) => b.signal === id)?.label ?? id);
  const list = labels.length > 1 ? `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}` : labels[0];
  return `Fix ${list} first: could drop from ${LEVEL_LABEL[risk.level]} ${risk.score} to about ${LEVEL_LABEL[levelAfter]} ${scoreAfter}.`;
}

/**
 * What the lookup covered, when it did not cover every video: "Scanned the newest 200 of 1,234 videos, plus your 5
 * most viewed of all time." Empty when every public video was scanned or the lookup predates coverage.
 */
export function coverageText(coverage: UploadCoverage | undefined, topViewed: number = RISK_CONFIG.reviewerPicks): string {
  if (!coverage || coverage.total <= coverage.newest) return "";
  const n = (x: number) => x.toLocaleString("en-US");
  const base = `Scanned the newest ${n(coverage.newest)} of ${n(coverage.total)} videos`;
  // The most viewed are picked from the IDs listed, which is fewer than the total on very large channels.
  const scope = coverage.listed < coverage.total ? ` of the newest ${n(coverage.listed)}` : "";
  if (coverage.extra === 0) return `${base}. Your ${topViewed} most viewed${scope} are already among them.`;
  if (coverage.extra >= topViewed) return `${base}, plus your ${topViewed} most viewed${scope || " of all time"}.`;
  return `${base}, plus ${coverage.extra} older ${coverage.extra === 1 ? "video" : "videos"} from your ${topViewed} most viewed${scope || " of all time"}.`;
}

export function videoUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

/** Joins each scored video to its upload, keeping the (riskiest-first) order of `result.videos`. */
export function reportRows(uploads: readonly Upload[], result: RiskResult): ReportRow[] {
  const byId = new Map(uploads.map((u) => [u.videoId, u]));
  const rows: ReportRow[] = [];
  for (const risk of result.videos) {
    const upload = byId.get(risk.videoId);
    if (upload) rows.push({ upload, risk });
  }
  return rows;
}

export function filterRows(rows: readonly ReportRow[], risk: RiskFilter, format: FormatFilter): ReportRow[] {
  return rows.filter(({ upload, risk: r }) => {
    if (risk === "high" && r.level !== "high") return false;
    if (risk === "reviewer" && !r.inReviewerSet) return false;
    if (format === "shorts" && !upload.isShort) return false;
    if (format === "long" && upload.isShort) return false;
    return true;
  });
}

export function reviewerRows(rows: readonly ReportRow[]): ReportRow[] {
  return rows.filter((r) => r.risk.inReviewerSet);
}

/** Escapes characters that would break Markdown links or formatting inside a title. */
function escapeMd(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/([\\`*_{}[\]()#+!|<>~-])/g, "\\$1");
}

/**
 * Escapes what could change the meaning of a sentence that quotes the creator's own text (titles, description
 * lines): emphasis, links, code, tables and HTML. Plain punctuation such as hyphens is left readable.
 */
function escapeInline(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/([\\`*_[\]<>|~])/g, "\\$1");
}

function videoLine(row: ReportRow): string {
  return `[${escapeMd(row.upload.title)}](${videoUrl(row.upload.videoId)})`;
}

export function buildReportMarkdown(args: {
  channelTitle: string;
  uploads: readonly Upload[];
  result: RiskResult;
  /** Shown under the title; pass for deterministic output in tests. */
  generatedOn?: string;
  /** The channel's saved action items (dashboard only); the open ones are added to the export. */
  actionItems?: readonly ActionItem[];
  /** The optional AI analysis; when present it is added to the export, clearly labelled. */
  ai?: Analysis | null;
  /** The appeal video plan to export. When omitted, the "reused content" plan is built from the scan. */
  appeal?: AppealPlan | null;
  /** Used for the channel URL in the appeal plan. */
  channelId?: string | null;
}): string {
  const { channelTitle, uploads, result } = args;
  const aiByVideo = new Map((args.ai?.videos ?? []).map((v) => [v.videoId, v]));
  const { summary } = result;
  const rows = reportRows(uploads, result);
  const reviewer = reviewerRows(rows);
  const lines: string[] = [];

  lines.push(`# Tube Check report: ${escapeMd(channelTitle)}`, "");
  if (args.generatedOn) lines.push(`Generated on ${args.generatedOn}.`, "");
  lines.push(`> ${DISCLAIMER}`, "");

  lines.push("## Summary", "");
  lines.push(`- **Overall level:** ${LEVEL_LABEL[summary.overallLevel]} (${summary.overallScore}/100)`);
  lines.push(`- **Inputs used:** ${summary.inputsUsed.map((i) => INPUT_LABEL[i]).join(", ")}`);
  lines.push(`- **Videos checked:** ${rows.length}`);
  lines.push("", summary.inputsNote, "");
  lines.push("### How the score is made", "");
  lines.push(summary.scoreExplanation, "", `Levels: ${levelRangesText(summary.levels)}.`, "");
  lines.push("| Signal | Weight | Videos flagged |", "| --- | --- | --- |");
  for (const sig of summary.signalBreakdown) {
    lines.push(`| ${sig.label} | ${sig.weight} | ${sig.videosFired} of ${sig.videosChecked} checked |`);
  }
  lines.push("");
  const byId = new Map(uploads.map((u) => [u.videoId, u]));
  const links = (ids: readonly string[]) =>
    ids
      .map((id) => byId.get(id))
      .filter((u): u is Upload => !!u)
      .map((u) => `[${escapeMd(u.title)}](${videoUrl(u.videoId)})`)
      .join(", ");
  lines.push("### What we noticed", "");
  if (summary.findings.length === 0) lines.push("No widespread issues found.");
  summary.findings.forEach((f, i) => {
    lines.push(`${i + 1}. ${escapeInline(f.headline)}${f.formatNote ? ` ${escapeInline(f.formatNote)}` : ""}`);
    const look = links(f.examples);
    if (look) lines.push(`   - Examples: ${look}`);
  });
  lines.push("");

  lines.push("## What to do, in order", "");
  if (summary.plan.length === 0) lines.push("Nothing to fix: no signal added to any score.");
  summary.plan.forEach((step, i) => {
    const start = links(step.startWith);
    lines.push(
      `${i + 1}. **${step.headline}** (${step.videosAffected} video${step.videosAffected === 1 ? "" : "s"}). ${step.action}`,
    );
    if (start) lines.push(`   - Start with: ${start}`);
    lines.push(`   - Overall score after this step: ${estimateText(summary.overallScore, step)}`);
  });
  lines.push("");

  lines.push("## Against YouTube's rules", "");
  lines.push("Each row is one of YouTube's four policy buckets (details on the /policy page of Tube Check).", "");
  for (const b of bucketSummary(result, POLICY_BUCKETS)) {
    lines.push(`### ${b.name}: ${BUCKET_STATUS_LABEL[b.status]}`, "");
    lines.push(`- **Bucket score:** ${b.score === null ? "—" : `${b.score}/100`}`);
    const driving = links(b.drivingVideoIds);
    if (driving) lines.push(`- **Videos driving it:** ${driving}`);
    if (b.status === "not-checked" && b.unlockedBy) lines.push(`- **To check it:** ${escapeInline(b.unlockedBy)}`);
    lines.push(`- **${b.status === "not-checked" ? "Check this yourself" : "Still check yourself"}:**`);
    for (const c of b.checkYourself) lines.push(`  - ${escapeInline(c)}`);
    lines.push(`- More: ${b.href}`, "");
  }
  const reach = shortsReach(result, uploads);
  if (reach) {
    lines.push(`### ${SHORTS_REACH_NAME}: ${BUCKET_STATUS_LABEL[reach.status]}`, "");
    lines.push(`- About reach, not payment. ${shortsReachText(reach)}`);
    const driving = links(reach.drivingVideoIds);
    if (driving) lines.push(`- **Shorts driving it:** ${driving}`);
    lines.push("- **Check this yourself:**");
    for (const c of reach.checkYourself) lines.push(`  - ${c}`);
    lines.push(`- More: ${reach.href}`, "");
  }

  if (args.ai) {
    const { summary: s } = args.ai;
    lines.push(`## Detailed AI analysis (${AI_LABEL})`, "");
    if (s.dataNote) lines.push(escapeInline(s.dataNote), "");
    lines.push("### The biggest patterns", "");
    s.patterns.forEach((p, i) => lines.push(`${i + 1}. **${escapeInline(p.title)}.** ${escapeInline(p.detail)}`));
    lines.push("", "### AI plan, in order", "");
    s.plan.forEach((step, i) => lines.push(`${i + 1}. ${escapeInline(step)}`));
    lines.push("");
  }

  lines.push("## Keep avoiding", "");
  if (summary.avoid.length === 0) lines.push("Nothing flagged. Keep titles, descriptions and lengths varied.");
  for (const a of summary.avoid) lines.push(`- ${a.text}`);
  lines.push("");

  const open = (args.actionItems ?? []).filter((i) => i.status === "todo").sort((a, b) => b.impact - a.impact);
  if (args.actionItems) {
    lines.push("## Open action items", "");
    if (open.length === 0) lines.push("Nothing left to do.");
    for (const item of open) {
      lines.push(`- [ ] **${escapeMd(item.title)}** (${impactText(item.impact)}). ${escapeMd(item.detail)}`);
      const vids = item.videoIds
        .map((id) => byId.get(id))
        .filter((u): u is Upload => !!u)
        .map((u) => `[${escapeMd(u.title)}](${videoUrl(u.videoId)})`)
        .join(", ");
      if (vids) lines.push(`  - Videos: ${vids}`);
      if (item.note) lines.push(`  - Note: ${escapeMd(item.note)}`);
    }
    lines.push("");
  }

  lines.push("## Reviewer is likely to look at these first", "");
  if (reviewer.length === 0) lines.push("No videos picked.");
  for (const r of reviewer) {
    const why = r.risk.reviewerReasons.length ? ` (${r.risk.reviewerReasons.join(", ")})` : "";
    lines.push(`- ${videoLine(r)}: ${LEVEL_LABEL[r.risk.level]}, score ${r.risk.score}${why}`);
  }
  lines.push("");

  const appeal =
    args.appeal ?? appealPlan(appealSummary({ channelTitle, channelId: args.channelId, uploads, result }), "reused");
  lines.push(...appealPlanMarkdown(appeal));

  lines.push("## All videos, riskiest first", "");
  rows.forEach((r, i) => {
    lines.push(`### ${i + 1}. ${videoLine(r)}`, "");
    lines.push(`Score ${r.risk.score}/100 (${LEVEL_LABEL[r.risk.level]})${r.upload.isShort ? ", Short" : ""}`, "");
    lines.push("Why this score:", "");
    for (const b of r.risk.breakdown) {
      const detail =
        b.status === "no-data" ? `no data${b.unlockedBy ? ` (${b.unlockedBy})` : ""}` : `${b.points} of ${b.maxPoints} points, ${b.status}`;
      lines.push(`- ${b.label}: ${detail}`);
    }
    lines.push("");
    const fix = fixFirstText(r.risk);
    if (fix) lines.push(fix, "");
    if (r.risk.reasons.length === 0) lines.push("No issues found for this video.", "");
    for (const reason of r.risk.reasons) {
      lines.push(`- ${escapeInline(reason.message)}`, `  - Fix: ${escapeInline(reason.fix)}`);
      const evidence = evidenceLines(reason.evidence);
      if (evidence.length > 0) {
        lines.push("  - Evidence:");
        for (const e of evidence) lines.push(`    - ${escapeInline(e)}`);
      }
    }
    if (r.risk.reasons.length > 0) lines.push("");
    const note = aiByVideo.get(r.upload.videoId);
    if (note) {
      lines.push(`AI analysis (${AI_LABEL}): ${escapeInline(note.assessment)}`, "", "Changes to make:", "");
      for (const c of note.changes) lines.push(`- ${escapeInline(c)}`);
      lines.push("");
    }
  });

  lines.push("---", "", DISCLAIMER, "");
  return lines.join("\n");
}

/** A safe file name such as `tubecheck-my-channel.md`. */
export function reportFileName(channelTitle: string): string {
  const slug = channelTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `tubecheck-${slug || "report"}.md`;
}
