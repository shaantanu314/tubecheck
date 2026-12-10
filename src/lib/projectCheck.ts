/**
 * Project check for /label-check: several source clips plus one final export, judged together.
 * Pure TypeScript (no DOM, WASM, network or DB). File names and signals stay in the browser.
 *
 * Why it exists: editing or re-encoding strips C2PA, so a final export can look "clean" while the clips it was
 * built from carried AI signals. Platforms can still detect those clips (e.g. via invisible watermarks), so the
 * advice stays "disclose". Nothing here suggests hiding, removing or re-signing metadata.
 */
import {
  EMPTY_ANSWERS,
  FOOTER_NOTE,
  ROLE_OPTIONS,
  VERDICT_LABELS,
  escapeMd,
  verdict as platformVerdict,
  type Answers,
  type AiRole,
  type PlatformVerdict,
  type Verdict,
} from "./aiLabelVerdict";
import { PLATFORM_ORDER } from "./aiLabelRules";
import { buildSignals, summariseSignals, type ProvenanceSignals } from "./provenance";

export const MAX_PROJECT_FILES = 30;

const VIDEO_EXTENSIONS = ["mp4", "mov"];

export type ProjectRole = "source" | "final";

export type ProjectFile = {
  name: string;
  role: ProjectRole;
  signals: ProvenanceSignals;
};

export type ProjectPlatformVerdict = PlatformVerdict & {
  /** Files whose verdict is the strictest one (the one shown). */
  fromFiles: string[];
};

export type ProjectVerdict = {
  /** Files marked as sources. */
  sourceCount: number;
  /** Sources that carry an AI signal (C2PA or IPTC says AI made or changed them). */
  sourcesWithAi: number;
  /** Sources with an AI signal, grouped by the tool that wrote it. Most common first. */
  aiTools: { tool: string; count: number }[];
  /** AI-signalling sources whose C2PA signer the SDK says is not on the trust list. */
  untrustedAiSources: number;
  finalName: string | null;
  /** `null` when no file is marked as the final export. */
  finalHasAi: boolean | null;
  /** AI signals in sources that the final export no longer carries. */
  provenanceLost: boolean;
  /** The text shown when `provenanceLost`, otherwise `null`. */
  warning: string | null;
  /** Strictest verdict across all files, per platform. */
  platforms: ProjectPlatformVerdict[];
};

/** Higher means stricter. */
const VERDICT_RANK: Record<Verdict, number> = {
  "auto-label-permanent": 5,
  "auto-label-likely": 4,
  "must-disclose": 3,
  unclear: 2,
  "no-label-needed": 1,
};

export function isVideoFileName(name: string): boolean {
  const m = /\.([A-Za-z0-9]+)$/.exec(name);
  return m ? VIDEO_EXTENSIONS.includes(m[1].toLowerCase()) : false;
}

/**
 * Index of the file to pre-select as the final export: the largest video. `null` when there is no video
 * (the person can still pick one). Ties go to the first file.
 */
export function defaultFinalIndex(files: readonly { name: string; size: number }[]): number | null {
  let best: number | null = null;
  files.forEach((f, i) => {
    if (!isVideoFileName(f.name)) return;
    if (best === null || f.size > files[best].size) best = i;
  });
  return best;
}

function toolOf(s: ProvenanceSignals): string {
  return s.c2pa?.tool ?? s.c2pa?.otherTools[0] ?? "IPTC metadata (no tool named)";
}

export function provenanceLostWarning(count: number): string {
  const clips = count === 1 ? "1 source clip" : `${count} source clips`;
  const these = count === 1 ? "this clip" : "these clips";
  return `Your export dropped the AI metadata from ${clips}. Platforms can still detect ${these} (e.g. via SynthID), so you should still disclose.`;
}

/** An untrusted C2PA signer means the platform may not read the manifest, so it doesn't count as a sure label. */
function isUntrusted(s: ProvenanceSignals): boolean {
  return s.c2pa !== null && s.c2pa.onTrustList === "no";
}

/**
 * Combines every file in the project. The strictest verdict across all files wins, per platform. Answers
 * (what AI did, whether it could pass as real) describe the finished video, so they apply to every file.
 */
