/**
 * Risk scoring for Tube Check. Pure TypeScript: no Node, DB or network imports, so it runs in the
 * browser next to the caption and Studio-export parsing and never needs to send that data anywhere.
 *
 * This is an estimate built from public signals and YouTube's published policies. It never claims
 * to know a YouTube decision.
 */
import {
  fixFor,
  formatDuration,
  joinList,
  messageFor,
  quote,
  readablePattern,
  SHOCK_THEME_LABEL,
  type Evidence,
  type ShockThemeId,
  type VideoRef,
} from "./evidence";
import { boilerplateDetails, titleTemplate } from "./similarity";
import { alike, hammingDistance } from "./thumbHash";
import type { Upload } from "./youtube";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export type SignalId =
  | "titleTemplate"
  | "descriptionBoilerplate"
  | "durationUniformity"
  | "transcriptDuplicate"
  | "lowNarration"
  | "uploadBurst"
  | "aiPersonaSensitive"
  | "reusedMarkers"
  | "shockTheme"
  | "thumbnailTemplate";

/** Topics that count as "sensitive" for the AI-persona signal. */
export type SensitiveTopic = "health" | "finance" | "legal" | "politics";

/** Every tunable number lives here, so the scoring can be reviewed (and changed) in one place. */
export const RISK_CONFIG = {
  /** Relative weight of each signal. Only the signals with data are used, and the result is renormalised. */
  weights: {
    titleTemplate: 25, // Many titles built from one template ("Top # * you didn't know") look mass-produced.
    descriptionBoilerplate: 15, // Descriptions that are mostly the same lines on every video.
    durationUniformity: 15, // Videos that all run (almost) exactly as long suggest an automated pipeline.
    transcriptDuplicate: 25, // The same script read over different footage.
    lowNarration: 10, // Almost no spoken words: footage or a compilation without commentary.
    uploadBurst: 10, // Many uploads in one day.
    aiPersonaSensitive: 15, // An AI voice, avatar or host giving advice on health, money, law or politics.
    reusedMarkers: 15, // Title/description wording typical of compilations, music mixes and re-uploads.
    shockTheme: 10, // The same shock, disaster or death theme in many titles (a hint from titles only).
    thumbnailTemplate: 10, // Thumbnails that share one layout, background and character across many videos.
  } satisfies Record<SignalId, number>,
  /** A title template only counts once this many titles share it. */
  titleTemplateMinGroup: 3,
  /** Share of a channel's titles in one template at which the signal reaches full strength. */
  titleTemplateFullShare: 0.5,
  /** Description lines shared with other videos: no signal below `from`, full strength at `full`. */
  boilerplate: { from: 0.3, full: 0.8 },
  /** Duration uniformity needs at least this many uploads, and a video must sit within ±tolerance of the median. */
  duration: { minUploads: 5, tolerance: 0.1, cvFullyVaried: 0.5 },
  /** A transcript this similar (MinHash estimate, 0..1) to another video's counts as a near-duplicate. */
  transcriptNeighbourMin: 0.5,
  /** Fewer spoken words per minute than this, on videos longer than `minDurationSec`, means low narration. */
  lowNarration: { maxWordsPerMinute: 40, minDurationSec: 180 },
  /** This many uploads inside any 24 hour window around the video is a burst. */
  burst: { minUploads: 5, windowMs: 24 * 60 * 60 * 1000 },
  /**
   * AI personas on sensitive topics. Topic words are matched case-insensitively as whole words in the title and
   * description (a space in a phrase matches any run of spaces). AI-host markers are matched the same way, and a
   * space or hyphen between their words are interchangeable ("AI-generated" = "AI generated").
   */
  aiPersona: {
    /** Share of the channel's videos on sensitive topics at which the signal reaches full strength. */
    fullShare: 0.5,
    /** Strength never drops below this once the signal fires: the video itself is both sensitive and AI-hosted. */
    minStrength: 0.3,
    topics: {
      health: [
        "diagnose", "diagnosis", "symptom", "symptoms", "medication", "medications", "dosage", "side effects",
        "treatment", "cure", "disease", "supplement", "supplements", "medical advice", "weight loss", "diabetes", "cancer",
      ],
      finance: [
        "stocks to buy", "invest", "investing", "investment", "investments", "stock market", "financial advice",
        "crypto", "retirement", "passive income", "dividend", "dividends", "tax", "taxes", "mortgage", "trading",
      ],
      legal: [
        "lawyer", "attorney", "lawsuit", "your rights", "legal advice", "sue", "court", "is it legal", "tenant rights",
      ],
      politics: ["election", "elections", "vote", "voting", "politics", "political", "candidate", "ballot", "senate", "congress"],
    } satisfies Record<SensitiveTopic, string[]>,
    aiHostMarkers: [
      "AI voice", "AI-generated", "narrated by AI", "virtual host", "AI avatar", "AI host", "AI narrator", "AI presenter",
    ],
  },
  /**
   * Reused-content markers in a video's title and description. Every entry is a regular-expression source, matched
   * case-insensitively as whole words (a space in a phrase is written `\\s+`). Each distinct marker counts once.
   */
  reusedMarkers: {
    /** Distinct markers at which the signal reaches full strength. */
    fullAt: 3,
    /** Strength is multiplied by this when the text also mentions commentary, a reaction or a review. */
    commentaryFactor: 0.5,
    compilation: ["compilation", "best\\s+moments", "top\\s+\\d+\\s+clips", "full\\s+episodes?", "highlights"],
    /** Music-collection words, matched in the title (and "songs" in the description). They only count together with
     * `minTrackLines` "Artist - Title" lines in the description, or when the title has at least two of them. */
    music: ["mix", "playlist", "songs", "\\d+\\s+hours?"],
    minTrackLines: 3,
    /** Source-credit and disclaimer wording, matched in the title and description. */
    credit: [
      "credits?\\s+to",
      "all\\s+rights\\s+(?:go|belong)\\s+to",
      "no\\s+copyright\\s+infringement\\s+intended",
      "fair\\s+use",
      "copyright\\s+disclaimer",
    ],
    /** Words that say the video adds commentary. */
    commentary: ["my\\s+reaction", "reacts?", "reacting", "reaction", "review", "commentary", "my\\s+take", "analysis", "breakdown"],
  },
  /**
   * Repeated shock themes in titles. Terms are matched as whole words, case-insensitively unless listed in `exactCase`
   * (so "RIP" doesn't match "rip"). The signal fires on a video only when its title has a theme AND the theme repeats:
   * at least `minVideos` of the newest `recent` uploads, and at least `minShare` of them, have one. Never on one video alone.
   */
  shockTheme: {
    recent: 50,
    minVideos: 3,
    /** Share of recent titles with a theme from which the signal fires, and the share at which it is at full strength. */
    minShare: 0.3,
    fullShare: 0.6,
    /** Added to the strength of a title that reads like a celebrity death (a death word next to a name). */
    celebrityBonus: 0.25,
    themes: {
      death: ["died", "dies", "passed away", "funeral", "dead", "death"],
      disaster: ["tsunami", "earthquake", "explosion", "crash", "wildfire", "hurricane"],
      violence: ["murder", "shooting", "stabbed", "killed", "massacre", "gunman"],
      animal: ["rescue", "rescued", "trapped", "abandoned", "crying puppy", "dying"],
      framing: ["you won't believe", "you will not believe"],
    },
    exactCase: { death: ["RIP"], framing: ["SHOCKING", "BREAKING"] },
    /** Death words that, next to a capitalised name, make a title read like a celebrity death. */
    celebrityDeathTerms: ["died", "dies", "passed away", "dead", "RIP"],
    /** A title is "all caps" when it has at least `minWords` words of `minWordLetters`+ letters and all of them are upper case,
     * so short acronyms (NASA, FBI, AI) don't count. */
    caps: { minWordLetters: 4, minWords: 2 },
    /** Capitalised words that don't make a name ("How To", "The Best"). */
    notNames: ["The", "How", "To", "What", "Why", "When", "Who", "Top", "New", "Best", "You", "Your", "This", "That", "And", "Of", "In", "On", "At", "For", "With", "Is", "It", "A", "An"],
  },
  /**
   * Thumbnail templates (64-bit dHash, see thumbHash.ts). A thumbnail "matches" another when at most `maxDistance`
   * of the 64 bits differ. The signal needs `minHashed` videos with a hash; it fires when more than `from` of the
   * other thumbnails match (at least `minMatches` of them), and reaches full strength at `full`.
   */
  thumbnail: { maxDistance: 10, minHashed: 8, minMatches: 2, from: 0.3, full: 0.8 },
  /** Score (0–100) at which a video becomes "medium" and "high". */
  levels: { medium: 30, high: 55 },
  /** How many videos each reviewer-set rule picks. */
  reviewerPicks: 5,
} as const;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Level = "low" | "medium" | "high";

