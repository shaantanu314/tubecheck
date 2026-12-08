/**
 * What each platform says about labelling AI content, as data. The UI shows `lastVerified` and `sourceUrl`
 * next to every verdict. Platforms change these rules: update the entry and its date together.
 * Not legal advice.
 */
import type { AiClass } from "./provenance";

export type PlatformId = "youtube" | "instagram" | "facebook" | "tiktok";

export type AiLabelRule = {
  id: PlatformId;
  name: string;
  /** What has to be disclosed. */
  rule: string;
  /** What does not need a label. */
  exemptions: readonly string[];
  /** Which embedded signals the platform reads to label a file automatically. */
  autoLabel: {
    reads: readonly ("c2pa" | "iptc")[];
    /** Source classes whose C2PA label can't be changed once applied (only when `reads` has "c2pa"). */
    permanentFor: readonly AiClass[];
    text: string;
  };
  /** Whether an applied label can be removed. */
  permanence: string;
  /** What happens when AI content isn't disclosed. */
  consequences: string;
  /** Exactly where the creator ticks the disclosure. */
  toggle: string;
  sourceUrl: string;
  /** ISO date the Researcher last checked this entry against the source. */
  lastVerified: string;
};

export const RULES_LAST_VERIFIED = "2026-12-04";

export const AI_LABEL_RULES: Record<PlatformId, AiLabelRule> = {
  youtube: {
    id: "youtube",
    name: "YouTube",
    rule: "Disclose realistic altered or synthetic content: a real person saying or doing something they didn't, altered real events or places, realistic scenes that didn't happen, or AI music as the focus.",
    exemptions: [
      "Clearly non-realistic or stylised content",
      "Minor aesthetic edits (filters, blur, upscaling)",
      "AI-written scripts, thumbnails or captions",
      "Cloning your own voice for a voice-over",
    ],
    autoLabel: {
      reads: ["c2pa"],
      permanentFor: ["fully-ai"],
      text: "YouTube adds the label itself (since May 2026) when a file carries C2PA Content Credentials, or when it uses YouTube's own AI tools.",
    },
    permanence: "Labels from C2PA “fully AI” and from YouTube's own AI tools can't be adjusted.",
    consequences: "A label doesn't hurt reach or monetisation. Repeatedly not disclosing can lead to content removal or YouTube Partner Program suspension.",
    toggle: "YouTube Studio → Upload → Details → “Altered or synthetic content” (shown as “AI use” in some versions)",
    sourceUrl: "https://support.google.com/youtube/answer/14328491",
    lastVerified: RULES_LAST_VERIFIED,
  },
  instagram: {
    id: "instagram",
    name: "Instagram",
    rule: "Label anything someone could reasonably mistake for a real photo, video or audio recording (rule in force since 2 Dec 2026).",
    exemptions: ["Clearly stylised content (cartoons, illustration, obvious art)", "Minor AI edits that don't change what's shown"],
    autoLabel: {
      reads: ["iptc"],
      permanentFor: [],
      text: "Instagram reads the IPTC DigitalSourceType in a file's metadata and can label it automatically.",
    },
    permanence: "Not stated by Instagram. Review requests are answered in about 3 days.",
    consequences: "Unlabelled realistic AI content is not recommended to people who don't follow you. Repeat offences can cost recommendations for the whole profile.",
    toggle: "Instagram → new post → Advanced settings → “AI label”",
    sourceUrl: "https://techcrunch.com/2026/12/02/instagram-cracks-down-on-undisclosed-realistic-ai-generated-content/",
    lastVerified: RULES_LAST_VERIFIED,
  },
  facebook: {
    id: "facebook",
    name: "Facebook",
    rule: "Label anything someone could reasonably mistake for a real photo, video or audio recording (same Meta rule as Instagram).",
    exemptions: ["Clearly stylised content", "Minor AI edits that don't change what's shown"],
    autoLabel: {
      reads: ["iptc"],
      permanentFor: [],
      text: "Meta reads the IPTC DigitalSourceType in a file's metadata and can label it automatically.",
    },
    permanence: "Not stated by Meta. Pages that repeatedly post unlabelled AI content can get an “AI-generated Page” label.",
    consequences: "Unlabelled realistic AI content is not recommended to non-followers; repeat offences can cost recommendations at profile level.",
    toggle: "Facebook → create post → “AI label” in the post settings",
    sourceUrl: "https://www.engadget.com/2333080/meta-will-start-penalizing-accounts-that-dont-label-realistic-ai-content/",
    lastVerified: RULES_LAST_VERIFIED,
  },
  tiktok: {
    id: "tiktok",
    name: "TikTok",
    rule: "Label all AI-generated content that shows realistic images, audio or video.",
    exemptions: ["Clearly non-realistic content"],
    autoLabel: {
      reads: ["c2pa"],
      permanentFor: ["fully-ai", "edited-with-ai"],
      text: "TikTok labels files that carry C2PA Content Credentials and content made with TikTok's own AI effects.",
    },
    permanence: "Labels added from C2PA or TikTok effects can't be removed.",
    consequences: "Unlabelled AI content can be removed.",
    toggle: "TikTok → post screen → More options → “AI-generated content”",
    sourceUrl: "https://support.tiktok.com/en/using-tiktok/creating-videos/ai-generated-content",
    lastVerified: RULES_LAST_VERIFIED,
  },
};

export const PLATFORM_ORDER: readonly PlatformId[] = ["youtube", "instagram", "facebook", "tiktok"];
