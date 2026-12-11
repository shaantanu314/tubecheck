/**
 * Per-post provenance record: what the files say, what the creator tells us, what was disclosed. Pure
 * TypeScript (no DOM, network or DB). The record is built and downloaded in the browser; nothing is uploaded.
 *
 * It helps a creator explain what they made. It does not promise that a platform will reverse a decision.
 * Nothing here suggests hiding, removing or rewriting AI metadata.
 */
import { RULES_LAST_VERIFIED, type PlatformId } from "./aiLabelRules";
import { EMPTY_ANSWERS, MUSIC_OPTIONS, ROLE_OPTIONS, VERDICT_LABELS, VOICE_OPTIONS, escapeMd, verdictsForAll, type Answers, type PlatformVerdict } from "./aiLabelVerdict";
import { projectVerdict, type ProjectFile } from "./projectCheck";
import { summariseSignals, type ProvenanceSignals } from "./provenance";

export const RECORD_SCHEMA = 1;
export const RECORD_FOOTER = "A record helps you explain what you made. It does not guarantee a platform will reverse a decision.";

/** Suggestions for the "tools and models used" field. The person can type anything. */
export const TOOL_SUGGESTIONS: readonly string[] = [
  "Veo 3.1",
  "Sora",
  "Runway",
  "Kling",
  "Midjourney",
  "Suno",
  "ElevenLabs",
  "ChatGPT",
  "Claude",
  "Adobe Firefly",
  "CapCut",
  "DaVinci Resolve",
];

export const MAX_TOOLS = 20;
export const MAX_TOOL_LENGTH = 80;
export const MAX_TEXT_LENGTH = 2000;
export const MAX_URL_LENGTH = 500;

export type PostPlatform = PlatformId | "other";
export const POST_PLATFORMS: readonly { value: PostPlatform; label: string }[] = [
  { value: "youtube", label: "YouTube" },
  { value: "instagram", label: "Instagram" },
  { value: "facebook", label: "Facebook" },
  { value: "tiktok", label: "TikTok" },
  { value: "other", label: "Other" },
];

/** Things only the creator knows. Everything is optional. */
export type CreatorFields = {
  toolsUsed: string[];
  /** Where the prompts or script are kept (a note about the place, not the content). */
  promptsStoredAt: string;
  /** `YYYY-MM-DD` or empty. */
  datePosted: string;
  platform: PostPlatform | "";
  /** Was the platform's AI toggle on when posting? `null` = not recorded. */
  aiToggle: boolean | null;
  caption: string;
  postUrl: string;
  notes: string;
};

export const EMPTY_CREATOR: CreatorFields = {
  toolsUsed: [],
  promptsStoredAt: "",
  datePosted: "",
  platform: "",
  aiToggle: null,
  caption: "",
  postUrl: "",
  notes: "",
};

export type RecordFileInput = {
  /** The name to show in the record. The person can edit it; blank falls back to `originalName`. */
  name: string;
  originalName: string;
  sizeBytes: number;
  /** Lowercase hex SHA-256, or `null` when it could not be computed. */
  sha256: string | null;
  role: "single" | "source" | "final";
  signals: ProvenanceSignals;
};

export type RecordFile = {
  name: string;
  role: RecordFileInput["role"];
  sizeBytes: number;
  sha256: string | null;
  summary: string;
  c2pa: {
    tool: string | null;
    otherTools: string[];
    signer: string | null;
    signatureValid: string;
    onTrustList: string;
    sourceTypes: string[];
  } | null;
  iptcDigitalSourceType: string | null;
};

export type ProvenanceRecord = {
  schema: typeof RECORD_SCHEMA;
  generator: "Tube Check AI label check";
  checkedOn: string;
  rulesLastVerified: string;
  files: RecordFile[];
  /** Present when the record covers source clips plus a final export. */
  project: {
    sourceCount: number;
    sourcesWithAi: number;
    finalHasAi: boolean | null;
    provenanceLost: boolean;
    warning: string | null;
  } | null;
  questionnaire: Answers;
  verdicts: {
    platform: PlatformId;
    name: string;
    verdict: string;
    verdictLabel: string;
    reason: string;
    whereToSet: string;
    sourceUrl: string;
    lastVerified: string;
  }[];
  creator: {
    toolsUsed: string[];
    promptsStoredAt: string;
    datePosted: string;
    platform: PostPlatform | "";
    disclosure: { aiToggle: boolean | null; caption: string };
    postUrl: string;
    notes: string;
  };
  note: typeof RECORD_FOOTER;
};

const clean = (text: string, max: number) => text.replace(/\r\n?/g, "\n").trim().slice(0, max);

