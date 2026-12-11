import { describe, expect, it } from "vitest";
import { buildSignals, parseManifestStore, type ProvenanceSignals } from "./provenance";
import { EMPTY_ANSWERS, type Answers } from "./aiLabelVerdict";
import {
  buildProjectMarkdown,
  defaultFinalIndex,
  projectVerdict,
  provenanceLostWarning,
  type ProjectFile,
} from "./projectCheck";

const IPTC = "http://cv.iptc.org/newscodes/digitalsourcetype/";

function c2paSignals(tool: string, source: string, state: "Trusted" | "Valid" = "Trusted", untrusted = false): ProvenanceSignals {
  return buildSignals(
    parseManifestStore({
      active_manifest: "m",
      manifests: {
        m: {
          claim_generator_info: [{ name: tool }],
          signature_info: { common_name: "Some Signer" },
          assertions: [{ label: "c2pa.actions.v2", data: { actions: [{ action: "c2pa.created", digitalSourceType: `${IPTC}${source}` }] } }],
        },
      },
      validation_state: state,
      validation_status: untrusted ? [{ code: "signingCredential.untrusted" }] : [],
    }),
    null,
  );
}

const clean = buildSignals(null, null);
const veo = (name: string): ProjectFile => ({ name, role: "source", signals: c2paSignals("Google C2PA Core Generator Library", "trainedAlgorithmicMedia") });
const source = (name: string, signals: ProvenanceSignals = clean): ProjectFile => ({ name, role: "source", signals });
const final = (name: string, signals: ProvenanceSignals = clean): ProjectFile => ({ name, role: "final", signals });

const realistic: Answers = { role: "fully-ai", mistakable: true, realPerson: false, voice: "none", music: "no" };

describe("projectVerdict", () => {
  it("all clean: no AI signals, no warning, verdict comes from the answers", () => {
    const r = projectVerdict([source("a.mp4"), source("b.mp4"), final("export.mp4")], realistic);
    expect(r.sourceCount).toBe(2);
    expect(r.sourcesWithAi).toBe(0);
    expect(r.aiTools).toEqual([]);
    expect(r.finalHasAi).toBe(false);
    expect(r.provenanceLost).toBe(false);
    expect(r.warning).toBeNull();
    expect(r.platforms.map((p) => p.verdict)).toEqual(["must-disclose", "must-disclose", "must-disclose", "must-disclose"]);
  });

  it("sources with AI and a stripped final export: warns with the count and keeps must-disclose for realistic content", () => {
    const files = [veo("clip1.mp4"), veo("clip2.mp4"), source("broll.mp4"), final("export.mp4")];
    const r = projectVerdict(files, realistic);
    expect(r.sourcesWithAi).toBe(2);
    expect(r.aiTools).toEqual([{ tool: "Google C2PA Core Generator Library", count: 2 }]);
    expect(r.finalHasAi).toBe(false);
    expect(r.provenanceLost).toBe(true);
    expect(r.warning).toBe(
      "Your export dropped the AI metadata from 2 source clips. Platforms can still detect these clips (e.g. via SynthID), so you should still disclose.",
    );
    // No platform is ever downgraded below "you need to disclose" for realistic content.
    for (const p of r.platforms) expect(["must-disclose", "auto-label-likely", "auto-label-permanent"]).toContain(p.verdict);
  });

  it("explains in the verdict when an auto-label comes from a source clip the export no longer carries", () => {
    const r = projectVerdict([veo("clip1.mp4"), final("export.mp4")], realistic);
    const youtube = r.platforms.find((p) => p.platform === "youtube")!;
    expect(youtube.verdict).toBe("auto-label-permanent");
    expect(youtube.reason).toContain("final export no longer carries the signal");
    expect(youtube.fromFiles).toEqual(["clip1.mp4"]);
  });

  it("final export that still has C2PA: no warning, and the final's signal counts", () => {
    const r = projectVerdict([veo("clip1.mp4"), final("export.mp4", c2paSignals("Premiere", "compositeWithTrainedAlgorithmicMedia"))], realistic);
    expect(r.finalHasAi).toBe(true);
    expect(r.provenanceLost).toBe(false);
    expect(r.warning).toBeNull();
  });

  it("mixed trusted and untrusted signers: the strictest verdict wins and untrusted sources are counted", () => {
    const untrusted = c2paSignals("Unknown Tool", "trainedAlgorithmicMedia", "Valid", true);
    expect(untrusted.c2pa?.onTrustList).toBe("no");
    const r = projectVerdict([source("trusted.mp4", c2paSignals("Veo", "trainedAlgorithmicMedia")), source("untrusted.mp4", untrusted), final("export.mp4")], EMPTY_ANSWERS);
    expect(r.sourcesWithAi).toBe(2);
    expect(r.untrustedAiSources).toBe(1);
    const youtube = r.platforms.find((p) => p.platform === "youtube")!;
    expect(youtube.verdict).toBe("auto-label-permanent");
    expect(youtube.fromFiles).toEqual(["trusted.mp4"]);

    // The untrusted file alone doesn't promise a label.
    const alone = projectVerdict([source("untrusted.mp4", untrusted)], EMPTY_ANSWERS);
    expect(alone.platforms.find((p) => p.platform === "youtube")!.verdict).toBe("unclear");
  });

  it("zero sources: only a final export (or nothing) gives no warning and doesn't throw", () => {
    const onlyFinal = projectVerdict([final("export.mp4")], realistic);
    expect(onlyFinal.sourceCount).toBe(0);
    expect(onlyFinal.provenanceLost).toBe(false);
    expect(onlyFinal.platforms).toHaveLength(4);
    const empty = projectVerdict([], EMPTY_ANSWERS);
    expect(empty.sourceCount).toBe(0);
    expect(empty.finalName).toBeNull();
    expect(empty.finalHasAi).toBeNull();
    expect(empty.platforms.every((p) => p.verdict === "unclear")).toBe(true);
  });

  it("no final export chosen: no warning, because there is nothing to compare against", () => {
    const r = projectVerdict([veo("a.mp4"), veo("b.mp4")], realistic);
    expect(r.finalHasAi).toBeNull();
    expect(r.provenanceLost).toBe(false);
    expect(r.warning).toBeNull();
  });

  it("groups AI sources by tool, most common first, and names IPTC-only sources", () => {
    const iptcOnly = buildSignals(null, "trainedAlgorithmicMedia");
    const r = projectVerdict([veo("a.mp4"), source("b.png", iptcOnly), veo("c.mp4"), final("export.mp4")], EMPTY_ANSWERS);
    expect(r.aiTools).toEqual([
      { tool: "Google C2PA Core Generator Library", count: 2 },
      { tool: "IPTC metadata (no tool named)", count: 1 },
    ]);
  });
});

