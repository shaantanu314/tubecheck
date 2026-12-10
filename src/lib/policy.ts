/**
 * YouTube's named "inauthentic content" buckets, as data for the /policy page and the landing/check copy.
 * Examples are short paraphrases of YouTube's own page (not quotes). Pure TypeScript.
 */
import type { SignalId } from "./risk";

export const POLICY_SOURCE = "https://support.google.com/youtube/answer/1311392?hl=en";

export type PolicyBucket = {
  id: "generic-repetitive" | "reused" | "off-putting" | "ai-persona";
  name: string;
  summary: string;
  notAllowed: string[];
  allowed: string[];
  source: string;
  /** ISO date this entry was last compared with YouTube's page. */
  lastVerified: string;
  /** TubeCheck signals that relate to this bucket. Empty where we don't check it yet. */
  signals: SignalId[];
  /** What to look at yourself where TubeCheck can't check. */
  checkYourself: string[];
};

export const POLICY_BUCKETS: readonly PolicyBucket[] = [
  {
    id: "generic-repetitive",
    name: "Generic or repetitive content",
    summary: "Videos that look made from a template, or feel the same after a few in a row.",
    notAllowed: [
      "Low-value videos with minimal variation",
      "Same characters, situation and outcome every time",
      "Image slideshows or scrolling text with little value",
      "AI content from generic templates with no original insight",
    ],
    allowed: [
      "The same intro and outro with different main content",
      "Series or review channels where each video has its own focus",
    ],
    source: POLICY_SOURCE,
    lastVerified: "2026-12-07",
    signals: ["titleTemplate", "descriptionBoilerplate", "durationUniformity", "uploadBurst", "thumbnailTemplate"],
    checkYourself: [
      "Whether each video has its own point, not just a new topic in the same format.",
      "Whether the visuals are more than slides or scrolling text.",
    ],
  },
  {
    id: "reused",
    name: "Reused content",
    summary: "Content already online that is reposted without significant commentary, changes or added value.",
    notAllowed: [
      "Clip compilations with little narrative",
      "Song compilations by different artists",
      "Content copied with no substantive changes",
      "Promoting others' content, or reading out others' text such as news feeds",
    ],
    allowed: [
      "Clips used for critical review",
      "Reaction videos that comment on the original",
      "Edited footage with an added storyline and commentary",
      "Content that mainly features you",
    ],
    source: POLICY_SOURCE,
    lastVerified: "2026-12-07",
    signals: ["transcriptDuplicate", "lowNarration", "reusedMarkers"],
    checkYourself: [
      "Whether you own or have the right to every clip and track, and whether your commentary is what viewers come for.",
      "Whether your videos are mostly other people's footage with little added.",
    ],
  },
  {
    id: "off-putting",
    name: "Unsatisfying or off-putting content",
    summary: "Emotionally manipulative formulas, copied formats that make videos interchangeable, or content built to shock for views.",
    notAllowed: [
      "Repeated disturbing themes with no cohesive story",
      "Repetitive scenes of animals in exaggerated distress",
      "Unrelated AI clips stitched together to shock",
      "Misleading imagery such as fake disasters or celebrity deaths",
    ],
    allowed: [
      "A cohesive storyline that does not rely on shock",
      "Your own spin on a popular format",
      "AI used to picture an invented character in an original story",
    ],
    source: POLICY_SOURCE,
    lastVerified: "2026-12-07",
    signals: ["shockTheme"],
    checkYourself: [
      "Whether titles and thumbnails promise something the video does not deliver.",
      "Whether the same shocking or distressing theme repeats across many videos.",
    ],
  },
  {
    id: "ai-persona",
    name: "AI personas related to sensitive topics",
    summary: "AI-generated personas presented as human experts giving advice on health, legal, financial or political topics.",
    notAllowed: [
      "An AI \"doctor\" giving diagnoses or health advice",
      "AI hosts giving financial guidance",
      "AI personas giving legal advice or interpreting laws",
    ],
    allowed: [],
    source: POLICY_SOURCE,
    lastVerified: "2026-12-07",
    signals: ["aiPersonaSensitive"],
    checkYourself: [
      "Whether any presenter or voice is AI-made and presented as an expert on health, law, money or politics.",
    ],
  },
];

/** What reviewers may look at on a channel, per YouTube's page (examples, not a complete list). */
export const REVIEWER_LOOKS_AT = [
  "Your channel's main theme",
  "Your most viewed videos",
  "Your newest videos",
  "The videos with the biggest share of watch time",
  "Video metadata: titles, thumbnails and descriptions",
  "The channel's About section",
];

export const POLICY_DISCLAIMER = "Not affiliated with YouTube. Not a guarantee.";

/** Names of the buckets TubeCheck has at least one signal for. */
export function checkedBuckets(): PolicyBucket[] {
  return POLICY_BUCKETS.filter((b) => b.signals.length > 0);
}
