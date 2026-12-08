/**
 * The appeal video plan: a timed outline for the short unlisted video a creator records for a first appeal,
 * filled in from their own scan (channel, reviewer-facing videos, most similar pairs).
 *
 * Pure TypeScript with no Node, DB or network imports, so it runs in the browser and nothing leaves the device.
 * It only names videos and facts the scan really found; it never claims what a video contains and never promises
 * that an appeal will succeed.
 */
import type { VideoRef } from "./evidence";
import type { RiskResult } from "./risk";
import type { Upload } from "./youtube";

/** What the rejection email said the channel was: reused content or inauthentic content (the user chooses). */
export type RejectionType = "reused" | "inauthentic";

export const REJECTION_LABEL: Record<RejectionType, string> = {
  reused: "Reused content",
  inauthentic: "Inauthentic content",
};

export const APPEAL_DISCLAIMER =
  "Not affiliated with YouTube. This plan is not a guarantee: YouTube decides every appeal.";

export const APPEAL_FIRST_WARNING =
  "Appeal first. Deleting changes what the reviewer sees and removes those videos' watch hours.";

/** Hard ceiling for the recording, in seconds. The outline always ends before it. */
export const APPEAL_MAX_SECONDS = 300;

export type AppealPair = {
  a: VideoRef;
  b: VideoRef;
  /** "script": similar scripts (caption data). "title": the same title pattern. */
  kind: "script" | "title";
  /** 0..1 for script pairs, null for title pairs. */
  similarity: number | null;
};

/** The parts of a scan the plan needs. Built from a report by `appealSummary`. */
export type AppealScanSummary = {
  channelTitle: string;
  /** `https://www.youtube.com/channel/<id>`, or null when the channel id isn't known. */
  channelUrl: string | null;
  /** The videos a reviewer is likely to open first, riskiest first. */
  reviewerVideos: VideoRef[];
  /** The most alike pairs of videos, most alike first. */
  pairs: AppealPair[];
  /** True when the report's "What to do, in order" steps suggest unlisting, removing, merging or deleting videos. */
  planRemovesVideos: boolean;
};

export type AppealStep = {
  /** "0:30–1:30" */
  range: string;
  startSec: number;
  endSec: number;
  title: string;
  /** What to say or show, one line each. */
  points: string[];
};

export type AppealPlan = {
  rejectionType: RejectionType;
  steps: AppealStep[];
  /** The end of the last step, in seconds. Always under `APPEAL_MAX_SECONDS`. */
  totalSec: number;
  /** "Before you record". */
  checklist: string[];
  /** Shown when the plan suggests removing videos and no appeal has been made yet; otherwise null. */
  warning: string | null;
  /** Gaps in the scan that make the plan thinner (fewer than 3 videos, no pairs). */
  notes: string[];
  disclaimer: string;
};

const MAX_REVIEWER_VIDEOS = 3;
const MAX_PAIRS = 3;

/** "0:30". */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const REMOVAL_WORDS = /\b(unlist\w*|remov\w*|delet\w*|privat\w*|take down|merg\w*)\b/i;

