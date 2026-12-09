/**
 * About-section check: what a YouTube reviewer reads first on the channel page.
 *
 * Pure TypeScript with no Node, DB or network imports, so it runs in the browser. It is advice only: the About
 * text is not part of the 0–100 score. The word lists are English; for other scripts only the length check runs.
 */
import type { Upload } from "./youtube";

export const ABOUT_CONFIG = {
  /** Shorter than this (after trimming) and the About says almost nothing. */
  minChars: 100,
  /** Title words considered when comparing the About with what the videos cover. */
  topTitleTerms: 12,
  /** Needs at least this many distinct title words and uploads before a mismatch is judged. */
  minTitleTerms: 6,
  minUploads: 5,
  /** At most this many of the top title words may appear in the About before it counts as a mismatch. */
  mismatchMaxMatches: 1,
  /** Below this share of Latin letters, the word-based checks are skipped. */
  minLatinShare: 0.5,
} as const;

export type AboutFindingId = "empty" | "short" | "no-maker" | "automation" | "topic-mismatch";

export type AboutFinding = {
  id: AboutFindingId;
  /** One line saying what the reviewer sees. */
  label: string;
  /** One-line fix. */
  fix: string;
};

export type AboutResult = {
  /** The About text as the reviewer reads it, trimmed. */
  text: string;
  findings: AboutFinding[];
  /** False when the word-based checks were skipped because the text is mostly not in Latin script. */
  languageChecked: boolean;
};

export const ABOUT_OUTLINE: readonly string[] = [
  "Who you are: your name, team or studio, and where you are based if it helps.",
  "What each video adds: your own research, voice, footage, commentary or editing that is not in the source material.",
  "How you make it: the tools and steps, including any AI voice or visuals and what you check by hand.",
];

const MAKER_RE =
  /\b(i|i'm|im|i've|me|my|we|we're|we've|our|us|team|studio|founder|founders|creator|creators|host|hosted|hosts|produced|presented|written|made|created|run|ran|owner|editor|narrator|narrated|filmmaker|journalist|channel by)\b/i;

const AUTOMATION_PATTERNS: readonly RegExp[] = [
  /\bai[- ]?(generated|made|created|written|powered|voice[ds]?|narrated|produced)\b/i,
  /\b(generated|made|created|written|produced|narrated) (by|with|using) (ai|artificial intelligence|chatgpt|gpt|a\.i\.)\b/i,
  /\bautomat(ed|ic|ically|ion)\b/i,
  /\b(daily|every day|everyday)\s+(uploads?|videos?)\b/i,
  /\buploads?\s+(daily|every day|everyday|every \d+ hours)\b/i,
  /\bnew (videos?|shorts) (daily|every day|everyday)\b/i,
  /\bcompilations?\b/i,
  /\b24\s*\/\s*7\b/,
  /\bnon[- ]?stop\b/i,
];

const STOPWORDS = new Set(
  (
    "about after again also been before being both could does doing down during each from have having here into just " +
    "like make made more most much only other over same should some such than that their them then there these they " +
    "this those through under very want were what when where which while will with would your yours youre video videos " +
    "channel watch subscribe best new top how why the and for you our are but not all any can its was who"
  ).split(" "),
);

function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z][a-z'-]{3,}/g) ?? []).map((w) => w.replace(/^['-]+|['-]+$/g, "")).filter((w) => w.length >= 4 && !STOPWORDS.has(w));
}

/** Share of letters that are Latin (0 when there are no letters). */
function latinShare(text: string): number {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return 0;
  const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c)).length;
  return latin / letters.length;
}

function topTitleTerms(uploads: readonly Pick<Upload, "title">[]): string[] {
  const counts = new Map<string, number>();
  for (const u of uploads) {
    for (const w of new Set(words(u.title))) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, ABOUT_CONFIG.topTitleTerms)
    .map(([w]) => w);
}

/** Checks the channel's About text against what a reviewer looks for. Never throws. */
export function aboutCheck(description: string, uploads: readonly Pick<Upload, "title">[]): AboutResult {
  const text = (description ?? "").trim();
  const findings: AboutFinding[] = [];

  if (text.length === 0) {
    findings.push({
      id: "empty",
      label: "Your About section is empty, so the reviewer learns nothing about the channel before opening a video.",
      fix: "Write two or three sentences: who makes the videos, what each one adds, and how you make them.",
    });
    return { text, findings, languageChecked: true };
  }

  if (text.length < ABOUT_CONFIG.minChars) {
    findings.push({
      id: "short",
      label: `Your About is only ${text.length} characters, too short to show who is behind the channel.`,
      fix: `Expand it to at least ${ABOUT_CONFIG.minChars} characters using the outline below.`,
    });
  }

  const languageChecked = latinShare(text) >= ABOUT_CONFIG.minLatinShare;
  if (!languageChecked) return { text, findings, languageChecked };

  if (!MAKER_RE.test(text)) {
    findings.push({
      id: "no-maker",
      label: "Nothing says who makes the videos (no person, team or studio).",
      fix: "Add who you are, for example “I write and record every video” or “We are a two-person studio”.",
    });
  }

  const hit = AUTOMATION_PATTERNS.map((re) => re.exec(text)?.[0]).find((m): m is string => !!m);
  if (hit) {
    findings.push({
      id: "automation",
      label: `The wording “${hit.trim()}” reads as mass production, which is what the review looks for.`,
      fix: "Describe what you add to each video instead of how often or how automatically you publish.",
    });
  }

  const terms = topTitleTerms(uploads);
  if (uploads.length >= ABOUT_CONFIG.minUploads && terms.length >= ABOUT_CONFIG.minTitleTerms) {
    const about = new Set(words(text));
    const matches = terms.filter((t) => about.has(t)).length;
    if (matches <= ABOUT_CONFIG.mismatchMaxMatches) {
      findings.push({
        id: "topic-mismatch",
        label: `Your About barely mentions what your titles cover (“${terms.slice(0, 3).join("”, “")}”…).`,
        fix: "Say in the About what the channel is about, in the same words your videos use.",
      });
    }
  }

  return { text, findings, languageChecked };
}
