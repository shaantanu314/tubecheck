import { describe, expect, it } from "vitest";
import { AI_LABEL_RULES, AUDIO_RULES_VERIFIED, PLATFORM_ORDER, RULES_LAST_VERIFIED } from "./aiLabelRules";
import {
  EMPTY_ANSWERS,
  FOOTER_NOTE,
  VERDICT_LABELS,
  buildLabelCheckMarkdown,
  verdict,
  verdictsForAll,
  type Answers,
} from "./aiLabelVerdict";
import { buildSignals, summariseSignals, type C2paSignals, type ProvenanceSignals, type Tri } from "./provenance";

function c2pa(types: string[], onTrustList: Tri = "yes"): C2paSignals {
  return { tool: "Test tool", signer: "Test signer", otherTools: [], signatureValid: "yes", onTrustList, digitalSourceTypes: types };
}

const noSignals = buildSignals(null, null);
/** Google Veo style: trusted C2PA, created by a trained model. */
const veoTrusted = buildSignals(c2pa(["trainedAlgorithmicMedia"]), null);
const untrustedFlux = buildSignals(c2pa(["trainedAlgorithmicMedia"], "no"), null);
/** Photoshop Generative Fill: C2PA says real media edited with AI. */
const genFill = buildSignals(c2pa(["compositeWithTrainedAlgorithmicMedia"]), null);
const iptcOnly = buildSignals(null, "trainedAlgorithmicMedia");

const realistic: Answers = { role: "fully-ai", mistakable: true, realPerson: false, voice: "none", music: "no" };
const cartoon: Answers = { role: "fully-ai", mistakable: false, realPerson: false, voice: "none", music: "no" };

const at = (s: ProvenanceSignals, a: Answers) => Object.fromEntries(PLATFORM_ORDER.map((p) => [p, verdict(s, a, p).verdict]));

