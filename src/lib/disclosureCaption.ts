/**
 * A caption line that says, in the creator's own words, which parts of a video used AI. Pure function over the
 * questionnaire answers and an optional list of tools. It returns `null` when nothing needs disclosing, and it
 * only claims what the answers say: it never states who wrote the script or edited the video. The person
 * edits the line before using it.
 *
 * Nothing here suggests hiding, removing or rewording AI signals to dodge a label.
 */
import type { Answers } from "./aiLabelVerdict";

type Kind = "visual" | "music" | "voice" | "other";

const VOICE = /eleven\s?labs|play\.?ht|murf|wellsaid|resemble|voice\.?ai|speechify/i;
const MUSIC = /suno|udio|musicgen|mubert|aiva|soundraw|stable audio/i;
/** Tools people list that are not what makes a video "AI-made": writing, editing, design. */
const SUPPORT = /chat\s?gpt|openai gpt|claude|gemini|copilot|grammarly|capcut|davinci|premiere|final cut|canva|imovie|descript/i;

function kindOf(tool: string): Kind {
  if (VOICE.test(tool)) return "voice";
  if (MUSIC.test(tool)) return "music";
  if (SUPPORT.test(tool)) return "other";
  return "visual";
}

function cleanTools(tools: readonly string[]): string[] {
  const seen = new Set<string>();
  return tools.flatMap((t) => {
    const name = t.replace(/\s+/g, " ").trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return [];
    seen.add(key);
    return [name];
  });
}

function withTools(phrase: string, tools: string[]): string {
  return tools.length > 0 ? `${phrase} (${tools.join(", ")})` : phrase;
}

function list(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * @returns the caption line, or `null` when the answers don't call for a disclosure (no answer yet, AI only for
 * script/captions/thumbnail, or minor AI edits).
 */
export function disclosureCaption(answers: Answers, tools: readonly string[] = []): string | null {
  if (answers.role !== "fully-ai" && answers.role !== "edited-major") return null;

  const named = cleanTools(tools);
  const byKind = (k: Kind) => named.filter((t) => kindOf(t) === k);
  const voice = byKind("voice");
  const music = byKind("music");
  const visual = byKind("visual");

  // The only AI tools named make sound, so the AI part is the sound: the questionnaire has no "audio only" answer.
  const audioOnly = answers.role === "fully-ai" && visual.length === 0 && voice.length + music.length > 0;
  const parts: string[] = [];
  if (!audioOnly) {
    parts.push(withTools(answers.role === "fully-ai" ? "the visuals" : "changes to the real footage", visual));
  }
  // Named tools say what made the sound; with none named, the voice and music answers say whether AI did.
  const syntheticVoice = answers.voice !== null && answers.voice !== "none";
  const aiMusic = answers.music === "main-focus" || answers.music === "background";
  if (voice.length > 0) parts.push(withTools("the voiceover", voice));
  else if (syntheticVoice) parts.push("the voiceover");
  if (music.length > 0) parts.push(withTools("the music", music));
  else if (aiMusic) parts.push("the music");
  return `AI used for: ${list(parts)}.`;
}
