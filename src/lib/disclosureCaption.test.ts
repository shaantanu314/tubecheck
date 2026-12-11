import { describe, expect, it } from "vitest";
import { disclosureCaption } from "./disclosureCaption";
import { EMPTY_ANSWERS, type Answers } from "./aiLabelVerdict";
import { CAPTION_TOGGLE_NOTE, LABEL_RESEARCH, RESEARCH_SUMMARY, STYLE_NOTE } from "./aiLabelResearch";

const a = (over: Partial<Answers>): Answers => ({ role: "fully-ai", mistakable: true, realPerson: false, voice: "none", music: "no", ...over });

describe("disclosureCaption", () => {
  it("says what AI did without naming tools", () => {
    expect(disclosureCaption(a({}))).toBe("AI used for: the visuals.");
  });

  it("names the tool next to what it made", () => {
    expect(disclosureCaption(a({}), ["Veo 3.1"])).toBe("AI used for: the visuals (Veo 3.1).");
  });

  it("all AI: visuals, voiceover and music, each with its tool", () => {
    expect(disclosureCaption(a({ voice: "generic-tts", music: "main-focus" }), ["Veo 3.1", "ElevenLabs", "Suno"])).toBe(
      "AI used for: the visuals (Veo 3.1), the voiceover (ElevenLabs) and the music (Suno).",
    );
  });

  it("voice only: when the only AI tool named makes a voice, the caption is about the voiceover", () => {
    expect(disclosureCaption(a({ voice: "generic-tts" }), ["ElevenLabs"])).toBe("AI used for: the voiceover (ElevenLabs).");
  });

  it("music only", () => {
    expect(disclosureCaption(a({ music: "main-focus" }), ["Suno"])).toBe("AI used for: the music (Suno).");
  });

  it("a synthetic voice with no tool named adds the voiceover", () => {
    for (const voice of ["generic-tts", "own-clone", "imitates-other"] as const) {
      expect(disclosureCaption(a({ voice }))).toBe("AI used for: the visuals and the voiceover.");
    }
  });

  it("AI music (main focus or background) with no tool named adds the music", () => {
    expect(disclosureCaption(a({ music: "main-focus" }))).toBe("AI used for: the visuals and the music.");
    expect(disclosureCaption(a({ music: "background" }))).toBe("AI used for: the visuals and the music.");
  });

  it("synthetic voice and AI music together, no tools named", () => {
    expect(disclosureCaption(a({ voice: "generic-tts", music: "main-focus" }))).toBe("AI used for: the visuals, the voiceover and the music.");
  });

  it("no synthetic voice and no AI music adds nothing", () => {
    expect(disclosureCaption(a({ voice: "none", music: "no" }))).toBe("AI used for: the visuals.");
    expect(disclosureCaption(a({ voice: null, music: null }))).toBe("AI used for: the visuals.");
  });

  it("real footage changed by AI says so and doesn't claim the footage is AI", () => {
    expect(disclosureCaption(a({ role: "edited-major" }), ["Runway"])).toBe("AI used for: changes to the real footage (Runway).");
  });

  it("AI-assisted script only needs no disclosure, so there is no caption", () => {
    expect(disclosureCaption(a({ role: "support-only" }), ["ChatGPT"])).toBeNull();
    expect(disclosureCaption(a({ role: "support-only", voice: "generic-tts", music: "main-focus" }), ["ElevenLabs"])).toBeNull();
  });

  it("minor AI edits and unanswered questions give no caption", () => {
    expect(disclosureCaption(a({ role: "edited-minor" }), ["Suno"])).toBeNull();
    expect(disclosureCaption(EMPTY_ANSWERS)).toBeNull();
  });

  it("leaves writing and editing tools out of the line", () => {
    expect(disclosureCaption(a({}), ["Veo 3.1", "ChatGPT", "CapCut"])).toBe("AI used for: the visuals (Veo 3.1).");
  });

  it("ignores blanks and duplicates and never claims who wrote or edited anything", () => {
    const line = disclosureCaption(a({}), [" Veo 3.1 ", "veo 3.1", "", "  "]);
    expect(line).toBe("AI used for: the visuals (Veo 3.1).");
    expect(line).not.toMatch(/script|edit|by me|fact-check/i);
  });
});

describe("label research data", () => {
  it("has the three findings, each with a source link and a date", () => {
    expect(LABEL_RESEARCH.map((r) => r.id)).toEqual(["platform-statement", "viewer-engagement", "wording-effect"]);
    for (const r of LABEL_RESEARCH) {
      expect(r.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.sources.length).toBeGreaterThan(0);
      for (const s of r.sources) expect(s.url).toMatch(/^https:\/\//);
    }
    const all = LABEL_RESEARCH.map((r) => r.text).join(" ");
    expect(all).toContain("about 700 people");
    expect(all).toContain("about 1 million TikTok posts");
  });

  it("states the limits of the evidence and never advises hiding or removing AI signals", () => {
    expect(RESEARCH_SUMMARY).toBe("Evidence is limited and not from YouTube/Instagram production data; labels can cost some engagement, hiding AI use risks more.");
    const everything = [...LABEL_RESEARCH.map((r) => r.text), STYLE_NOTE, CAPTION_TOGGLE_NOTE].join(" ");
    expect(everything).not.toMatch(/\b(strip|remove|delete|wipe|scrub)\b/i);
    expect(STYLE_NOTE).toContain("Don't make realistic content look stylised just to avoid a label");
    expect(STYLE_NOTE).toContain("don't leave out the disclosure when a viewer could take it for real");
  });
});
