/**
 * "Does this use someone else's footage or audio?": four self-check questions mapped to an outcome.
 * A self-check against YouTube's published wording, not a prediction. Pure TypeScript, runs in the browser.
 */

export type BorrowedShare = "none" | "quarter" | "half" | "most";
export type BorrowedOutcome = "looks-original" | "borderline" | "looks-reused";

export type BorrowedAnswers = {
  share: BorrowedShare;
  /** Adds own voice or on-screen commentary. */
  ownCommentary: boolean;
  /** A change beyond trim, crop, filter or speed. */
  changeBeyondBasic: boolean;
  /** The same edit recipe is used on every upload. */
  sameRecipe: boolean;
};

export type BorrowedResult = {
  outcome: BorrowedOutcome;
  label: string;
  /** One line per answer, in question order. */
  reasons: string[];
};

export const BORROWED_SHARE_OPTIONS: readonly { value: BorrowedShare; label: string }[] = [
  { value: "none", label: "None" },
  { value: "quarter", label: "Under a quarter" },
  { value: "half", label: "About half" },
  { value: "most", label: "Most of it" },
];

export const BORROWED_OUTCOME_LABEL: Record<BorrowedOutcome, string> = {
  "looks-original": "Looks original",
  borderline: "Borderline",
  "looks-reused": "Looks like reused content",
};

/** YouTube's three examples of changes that are not enough (SEJ, 1 Oct 2026). */
export const BORROWED_NOT_ENOUGH: readonly string[] = [
  "Voice-over that only describes what is on screen",
  "Minor technical edits",
  "Template-based bulk changes",
];

export const BORROWED_DISCLAIMER =
  "This is a self-check against YouTube's published wording, not a prediction of what YouTube will decide.";

const SHARE_POINTS: Record<BorrowedShare, number> = { none: 0, quarter: 1, half: 2, most: 3 };
const SHARE_TEXT: Record<BorrowedShare, string> = {
  none: "No borrowed footage or audio, so the reused-content question does not arise for this part.",
  quarter: "Under a quarter of the video is borrowed: a small share.",
  half: "About half of the video is borrowed: a large share, so what you change matters.",
  most: "Most of the video is borrowed: YouTube looks hardest at what you changed.",
};

export function assessBorrowed(a: BorrowedAnswers): BorrowedResult {
  const reasons = [
    SHARE_TEXT[a.share],
    a.ownCommentary
      ? "You add your own voice or on-screen commentary: this counts in your favour."
      : "No voice or commentary of your own: nothing of yours is added on top.",
    a.changeBeyondBasic
      ? "You change more than trim, crop, filter or speed: a real change."
      : "Only trim, crop, filter or speed changes: YouTube names minor technical edits as not enough.",
    a.sameRecipe
      ? "The same edit recipe is used on every upload: YouTube names template-based bulk changes as not enough."
      : "Each upload is edited differently: no bulk template.",
  ];
  const points =
    SHARE_POINTS[a.share] + (a.ownCommentary ? 0 : 1) + (a.changeBeyondBasic ? 0 : 2) + (a.sameRecipe ? 1 : 0);
  const outcome: BorrowedOutcome =
    a.share === "none" || points <= 1 ? "looks-original" : points >= 5 ? "looks-reused" : "borderline";
  return { outcome, label: BORROWED_OUTCOME_LABEL[outcome], reasons };
}

export const DEFAULT_BORROWED_ANSWERS: BorrowedAnswers = {
  share: "quarter",
  ownCommentary: true,
  changeBeyondBasic: true,
  sameRecipe: false,
};

/** Markdown block for "Copy as Markdown": the answers and the outcome, usable as appeal notes. */
export function borrowedToMarkdown(a: BorrowedAnswers, r: BorrowedResult): string {
  const share = BORROWED_SHARE_OPTIONS.find((o) => o.value === a.share)?.label ?? a.share;
  const yn = (b: boolean) => (b ? "yes" : "no");
  return [
    "## Borrowed footage or audio (self-check)",
    "",
    `- Share of borrowed footage: ${share.toLowerCase()}`,
    `- Own voice or on-screen commentary: ${yn(a.ownCommentary)}`,
    `- Change beyond trim, crop, filter or speed: ${yn(a.changeBeyondBasic)}`,
    `- Same edit recipe on every upload: ${yn(a.sameRecipe)}`,
    `- Result: ${r.label}`,
    ...r.reasons.map((x) => `  - ${x}`),
    `- ${BORROWED_DISCLAIMER}`,
  ].join("\n");
}
