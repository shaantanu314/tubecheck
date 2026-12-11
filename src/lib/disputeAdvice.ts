/**
 * "My label looks wrong" helper. Pure function over a platform verdict and whether the file carries AI signals.
 * It tells the creator whether the label is probably right, whether an appeal makes sense, or that the file needs
 * checking first. It never suggests removing, hiding or rewriting AI metadata.
 */
import type { Verdict } from "./aiLabelVerdict";

export type DisputeKind = "probably-right" | "can-appeal" | "check-file";

export type DisputeAdvice = { kind: DisputeKind; headline: string; detail: string };

/** What to gather before any appeal. #101's provenance record panel holds the same items when it is available. */
export const GATHER_CHECKLIST: readonly string[] = [
  "The source files (the original clips, photos or audio, not just the export)",
  "The tools and models you used, with the dates",
  "What you disclosed: whether the AI toggle was on, and the caption you wrote",
  "A link to the post",
];

const ADVICE: Record<DisputeKind, DisputeAdvice> = {
  "probably-right": {
    kind: "probably-right",
    headline: "The label is probably right: disclose and move on.",
    detail: "Your file or your answers say AI made or changed realistic content. Disclose it on the platform and keep a record of what you made.",
  },
  "can-appeal": {
    kind: "can-appeal",
    headline: "You can appeal.",
    detail: "Nothing in the file says AI was used, and you describe the content as not AI or as a minor edit. Gather the items below first. We can't promise an outcome.",
  },
  "check-file": {
    kind: "check-file",
    headline: "Check the file first.",
    detail: "There isn't enough to tell. Drop the exact file that was posted above and answer the questions, then come back to this.",
  },
};

/**
 * @param verdict this platform's verdict from the label check
 * @param signalsFound whether the file carries any AI signal (C2PA or IPTC says AI made or changed it); `null` if no file was read
 */
export function disputeAdvice(verdict: Verdict, signalsFound: boolean | null): DisputeAdvice {
  if (verdict === "auto-label-permanent" || verdict === "auto-label-likely" || verdict === "must-disclose") return ADVICE["probably-right"];
  if (verdict === "no-label-needed" && signalsFound === false) return ADVICE["can-appeal"];
  return ADVICE["check-file"];
}

const KIND_RANK: Record<DisputeKind, number> = { "probably-right": 3, "check-file": 2, "can-appeal": 1 };

/** One piece of advice for a set of platform verdicts: the cautious one wins ("probably right" beats "can appeal"). */
export function disputeAdviceForAll(verdicts: readonly Verdict[], signalsFound: boolean | null): DisputeAdvice {
  const all = (verdicts.length > 0 ? verdicts : (["unclear"] as const)).map((v) => disputeAdvice(v, signalsFound));
  return all.reduce((a, b) => (KIND_RANK[b.kind] > KIND_RANK[a.kind] ? b : a));
}