/** A tidy tool list: trimmed, capped, no blanks, no duplicates (case-insensitive). */
export function cleanTools(tools: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tools) {
    const t = raw.replace(/\s+/g, " ").trim().slice(0, MAX_TOOL_LENGTH);
    const key = t.toLowerCase();
    if (!t || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= MAX_TOOLS) break;
  }
  return out;
}

/** `https://…` or `http://…` only; anything else is dropped so a record never carries a script or file link. */
export function cleanPostUrl(text: string): string {
  const t = text.trim().slice(0, MAX_URL_LENGTH);
  if (!t) return "";
  try {
    const u = new URL(t);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
  } catch {
    return "";
  }
}

const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export function cleanCreator(c: Partial<CreatorFields>): ProvenanceRecord["creator"] {
  const platform = POST_PLATFORMS.some((p) => p.value === c.platform) ? (c.platform as PostPlatform) : "";
  return {
    toolsUsed: cleanTools(c.toolsUsed ?? []),
    promptsStoredAt: clean(c.promptsStoredAt ?? "", MAX_TEXT_LENGTH),
    datePosted: c.datePosted && isIsoDate(c.datePosted) ? c.datePosted : "",
    platform,
    disclosure: { aiToggle: typeof c.aiToggle === "boolean" ? c.aiToggle : null, caption: clean(c.caption ?? "", MAX_TEXT_LENGTH) },
    postUrl: cleanPostUrl(c.postUrl ?? ""),
    notes: clean(c.notes ?? "", MAX_TEXT_LENGTH),
  };
}

function toRecordFile(f: RecordFileInput): RecordFile {
  const c = f.signals.c2pa;
  return {
    name: f.name.trim() || f.originalName,
    role: f.role,
    sizeBytes: f.sizeBytes,
    sha256: f.sha256,
    summary: summariseSignals(f.signals),
    c2pa: c
      ? {
          tool: c.tool,
          otherTools: [...c.otherTools],
          signer: c.signer,
          signatureValid: c.signatureValid,
          onTrustList: c.onTrustList,
          sourceTypes: [...c.digitalSourceTypes],
        }
      : null,
    iptcDigitalSourceType: f.signals.iptcDigitalSourceType,
  };
}

function toVerdictRows(vs: readonly PlatformVerdict[]): ProvenanceRecord["verdicts"] {
  return vs.map((v) => ({
    platform: v.platform,
    name: v.name,
    verdict: v.verdict,
    verdictLabel: VERDICT_LABELS[v.verdict],
    reason: v.reason,
    whereToSet: v.toggle,
    sourceUrl: v.sourceUrl,
    lastVerified: v.lastVerified,
  }));
}

/**
 * Builds the record from what is already known (files, signals, answers) plus what the creator typed.
 * One file gives a plain verdict; several files give the strictest verdict per platform and the lost-signal warning.
 */
export function buildRecord(args: {
  files: readonly RecordFileInput[];
  answers?: Answers;
  creator?: Partial<CreatorFields>;
  /** `YYYY-MM-DD`. */
  checkedOn: string;
}): ProvenanceRecord {
  const answers = args.answers ?? EMPTY_ANSWERS;
  const files = args.files;
  const isProject = files.length >= 2;

  let verdicts: PlatformVerdict[];
  let project: ProvenanceRecord["project"] = null;
  if (isProject) {
    const projectFiles: ProjectFile[] = files.map((f) => ({ name: f.name.trim() || f.originalName, role: f.role === "final" ? "final" : "source", signals: f.signals }));
    const result = projectVerdict(projectFiles, answers);
    verdicts = result.platforms;
    project = {
      sourceCount: result.sourceCount,
      sourcesWithAi: result.sourcesWithAi,
      finalHasAi: result.finalHasAi,
      provenanceLost: result.provenanceLost,
      warning: result.warning,
    };
  } else {
    verdicts = files.length === 1 ? verdictsForAll(files[0].signals, answers) : [];
  }

  return {
    schema: RECORD_SCHEMA,
    generator: "Tube Check AI label check",
    checkedOn: args.checkedOn,
    rulesLastVerified: RULES_LAST_VERIFIED,
    files: files.map(toRecordFile),
    project,
    questionnaire: { ...answers },
    verdicts: toVerdictRows(verdicts),
    creator: cleanCreator(args.creator ?? {}),
    note: RECORD_FOOTER,
  };
}

export function recordJsonFileName(checkedOn: string): string {
  return `provenance-record-${checkedOn}.json`;
}
export function recordMarkdownFileName(checkedOn: string): string {
  return `provenance-record-${checkedOn}.md`;
}

export function recordToJson(record: ProvenanceRecord): string {
  return `${JSON.stringify(record, null, 2)}\n`;
}

