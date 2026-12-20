/**
 * "Does my account need Meta's AI-generated profile label?" Two yes/no questions in, one of three outcomes out.
 * This is separate from the per-file verdicts in `aiLabelVerdict.ts`: the profile rule is about who appears in the
 * profile, not about a file. It never suggests removing or hiding AI signals.
 */

export type ProfileAnswers = {
  /** "Does the profile show an AI-generated person presented as a person?" */
  aiPerson: boolean | null;
  /** "Do you appear as yourself and only use AI tools?" */
  yourself: boolean | null;
};

export const EMPTY_PROFILE_ANSWERS: ProfileAnswers = { aiPerson: null, yourself: null };

export type ProfileOutcome = "label-needed" | "not-needed" | "unclear";

export const PROFILE_OUTCOME_LABELS: Record<ProfileOutcome, string> = {
  "label-needed": "label needed",
  "not-needed": "not needed (AI tools only)",
  unclear: "unclear (describe: AI avatar/host)",
};

export const PROFILE_OUTCOME_DETAIL: Record<ProfileOutcome, string> = {
  "label-needed": "Your profile features an AI-generated person presented as a person. Meta's rule says to switch the label on.",
  "not-needed": "You appear as yourself and use AI as a tool. Meta says creators who simply use AI tools as part of their creative process don't need the profile label. Posts that look like real recordings still follow the post-level rule.",
  unclear: "Your answers don't fit either case Meta describes, for example an AI avatar or AI host. Describe what your profile shows and check Meta's wording before you decide. If in doubt, adding the label is the safer choice.",
};

/** Null until both questions are answered. */
export function profileOutcome(a: ProfileAnswers): ProfileOutcome | null {
  if (a.aiPerson === null || a.yourself === null) return null;
  if (a.aiPerson && !a.yourself) return "label-needed";
  if (!a.aiPerson && a.yourself) return "not-needed";
  return "unclear";
}
