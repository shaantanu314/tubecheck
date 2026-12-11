/**
 * "Do I have to tick the AI box, and what happens if I don't?" Pure function over the file's signals, the
 * creator's answers and the rules table. Advice is always to disclose when disclosure is needed. Nothing here
 * suggests hiding, removing or rewriting AI metadata.
 */
import { AI_LABEL_RULES, NO_TTS_RULE, PLATFORM_ORDER, RULES_LAST_VERIFIED, type AiLabelRule, type AudioRule, type PlatformId } from "./aiLabelRules";
import { classifySourceType, strongestClass, type AiClass, type ProvenanceSignals } from "./provenance";

export type Verdict = "auto-label-permanent" | "auto-label-likely" | "must-disclose" | "no-label-needed" | "unclear";

/** What AI did, in the creator's words. */
export type AiRole = "fully-ai" | "edited-major" | "edited-minor" | "support-only";

/** Is the voice synthetic, and whose does it sound like? */
export type VoiceKind = "none" | "generic-tts" | "own-clone" | "imitates-other";

/** Is AI-generated music a main part of the video? */
export type MusicKind = "no" | "background" | "main-focus";

export type Answers = {
  role: AiRole | null;
  /** Could a viewer mistake it for a real photo, video or recording? */
  mistakable: boolean | null;
  /** Does it show a real person saying or doing something they didn't? */
  realPerson: boolean | null;
  /** Is the voice a synthetic voice? */
  voice: VoiceKind | null;
  /** Is AI-generated music a main part of the video? */
  music: MusicKind | null;
  /** Set by "Ask the AI to look" when it rated the content borderline (or gave no usable answer) and the user hasn't answered. */
  aiLookBorderline?: boolean;
};

export const EMPTY_ANSWERS: Answers = { role: null, mistakable: null, realPerson: null, voice: null, music: null };

export type PlatformVerdict = {
  platform: PlatformId;
  name: string;
  verdict: Verdict;
  reason: string;
  /** The exact place to switch the disclosure on. */
  toggle: string;
  sourceUrl: string;
  lastVerified: string;
};

export const VERDICT_LABELS: Record<Verdict, string> = {
  "auto-label-permanent": "Will be auto-labelled, and the label is permanent",
  "auto-label-likely": "Likely to be auto-labelled",
  "must-disclose": "You need to disclose",
  "no-label-needed": "No label needed",
  unclear: "Unclear",
};

export const ROLE_OPTIONS: readonly { value: AiRole; label: string }[] = [
  { value: "fully-ai", label: "Fully AI-generated" },
  { value: "edited-major", label: "Real footage or photos, with AI adding or changing what's shown" },
  { value: "edited-minor", label: "Real footage or photos, with only minor AI edits (spot removal, upscaling, noise)" },
  { value: "support-only", label: "AI only for script, captions, thumbnail or my own voice" },
];

export const VOICE_OPTIONS: readonly { value: VoiceKind; label: string }[] = [
  { value: "none", label: "No synthetic voice" },
  { value: "generic-tts", label: "A generic text-to-speech voice" },
  { value: "own-clone", label: "A clone of my own voice" },
  { value: "imitates-other", label: "A voice that imitates a real, other person" },
];

export const MUSIC_OPTIONS: readonly { value: MusicKind; label: string }[] = [
  { value: "no", label: "No AI-generated music" },
  { value: "background", label: "AI music in the background only" },
  { value: "main-focus", label: "AI music is the main focus" },
];

export const FOOTER_NOTE = `Rules last checked ${RULES_LAST_VERIFIED}. Platforms change them; not legal advice.`;

/** `source` overrides the rule's own source and date when the verdict rests on a specific (e.g. audio) entry. */
function make(rule: AiLabelRule, verdict: Verdict, reason: string, source?: AudioRule): PlatformVerdict {
  return {
    platform: rule.id,
    name: rule.name,
    verdict,
    reason,
    toggle: rule.toggle,
    sourceUrl: source?.sourceUrl ?? rule.sourceUrl,
    lastVerified: source?.lastVerified ?? rule.lastVerified,
  };
}