describe("verdict: signals the platform reads", () => {
  it("Veo clip with trusted C2PA: YouTube and TikTok auto-label permanently", () => {
    expect(verdict(veoTrusted, realistic, "youtube").verdict).toBe("auto-label-permanent");
    expect(verdict(veoTrusted, EMPTY_ANSWERS, "tiktok").verdict).toBe("auto-label-permanent");
    expect(verdict(veoTrusted, realistic, "youtube").reason).toMatch(/can't be removed/);
  });

  it("Instagram and Facebook don't read C2PA here, so the answers decide", () => {
    expect(verdict(veoTrusted, realistic, "instagram").verdict).toBe("must-disclose");
    expect(verdict(veoTrusted, realistic, "facebook").verdict).toBe("must-disclose");
  });

  it("IPTC-only AI metadata is likely to be auto-labelled by Meta but not by YouTube", () => {
    expect(verdict(iptcOnly, EMPTY_ANSWERS, "instagram").verdict).toBe("auto-label-likely");
    expect(verdict(iptcOnly, EMPTY_ANSWERS, "facebook").verdict).toBe("auto-label-likely");
    expect(verdict(iptcOnly, EMPTY_ANSWERS, "youtube").verdict).toBe("unclear");
  });

  it("a C2PA 'edited with AI' claim is likely (not permanent) on YouTube, permanent on TikTok", () => {
    expect(verdict(genFill, EMPTY_ANSWERS, "youtube").verdict).toBe("auto-label-likely");
    expect(verdict(genFill, EMPTY_ANSWERS, "tiktok").verdict).toBe("auto-label-permanent");
  });

  it("a signer that isn't on the trust list doesn't promise an auto-label; the answers decide", () => {
    expect(verdict(untrustedFlux, realistic, "youtube").verdict).toBe("must-disclose");
    expect(verdict(untrustedFlux, EMPTY_ANSWERS, "youtube").verdict).toBe("unclear");
  });
});

describe("verdict: what the creator says", () => {
  it("Kling clip with no metadata but realistic: must disclose everywhere", () => {
    expect(at(noSignals, realistic)).toEqual({ youtube: "must-disclose", instagram: "must-disclose", facebook: "must-disclose", tiktok: "must-disclose" });
  });

  it("AI-only script with real footage: no label needed anywhere", () => {
    const a: Answers = { role: "support-only", mistakable: false, realPerson: false, voice: "none", music: "no" };
    expect(at(noSignals, a)).toEqual({ youtube: "no-label-needed", instagram: "no-label-needed", facebook: "no-label-needed", tiktok: "no-label-needed" });
  });

  it("Gen Fill spot-removal (minor edit): no label on Instagram, Facebook and YouTube's rule; TikTok is unclear", () => {
    const a: Answers = { role: "edited-minor", mistakable: true, realPerson: false, voice: "none", music: "no" };
    expect(verdict(noSignals, a, "instagram").verdict).toBe("no-label-needed");
    // Photoshop writes C2PA, which Instagram doesn't read here.
    expect(verdict(genFill, a, "instagram").verdict).toBe("no-label-needed");
    expect(verdict(noSignals, a, "youtube").verdict).toBe("no-label-needed");
    expect(verdict(noSignals, a, "tiktok").verdict).toBe("unclear");
  });

  it("stylised cartoon: no label on YouTube or Instagram", () => {
    expect(verdict(noSignals, cartoon, "youtube").verdict).toBe("no-label-needed");
    expect(verdict(noSignals, cartoon, "instagram").verdict).toBe("no-label-needed");
    expect(verdict(noSignals, cartoon, "tiktok").verdict).toBe("no-label-needed");
  });

  it("a real person saying or doing something they didn't: must disclose, even if it looks stylised", () => {
    const a: Answers = { role: "edited-major", mistakable: false, realPerson: true, voice: "none", music: "no" };
    expect(at(noSignals, a)).toEqual({ youtube: "must-disclose", instagram: "must-disclose", facebook: "must-disclose", tiktok: "must-disclose" });
  });

  it("AI music as the focus: must disclose on YouTube and TikTok, unclear on Meta", () => {
    const a: Answers = { role: "fully-ai", mistakable: false, realPerson: false, voice: "none", music: "main-focus" };
    expect(verdict(noSignals, a, "youtube").verdict).toBe("must-disclose");
    expect(verdict(noSignals, a, "tiktok").verdict).toBe("must-disclose");
    expect(verdict(noSignals, a, "instagram").verdict).toBe("unclear");
  });

  it("no answers yet: unclear everywhere, and says to answer", () => {
    for (const p of PLATFORM_ORDER) {
      const v = verdict(noSignals, EMPTY_ANSWERS, p);
      expect(v.verdict).toBe("unclear");
      expect(v.reason).toMatch(/Answer/);
    }
  });

  it("AI visuals with some questions unanswered: unclear", () => {
    expect(verdict(noSignals, { ...realistic, realPerson: null }, "youtube").verdict).toBe("unclear");
  });
});

describe("verdict: output", () => {
  it("always returns the exact place to toggle, a source link and the date checked", () => {
    const out = verdictsForAll(noSignals, realistic);
    expect(out.map((v) => v.platform)).toEqual(["youtube", "instagram", "facebook", "tiktok"]);
    expect(out[0].toggle).toContain("YouTube Studio");
    expect(out[0].toggle).toContain("Altered or synthetic content");
    expect(out[1].toggle).toContain("Advanced settings");
    expect(out[1].toggle).toContain("AI label");
    expect(out[3].toggle).toContain("More options");
    expect(out[3].toggle).toContain("AI-generated content");
    for (const v of out) {
      expect(v.sourceUrl).toMatch(/^https:\/\//);
      expect(v.lastVerified).toBe(RULES_LAST_VERIFIED);
      expect(VERDICT_LABELS[v.verdict]).toBeTruthy();
    }
  });

  it("never advises hiding, stripping or removing AI signals; must-disclose says to disclose", () => {
    const answers: Answers[] = [
      EMPTY_ANSWERS,
      realistic,
      cartoon,
      { role: "edited-minor", mistakable: true, realPerson: false, voice: "none", music: "no" },
      { role: "support-only", mistakable: false, realPerson: false, voice: "none", music: "no" },
      { role: "fully-ai", mistakable: false, realPerson: false, voice: "none", music: "main-focus" },
    ];
    for (const s of [noSignals, veoTrusted, untrustedFlux, genFill, iptcOnly]) {
      for (const a of answers) {
        for (const v of verdictsForAll(s, a)) {
          expect(v.reason).not.toMatch(/\b(strip|hide|hiding|scrub|erase|delete)\b/i);
          expect(v.reason).not.toMatch(/(?<!can't be )\bremov/i);
          if (v.verdict === "must-disclose") expect(v.reason).toMatch(/disclose/i);
        }
      }
    }
  });
});

describe("verdict: synthetic voice and AI music", () => {
  const withAudio = (voice: Answers["voice"], music: Answers["music"], over: Partial<Answers> = {}): Answers => ({
    role: "fully-ai",
    mistakable: false,
    realPerson: false,
    voice,
    music,
    ...over,
  });

  it("a voice that imitates a real other person: must disclose on every platform, even over a cartoon", () => {
    expect(at(noSignals, withAudio("imitates-other", "no"))).toEqual({ youtube: "must-disclose", instagram: "must-disclose", facebook: "must-disclose", tiktok: "must-disclose" });
  });

  it("a voice that imitates a real person is decisive even before the other questions are answered", () => {
    const a: Answers = { ...EMPTY_ANSWERS, voice: "imitates-other" };
    for (const p of PLATFORM_ORDER) expect(verdict(noSignals, a, p).verdict).toBe("must-disclose");
  });

  it("a clone of my own voice over a cartoon: no label needed on YouTube", () => {
    const v = verdict(noSignals, withAudio("own-clone", "no"), "youtube");
    expect(v.verdict).toBe("no-label-needed");
    expect(v.reason).toMatch(/own voice/);
  });

  it("generic text-to-speech over stylised visuals: no label needed on YouTube", () => {
    expect(verdict(noSignals, withAudio("generic-tts", "no"), "youtube").verdict).toBe("no-label-needed");
  });

  it("generic text-to-speech over realistic AI visuals follows the visuals", () => {
    const a = withAudio("generic-tts", "no", { mistakable: true });
    expect(at(noSignals, a)).toEqual({ youtube: "must-disclose", instagram: "must-disclose", facebook: "must-disclose", tiktok: "must-disclose" });
  });

  it("text-to-speech on Instagram, Facebook and TikTok: unclear, says no platform rule was found", () => {
    for (const voice of ["generic-tts", "own-clone"] as const) {
      for (const p of ["instagram", "facebook", "tiktok"] as const) {
        const v = verdict(noSignals, withAudio(voice, "no"), p);
        expect(v.verdict).toBe("unclear");
        expect(v.reason).toContain("no platform rule found; disclose if a listener could mistake it for a real person");
      }
    }
  });

  it("AI music as the main focus: must disclose on YouTube (with the music source) and TikTok, unclear on Meta", () => {
    const a = withAudio("none", "main-focus");
    const yt = verdict(noSignals, a, "youtube");
    expect(yt.verdict).toBe("must-disclose");
    expect(yt.sourceUrl).toBe("https://support.google.com/youtube/answer/17124251");
    expect(verdict(noSignals, a, "tiktok").verdict).toBe("must-disclose");
    expect(verdict(noSignals, a, "instagram").verdict).toBe("unclear");
    expect(verdict(noSignals, a, "facebook").verdict).toBe("unclear");
  });

  it("AI music in the background only doesn't trigger the music rule", () => {
    const a = withAudio("none", "background");
    expect(verdict(noSignals, a, "youtube").verdict).toBe("no-label-needed");
    expect(verdict(noSignals, a, "tiktok").verdict).toBe("no-label-needed");
  });

  it("audio verdicts carry the audio rule's own source and date", () => {
    const v = verdict(noSignals, withAudio("generic-tts", "no"), "youtube");
    expect(v.sourceUrl).toBe(AI_LABEL_RULES.youtube.audio.voice.sourceUrl);
    expect(v.lastVerified).toBe(AUDIO_RULES_VERIFIED);
  });

  it("voice and music answers are needed before a verdict for AI visuals", () => {
    expect(verdict(noSignals, { ...cartoon, voice: null }, "youtube").verdict).toBe("unclear");
    expect(verdict(noSignals, { ...cartoon, music: null }, "youtube").verdict).toBe("unclear");
  });

  it("the Markdown export lists the voice and music answers", () => {
    const md = buildLabelCheckMarkdown({ fileName: "a.mp4", summary: "x", signals: noSignals, answers: withAudio("own-clone", "background") });
    expect(md).toContain("**Synthetic voice:** A clone of my own voice");
    expect(md).toContain("**AI music:** AI music in the background only");
  });
});

describe("rules table: audio", () => {
  it("every platform has a sourced, dated voice rule and music rule", () => {
    for (const r of Object.values(AI_LABEL_RULES)) {
      for (const a of [r.audio.voice, r.audio.music]) {
        expect(a.text.length).toBeGreaterThan(20);
        expect(a.sourceUrl).toMatch(/^https:\/\//);
        expect(a.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    }
  });
});

describe("rules table", () => {
  it("has one complete, dated, sourced entry per platform", () => {
    expect(Object.keys(AI_LABEL_RULES).sort()).toEqual(["facebook", "instagram", "tiktok", "youtube"]);
    for (const r of Object.values(AI_LABEL_RULES)) {
      expect(r.rule.length).toBeGreaterThan(20);
      expect(r.exemptions.length).toBeGreaterThan(0);
      expect(r.autoLabel.text.length).toBeGreaterThan(10);
      expect(r.permanence.length).toBeGreaterThan(5);
      expect(r.consequences.length).toBeGreaterThan(5);
      expect(r.toggle.length).toBeGreaterThan(10);
      expect(r.sourceUrl).toMatch(/^https:\/\//);
      expect(r.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("buildLabelCheckMarkdown", () => {
  it("exports signals, answers and a verdict table in the report style, with the footer note", () => {
    const md = buildLabelCheckMarkdown({
      fileName: "my_clip*.mp4",
      summary: summariseSignals(veoTrusted),
      signals: veoTrusted,
      answers: realistic,
      generatedOn: "2026-12-08",
    });
    expect(md).toContain("# Tube Check AI label check: my\\_clip\\*.mp4");
    expect(md).toContain("Generated on 2026-12-08.");
    expect(md).toContain("> " + FOOTER_NOTE);
    expect(md).toContain("**Summary:** Fully AI-generated");
    expect(md).toContain("| Platform | Verdict | Why | Where to set it |");
    expect(md).toContain("[YouTube](https://support.google.com/youtube/answer/14328491) (checked 2026-12-04)");
    expect(md).toContain(VERDICT_LABELS["auto-label-permanent"]);
    expect(md.trim().endsWith(FOOTER_NOTE)).toBe(true);
  });

  it("copes with no signals and no answers", () => {
    const md = buildLabelCheckMarkdown({ fileName: "a.jpg", summary: summariseSignals(noSignals), signals: noSignals, answers: EMPTY_ANSWERS });
    expect(md).toContain("**C2PA manifest:** none");
    expect(md).toContain("not answered");
    expect(md).not.toContain("Generated on");
  });
});