/** Optional caption-derived metrics for one video (see captions.ts). `null` = not known. */
export type CaptionMetrics = {
  videoId: string;
  wordsPerMinute: number | null;
  /** Similarity (0..1) to the most similar other transcript on the channel. */
  transcriptNeighbour: number | null;
  /** Which video that most similar transcript belongs to, when known. */
  transcriptNeighbourId?: string | null;
};

/** Optional Studio-export metrics for one video (see studioCsv.ts). */
export type StudioMetrics = {
  videoId: string;
  /** Percent (0..100) of the channel's watch hours. */
  watchShare: number;
};

export type Reason = {
  signal: SignalId;
  /** 0..1: how strongly this signal fired for the video. */
  strength: number;
  /** What we found, quoting this channel's own titles, lines and numbers. */
  message: string;
  /** What to change, written for this video. */
  fix: string;
  /** The data behind the message (see evidence.ts). */
  evidence: Evidence;
};

export type SignalStatus = "fired" | "clear" | "no-data";

/** What one signal did to one video's score. Every signal appears for every video. */
export type SignalBreakdown = {
  signal: SignalId;
  /** Plain-English name, e.g. "Title template". */
  label: string;
  status: SignalStatus;
  /** Points this signal added to the 0..100 score. Integers; they sum exactly to the video's score. */
  points: number;
  /** Points it could add, given which signals had data for this video. Zero for "no-data". */
  maxPoints: number;
  /** For "no-data": what would let us check it. */
  unlockedBy?: string;
};

/** The first fixes to make on one video, and the score that would result. */
export type VideoPlan = {
  /** Signals to fix first, biggest score reduction first (at most 3). Empty when nothing fired. */
  fixFirst: SignalId[];
  /** Estimated score once those are fixed. */
  scoreAfter: number;
  levelAfter: Level;
};

export type VideoRisk = {
  videoId: string;
  /** 0..100 */
  score: number;
  level: Level;
  reasons: Reason[];
  breakdown: SignalBreakdown[];
  plan: VideoPlan;
  inReviewerSet: boolean;
  reviewerReasons: string[];
};

export type LevelRange = { level: Level; from: number; to: number };

/** How a signal behaved across the whole channel. */
export type ChannelSignal = {
  signal: SignalId;
  label: string;
  weight: number;
  /** Videos where the signal fired / videos where it had data to check. */
  videosFired: number;
  videosChecked: number;
  /** Mean strength (0..1) over the videos where it fired. */
  averageStrength: number;
};

/** One step of the channel's to-do list. */
export type PlanStep = {
  signal: SignalId;
  headline: string;
  action: string;
  /** Videos where this signal fired. */
  videosAffected: number;
  /** Where to start: the videos it costs most (video IDs, at most 3, highest points first). */
  startWith: string[];
  /** Estimated overall score once this step and all steps above it are done. */
  scoreAfter: number;
  levelAfter: Level;
};

/** One channel-wide finding, with real numbers and a few example videos. */
export type Finding = {
  signal: SignalId;
  /** One sentence with the numbers and, where useful, quoted titles or lines. */
  headline: string;
  /** Says when only Shorts or only long-form videos are affected; null when it isn't useful. */
  formatNote: string | null;
  /** Up to 3 video IDs to look at first. */
  examples: string[];
  videosAffected: number;
};

export type AvoidItem = { signal: SignalId; text: string };

export type ChannelSummary = {
  overallLevel: Level;
  /** 0..100: mean score of the videos a reviewer is likely to see (all videos if none are known). */
  overallScore: number;
  /** What we noticed across the channel: up to 5 findings, biggest effect on the score first. */
  findings: Finding[];
  /** The score ranges of each level, read from RISK_CONFIG.levels. */
  levels: LevelRange[];
  /** One sentence on how the overall score is made. */
  scoreExplanation: string;
  /** Every signal, with what it did across the channel. */
  signalBreakdown: ChannelSignal[];
  /** Ordered to-do list: biggest estimated score drop first, at most 5 steps. */
  plan: PlanStep[];
  /** Forward-looking guardrails for each signal that fired anywhere. */
  avoid: AvoidItem[];
  inputsUsed: ("uploads" | "captions" | "studio" | "analytics")[];
  /** One sentence saying which inputs were used and what was left out. */
  inputsNote: string;
  /** Channel-level numbers kept for the Channel Health dashboard. Absent on scans saved before it existed. */
  metrics?: ChannelMetrics;
};

/** Numbers the per-video results can't give back later (a clear video keeps no speaking rate), so they are saved. */
export type ChannelMetrics = {
  /** Median spoken words per minute over the captioned videos; `null` when no captions were provided. */
  medianWordsPerMinute: number | null;
};

export type RiskResult = { videos: VideoRisk[]; summary: ChannelSummary };

export type RiskInput = {
  uploads: readonly Upload[];
  captions?: readonly CaptionMetrics[];
  studio?: readonly StudioMetrics[];
  /** Where `studio` came from: a Studio CSV (default) or the YouTube Analytics API for a connected channel. */
  studioSource?: "csv" | "analytics";
  /**
   * Whether the creator says their videos use an AI voice, avatar or host. `true` is the checkbox on /check;
   * `false` means they said no (the signal then reports "clear"); left out means "not told", so the signal has data
   * only for videos whose own text names an AI host.
   */
  aiHost?: boolean;
};

// ---------------------------------------------------------------------------
// Plain-English text per signal
// ---------------------------------------------------------------------------

const TEXT: Record<SignalId, { label: string; headline: string; fix: string }> = {
  titleTemplate: {
    label: "Title template",
    headline: "Many titles follow the same template",
    fix: "Rewrite the title so it describes this episode, not the series template.",
  },
  descriptionBoilerplate: {
    label: "Description boilerplate",
    headline: "Descriptions are mostly the same text on every video",
    fix: "Add a few original sentences about what is in this video and move the repeated links lower down.",
  },
  durationUniformity: {
    label: "Same-length videos",
    headline: "Most videos are almost exactly the same length",
    fix: "Let each video run as long as its content needs; avoid padding or trimming to hit a fixed length.",
  },
  transcriptDuplicate: {
    label: "Repeated script",
    headline: "Some videos share almost the same script",
    fix: "Record fresh commentary for this video, or merge it with the video it duplicates.",
  },
  lowNarration: {
    label: "Low narration",
    headline: "Some long videos have very little spoken commentary",
    fix: "Add original narration or on-screen commentary that explains, reacts to or teaches something.",
  },
  uploadBurst: {
    label: "Upload burst",
    headline: "Many videos were uploaded on the same day",
    fix: "Spread uploads out, and unlist or remove low-effort filler instead of publishing it in bulk.",
  },
  aiPersonaSensitive: {
    label: "AI persona on sensitive topics",
    headline: "AI voices or hosts give advice on health, money, law or politics",
    fix: "Have a real, named person present or review the advice, and cite your sources on screen and in the description.",
  },
  shockTheme: {
    label: "Repeated shock theme",
    headline: "Many titles repeat the same shock, disaster or death theme",
    fix: "Give each video a story arc, context and a payoff, label fiction as fiction, and stop repeating the same shock format.",
  },
  reusedMarkers: {
    label: "Reused-content wording",
    headline: "Titles or descriptions use wording typical of compilations and re-uploads",
    fix: "Add original commentary, narration or a story to the clips, or remove the video. A credit or disclaimer line does not make reused content allowed.",
  },
  thumbnailTemplate: {
    label: "Templated thumbnails",
    headline: "Many thumbnails share one layout, background and character",
    fix: "Vary the layout, background and subject from video to video. A consistent brand element is fine; the bulk of the picture should differ.",
  },
};