/** The embedded-signal part: will this platform label the file by itself? */
function autoLabel(rule: AiLabelRule, s: ProvenanceSignals): PlatformVerdict | null {
  const isAi = (c: AiClass) => c === "fully-ai" || c === "edited-with-ai";

  const c2paClass = s.c2pa ? strongestClass(s.c2pa.digitalSourceTypes) : "none";
  // A signer the SDK says is not on the trust list may not be read by the platform, so don't promise a label.
  if (rule.autoLabel.reads.includes("c2pa") && s.c2pa && isAi(c2paClass) && s.c2pa.onTrustList !== "no") {
    const claim = c2paClass === "fully-ai" ? "says it is fully AI-generated" : "says AI edited it";
    return rule.autoLabel.permanentFor.includes(c2paClass)
      ? make(rule, "auto-label-permanent", `The file's C2PA Content Credentials ${claim}, so ${rule.name} labels it automatically and the label can't be removed. Disclose it yourself too.`)
      : make(rule, "auto-label-likely", `The file's C2PA Content Credentials ${claim}, so ${rule.name} is likely to label it automatically. Disclose it yourself too.`);
  }

  const iptcClass = s.iptcDigitalSourceType ? classifySourceType(s.iptcDigitalSourceType) : "none";
  if (rule.autoLabel.reads.includes("iptc") && isAi(iptcClass)) {
    const claim = iptcClass === "fully-ai" ? "fully AI-generated" : "edited with AI";
    return make(rule, "auto-label-likely", `The file's IPTC metadata says it is ${claim}, which ${rule.name} reads, so it is likely to be labelled automatically. Disclose it yourself too.`);
  }
  return null;
}

function answered(a: Answers): boolean {
  return a.role !== null && a.mistakable !== null && a.realPerson !== null && a.voice !== null && a.music !== null;
}

/**
 * Voice and music rules that decide on their own, whatever the visuals are: a voice that imitates a real person
 * must be disclosed everywhere, and AI music as the main focus is disclosed on YouTube and TikTok.
 */
function fromAudio(rule: AiLabelRule, a: Answers): PlatformVerdict | null {
  if (a.voice === "imitates-other") {
    return make(rule, "must-disclose", `The voice imitates a real person, so listeners could think that person said it. Disclose it on ${rule.name}.`, rule.audio.voice);
  }
  if (a.music === "main-focus") {
    if (rule.id === "youtube" || rule.id === "tiktok") {
      return make(rule, "must-disclose", `AI-made music as the focus counts as synthetic content on ${rule.name}. Disclose it.`, rule.audio.music);
    }
    return make(rule, "unclear", "Meta's rule covers audio that could be mistaken for a real recording. If this audio could pass as real, disclose it.", rule.audio.music);
  }
  return null;
}

/** A synthetic voice that doesn't imitate anyone, over visuals that aren't realistic. */
function ownOrGenericVoice(rule: AiLabelRule, a: Answers): PlatformVerdict | null {
  if (a.voice !== "generic-tts" && a.voice !== "own-clone") return null;
  if (rule.id === "youtube") {
    const what = a.voice === "own-clone" ? "Cloning your own voice for a voice-over" : "A generic synthetic voice that doesn't imitate a real person";
    return make(rule, "no-label-needed", `${what} isn't something YouTube asks you to disclose.`, rule.audio.voice);
  }
  return make(rule, "unclear", `${rule.name} has ${NO_TTS_RULE}.`, rule.audio.voice);
}

/** The questionnaire part: does the platform's rule require a label for what the creator describes? */
function fromAnswers(rule: AiLabelRule, a: Answers): PlatformVerdict {
  // A voice that imitates a real person is decisive before anything else is known.
  if (a.voice === "imitates-other") return fromAudio(rule, a)!;
  if (a.role === null) {
    return make(rule, "unclear", "Answer the questions above to see whether this platform needs a label.");
  }
  const audio = fromAudio(rule, a);
  if (audio) return audio;
  if (a.role === "support-only") {
    return make(rule, "no-label-needed", `AI used only for script, captions, thumbnail or your own voice isn't something ${rule.name} asks you to label.`);
  }
  if (a.role === "edited-minor") {
    if (rule.id === "tiktok") {
      return make(rule, "unclear", "TikTok's rule asks for labels on AI content with realistic visuals or audio and doesn't list a minor-edit exemption. If viewers could notice the edit, disclose it.");
    }
    return make(rule, "no-label-needed", `Minor AI edits that don't change what's shown are exempt on ${rule.name}.`);
  }

  // fully-ai or edited-major: the rule turns on realism.
  if (a.mistakable === null && a.aiLookBorderline) {
    return make(rule, "unclear", "Unclear: the AI look rated it borderline. Treat it as realistic and disclose if you're unsure.");
  }
  if (!answered(a)) {
    return make(rule, "unclear", "Answer all the questions above to get a verdict for AI-made or AI-changed visuals.");
  }
  const realistic = a.mistakable === true || a.realPerson === true;
  if (a.realPerson === true) {
    return make(rule, "must-disclose", `It shows a real person saying or doing something they didn't. Disclose it on ${rule.name}.`);
  }
  if (a.mistakable === true) {
    return make(rule, "must-disclose", `Viewers could mistake it for a real photo, video or recording, so ${rule.name} expects a label. Disclose it.`);
  }
  if (!realistic) {
    const voice = ownOrGenericVoice(rule, a);
    if (voice) return voice;
    return make(rule, "no-label-needed", `Clearly stylised or non-realistic content doesn't need a label on ${rule.name}.`);
  }
  return make(rule, "unclear", "Not enough to decide. If in doubt, disclose.");
}