const ROLE_TEXT = Object.fromEntries(ROLE_OPTIONS.map((o) => [o.value, o.label]));
const VOICE_TEXT = Object.fromEntries(VOICE_OPTIONS.map((o) => [o.value, o.label]));
const MUSIC_TEXT = Object.fromEntries(MUSIC_OPTIONS.map((o) => [o.value, o.label]));
const yn = (v: boolean | null) => (v === null ? "not answered" : v ? "yes" : "no");
const NOT_RECORDED = "not recorded";
const ROLE_WORDS: Record<RecordFile["role"], string> = { single: "File", source: "Source", final: "Final export" };

/** One line for a table cell: escaped, with pipes made safe. */
const cell = (text: string) => escapeMd(text) || "–";

export function recordToMarkdown(record: ProvenanceRecord): string {
  const c = record.creator;
  const lines: string[] = [];
  lines.push("# Provenance record", "");
  lines.push(`Checked on ${record.checkedOn} with Tube Check. Platform rules last verified ${record.rulesLastVerified}.`, "");
  lines.push(`> ${RECORD_FOOTER}`, "");

  lines.push("## Files", "");
  if (record.files.length === 0) {
    lines.push("No files.", "");
  } else {
    lines.push("| File | Role | Size (bytes) | SHA-256 | What the file says | Tool (claim generator) | Signed by | Source types |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const f of record.files) {
      const types = [...(f.c2pa?.sourceTypes ?? []), ...(f.iptcDigitalSourceType ? [`IPTC ${f.iptcDigitalSourceType}`] : [])];
      lines.push(
        `| ${cell(f.name)} | ${ROLE_WORDS[f.role]} | ${f.sizeBytes} | ${f.sha256 ? `\`${f.sha256}\`` : "not computed"} | ${cell(f.summary)} | ${cell(f.c2pa?.tool ?? "")} | ${cell(f.c2pa?.signer ?? "")} | ${cell(types.join(", "))} |`,
      );
    }
    lines.push("");
  }
  if (record.project) {
    lines.push(`- **Source clips:** ${record.project.sourceCount}, of which ${record.project.sourcesWithAi} carry AI signals`);
    if (record.project.finalHasAi !== null) lines.push(`- **Final export still carries AI signals:** ${yn(record.project.finalHasAi)}`);
    if (record.project.warning) lines.push("", `> **Warning:** ${record.project.warning}`);
    lines.push("");
  }

  lines.push("## What the creator says", "");
  lines.push(`- **Tools and models used:** ${c.toolsUsed.length > 0 ? c.toolsUsed.map(escapeMd).join(", ") : NOT_RECORDED}`);
  lines.push(`- **Prompts or script kept at:** ${c.promptsStoredAt ? escapeMd(c.promptsStoredAt) : NOT_RECORDED}`);
  lines.push(`- **Platform:** ${POST_PLATFORMS.find((p) => p.value === c.platform)?.label ?? NOT_RECORDED}`);
  lines.push(`- **Date posted:** ${c.datePosted || NOT_RECORDED}`);
  lines.push(`- **Link to the post:** ${c.postUrl ? `<${c.postUrl}>` : NOT_RECORDED}`);
  lines.push(`- **AI disclosure switched on:** ${c.disclosure.aiToggle === null ? NOT_RECORDED : c.disclosure.aiToggle ? "yes" : "no"}`);
  lines.push(`- **Disclosure caption:** ${c.disclosure.caption ? escapeMd(c.disclosure.caption) : NOT_RECORDED}`);
  if (c.notes) lines.push(`- **Notes:** ${escapeMd(c.notes)}`);

  lines.push("", "## Questionnaire", "");
  const a = record.questionnaire;
  lines.push(`- **What AI did:** ${a.role ? ROLE_TEXT[a.role] : "not answered"}`);
  lines.push(`- **Could be mistaken for real:** ${yn(a.mistakable)}`);
  lines.push(`- **Real person saying or doing something they didn't:** ${yn(a.realPerson)}`);
  lines.push(`- **Synthetic voice:** ${a.voice ? VOICE_TEXT[a.voice] : "not answered"}`);
  lines.push(`- **AI music:** ${a.music ? MUSIC_TEXT[a.music] : "not answered"}`);

  lines.push("", "## Verdict per platform", "");
  if (record.verdicts.length === 0) {
    lines.push("No verdict (no file).");
  } else {
    lines.push("| Platform | Verdict | Why | Where to set it |", "| --- | --- | --- | --- |");
    for (const v of record.verdicts) {
      lines.push(`| [${escapeMd(v.name)}](${v.sourceUrl}) (rules checked ${v.lastVerified}) | ${v.verdictLabel} | ${cell(v.reason)} | ${cell(v.whereToSet)} |`);
    }
  }
  lines.push("", "---", "", RECORD_FOOTER, "");
  return lines.join("\n");
}
