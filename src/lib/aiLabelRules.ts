/**
 * What each platform says about labelling AI content, as data. The UI shows `lastVerified` and `sourceUrl`
 * next to every verdict. Platforms change these rules: update the entry and its date together.
 * Not legal advice.
 */
import type { AiClass } from "./provenance";

/** What a creator can do when a label looks wrong or reach dropped. Only steps the platform has published. */
export type DisputeGuide = {
  /** Plain-language steps, in order. */
  steps: readonly string[];
  /** Cases where changing or appealing doesn't work, and why. Empty when the platform doesn't say. */
  cannotChange: readonly string[];
  /** What we can't promise or didn't research. */
  caveat: string;
  sourceUrl: string;
  /** ISO date the Researcher last read the source. */
  lastVerified: string;
};

/** Meta's account-level AI label (as opposed to the per-post label). Only Instagram and Facebook have one. */
export type ProfileLabelNote = {
  /** What the label is for, in plain words. */
  text: string;
  /** Where the creator switches it on. */
  switchOn: string;
  /** Where to look if they were notified. */
  notified: string;
  /** What is said about appealing. */
  appeal: string;
  /** Wording kept deliberately cautious: adding the label avoids the limit; no promise about reach afterwards. */
  caveat: string;
  sourceUrl: string;
  lastVerified: string;
};

/** Something a news outlet reported that the platform hasn't published rules for. Never used in verdict logic. */
export type ReportedItem = {
  text: string;
  /** Who reported it. */
  reportedBy: string;
  sourceUrl: string;
  lastVerified: string;
};

export type PlatformId = "youtube" | "instagram" | "facebook" | "tiktok";

/** What a platform says about one kind of audio. `text` is the plain-words rule; the source and date are shown on the verdict. */
export type AudioRule = {
  text: string;
  sourceUrl: string;
  lastVerified: string;
};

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
  /** Synthetic voice and AI music: what the platform's rule says, with its own source and date. */
  audio: { voice: AudioRule; music: AudioRule };
  /** Exactly where the creator ticks the disclosure. */
  toggle: string;
  /** "Label wrong, or reach dropped?" guide shown on /label-check. */
  disputeSteps: DisputeGuide;
  /** Account-level AI label, where the platform has one. */
  profileLabel?: ProfileLabelNote;
  /** Reported by the press, no rules published. Shown as "reported", never used in the verdict. */
  reported?: readonly ReportedItem[];
  sourceUrl: string;
  /** ISO date the Researcher last checked this entry against the source. */
  lastVerified: string;
};

export const RULES_LAST_VERIFIED = "2026-12-04";
/** The profile-label entries were read on the 9 Dec research run. */
export const PROFILE_LABEL_VERIFIED = "2026-12-09";

const TECHCRUNCH_META_AI = "https://techcrunch.com/2026/12/02/instagram-cracks-down-on-undisclosed-realistic-ai-generated-content/";

/** TechCrunch mentions these two Instagram features without dates or rules, so they are shown as "reported". */
const META_REPORTED: readonly ReportedItem[] = [
  {
    text: "Reported by TechCrunch, no rules published: Instagram will warn before posting when a file carries industry-standard AI signals.",
    reportedBy: "TechCrunch",
    sourceUrl: TECHCRUNCH_META_AI,
    lastVerified: PROFILE_LABEL_VERIFIED,
  },
  {
    text: "Reported by TechCrunch, no rules published: a “Captured with a camera” label.",
    reportedBy: "TechCrunch",
    sourceUrl: TECHCRUNCH_META_AI,
    lastVerified: PROFILE_LABEL_VERIFIED,
  },
];
/** The voice and music entries were read a day later than the rest of the table. */
export const AUDIO_RULES_VERIFIED = "2026-12-05";