const pct = (x: number) => Math.round(x * 100);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

// ---------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------

type Fired = { strength: number; evidence: Evidence };

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Channel-level uniformity of durations (0 = varied, 1 = identical), or null with too few uploads. */
function channelDurationUniformity(
  uploads: readonly Upload[],
): { uniformity: number; median: number; min: number; max: number } | null {
  const durations = uploads.map((u) => u.durationSec).filter((d) => d > 0);
  if (durations.length < RISK_CONFIG.duration.minUploads) return null;
  const mean = durations.reduce((a, b) => a + b, 0) / durations.length;
  const variance = durations.reduce((a, b) => a + (b - mean) ** 2, 0) / durations.length;
  const cv = Math.sqrt(variance) / mean;
  return {
    uniformity: 1 - clamp01(cv / RISK_CONFIG.duration.cvFullyVaried),
    median: median(durations),
    min: Math.min(...durations),
    max: Math.max(...durations),
  };
}

/**
 * For each upload, the busiest 24h window that contains it: how many uploads it holds and which ones.
 * Windows are tried in time order (ties by video ID), so the result never depends on the input order.
 */
function burstWindows(uploads: readonly Upload[]): { count: number; members: number[] }[] {
  const times = uploads.map((u) => {
    const t = Date.parse(u.publishedAt);
    return Number.isNaN(t) ? null : t;
  });
  const order = uploads
    .map((_, i) => i)
    .filter((i) => times[i] !== null)
    .sort((a, b) => times[a]! - times[b]! || (uploads[a].videoId < uploads[b].videoId ? -1 : 1));
  const { windowMs } = RISK_CONFIG.burst;
  return times.map((t, i) => {
    if (t === null) return { count: 1, members: [i] };
    let best = { count: 1, members: [i] };
    // A window can start at any upload that is at most 24h before this one.
    for (const j of order) {
      const start = times[j]!;
      if (start > t || t - start > windowMs) continue;
      const members = order.filter((k) => times[k]! >= start && times[k]! - start <= windowMs);
      if (members.length > best.count) best = { count: members.length, members };
    }
    return best;
  });
}

// ---------------------------------------------------------------------------
// AI persona on sensitive topics (whole-word matching on the creator's own text)
// ---------------------------------------------------------------------------

const escapeRegExp = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole-word, case-insensitive matcher for a phrase: "taxi" doesn't match "tax"; spaces match any whitespace run. */
function phraseMatcher(phrase: string, hyphenOk: boolean): RegExp {
  const words = phrase.trim().split(hyphenOk ? /[\s-]+/ : /\s+/).map(escapeRegExp);
  const body = words.join(hyphenOk ? "[\\s-]+" : "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "iu");
}

const TOPIC_MATCHERS: { topic: SensitiveTopic; term: string; re: RegExp }[] = (
  Object.keys(RISK_CONFIG.aiPersona.topics) as SensitiveTopic[]
).flatMap((topic) =>
  RISK_CONFIG.aiPersona.topics[topic].map((term) => ({ topic, term, re: phraseMatcher(term, false) })),
);
const AI_HOST_MATCHERS = RISK_CONFIG.aiPersona.aiHostMarkers.map((marker) => ({ marker, re: phraseMatcher(marker, true) }));

/** Sensitive topics found in a title and description: the first matching term per topic. */
function sensitiveTopics(title: string, description: string): { topic: SensitiveTopic; term: string }[] {
  const text = `${title}\n${description}`;
  const found = new Map<SensitiveTopic, string>();
  for (const m of TOPIC_MATCHERS) if (!found.has(m.topic) && m.re.test(text)) found.set(m.topic, m.term);
  return [...found].map(([topic, term]) => ({ topic, term }));
}

/** The first AI-host marker in a description (or title), as the creator's configured phrase; null when none. */
function aiHostMarker(title: string, description: string): string | null {
  const text = `${title}\n${description}`;
  return AI_HOST_MATCHERS.find((m) => m.re.test(text))?.marker ?? null;
}

// ---------------------------------------------------------------------------
// Reused-content markers (whole-word matching on the creator's own text)
// ---------------------------------------------------------------------------

type ReusedMarker = { kind: "compilation" | "music" | "credit"; phrase: string };

const wholeWord = (source: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, "iu");
const RM = RISK_CONFIG.reusedMarkers;
const COMPILATION_MATCHERS = RM.compilation.map(wholeWord);
const MUSIC_MATCHERS = RM.music.map(wholeWord);
const CREDIT_MATCHERS = RM.credit.map(wholeWord);
const COMMENTARY_MATCHER = wholeWord(RM.commentary.join("|"));
/** "source: https://youtube.com/@name" or a youtu.be link. */
const SOURCE_LINK = /(?<![\p{L}\p{N}])source\s*:\s*(?:https?:\/\/)?\S*(?:youtube\.com|youtu\.be)\S*/iu;
/** "Artist - Title", optionally after a timestamp or track number. */
const TRACK_LINE = /^\s*(?:\d{1,2}[:.]\d{2}(?:[:.]\d{2})?\s+|\d{1,3}[.)]\s+)?[^\n-]{2,60}\s[-–—]\s[^\n]{2,80}$/u;

/** The distinct reused-content markers in a title and description, with the text that matched. */
function reusedMarkers(title: string, description: string): { markers: ReusedMarker[]; commentary: boolean } {
  const text = `${title}\n${description}`;
  const markers: ReusedMarker[] = [];
  const add = (kind: ReusedMarker["kind"], phrase: string | undefined) => {
    if (phrase && !markers.some((m) => m.kind === kind && m.phrase.toLowerCase() === phrase.toLowerCase())) markers.push({ kind, phrase });
  };
  for (const re of COMPILATION_MATCHERS) add("compilation", text.match(re)?.[0]);
  for (const re of CREDIT_MATCHERS) add("credit", text.match(re)?.[0]);
  const link = text.match(SOURCE_LINK)?.[0];
  if (link) add("credit", link.length > 60 ? `${link.slice(0, 59)}…` : link);

  const trackLines = description.split(/\r?\n/).filter((l) => TRACK_LINE.test(l)).length;
  const titleWords = MUSIC_MATCHERS.map((re) => title.match(re)?.[0]).filter((w): w is string => !!w);
  if (trackLines >= RM.minTrackLines) {
    // "songs" in the description counts only here, next to the track list.
    const songs = MUSIC_MATCHERS.map((re) => description.match(re)?.[0]).find((w) => w?.toLowerCase() === "songs");
    for (const w of songs ? [...titleWords, songs] : titleWords) add("music", w);
  } else if (titleWords.length >= 2) {
    for (const w of titleWords) add("music", w);
  }
  return { markers, commentary: COMMENTARY_MATCHER.test(text) };
}

// ---------------------------------------------------------------------------
// Repeated shock themes (title-level)
// ---------------------------------------------------------------------------