/** Whether the plan's steps tell the creator to unlist, remove, merge, delete or privatise videos. */
export function planSuggestsRemoval(plan: readonly { headline: string; action: string }[]): boolean {
  return plan.some((s) => REMOVAL_WORDS.test(`${s.headline} ${s.action}`));
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** Collects the report's pairs: script matches first (most alike first), then title-pattern matches. */
function findPairs(uploads: readonly Upload[], result: RiskResult): AppealPair[] {
  const titles = new Map(uploads.map((u) => [u.videoId, u.title]));
  const ref = (id: string, fallback?: string): VideoRef | null => {
    const title = titles.get(id) ?? fallback;
    return title ? { videoId: id, title } : null;
  };
  const seen = new Set<string>();
  const script: AppealPair[] = [];
  const titlePairs: { pair: AppealPair; strength: number }[] = [];

  for (const v of result.videos) {
    for (const reason of v.reasons) {
      const ev = reason.evidence;
      if (!ev) continue;
      if (ev.signal === "transcriptDuplicate" && ev.neighbour) {
        const a = ref(v.videoId);
        const b = ref(ev.neighbour.videoId, ev.neighbour.title);
        if (!a || !b || a.videoId === b.videoId) continue;
        const key = pairKey(a.videoId, b.videoId);
        if (seen.has(key)) continue;
        seen.add(key);
        script.push({ a, b, kind: "script", similarity: ev.similarity });
      } else if (ev.signal === "titleTemplate" && ev.examples.length > 0) {
        const a = ref(v.videoId);
        const b = ref(ev.examples[0].videoId, ev.examples[0].title);
        if (!a || !b || a.videoId === b.videoId) continue;
        titlePairs.push({ pair: { a, b, kind: "title", similarity: null }, strength: reason.strength });
      }
    }
  }
  script.sort((x, y) => (y.similarity ?? 0) - (x.similarity ?? 0));
  titlePairs.sort((x, y) => y.strength - x.strength);
  const out = [...script];
  for (const { pair } of titlePairs) {
    const key = pairKey(pair.a.videoId, pair.b.videoId);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(pair);
  }
  return out.slice(0, MAX_PAIRS);
}

/** Reduces a finished report to what the plan needs. `channelId` is optional (the channel URL is then left generic). */
export function appealSummary(args: {
  channelTitle: string;
  channelId?: string | null;
  uploads: readonly Upload[];
  result: RiskResult;
}): AppealScanSummary {
  const { uploads, result } = args;
  const byId = new Map(uploads.map((u) => [u.videoId, u]));
  const reviewerVideos: VideoRef[] = [];
  for (const v of result.videos) {
    const u = byId.get(v.videoId);
    if (v.inReviewerSet && u) reviewerVideos.push({ videoId: u.videoId, title: u.title });
  }
  const id = args.channelId && /^[A-Za-z0-9_-]{1,64}$/.test(args.channelId) ? args.channelId : null;
  return {
    channelTitle: args.channelTitle,
    channelUrl: id ? `https://www.youtube.com/channel/${id}` : null,
    reviewerVideos: reviewerVideos.slice(0, MAX_REVIEWER_VIDEOS),
    pairs: findPairs(uploads, result),
    planRemovesVideos: planSuggestsRemoval(result.summary.plan),
  };
}

const quote = (title: string) => `"${title.replace(/\s+/g, " ").trim()}"`;

function policyPoints(type: RejectionType): string[] {
  return type === "reused"
    ? [
        "Say in one sentence what the rejection email said: your channel was rejected for reused content.",
        "Explain in plain words what reused content means: material copied from other creators, or repeated from your own videos with little change.",
        "Say what you add to every video that is yours: your own commentary, research, voice, structure and editing.",
      ]
    : [
        "Say in one sentence what the rejection email said: your channel was rejected for inauthentic content.",
        "Explain in plain words what inauthentic content means: mass-produced or repetitive videos made with little variety or human input.",
        "Say what makes each of your videos different and who does the work: your ideas, your scripts, your choices in the edit.",
      ];
}

/**
 * Builds the timed outline from a scan. The five steps run 0:00 to 4:55, so the recording stays under five minutes.
 * With fewer than 3 reviewer-facing videos or no similar pairs the step says what to show instead and `notes` explains.
 */
export function appealPlan(
  scan: AppealScanSummary,
  rejectionType: RejectionType,
  options: { alreadyAppealed?: boolean } = {},
): AppealPlan {
  const notes: string[] = [];
  const videos = scan.reviewerVideos.slice(0, MAX_REVIEWER_VIDEOS);
  const pairs = scan.pairs.slice(0, MAX_PAIRS);

  const intro: string[] = [
    `Say your channel name out loud: ${quote(scan.channelTitle)}.`,
    scan.channelUrl
      ? `Show your channel URL on screen: ${scan.channelUrl}`
      : "Show your channel URL on screen (open your channel page so the address bar is visible).",
    "Say that this video is your appeal and that you will show how your videos are made.",
  ];

  const process: string[] = [];
  if (videos.length === 0) {
    notes.push("The scan didn't pick any videos a reviewer is likely to open first, so choose your 3 most viewed videos.");
    process.push("Choose your 3 most viewed videos and, for each, show your script, raw footage and edit timeline.");
  } else {
    if (videos.length < MAX_REVIEWER_VIDEOS) {
      notes.push(
        `Only ${videos.length} video${videos.length === 1 ? "" : "s"} could be picked from the scan. Add your most viewed videos to reach 3.`,
      );
    }
    for (const v of videos) {
      process.push(`${quote(v.title)}: show the script, the raw footage and the edit timeline.`);
    }
    if (videos.length < MAX_REVIEWER_VIDEOS) process.push("Then your most viewed videos, until you have shown 3.");
  }

  const similar: string[] = [];
  if (pairs.length === 0) {
    notes.push("The scan found no pair of videos that look alike, so there is nothing to compare.");
    similar.push(
      "The scan found no near-identical videos. Pick 2 videos from the same series, show what is different in each, and say what you changed.",
    );
  } else {
    for (const p of pairs) {
      const basis =
        p.kind === "script" && p.similarity !== null
          ? `scripts about ${Math.round(p.similarity * 100)}% alike`
          : "same title pattern";
      similar.push(
        `${quote(p.a.title)} and ${quote(p.b.title)} (${basis}): show what is different in each, or what you changed.`,
      );
    }
  }

  const later: string[] = [
    "Say what changes from now on: how you will keep titles, scripts and descriptions different from video to video.",
    "Name the specific changes you have made or will make, such as new narration, fewer videos per day or a new title style.",
  ];

  const spec: [number, number, string, string[]][] = [
    [0, 30, "Who you are and where to find the channel", intro],
    [30, 90, `The policy named in the rejection: ${REJECTION_LABEL[rejectionType].toLowerCase()}`, policyPoints(rejectionType)],
    [90, 210, "Your process on the videos a reviewer will likely open first", process],
    [210, 270, "Your most similar videos", similar],
    [270, 295, "What changes from now on", later],
  ];
  const steps: AppealStep[] = spec.map(([startSec, endSec, title, points]) => ({
    range: `${clock(startSec)}–${clock(endSec)}`,
    startSec,
    endSec,
    title,
    points,
  }));

  return {
    rejectionType,
    steps,
    totalSec: steps[steps.length - 1].endSec,
    checklist: [
      "Upload a new video as unlisted. Don't reuse an old one.",
      "Keep it under 5 minutes.",
      "Say your channel name and show the channel URL in the first 30 seconds.",
      "Narrate in a language YouTube supports, or add English subtitles you wrote yourself (not auto-generated).",
      "Don't delete or make private any video before a first appeal.",
      "Gather evidence first: project files, scripts, research notes and licences for any clips or music.",
    ],
    warning: scan.planRemovesVideos && !options.alreadyAppealed ? APPEAL_FIRST_WARNING : null,
    notes,
    disclaimer: APPEAL_DISCLAIMER,
  };
}

/** Escapes characters that would break Markdown inside a title. */
function md(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/([\\`*_[\]<>|~])/g, "\\$1");
}

/** The plan as Markdown lines, for the report export. */
export function appealPlanMarkdown(plan: AppealPlan): string[] {
  const lines: string[] = [`## Appeal video plan (${REJECTION_LABEL[plan.rejectionType].toLowerCase()})`, ""];
  if (plan.warning) lines.push(`> ${plan.warning}`, "");
  lines.push("### Before you record", "");
  for (const c of plan.checklist) lines.push(`- [ ] ${c}`);
  lines.push("", `### Outline (about ${clock(plan.totalSec)}, under 5 minutes)`, "");
  plan.steps.forEach((s, i) => {
    lines.push(`${i + 1}. **${s.range} ${md(s.title)}**`);
    for (const p of s.points) lines.push(`   - ${md(p)}`);
  });
  if (plan.notes.length > 0) {
    lines.push("", "Notes:", "");
    for (const n of plan.notes) lines.push(`- ${md(n)}`);
  }
  lines.push("", `_${plan.disclaimer}_`, "");
  return lines;
}
