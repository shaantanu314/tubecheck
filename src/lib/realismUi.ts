/**
 * How the AI look result is shown and how it pre-fills the questionnaire. Pure functions.
 * Copy never suggests changing the picture so that the AI rates it "stylised": for anything unsure the advice is to disclose.
 */
import type { Answers } from "./aiLabelVerdict";
import type { RealismResponse } from "./realismTypes";

export const REALISM_LABELS = {
  photorealistic: "Looks real",
  stylised: "Clearly stylised",
  borderline: "Borderline",
} as const;

export const OPINION_NOTE = "AI opinion, not a platform decision";

/** The one place the page says what leaves the device. Shown beside the button. */
export const SEND_DISCLOSURE =
  "Sends up to 3 small pictures (downscaled to 768 px or less) taken from this file to an AI service. Not the file, not the audio, not the file name. This is the one step on this page that leaves your device, and it only runs when you click.";

export const BORDERLINE_ADVICE = "Unclear: treat it as realistic and disclose if you're unsure.";

/** Result summary after an AI look, kept next to the answers so the Markdown export can mention it. */
export type AiLook = Pick<RealismResponse, "realism" | "reason" | "confidence" | "unclear">;

export function toAiLook(r: RealismResponse): AiLook {
  return { realism: r.realism, reason: r.reason, confidence: r.confidence, unclear: r.unclear };
}

/**
 * Pre-selects the questionnaire from the AI's rating. The user can change every answer afterwards and the verdict
 * follows their final answer. `borderline` (and an unusable reply) leaves the realism questions as they were, so an
 * unanswered question stays unanswered and the verdict says to treat it as realistic.
 */
export function prefillAnswers(answers: Answers, r: RealismResponse): Answers {
  if (r.unclear || r.realism === "borderline") return { ...answers, aiLookBorderline: true };
  const { aiLookBorderline: _drop, ...rest } = answers;
  void _drop;
  if (r.realism === "stylised") return { ...rest, mistakable: false, realPerson: false };
  return { ...rest, mistakable: r.mistakableForReal, realPerson: r.hasRealisticPerson };
}