const SHOCK = RISK_CONFIG.shockTheme;
const SHOCK_IDS = Object.keys(SHOCK.themes) as ShockThemeId[];
const exactWord = (term: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, "u");
const SHOCK_MATCHERS: { theme: ShockThemeId; term: string; re: RegExp }[] = SHOCK_IDS.flatMap((theme) => [
  ...SHOCK.themes[theme].map((term) => ({ theme, term, re: phraseMatcher(term, false) })),
  ...((SHOCK.exactCase as Partial<Record<ShockThemeId, readonly string[]>>)[theme] ?? []).map((term) => ({ theme, term, re: exactWord(term) })),
]);
const NAME_PAIR = /(?<![\p{L}\p{N}])(\p{Lu}\p{Ll}+)\s+(\p{Lu}\p{Ll}+)(?![\p{L}\p{N}])/gu;

/** "WATCH THIS NOW", but not "How NASA and the FBI test rockets": only words of 4+ letters count. */
function isAllCaps(title: string): boolean {
  const long = (title.match(/\p{L}+/gu) ?? []).filter((w) => w.length >= SHOCK.caps.minWordLetters);
  return long.length >= SHOCK.caps.minWords && long.every((w) => w === w.toUpperCase() && w !== w.toLowerCase());
}

/** Shock themes in a title (first matching term per theme), and whether it reads like a celebrity death. */
function shockThemes(rawTitle: string): { themes: { theme: ShockThemeId; term: string }[]; celebrityDeath: boolean } {
  const title = rawTitle.replace(/[\u2018\u2019]/g, "'");
  const found = new Map<ShockThemeId, string>();
  let death: string | null = null;
  for (const m of SHOCK_MATCHERS) {
    const hit = title.match(m.re)?.[0];
    if (!hit) continue;
    if (!found.has(m.theme)) found.set(m.theme, m.term);
    if (m.theme === "death" && death === null && (SHOCK.celebrityDeathTerms as readonly string[]).includes(m.term)) death = hit;
  }
  if (!found.has("framing") && isAllCaps(title)) found.set("framing", "all-caps title");
  // A name is two capitalised words in a row that aren't common title words, outside the death word itself.
  let celebrityDeath = false;
  if (death !== null) {
    const rest = title.replace(death, " ");
    for (const m of rest.matchAll(NAME_PAIR)) {
      if (!(SHOCK.notNames as readonly string[]).includes(m[1]) && !(SHOCK.notNames as readonly string[]).includes(m[2])) {
        celebrityDeath = true;
        break;
      }
    }
  }
  return { themes: [...found].map(([theme, term]) => ({ theme, term })), celebrityDeath };
}

// ---------------------------------------------------------------------------
// Templated thumbnails (compares the 64-bit hashes of every pair)
// ---------------------------------------------------------------------------

type ThumbNeighbours = {
  /** Videos that have a thumbnail hash. */
  hashed: number;
  /** Per upload index: the other videos within `maxDistance` bits, and the closest ones first. Null without a hash. */
  byIndex: ({ matches: number[]; closest: { index: number; alike: number }[] } | null)[];
};