/** Where a TTS rule isn't stated, the answer is "no platform rule found", not "allowed". */
export const NO_TTS_RULE = "no platform rule found; disclose if a listener could mistake it for a real person";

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
    audio: {
      voice: {
        text: "Disclose a voice that makes a real person appear to say something they didn't. Cloning your own voice for voice-overs or dubs, and voice or audio repair, are minor edits that need no disclosure. The page doesn't name text-to-speech narration, so a generic synthetic voice is exempt unless it imitates a real person.",
        sourceUrl: "https://support.google.com/youtube/answer/14328491",
        lastVerified: AUDIO_RULES_VERIFIED,
      },
      music: {
        text: "Disclose music that the video is mainly about when it was made with AI. For music partners YouTube sorts tracks into Fully, Partly or No generative AI (a track downloaded from a text-to-music generator is Fully; AI mastering and pitch correction are No).",
        sourceUrl: "https://support.google.com/youtube/answer/17124251",
        lastVerified: AUDIO_RULES_VERIFIED,
      },
    },
    toggle: "YouTube Studio → Upload → Details → “Altered or synthetic content” (shown as “AI use” in some versions)",
    disputeSteps: {
      steps: [
        "Open the video in YouTube Studio and go to its Details, where you answered the AI disclosure survey.",
        "In most cases you can change the disclosure by selecting No in the AI disclosure survey, if the content isn't realistic altered or synthetic content.",
        "If the content really is realistic and AI-made or AI-changed, leave the disclosure on.",
      ],
      cannotChange: [
        "Content made with YouTube's own AI tools.",
        "Content that carries C2PA metadata.",
        "Content YouTube has manually reviewed.",
      ],
      caveat: "For those cases YouTube says the label can't be adjusted, so changing it is pointless: disclose correctly next time instead.",
      sourceUrl: "https://support.google.com/youtube/answer/14328491",
      lastVerified: "2026-12-05",
    },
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
    audio: {
      voice: {
        text: "Meta's rule covers audio someone could reasonably mistake for a real recording. It doesn't name text-to-speech: no platform rule found for a generic synthetic voice.",
        sourceUrl: "https://techcrunch.com/2026/12/02/instagram-cracks-down-on-undisclosed-realistic-ai-generated-content/",
        lastVerified: AUDIO_RULES_VERIFIED,
      },
      music: {
        text: "Meta's rule covers audio someone could reasonably mistake for a real recording. It doesn't single out AI music as a focus: no platform rule found.",
        sourceUrl: "https://techcrunch.com/2026/12/02/instagram-cracks-down-on-undisclosed-realistic-ai-generated-content/",
        lastVerified: AUDIO_RULES_VERIFIED,
      },
    },
    toggle: "Instagram → new post → Advanced settings → “AI label”",
    disputeSteps: {
      steps: [
        "Instagram notifies profiles it thinks feature an AI-generated person and lack the label. Check your notifications.",
        "Open Account Status to see which recommendation limits apply to you.",
        "If the content is AI and the label applies, add the label. Instagram says adding it also restores eligibility.",
        "If a limit was made in error, appeal it from Account Status.",
        "Requests to review a single post have been answered in about 3 days. Meta's help article for this wasn't read for this guide, so no further steps are given.",
      ],
      cannotChange: [],
      caveat: "Meta does not say what evidence it wants; we can't promise an outcome.",
      sourceUrl: "https://creators.instagram.com/blog/ai-generated-profile-label",
      lastVerified: "2026-12-05",
    },
    profileLabel: {
      text: "Instagram's “AI-generated profile” label is for profiles that feature an AI-generated person rather than a human. Creators who simply use AI tools as part of their creative process don't need to add it.",
      switchOn: "Instagram → Edit profile → toggle “AI-generated profile”",
      notified: "Instagram notifies profiles it detects as unlabelled. Check Account Status to see any limits on your profile.",
      appeal: "You can appeal a limit from Account Status if you think it was made in error.",
      caveat: "Instagram says unlabelled profiles it detects “may see limits to their profile's reach”; labelled profiles see no reach change. Adding the label avoids that limit. We can't promise what happens to reach afterwards.",
      sourceUrl: "https://creators.instagram.com/blog/ai-generated-profile-label",
      lastVerified: PROFILE_LABEL_VERIFIED,
    },
    reported: META_REPORTED,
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
    audio: {
      voice: {
        text: "Meta's rule covers audio someone could reasonably mistake for a real recording. It doesn't name text-to-speech: no platform rule found for a generic synthetic voice.",
        sourceUrl: "https://www.engadget.com/2333080/meta-will-start-penalizing-accounts-that-dont-label-realistic-ai-content/",
        lastVerified: AUDIO_RULES_VERIFIED,
      },
      music: {
        text: "Meta's rule covers audio someone could reasonably mistake for a real recording. It doesn't single out AI music as a focus: no platform rule found.",
        sourceUrl: "https://www.engadget.com/2333080/meta-will-start-penalizing-accounts-that-dont-label-realistic-ai-content/",
        lastVerified: AUDIO_RULES_VERIFIED,
      },
    },
    toggle: "Facebook → create post → “AI label” in the post settings",
    disputeSteps: {
      steps: [
        "Meta applies one AI-label rule across Instagram and Facebook. The only dispute steps Meta has published that we have read are Instagram's (see Instagram above).",
      ],
      cannotChange: [],
      caveat: "We haven't researched Facebook's own screens, so no Facebook-specific steps are given. Meta does not say what evidence it wants; we can't promise an outcome.",
      sourceUrl: "https://creators.instagram.com/blog/ai-generated-profile-label",
      lastVerified: "2026-12-05",
    },
    profileLabel: {
      text: "Facebook has a matching “AI-generated Page” label for Pages that post AI-generated people.",
      switchOn: "We haven't read Facebook's own steps for switching on the “AI-generated Page” label, so none are given here. Check Meta's help for Pages.",
      notified: "We haven't read where Facebook shows a notice to Pages. Instagram's is in Account Status.",
      appeal: "We haven't read Meta's appeal route for Pages. For Instagram profiles, appeals go through Account Status.",
      caveat: "Adding the label avoids the recommendation limit Meta describes for unlabelled realistic AI content. We can't promise what happens to reach afterwards.",
      sourceUrl: TECHCRUNCH_META_AI,
      lastVerified: PROFILE_LABEL_VERIFIED,
    },
    reported: META_REPORTED,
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
    audio: {
      voice: {
        text: "TikTok asks for a label on AI content with realistic images, audio or video. It gives no text-to-speech-specific rule: no platform rule found for a generic synthetic voice.",
        sourceUrl: "https://support.tiktok.com/en/using-tiktok/creating-videos/ai-generated-content",
        lastVerified: AUDIO_RULES_VERIFIED,
      },
      music: {
        text: "AI-generated content with realistic audio must be labelled, which includes AI music that is the focus of the video.",
        sourceUrl: "https://support.tiktok.com/en/using-tiktok/creating-videos/ai-generated-content",
        lastVerified: AUDIO_RULES_VERIFIED,
      },
    },
    toggle: "TikTok → post screen → More options → “AI-generated content”",
    disputeSteps: {
      steps: ["TikTok: see TikTok's own help for how to dispute a label."],
      cannotChange: ["Labels added from C2PA or TikTok's own AI effects can't be removed."],
      caveat: "We haven't researched TikTok's dispute flow yet.",
      sourceUrl: "https://support.tiktok.com/en/using-tiktok/creating-videos/ai-generated-content",
      lastVerified: "2026-12-05",
    },
    sourceUrl: "https://support.tiktok.com/en/using-tiktok/creating-videos/ai-generated-content",
    lastVerified: RULES_LAST_VERIFIED,
  },
};

export const PLATFORM_ORDER: readonly PlatformId[] = ["youtube", "instagram", "facebook", "tiktok"];