/** Verdict for one platform. Signals the platform reads come first; otherwise the answers decide. */
export function verdict(signals: ProvenanceSignals, answers: Answers, platform: PlatformId): PlatformVerdict {
  const rule = AI_LABEL_RULES[platform];
  return autoLabel(rule, signals) ?? fromAnswers(rule, answers);
}

export function verdictsForAll(signals: ProvenanceSignals, answers: Answers): PlatformVerdict[] {
  return PLATFORM_ORDER.map((p) => verdict(signals, answers, p));
}

export function escapeMd(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/([\\`*_[\]<>|~])/g, "\\$1");
}

const ROLE_TEXT: Record<AiRole, string> = Object.fromEntries(ROLE_OPTIONS.map((o) => [o.value, o.label])) as Record<AiRole, string>;
const VOICE_TEXT: Record<VoiceKind, string> = Object.fromEntries(VOICE_OPTIONS.map((o) => [o.value, o.label])) as Record<VoiceKind, string>;
const MUSIC_TEXT: Record<MusicKind, string> = Object.fromEntries(MUSIC_OPTIONS.map((o) => [o.value, o.label])) as Record<MusicKind, string>;
const yn = (v: boolean | null) => (v === null ? "not answered" : v ? "yes" : "no");

/** Markdown for "Copy as Markdown", in the same style as the channel report export. File names stay in the browser. */
export function buildLabelCheckMarkdown(args: {
  fileName: string;
  summary: string;
  signals: ProvenanceSignals;
  answers: Answers;
  /** Result of "Ask the AI to look", when the user ran it. One line in the export. */
  aiLook?: { realism: string; reason: string; confidence: string; unclear?: boolean };
  generatedOn?: string;
}): string {
  const { signals, answers } = args;
  const lines: string[] = [];
  lines.push(`# Tube Check AI label check: ${escapeMd(args.fileName)}`, "");
  if (args.generatedOn) lines.push(`Generated on ${args.generatedOn}.`, "");
  lines.push(`> ${FOOTER_NOTE}`, "");
  lines.push("## What the file says", "");
  lines.push(`- **Summary:** ${args.summary}`);
  lines.push(`- **C2PA manifest:** ${signals.c2pa ? "present" : "none"}`);
  if (signals.c2pa) {
    lines.push(`- **Tool:** ${escapeMd(signals.c2pa.tool ?? "not named")}`);
    lines.push(`- **Signed by:** ${escapeMd(signals.c2pa.signer ?? "not named")}`);
    lines.push(`- **Signature valid:** ${signals.c2pa.signatureValid}; **on trust list:** ${signals.c2pa.onTrustList}`);
    lines.push(`- **C2PA source types:** ${signals.c2pa.digitalSourceTypes.join(", ") || "none"}`);
  }
  lines.push(`- **IPTC source type:** ${signals.iptcDigitalSourceType ?? "none"}`);
  lines.push("", "## What you told us", "");
  lines.push(`- **What AI did:** ${answers.role ? ROLE_TEXT[answers.role] : "not answered"}`);
  lines.push(`- **Could be mistaken for real:** ${yn(answers.mistakable)}`);
  lines.push(`- **Real person saying or doing something they didn't:** ${yn(answers.realPerson)}`);
  lines.push(`- **Synthetic voice:** ${answers.voice ? VOICE_TEXT[answers.voice] : "not answered"}`);
  lines.push(`- **AI music:** ${answers.music ? MUSIC_TEXT[answers.music] : "not answered"}`);
  if (args.aiLook) {
    const l = args.aiLook;
    lines.push(
      l.unclear
        ? "- **AI look:** no clear answer (AI opinion, not a platform decision)"
        : `- **AI look:** ${l.realism}, reason: ${escapeMd(l.reason)} (confidence ${l.confidence}; AI opinion, not a platform decision)`,
    );
  }
  lines.push("", "## Verdict per platform", "");
  lines.push("| Platform | Verdict | Why | Where to set it |", "| --- | --- | --- | --- |");
  for (const v of verdictsForAll(signals, answers)) {
    lines.push(`| [${v.name}](${v.sourceUrl}) (checked ${v.lastVerified}) | ${VERDICT_LABELS[v.verdict]} | ${escapeMd(v.reason)} | ${escapeMd(v.toggle)} |`);
  }
  lines.push("", "---", "", FOOTER_NOTE, "");
  return lines.join("\n");
}
