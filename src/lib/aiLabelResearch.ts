/**
 * What is known about AI labels and audience reaction, as data for the "What the research says" box on
 * /label-check. Each item carries its source and the date the Researcher read it (`lastVerified`). Update the
 * entry and its date together. This is limited evidence, not YouTube or Instagram production data.
 */

export type ResearchItem = {
  id: "platform-statement" | "viewer-engagement" | "wording-effect";
  heading: string;
  text: string;
  sources: readonly { label: string; url: string }[];
  /** ISO date the source was last read. */
  lastVerified: string;
};

export const LABEL_RESEARCH: readonly ResearchItem[] = [
  {
    id: "platform-statement",
    heading: "What the platforms say",
    text: "YouTube: “Disclosing AI content alone won't limit a video's audience or impact its eligibility to earn money.” Not disclosing, again and again, can lead to manual labels, removal or YouTube Partner Program suspension. A secondary source notes that no major platform has said it demotes posts just for carrying an AI label. Instagram works differently: it is unlabelled realistic content that gets limited, not the labelled kind.",
    sources: [
      { label: "YouTube Help", url: "https://support.google.com/youtube/answer/14328491" },
      { label: "Kapwing", url: "https://www.kapwing.com/resources/when-should-you-label-videos-as-ai/" },
    ],
    lastVerified: "2026-12-05",
  },
  {
    id: "viewer-engagement",
    heading: "What viewers do",
    text: "A controlled study of about 700 people (Copenhagen Business School, Electronic Markets, Aug 2026) found labelled content got less engagement: “AI-generated” about 46 points lower on emotional posts and 27 on rational ones; “AI-enhanced” about 24 and 13 lower. This was a lab study, not YouTube or Instagram data.",
    sources: [{ label: "Copenhagen Business School", url: "https://www.cbs.dk/en/latest/ai-labels-reduce-social-media-engagement" }],
    lastVerified: "2026-12-05",
  },
  {
    id: "wording-effect",
    heading: "Does the wording matter?",
    text: "A USC study of about 1 million TikTok posts around the 2023 AI-disclosure mandate found that disclosure lowers engagement because viewers infer less effort. A disclosure written by the creator that said which parts used AI weakened that effect compared with a generic platform label. The data is older and from TikTok only.",
    sources: [{ label: "Stanford Social Innovation Review summary", url: "https://ssir.org/articles/entry/ai-disclosures-social-media-disengagement" }],
    lastVerified: "2026-12-05",
  },
];

export const RESEARCH_SUMMARY =
  "Evidence is limited and not from YouTube/Instagram production data; labels can cost some engagement, hiding AI use risks more.";

/** For channels with illustrated, cartoon or obviously fantastical work. The rules turn on realism, not on a trick. */
export const STYLE_NOTE =
  "If your work is clearly non-realistic (illustrated, cartoon, obviously fantastical), the platforms' rules say no label is needed, and the verdicts above already reflect that. Don't make realistic content look stylised just to avoid a label, and don't leave out the disclosure when a viewer could take it for real.";

export const CAPTION_TOGGLE_NOTE =
  "The caption doesn't replace the platform's AI setting. Switch that on too (see “Where to set it” on each card).";
