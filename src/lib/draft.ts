/**
 * "Check your next video": compares a draft (title, description, script) against the creator's own channel and
 * projects the channel risk score if the draft were published. Pure TypeScript: no Node, DB or network imports.
 * It runs in the browser only, so the draft never leaves the device.
 */
import { deriveCaptionMetrics, parseCaptions } from "./captions";
import { RISK_CONFIG, scoreChannel, type Level, type StudioMetrics } from "./risk";
import { boilerplateDetails, estimateSimilarity, jaccard, minhash, normalize, shingles, titleTemplate } from "./similarity";
import type { Upload } from "./youtube";

/** Id given to the draft while it is scored next to the real uploads. Real YouTube ids are 11 characters. */
export const DRAFT_VIDEO_ID = "__draft__";

/** Titles at least this similar (word overlap, 0..1) count as near-duplicates. */
export const TITLE_NEAR_DUPLICATE = 0.6;

export type DraftInput = {
  title: string;
  description: string;
  /** Plain script text (already stripped of timing for .srt/.vtt files). */
  script: string;
  /** When the draft would go live; defaults to now. */
  publishedAt?: string;
};

/** What a scan knows, as held in the browser by the /check flow. */
export type DraftScan = {
  uploads: readonly Upload[];
  /** Full transcript text by video id (uploaded or fetched). Empty when no transcripts were added. */
  transcripts: Readonly<Record<string, string>>;
  studio?: readonly StudioMetrics[];
  studioSource?: "csv" | "analytics";
  /** The /check checkbox: the creator says the videos use an AI voice, avatar or host. */
  aiHost?: boolean;
};

export type Closest = { videoId: string; title: string; similarity: number };

export type DraftProjection = {
  /** False when the draft has no title, description or script, so nothing was compared. */
  hasInput: boolean;
  title: {
    closest: Closest | null;
    /** The draft title joins a title template that already covers enough of the channel's videos. */
    matchesTemplate: boolean;
    /** The template skeleton, e.g. "top # * you didnt know"; null when the title is not templated. */
    template: string | null;
    /** How many of the channel's existing titles share it. */
    templateCount: number;
  };
  description: {
    closest: Closest | null;
    /** Non-empty description lines, and how many of them are repeated across the channel's descriptions. */
    lines: number;
    boilerplateLines: number;
  };
  transcript: {
    /** "checked", or why it was not: no script pasted, or no transcripts on the channel to compare with. */
    status: "checked" | "no-script" | "no-transcripts";
    closest: Closest | null;
  };
  score: { current: number; projected: number; delta: number; currentLevel: Level; projectedLevel: Level };
  /** Plain-language advice, tied to what fired. */
  suggestions: string[];
  /** Things that limited the check, e.g. no transcripts uploaded. */
  notes: string[];
};

function pct(x: number): number {
  return Math.round(x * 100);
}

/** The existing upload whose text is most similar to `score(upload)`; ties go to the earlier upload. */
function closest(uploads: readonly Upload[], score: (u: Upload) => number): Closest | null {
  let best: Closest | null = null;
  for (const u of uploads) {
    const similarity = score(u);
    if (similarity > 0 && (!best || similarity > best.similarity)) best = { videoId: u.videoId, title: u.title, similarity };
  }
  return best;
}

function quoteTitle(t: string, max = 60): string {
  const s = t.replace(/\s+/g, " ").trim();
  return `“${s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s}”`;
}

function metricsFor(texts: Readonly<Record<string, string>>, uploads: readonly Upload[]) {
  const known = new Set(uploads.map((u) => u.videoId));
  const items = Object.entries(texts)
    .filter(([id, text]) => known.has(id) && text.trim() !== "")
    .map(([videoId, text]) => ({ videoId, captions: parseCaptions("transcript.txt", text) }))
    .filter((it) => it.captions.words > 0);
  return deriveCaptionMetrics(items, uploads);
}