function thumbnailNeighbours(uploads: readonly Upload[]): ThumbNeighbours {
  const withHash = uploads.flatMap((u, index) => (u.thumbHash ? [{ index, hash: u.thumbHash }] : []));
  const byIndex: ThumbNeighbours["byIndex"] = uploads.map(() => null);
  if (withHash.length < RISK_CONFIG.thumbnail.minHashed) return { hashed: withHash.length, byIndex };
  for (const a of withHash) {
    const others = withHash
      .filter((b) => b.index !== a.index)
      .map((b) => ({ index: b.index, distance: hammingDistance(a.hash, b.hash), alike: alike(a.hash, b.hash) }))
      .sort((x, y) => x.distance - y.distance || x.index - y.index);
    byIndex[a.index] = {
      matches: others.filter((o) => o.distance <= RISK_CONFIG.thumbnail.maxDistance).map((o) => o.index),
      closest: others.slice(0, 3).map((o) => ({ index: o.index, alike: o.alike })),
    };
  }
  return { hashed: withHash.length, byIndex };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

function levelOf(score: number): Level {
  return score >= RISK_CONFIG.levels.high ? "high" : score >= RISK_CONFIG.levels.medium ? "medium" : "low";
}

const SIGNAL_ORDER = Object.keys(RISK_CONFIG.weights) as SignalId[];

/**
 * Splits `total` into whole numbers that follow `exact` as closely as possible and sum to exactly `total`
 * (largest-remainder method). No entry exceeds its cap.
 */
function allocate(exact: readonly number[], total: number, caps: readonly number[]): number[] {
  const out = exact.map((x, i) => Math.min(Math.floor(x + 1e-9), caps[i]));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x + 1e-9) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  while (left > 0) {
    let moved = false;
    for (const { i } of order) {
      if (left <= 0) break;
      if (out[i] < caps[i]) {
        out[i]++;
        left--;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return out;
}

/**
 * Whole-number points and maxima for one video's breakdown.
 *
 * `exactMax[k]` is what signal k could add (0 when it had no data) and `exactPoints[k]` what it did add
 * (0 unless it fired); both are on the 0..100 scale and `exactPoints[k] <= exactMax[k]`.
 * Guarantees, whenever `score` is the rounded sum of `exactPoints`:
 *  - only fired signals get points, and they sum to exactly `score`;
 *  - `points[k] <= maxima[k]` for every signal;
 *  - maxima sum to 100 when any signal had data. Where rounding makes that impossible with the other rules,
 *    maxima are nudged by one point on signals that have room, never below their points.
 */
export function allocateBreakdown(
  exactMax: readonly number[],
  exactPoints: readonly number[],
  score: number,
): { points: number[]; maxima: number[] } {
  const fired = exactPoints.map((x) => x > 0);
  // A fired signal may round up to the ceiling of its maximum; clear and no-data signals get nothing.
  const pointCaps = exactMax.map((m, k) => (fired[k] ? Math.ceil(m - 1e-9) : 0));
  const points = allocate(exactPoints, score, pointCaps);

  const available = exactMax.map((m) => m > 0);
  const target = available.some(Boolean) ? 100 : 0;
  const maxima = exactMax.map((m, k) => Math.max(Math.floor(m + 1e-9), points[k]));
  let diff = target - maxima.reduce((a, b) => a + b, 0);
  // Too few: hand out units by largest remainder. Too many: take them from signals that still have room.
  const byRemainder = exactMax
    .map((m, k) => ({ k, frac: m - Math.floor(m + 1e-9) }))
    .filter((e) => available[e.k])
    .sort((a, b) => b.frac - a.frac || a.k - b.k);
  while (diff > 0 && byRemainder.length > 0) {
    for (const { k } of byRemainder) {
      if (diff <= 0) break;
      maxima[k]++;
      diff--;
    }
  }
  while (diff < 0) {
    let best = -1;
    for (let k = 0; k < maxima.length; k++) {
      if (maxima[k] > points[k] && (best < 0 || maxima[k] - exactMax[k] > maxima[best] - exactMax[best])) best = k;
    }
    if (best < 0) break;
    maxima[best]--;
    diff++;
  }
  return { points, maxima };
}

/** Why a signal had nothing to check for one video, and what would change that. */
function missingDataHint(
  id: SignalId,
  ctx: { uploadCount: number; durationKnown: boolean; durationUploads: number; cap: CaptionMetrics | undefined; longEnough: boolean },
): string {
  const { minUploads } = RISK_CONFIG.duration;
  const { minDurationSec } = RISK_CONFIG.lowNarration;
  switch (id) {
    case "descriptionBoilerplate":
      return "Needs at least 2 videos on the channel to compare descriptions.";
    case "durationUniformity":
      return ctx.durationUploads < minUploads
        ? `Needs at least ${minUploads} videos with a known length.`
        : "This video's length isn't known.";
    case "transcriptDuplicate":
      return ctx.cap ? "Add caption files for at least one more video to compare against." : "Add caption files for this video and others.";
    case "lowNarration":
      if (!ctx.cap) return "Add a caption file for this video.";
      if (!ctx.longEnough) return `Only checked on videos longer than ${Math.round(minDurationSec / 60)} minutes.`;
      return "The caption file doesn't give a usable speaking rate.";
    case "aiPersonaSensitive":
      return "Tell us if you use an AI voice, avatar or host (tick the box on the check page), or say so in the description.";
    case "thumbnailTemplate":
      return `Needs thumbnails for at least ${RISK_CONFIG.thumbnail.minHashed} videos; this one's couldn't be read. Re-scan to try again.`;
    default:
      return "Not enough data to check this.";
  }
}

/** Forward-looking guardrail per signal; every number is read from RISK_CONFIG so text and thresholds can't drift. */
export function avoidText(id: SignalId): string {
  const c = RISK_CONFIG;
  switch (id) {
    case "titleTemplate":
      return `Don't build more than ${c.titleTemplateMinGroup - 1} titles from the same template; make each title describe that video's own topic.`;
    case "descriptionBoilerplate":
      return `Keep repeated lines (links, socials, sponsor text) under ${pct(c.boilerplate.from)}% of any description, and write the first lines fresh for each video.`;
    case "durationUniformity":
      return `Don't pad or trim videos to one fixed running time; we flag channels where most videos sit within ±${pct(c.duration.tolerance)}% of the same length.`;
    case "transcriptDuplicate":
      return `Don't reuse a script: keep any two transcripts below ${pct(c.transcriptNeighbourMin)}% similar.`;
    case "lowNarration":
      return `On videos longer than ${Math.round(c.lowNarration.minDurationSec / 60)} minutes, keep at least ${c.lowNarration.maxWordsPerMinute} spoken words per minute of commentary.`;
    case "uploadBurst":
      return `Don't upload more than ${c.burst.minUploads - 1} videos in 24 hours.`;
    case "thumbnailTemplate":
      return "Don't reuse one thumbnail template for most of your videos: change the layout, background and subject for each video.";
    case "aiPersonaSensitive":
      return "Don't present an AI voice, avatar or host as the expert on health, money, law or politics: have a real, named person present or review the advice, and cite sources on screen and in the description.";
    case "shockTheme": {
      const c = RISK_CONFIG.shockTheme;
      return `Don't build many titles around the same death, disaster, violence or distress theme (we look at the newest ${c.recent} uploads and flag it when ${pct(c.minShare)}% or more share one), and never present a made-up death or disaster as real.`;
    }
    case "reusedMarkers":
      return "Don't publish other people's clips or songs as compilations without commentary, and don't rely on \"credit to\", \"fair use\" or \"no copyright infringement intended\" lines: a disclaimer does not make reused content allowed. Add your own commentary, narration or story.";
  }
}

/** Orders by `key` descending, ties broken by video ID so results never depend on input order. */
function topBy(
  uploads: readonly Upload[],
  key: (u: Upload) => number,
  n: number,
): Upload[] {
  return [...uploads]
    .sort((a, b) => key(b) - key(a) || (a.videoId < b.videoId ? -1 : a.videoId > b.videoId ? 1 : 0))
    .slice(0, n);
}

/** "Only your Shorts are affected (11 of 14)", or null when both formats are affected or only one exists. */
function formatNoteFor(affected: readonly Upload[], all: readonly Upload[]): string | null {
  const shorts = all.filter((u) => u.isShort).length;
  const long = all.length - shorts;
  if (shorts === 0 || long === 0) return null;
  const aShorts = affected.filter((u) => u.isShort).length;
  const aLong = affected.length - aShorts;
  if (aLong === 0) return `Only your Shorts are affected (${aShorts} of ${shorts}).`;
  if (aShorts === 0) return `Only your long-form videos are affected (${aLong} of ${long}).`;
  return `Shorts: ${aShorts} of ${shorts}. Long-form: ${aLong} of ${long}.`;
}

function buildFinding(
  id: SignalId,
  videos: readonly VideoRisk[],
  uploadsById: ReadonlyMap<string, Upload>,
  total: number,
  exactOf: (v: VideoRisk, id: SignalId) => number,
): Finding {
  const firedVideos = videos
    .filter((v) => v.reasons.some((r) => r.signal === id))
    .sort((a, b) => exactOf(b, id) - exactOf(a, id) || (a.videoId < b.videoId ? -1 : 1));
  const evidenceOf = (v: VideoRisk) => v.reasons.find((r) => r.signal === id)!.evidence;
  const n = firedVideos.length;
  let headline = "";
  let focus = firedVideos;

  switch (id) {
    case "titleTemplate": {
      // The biggest pattern on the channel.
      const groups = new Map<string, VideoRisk[]>();
      for (const v of firedVideos) {
        const e = evidenceOf(v);
        if (e.signal !== "titleTemplate") continue;
        groups.set(e.pattern, [...(groups.get(e.pattern) ?? []), v]);
      }
      const [pattern, members] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))[0];
      focus = members;
      headline = `${members.length} of your ${total} videos share the title pattern ${quote(readablePattern(pattern))}.`;
      break;
    }
    case "descriptionBoilerplate": {
      let line = "";
      let videosWithLine = 0;
      for (const v of firedVideos) {
        const e = evidenceOf(v);
        if (e.signal !== "descriptionBoilerplate" || !e.repeated[0]) continue;
        if (e.repeated[0].videos > videosWithLine) {
          videosWithLine = e.repeated[0].videos;
          line = e.repeated[0].line;
        }
      }
      headline =
        `${n} of ${total} descriptions are mostly lines repeated from other videos` +
        (line ? `; the most repeated is ${quote(line, 90)}, which appears in ${videosWithLine + 1} videos.` : ".");
      break;
    }
    case "durationUniformity": {
      const e = evidenceOf(firedVideos[0]);
      if (e.signal === "durationUniformity") {
        headline = `${n} of your ${total} videos run within ${e.tolerancePct}% of ${formatDuration(e.medianSec)}, and your lengths only range from ${formatDuration(e.minSec)} to ${formatDuration(e.maxSec)}.`;
      }
      break;
    }
    case "transcriptDuplicate": {
      let closest: Extract<Evidence, { signal: "transcriptDuplicate" }> | null = null;
      let closestVideo: VideoRisk | null = null;
      for (const v of firedVideos) {
        const e = evidenceOf(v);
        if (e.signal === "transcriptDuplicate" && (!closest || e.similarity > closest.similarity)) {
          closest = e;
          closestVideo = v;
        }
      }
      const title = closestVideo ? (uploadsById.get(closestVideo.videoId)?.title ?? "") : "";
      headline =
        `${n} ${n === 1 ? "video has" : "videos have"} a script that is at least ${pct(RISK_CONFIG.transcriptNeighbourMin)}% similar to another video's` +
        (closest && title
          ? `; the closest match is ${quote(title)}${closest.neighbour ? ` with ${quote(closest.neighbour.title)}` : ""} (${pct(closest.similarity)}%).`
          : ".");
      break;
    }
    case "lowNarration": {
      const rates = firedVideos.map((v) => evidenceOf(v)).flatMap((e) => (e.signal === "lowNarration" ? [e.wordsPerMinute] : []));
      const avg = rates.reduce((a, b) => a + b, 0) / (rates.length || 1);
      headline = `${n} long ${n === 1 ? "video averages" : "videos average"} only about ${Math.round(avg)} spoken words per minute (we look for at least ${RISK_CONFIG.lowNarration.maxWordsPerMinute}).`;
      break;
    }
    case "uploadBurst": {
      let top: Extract<Evidence, { signal: "uploadBurst" }> | null = null;
      for (const v of firedVideos) {
        const e = evidenceOf(v);
        if (e.signal === "uploadBurst" && (!top || e.count > top.count)) top = e;
      }
      headline =
        `${n} of your ${total} videos went up in bursts` +
        (top ? `; the busiest was ${top.count} uploads within 24 hours around ${top.from}.` : ".");
      break;
    }
    case "thumbnailTemplate": {
      let top: Extract<Evidence, { signal: "thumbnailTemplate" }> | null = null;
      for (const v of firedVideos) {
        const e = evidenceOf(v);
        if (e.signal === "thumbnailTemplate" && (!top || e.matches > top.matches)) top = e;
      }
      headline =
        `${n} of your ${total} videos have a thumbnail that looks like many of your others` +
        (top ? `; the most templated one matches ${top.matches} of ${top.hashed - 1} other thumbnails.` : ".");
      break;
    }
    case "aiPersonaSensitive": {
      const e = evidenceOf(firedVideos[0]);
      const topics = new Set<string>();
      for (const v of firedVideos) {
        const ev = evidenceOf(v);
        if (ev.signal === "aiPersonaSensitive") for (const t of ev.topics) topics.add(t.topic);
      }
      const sensitive = e.signal === "aiPersonaSensitive" ? e.sensitiveVideos : n;
      headline =
        `${n} of your ${total} videos combine an AI voice or host with ${joinList([...topics])} topics` +
        (sensitive > n ? ` (${sensitive} videos in all touch these topics).` : ".");
      break;
    }
    case "shockTheme": {
      const byTheme = new Map<ShockThemeId, number>();
      let celeb = 0;
      for (const v of firedVideos) {
        const ev = evidenceOf(v);
        if (ev.signal !== "shockTheme") continue;
        if (ev.celebrityDeath) celeb++;
        for (const t of ev.themes) byTheme.set(t.theme, (byTheme.get(t.theme) ?? 0) + 1);
      }
      const top = [...byTheme].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
      headline =
        `${n} of your ${total} titles repeat shock themes` +
        (top ? `, most often ${SHOCK_THEME_LABEL[top[0]]} (${top[1]} ${top[1] === 1 ? "title" : "titles"})` : "") +
        (celeb > 0 ? `; ${celeb} read${celeb === 1 ? "s" : ""} like a celebrity death, which is not allowed when it is made up` : "") +
        ". This is a title-level hint, not a judgment of the videos.";
      break;
    }
    case "reusedMarkers": {
      const counts = new Map<string, { phrase: string; n: number }>();
      for (const v of firedVideos) {
        const ev = evidenceOf(v);
        if (ev.signal !== "reusedMarkers") continue;
        for (const m of ev.markers) {
          const key = m.phrase.toLowerCase();
          counts.set(key, { phrase: counts.get(key)?.phrase ?? m.phrase, n: (counts.get(key)?.n ?? 0) + 1 });
        }
      }
      const top = [...counts.values()].sort((a, b) => b.n - a.n || (a.phrase.toLowerCase() < b.phrase.toLowerCase() ? -1 : 1))[0];
      headline =
        `${n} of your ${total} videos (${pct(n / (total || 1))}%) use wording typical of compilations and re-uploads` +
        (top ? `; the most common is ${quote(top.phrase, 40)}.` : ".");
      break;
    }
  }

  const affected = firedVideos.map((v) => uploadsById.get(v.videoId)).filter((u): u is Upload => !!u);
  return {
    signal: id,
    headline,
    formatNote: formatNoteFor(affected, [...uploadsById.values()]),
    examples: focus.slice(0, 3).map((v) => v.videoId),
    videosAffected: n,
  };
}

export function scoreChannel(input: RiskInput): RiskResult {
  const uploads = input.uploads;
  const captionsById = new Map((input.captions ?? []).map((c) => [c.videoId, c]));
  const studioById = new Map((input.studio ?? []).map((s) => [s.videoId, s]));
  const haveCaptions = captionsById.size > 0;
  const haveStudio = studioById.size > 0;
  const fromAnalytics = haveStudio && input.studioSource === "analytics";
  const inputsUsed: ChannelSummary["inputsUsed"] = ["uploads"];
  if (haveCaptions) inputsUsed.push("captions");
  if (haveStudio) inputsUsed.push(fromAnalytics ? "analytics" : "studio");

  const used = [
    "public upload data",
    haveCaptions && "caption files",
    haveStudio && (fromAnalytics ? "watch time from YouTube Analytics (last 365 days)" : "your Studio export"),
  ].filter(Boolean);
  const missing = [!haveCaptions && "caption files", !haveStudio && "a Studio export"].filter(Boolean);
  const inputsNote =
    `Based on ${used.join(", ")}.` + (missing.length ? ` Add ${missing.join(" and ")} for a more accurate result.` : "");

  const W = RISK_CONFIG.weights;
  const templates = titleTemplate(uploads.map((u) => u.title));
  const boiler = boilerplateDetails(uploads.map((u) => u.description));
  const duration = channelDurationUniformity(uploads);
  const bursts = burstWindows(uploads);
  const ref = (u: Upload): VideoRef => ({ videoId: u.videoId, title: u.title });
  const uploadsById = new Map(uploads.map((u) => [u.videoId, u]));
  const durationUploads = uploads.filter((u) => u.durationSec > 0).length;
  const thumbs = thumbnailNeighbours(uploads);
  const topicsByVideo = uploads.map((u) => sensitiveTopics(u.title, u.description));
  const shockByVideo = uploads.map((u) => shockThemes(u.title));
  const recentUploads = [...uploads]
    .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0) || (a.videoId < b.videoId ? -1 : 1))
    .slice(0, SHOCK.recent);
  const themeOf = new Map(uploads.map((u, k) => [u.videoId, shockByVideo[k].themes.length > 0]));
  const recentThemed = recentUploads.filter((u) => themeOf.get(u.videoId)).length;
  const shockShare = recentUploads.length ? recentThemed / recentUploads.length : 0;
  const shockRepeats = recentThemed >= SHOCK.minVideos && shockShare >= SHOCK.minShare;
  const shockVideos = shockByVideo.filter((s) => s.themes.length > 0).length;
  const reusedByVideo = uploads.map((u) => reusedMarkers(u.title, u.description));
  const reusedVideos = reusedByVideo.filter((r) => r.markers.length > 0).length;
  const sensitiveShare = uploads.length ? topicsByVideo.filter((t) => t.length > 0).length / uploads.length : 0;
  /** Unrounded numbers behind each video's score, for the channel plan. */
  const calcs = new Map<string, { exactPoints: Map<SignalId, number>; got: number; total: number }>();

  const videos: VideoRisk[] = uploads.map((u, i) => {
    const fired = new Map<SignalId, Fired>();
    const available = new Set<SignalId>();

    // Title template.
    available.add("titleTemplate");
    const group = templates[i].groupSize;
    if (group >= RISK_CONFIG.titleTemplateMinGroup) {
      const share = group / uploads.length;
      const examples = uploads
        .filter((o, j) => j !== i && templates[j].group === templates[i].group)
        .sort((a, b) => (a.videoId < b.videoId ? -1 : a.videoId > b.videoId ? 1 : 0))
        .slice(0, 3)
        .map(ref);
      fired.set("titleTemplate", {
        strength: clamp01(share / RISK_CONFIG.titleTemplateFullShare),
        evidence: {
          signal: "titleTemplate",
          pattern: templates[i].template,
          count: group,
          total: uploads.length,
          examples,
          distinct: templates[i].distinct,
        },
      });
    }

    // Description boilerplate (only meaningful when there is something to compare against).
    if (uploads.length >= 2) {
      available.add("descriptionBoilerplate");
      const { from, full } = RISK_CONFIG.boilerplate;
      const s = clamp01((boiler[i].share - from) / (full - from));
      if (s > 0) {
        fired.set("descriptionBoilerplate", {
          strength: s,
          evidence: {
            signal: "descriptionBoilerplate",
            repeatedCount: boiler[i].repeatedCount,
            repeated: boiler[i].repeated,
            ownWords: boiler[i].ownWords,
          },
        });
      }
    }

    // Duration uniformity.
    if (duration && u.durationSec > 0) {
      available.add("durationUniformity");
      const near = Math.abs(u.durationSec - duration.median) <= duration.median * RISK_CONFIG.duration.tolerance;
      if (near && duration.uniformity > 0) {
        fired.set("durationUniformity", {
          strength: duration.uniformity,
          evidence: {
            signal: "durationUniformity",
            durationSec: u.durationSec,
            medianSec: duration.median,
            minSec: duration.min,
            maxSec: duration.max,
            tolerancePct: pct(RISK_CONFIG.duration.tolerance),
          },
        });
      }
    }

    // Upload burst.
    available.add("uploadBurst");
    const burst = bursts[i];
    if (burst.count >= RISK_CONFIG.burst.minUploads) {
      const members = burst.members.map((k) => uploads[k]);
      const dates = members.map((m) => m.publishedAt.slice(0, 10)).sort();
      fired.set("uploadBurst", {
        strength: clamp01(0.4 + (burst.count - RISK_CONFIG.burst.minUploads) * 0.15),
        evidence: {
          signal: "uploadBurst",
          count: burst.count,
          others: members
            .filter((m) => m.videoId !== u.videoId)
            .slice(0, 4)
            .map((m) => ({ ...ref(m), publishedAt: m.publishedAt })),
          from: dates[0],
          to: dates[dates.length - 1],
        },
      });
    }

    // Templated thumbnails: needs enough hashed thumbnails to compare against.
    const thumb = thumbs.byIndex[i];
    if (thumb && thumbs.hashed >= RISK_CONFIG.thumbnail.minHashed) {
      available.add("thumbnailTemplate");
      const { minMatches, from, full } = RISK_CONFIG.thumbnail;
      const share = thumb.matches.length / (thumbs.hashed - 1);
      const s = clamp01((share - from) / (full - from));
      if (thumb.matches.length >= minMatches && s > 0) {
        fired.set("thumbnailTemplate", {
          strength: s,
          evidence: {
            signal: "thumbnailTemplate",
            share,
            matches: thumb.matches.length,
            hashed: thumbs.hashed,
            closest: thumb.closest.slice(0, 3).map((c) => ({
              videoId: uploads[c.index].videoId,
              title: uploads[c.index].title,
              thumbnailUrl: uploads[c.index].thumbnailUrl,
              alike: Math.round(c.alike * 100) / 100,
            })),
          },
        });
      }
    }

    // AI persona on sensitive topics. Needs to know about an AI host: the creator's say-so (checkbox) or a marker
    // in this video's own text. Without either, there is nothing to check ("no-data"), not "clear".
    const marker = aiHostMarker(u.title, u.description);
    const hostKnown = input.aiHost !== undefined || marker !== null;
    if (hostKnown) {
      available.add("aiPersonaSensitive");
      const topics = topicsByVideo[i];
      if ((input.aiHost === true || marker !== null) && topics.length > 0) {
        const { fullShare, minStrength } = RISK_CONFIG.aiPersona;
        fired.set("aiPersonaSensitive", {
          strength: Math.max(minStrength, clamp01(sensitiveShare / fullShare)),
          evidence: {
            signal: "aiPersonaSensitive",
            topics,
            aiHost: input.aiHost === true ? "checkbox" : "description",
            marker,
            sensitiveVideos: topicsByVideo.filter((t) => t.length > 0).length,
            total: uploads.length,
          },
        });
      }
    }

    // Reused-content markers: titles and descriptions always exist, so this can always be checked.
    available.add("reusedMarkers");
    const reused = reusedByVideo[i];
    if (reused.markers.length > 0) {
      const base = clamp01(reused.markers.length / RISK_CONFIG.reusedMarkers.fullAt);
      fired.set("reusedMarkers", {
        strength: reused.commentary ? base * RISK_CONFIG.reusedMarkers.commentaryFactor : base,
        evidence: {
          signal: "reusedMarkers",
          markers: reused.markers,
          commentary: reused.commentary,
          markedVideos: reusedVideos,
          total: uploads.length,
        },
      });
    }

    // Repeated shock themes: a title-level hint that only fires when the theme repeats across the channel.
    available.add("shockTheme");
    const shock = shockByVideo[i];
    if (shock.themes.length > 0 && shockRepeats) {
      fired.set("shockTheme", {
        strength: clamp01(clamp01(shockShare / SHOCK.fullShare) + (shock.celebrityDeath ? SHOCK.celebrityBonus : 0)),
        evidence: { signal: "shockTheme", themes: shock.themes, celebrityDeath: shock.celebrityDeath, themedVideos: shockVideos, total: uploads.length },
      });
    }

    // Caption-based signals, only for videos that have caption metrics.
    const cap = captionsById.get(u.videoId);
    if (cap) {
      if (cap.transcriptNeighbour !== null) {
        available.add("transcriptDuplicate");
        if (cap.transcriptNeighbour >= RISK_CONFIG.transcriptNeighbourMin) {
          const other = cap.transcriptNeighbourId ? uploadsById.get(cap.transcriptNeighbourId) : undefined;
          fired.set("transcriptDuplicate", {
            strength: clamp01(cap.transcriptNeighbour),
            evidence: {
              signal: "transcriptDuplicate",
              similarity: cap.transcriptNeighbour,
              neighbour: other ? ref(other) : null,
            },
          });
        }
      }
      if (cap.wordsPerMinute !== null && u.durationSec > RISK_CONFIG.lowNarration.minDurationSec) {
        available.add("lowNarration");
        const { maxWordsPerMinute } = RISK_CONFIG.lowNarration;
        if (cap.wordsPerMinute < maxWordsPerMinute) {
          const others = [...captionsById.values()]
            .filter((c) => c.videoId !== u.videoId && c.wordsPerMinute !== null)
            .map((c) => c.wordsPerMinute as number);
          fired.set("lowNarration", {
            strength: clamp01(1 - cap.wordsPerMinute / maxWordsPerMinute),
            evidence: {
              signal: "lowNarration",
              wordsPerMinute: cap.wordsPerMinute,
              minutes: u.durationSec / 60,
              channelMedianWpm: others.length ? median(others) : null,
              targetWpm: maxWordsPerMinute,
            },
          });
        }
      }
    }

    // Weighted mean over the signals that had data, so missing inputs don't lower or raise the score.
    let total = 0;
    let got = 0;
    for (const id of available) total += W[id];
    const reasons: Reason[] = [];
    for (const [id, f] of fired) {
      got += W[id] * f.strength;
      reasons.push({ signal: id, strength: f.strength, message: messageFor(f.evidence), fix: fixFor(f.evidence), evidence: f.evidence });
    }
    reasons.sort((a, b) => W[b.signal] * b.strength - W[a.signal] * a.strength || (a.signal < b.signal ? -1 : 1));
    const score = total > 0 ? Math.round((got / total) * 100) : 0;

    // Exact points each fired signal added on the 0..100 scale (they sum to got / total * 100).
    const exactPoints = new Map<SignalId, number>();
    for (const [id, f] of fired) exactPoints.set(id, total > 0 ? ((W[id] * f.strength) / total) * 100 : 0);
    calcs.set(u.videoId, { exactPoints, got, total });

    // Whole-number breakdown: points sum to the score (fired signals only), maxima sum to 100, points <= maxima.
    const { points, maxima } = allocateBreakdown(
      SIGNAL_ORDER.map((id) => (available.has(id) && total > 0 ? (W[id] / total) * 100 : 0)),
      SIGNAL_ORDER.map((id) => exactPoints.get(id) ?? 0),
      score,
    );
    const hintCtx = {
      uploadCount: uploads.length,
      durationKnown: u.durationSec > 0,
      durationUploads: durationUploads,
      cap,
      longEnough: u.durationSec > RISK_CONFIG.lowNarration.minDurationSec,
    };
    const breakdown: SignalBreakdown[] = SIGNAL_ORDER.map((id, k) => {
      const status: SignalStatus = !available.has(id) ? "no-data" : fired.has(id) ? "fired" : "clear";
      return {
        signal: id,
        label: TEXT[id].label,
        status,
        points: points[k],
        maxPoints: maxima[k],
        ...(status === "no-data" ? { unlockedBy: missingDataHint(id, hintCtx) } : {}),
      };
    });

    // Fix first: the biggest contributors, until the video would drop below "medium" (at most 3).
    const ranked = [...exactPoints.entries()].sort(
      (a, b) => b[1] - a[1] || SIGNAL_ORDER.indexOf(a[0]) - SIGNAL_ORDER.indexOf(b[0]),
    );
    const fixFirst: SignalId[] = [];
    let remaining = (got / (total || 1)) * 100;
    for (const [id, pts] of ranked) {
      if (fixFirst.length >= 3 || (fixFirst.length > 0 && remaining < RISK_CONFIG.levels.medium)) break;
      fixFirst.push(id);
      remaining -= pts;
    }
    const scoreAfter = Math.max(0, Math.round(remaining));
    const plan: VideoPlan = { fixFirst, scoreAfter: fixFirst.length ? scoreAfter : score, levelAfter: levelOf(fixFirst.length ? scoreAfter : score) };

    return { videoId: u.videoId, score, level: levelOf(score), reasons, breakdown, plan, inReviewerSet: false, reviewerReasons: [] };
  });

  // Reviewer set: what a human reviewer is most likely to open first.
  const byId = new Map(videos.map((v) => [v.videoId, v]));
  const n = RISK_CONFIG.reviewerPicks;
  const mark = (picked: Upload[], reason: string) => {
    for (const u of picked) {
      const v = byId.get(u.videoId);
      if (!v) continue;
      v.inReviewerSet = true;
      if (!v.reviewerReasons.includes(reason)) v.reviewerReasons.push(reason);
    }
  };
  mark(topBy(uploads, (u) => u.viewCount, n), "most viewed");
  mark(topBy(uploads, (u) => Date.parse(u.publishedAt) || 0, n), "newest");
  if (haveStudio) {
    const withShare = uploads.filter((u) => studioById.has(u.videoId));
    mark(topBy(withShare, (u) => studioById.get(u.videoId)!.watchShare, n), "top watch time");
  }

  // Stable order: riskiest first, ties by video ID.
  videos.sort((a, b) => b.score - a.score || (a.videoId < b.videoId ? -1 : a.videoId > b.videoId ? 1 : 0));

  // Channel summary.
  const reviewed = videos.filter((v) => v.inReviewerSet);
  const basis = reviewed.length > 0 ? reviewed : videos;
  const overallScore = basis.length ? Math.round(basis.reduce((a, v) => a + v.score, 0) / basis.length) : 0;

  const wpmValues = [...captionsById.values()]
    .filter((c) => c.wordsPerMinute !== null && uploadsById.has(c.videoId))
    .map((c) => c.wordsPerMinute as number);

  const { medium, high } = RISK_CONFIG.levels;
  const levels: LevelRange[] = [
    { level: "low", from: 0, to: medium - 1 },
    { level: "medium", from: medium, to: high - 1 },
    { level: "high", from: high, to: 100 },
  ];
  const scoreExplanation =
    reviewed.length > 0
      ? `Each video gets 0–100 from the signals we could check. The overall score is the average of the ${reviewed.length} video${reviewed.length === 1 ? "" : "s"} a reviewer is most likely to open first.`
      : `Each video gets 0–100 from the signals we could check. The overall score is the average of all ${videos.length} video${videos.length === 1 ? "" : "s"}.`;

  const signalBreakdown: ChannelSignal[] = SIGNAL_ORDER.map((id) => {
    let fired = 0;
    let checked = 0;
    let strength = 0;
    for (const v of videos) {
      const b = v.breakdown.find((x) => x.signal === id)!;
      if (b.status !== "no-data") checked++;
      if (b.status === "fired") {
        fired++;
        strength += v.reasons.find((r) => r.signal === id)!.strength;
      }
    }
    return {
      signal: id,
      label: TEXT[id].label,
      weight: W[id],
      videosFired: fired,
      videosChecked: checked,
      averageStrength: fired ? strength / fired : 0,
    };
  });

  // Plan: steps ordered by how much each lowers the overall score, with the running estimate after each.
  const exactOf = (v: VideoRisk, id: SignalId) => calcs.get(v.videoId)?.exactPoints.get(id) ?? 0;
  const gain = (id: SignalId) => basis.reduce((a, v) => a + exactOf(v, id), 0);
  const stepSignals = SIGNAL_ORDER.filter((id) => gain(id) > 0).sort(
    (a, b) => gain(b) - gain(a) || SIGNAL_ORDER.indexOf(a) - SIGNAL_ORDER.indexOf(b),
  );
  const done = new Set<SignalId>();
  const plan: PlanStep[] = stepSignals.slice(0, 5).map((id) => {
    done.add(id);
    const after = basis.length
      ? basis.reduce((a, v) => {
          let removed = 0;
          for (const d of done) removed += exactOf(v, d);
          return a + Math.max(0, v.score - removed);
        }, 0) / basis.length
      : 0;
    const scoreAfter = Math.round(after);
    return {
      signal: id,
      headline: TEXT[id].headline,
      action: TEXT[id].fix,
      videosAffected: videos.filter((v) => v.reasons.some((r) => r.signal === id)).length,
      startWith: [...videos]
        .filter((v) => exactOf(v, id) > 0)
        .sort((a, b) => exactOf(b, id) - exactOf(a, id) || (a.videoId < b.videoId ? -1 : 1))
        .slice(0, 3)
        .map((v) => v.videoId),
      scoreAfter,
      levelAfter: levelOf(scoreAfter),
    };
  });

  // Findings: the signals that cost the channel the most points, with real numbers and examples.
  const totalPoints = (id: SignalId) => videos.reduce((a, v) => a + exactOf(v, id), 0);
  const findingSignals = SIGNAL_ORDER.filter((id) => totalPoints(id) > 0)
    .sort((a, b) => totalPoints(b) - totalPoints(a) || SIGNAL_ORDER.indexOf(a) - SIGNAL_ORDER.indexOf(b))
    .slice(0, 5);
  const findings: Finding[] = findingSignals.map((id) => buildFinding(id, videos, uploadsById, uploads.length, exactOf));

  const avoid: AvoidItem[] = SIGNAL_ORDER.filter((id) => videos.some((v) => v.reasons.some((r) => r.signal === id)))
    .sort((a, b) => W[b] - W[a] || SIGNAL_ORDER.indexOf(a) - SIGNAL_ORDER.indexOf(b))
    .map((id) => ({ signal: id, text: avoidText(id) }));

  return {
    videos,
    summary: {
      overallLevel: levelOf(overallScore),
      overallScore,
      findings,
      levels,
      scoreExplanation,
      signalBreakdown,
      plan,
      avoid,
      inputsUsed,
      inputsNote,
      metrics: { medianWordsPerMinute: wpmValues.length ? Math.round(median(wpmValues)) : null },
    },
  };
}