describe("audio sources", () => {
  const suno = buildSignals(
    parseManifestStore({
      active_manifest: "m",
      manifests: {
        m: {
          claim_generator_info: [{ name: "Suno" }],
          signature_info: { common_name: "Suno Credentials" },
          assertions: [{ label: "c2pa.actions.v2", data: { actions: [{ action: "c2pa.created", digitalSourceType: `${IPTC}trainedAlgorithmicMedia` }] } }],
        },
      },
      validation_state: "Trusted",
      validation_status: [],
    }),
    null,
  );

  it("an audio source with AI signals counts, grouped under its friendly tool name", () => {
    const r = projectVerdict([source("song.mp3", suno), veo("clip.mp4"), final("export.mp4")], EMPTY_ANSWERS);
    expect(r.sourcesWithAi).toBe(2);
    expect(r.aiTools).toContainEqual({ tool: "Made with Suno (AI music)", count: 1 });
  });

  it("the provenance-lost warning mentions audio when the export lost it", () => {
    const r = projectVerdict([source("song.mp3", suno), veo("clip.mp4"), final("export.mp4")], EMPTY_ANSWERS);
    expect(r.warning).toContain("dropped the AI metadata from 2 source clips");
    expect(r.warning).toContain("1 of them is an audio file (voice or music)");
  });

  it("no audio sources: the warning text is unchanged", () => {
    expect(projectVerdict([veo("clip.mp4"), final("export.mp4")], EMPTY_ANSWERS).warning).not.toMatch(/audio/);
  });
});

describe("provenanceLostWarning", () => {
  it("uses singular wording for one clip", () => {
    expect(provenanceLostWarning(1)).toBe("Your export dropped the AI metadata from 1 source clip. Platforms can still detect this clip (e.g. via SynthID), so you should still disclose.");
  });
});

describe("defaultFinalIndex", () => {
  it("picks the largest video", () => {
    expect(defaultFinalIndex([{ name: "a.mp4", size: 10 }, { name: "b.mov", size: 99 }, { name: "c.mp4", size: 50 }])).toBe(1);
  });
  it("ignores images and audio even when they are bigger", () => {
    expect(defaultFinalIndex([{ name: "a.mp4", size: 10 }, { name: "big.wav", size: 1000 }, { name: "pic.png", size: 2000 }])).toBe(0);
  });
  it("is null with no video or no files", () => {
    expect(defaultFinalIndex([{ name: "a.png", size: 10 }])).toBeNull();
    expect(defaultFinalIndex([])).toBeNull();
  });
});

describe("buildProjectMarkdown", () => {
  it("lists files, signals, the warning and one verdict row per platform", () => {
    const md = buildProjectMarkdown({ files: [veo("clip1.mp4"), final("export.mp4")], answers: realistic, generatedOn: "2026-12-11" });
    expect(md).toContain("# Tube Check AI label project check");
    expect(md).toContain("Generated on 2026-12-11.");
    expect(md).toContain("**Source clips:** 1, of which 1 carry AI signals");
    expect(md).toContain("clip1.mp4");
    expect(md).toContain("Fully AI-generated");
    expect(md).toContain("Your export dropped the AI metadata from 1 source clip");
    for (const name of ["YouTube", "Instagram", "Facebook", "TikTok"]) expect(md).toContain(`[${name}]`);
  });

  it("escapes markdown in file names", () => {
    const md = buildProjectMarkdown({ files: [final("my_|file*.mp4")], answers: EMPTY_ANSWERS });
    expect(md).toContain("my\\_\\|file\\*.mp4");
  });
});