export function projectVerdict(files: readonly ProjectFile[], answers: Answers = EMPTY_ANSWERS): ProjectVerdict {
  const sources = files.filter((f) => f.role === "source");
  const final = files.find((f) => f.role === "final") ?? null;

  const aiSources = sources.filter((f) => f.signals.hasAiSignal);
  const toolCounts = new Map<string, number>();
  for (const f of aiSources) toolCounts.set(toolOf(f.signals), (toolCounts.get(toolOf(f.signals)) ?? 0) + 1);
  const aiTools = [...toolCounts.entries()]
    .map(([tool, count]) => ({ tool, count }))
    .sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool));

  const finalHasAi = final ? final.signals.hasAiSignal : null;
  const provenanceLost = final !== null && !final.signals.hasAiSignal && aiSources.length > 0;

  // With nothing to read, still show what the answers alone say.
  const judged = files.length > 0 ? files : [{ name: "", role: "source" as const, signals: buildSignals(null, null) }];

  const platforms = PLATFORM_ORDER.map((p): ProjectPlatformVerdict => {
    const per = judged.map((f) => ({ file: f, v: platformVerdict(f.signals, answers, p) }));
    const top = per.reduce((a, b) => (VERDICT_RANK[b.v.verdict] > VERDICT_RANK[a.v.verdict] ? b : a));
    const same = per.filter((x) => x.v.verdict === top.v.verdict && x.v.reason === top.v.reason);
    let reason = top.v.reason;
    const fromSourceOnly = top.file.role === "source" && final !== null && !final.signals.hasAnySignal && top.file.signals.hasAnySignal;
    if (provenanceLost && fromSourceOnly && (top.v.verdict === "auto-label-permanent" || top.v.verdict === "auto-label-likely")) {
      reason += " This comes from a source clip. Your final export no longer carries the signal, but the platform can still detect the clip another way.";
    }
    return { ...top.v, reason, fromFiles: same.map((x) => x.file.name).filter(Boolean) };
  });

  return {
    sourceCount: sources.length,
    sourcesWithAi: aiSources.length,
    aiTools,
    untrustedAiSources: aiSources.filter((f) => isUntrusted(f.signals)).length,
    finalName: final?.name ?? null,
    finalHasAi,
    provenanceLost,
    warning: provenanceLost ? provenanceLostWarning(aiSources.length) : null,
    platforms,
  };
}

const ROLE_TEXT: Record<AiRole, string> = Object.fromEntries(ROLE_OPTIONS.map((o) => [o.value, o.label])) as Record<AiRole, string>;
const yn = (v: boolean | null) => (v === null ? "not answered" : v ? "yes" : "no");

/** Markdown for "Copy as Markdown" on the project summary. File names stay in the browser. */
export function buildProjectMarkdown(args: {
  files: readonly ProjectFile[];
  answers: Answers;
  generatedOn?: string;
}): string {
  const { files, answers } = args;
  const result = projectVerdict(files, answers);
  const lines: string[] = [];
  lines.push("# Tube Check AI label project check", "");
  if (args.generatedOn) lines.push(`Generated on ${args.generatedOn}.`, "");
  lines.push(`> ${FOOTER_NOTE}`, "");
  lines.push("## Summary", "");
  lines.push(`- **Source clips:** ${result.sourceCount}, of which ${result.sourcesWithAi} carry AI signals`);
  if (result.aiTools.length > 0) lines.push(`- **Tools named:** ${result.aiTools.map((t) => `${escapeMd(t.tool)} (${t.count})`).join(", ")}`);
  lines.push(`- **Final export:** ${result.finalName ? escapeMd(result.finalName) : "none chosen"}`);
  if (result.finalHasAi !== null) lines.push(`- **Final export still carries AI signals:** ${result.finalHasAi ? "yes" : "no"}`);
  if (result.warning) lines.push("", `> **Warning:** ${result.warning}`);
  lines.push("", "## Files", "");
  lines.push("| File | Role | What it says | Tool |", "| --- | --- | --- | --- |");
  for (const f of files) {
    lines.push(`| ${escapeMd(f.name)} | ${f.role === "final" ? "Final export" : "Source"} | ${summariseSignals(f.signals)} | ${f.signals.hasAnySignal ? escapeMd(toolOf(f.signals)) : "none"} |`);
  }
  lines.push("", "## What you told us", "");
  lines.push(`- **What AI did:** ${answers.role ? ROLE_TEXT[answers.role] : "not answered"}`);
  lines.push(`- **Could be mistaken for real:** ${yn(answers.mistakable)}`);
  lines.push(`- **Real person saying or doing something they didn't:** ${yn(answers.realPerson)}`);
  lines.push(`- **AI music or voice is the focus:** ${yn(answers.aiAudioFocus)}`);
  lines.push("", "## Verdict per platform (strictest across all files)", "");
  lines.push("| Platform | Verdict | Why | Where to set it |", "| --- | --- | --- | --- |");
  for (const v of result.platforms) {
    lines.push(`| [${v.name}](${v.sourceUrl}) (checked ${v.lastVerified}) | ${VERDICT_LABELS[v.verdict]} | ${escapeMd(v.reason)} | ${escapeMd(v.toggle)} |`);
  }
  lines.push("", "---", "", FOOTER_NOTE, "");
  return lines.join("\n");
}