export function projectDraft(scan: DraftScan, draft: DraftInput): DraftProjection {
  const uploads = scan.uploads;
  const title = draft.title.trim();
  const description = draft.description.trim();
  const script = parseCaptions("draft.txt", draft.script);
  const hasScript = script.words > 0;
  const hasInput = title !== "" || description !== "" || hasScript;
  const haveTranscripts = Object.keys(scan.transcripts).some((id) => scan.transcripts[id]?.trim());

  const draftUpload: Upload = {
    videoId: DRAFT_VIDEO_ID,
    title,
    description,
    publishedAt: draft.publishedAt ?? new Date().toISOString(),
    durationSec: 0, // not known before the video is made, so duration signals skip it
    viewCount: 0,
    thumbnailUrl: "",
    isShort: false,
  };
  const withDraft = [...uploads, draftUpload];

  // Channel score now, and with the draft added (its script joins the transcripts, so it can also make an older
  // video look duplicated, which is what publishing it would do).
  const current = scoreChannel({
    uploads,
    captions: metricsFor(scan.transcripts, uploads),
    studio: scan.studio,
    studioSource: scan.studioSource,
    ...(scan.aiHost ? { aiHost: true } : {}),
  });
  const projectedTexts = hasScript ? { ...scan.transcripts, [DRAFT_VIDEO_ID]: script.text } : scan.transcripts;
  const projected = hasInput
    ? scoreChannel({
        uploads: withDraft,
        captions: metricsFor(projectedTexts, withDraft),
        studio: scan.studio,
        studioSource: scan.studioSource,
        ...(scan.aiHost ? { aiHost: true } : {}),
      })
    : current;

  // Title.
  const draftWords = shingles(title, 1);
  const titleClosest = title ? closest(uploads, (u) => jaccard(draftWords, shingles(u.title, 1))) : null;
  let matchesTemplate = false;
  let template: string | null = null;
  let templateCount = 0;
  if (title && normalize(title) !== "") {
    const t = titleTemplate(withDraft.map((u) => u.title));
    const mine = t[t.length - 1];
    // The channel must already have this template (enough existing titles), not just the draft making a new group.
    if (mine.groupSize - 1 >= RISK_CONFIG.titleTemplateMinGroup) {
      matchesTemplate = true;
      template = mine.template;
      templateCount = mine.groupSize - 1;
    }
  }

  // Description.
  let descClosest: Closest | null = null;
  let lines = 0;
  let boilerplateLines = 0;
  if (description) {
    const sig = minhash(description);
    descClosest = closest(uploads, (u) => (u.description ? estimateSimilarity(sig, minhash(u.description)) : 0));
    lines = description.split(/\r?\n/).filter((l) => normalize(l).length > 0).length;
    const b = boilerplateDetails(withDraft.map((u) => u.description))[withDraft.length - 1];
    boilerplateLines = Math.round(b.share * lines);
  }

  // Transcript.
  let transcriptClosest: Closest | null = null;
  const transcriptStatus: DraftProjection["transcript"]["status"] = !hasScript
    ? "no-script"
    : !haveTranscripts
      ? "no-transcripts"
      : "checked";
  if (transcriptStatus === "checked") {
    const sig = minhash(script.text);
    transcriptClosest = closest(uploads, (u) => {
      const text = scan.transcripts[u.videoId];
      return text ? estimateSimilarity(sig, minhash(text)) : 0;
    });
  }

  const score = {
    current: current.summary.overallScore,
    projected: projected.summary.overallScore,
    delta: projected.summary.overallScore - current.summary.overallScore,
    currentLevel: current.summary.overallLevel,
    projectedLevel: projected.summary.overallLevel,
  };

  // Notes: what limited the check.
  const notes: string[] = [];
  if (!hasInput) notes.push("Add a title, a description or a script to check.");
  else {
    if (transcriptStatus === "no-script") notes.push("No script was added, so the script was not checked. Results use the title and description only.");
    if (transcriptStatus === "no-transcripts")
      notes.push("No transcripts were added for your channel, so the script could not be compared. Results use the title and description only.");
    if (!title) notes.push("No title was added, so the title was not checked.");
    if (!description) notes.push("No description was added, so the description was not checked.");
  }

  // Suggestions, one per signal that fired for this draft.
  const suggestions: string[] = [];
  if (transcriptClosest && transcriptClosest.similarity >= RISK_CONFIG.transcriptNeighbourMin) {
    suggestions.push(
      `This script is ${pct(transcriptClosest.similarity)}% similar to ${quoteTitle(transcriptClosest.title)}. Change the angle or the structure, not just the words.`,
    );
  }
  if (matchesTemplate) {
    suggestions.push(
      `This title follows the same template as ${templateCount} of your videos (${quoteTitle(template ?? "")}). Write a title that describes only this episode.`,
    );
  } else if (titleClosest && titleClosest.similarity >= TITLE_NEAR_DUPLICATE) {
    suggestions.push(
      `This title is ${pct(titleClosest.similarity)}% similar to ${quoteTitle(titleClosest.title)}. Make it say what is different about this video.`,
    );
  }
  if (lines > 0 && boilerplateLines / lines >= RISK_CONFIG.boilerplate.from) {
    suggestions.push(
      `${boilerplateLines} of ${lines} description lines are repeated from your other videos. Write a few original sentences about this video and move the repeated links lower down.`,
    );
  }
  if (hasInput && score.delta > 0) {
    suggestions.push(`Publishing this would raise your channel score from ${score.current} to ${score.projected}.`);
  }
  if (hasInput && suggestions.length === 0) {
    suggestions.push("Nothing in this draft repeats your channel's patterns. It reads as its own video.");
  }

  return {
    hasInput,
    title: { closest: titleClosest, matchesTemplate, template, templateCount },
    description: { closest: descClosest, lines, boilerplateLines },
    transcript: { status: transcriptStatus, closest: transcriptClosest },
    score,
    suggestions,
    notes,
  };
}

/** The projection as Markdown, for copying out of the panel. */
export function draftToMarkdown(p: DraftProjection): string {
  const out: string[] = ["# Draft check", ""];
  const c = (x: Closest | null) => (x ? `${pct(x.similarity)}% similar to “${x.title}”` : "no similar video found");
  out.push(`- Title: ${c(p.title.closest)}${p.title.matchesTemplate ? `; follows the template "${p.title.template}" (${p.title.templateCount} videos)` : ""}`);
  out.push(`- Description: ${c(p.description.closest)}; ${p.description.boilerplateLines} of ${p.description.lines} lines repeated`);
  out.push(
    `- Script: ${p.transcript.status === "checked" ? c(p.transcript.closest) : p.transcript.status === "no-script" ? "not added" : "no channel transcripts to compare with"}`,
  );
  out.push(`- Channel score: ${p.score.current} now, ${p.score.projected} if published`);
  if (p.suggestions.length) out.push("", "## Suggestions", ...p.suggestions.map((s) => `- ${s}`));
  if (p.notes.length) out.push("", "## Notes", ...p.notes.map((s) => `- ${s}`));
  return out.join("\n");
}
