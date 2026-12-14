import { describe, expect, it } from "vitest";
import {
  EMPTY_CREATOR,
  MAX_TOOLS,
  RECORD_FOOTER,
  RECORD_SCHEMA,
  buildRecord,
  cleanPostUrl,
  cleanTools,
  recordJsonFileName,
  recordToJson,
  recordToMarkdown,
  type RecordFileInput,
} from "./provenanceRecord";
import { buildSignals, parseManifestStore } from "./provenance";

const IPTC = "http://cv.iptc.org/newscodes/digitalsourcetype/";
const SHA = "a".repeat(64);

const veo = buildSignals(
  parseManifestStore({
    active_manifest: "m",
    manifests: {
      m: {
        claim_generator_info: [{ name: "Google C2PA Core Generator Library" }],
        signature_info: { common_name: "Google C2PA Media Services 1P ICA G3" },
        assertions: [{ label: "c2pa.actions.v2", data: { actions: [{ action: "c2pa.created", digitalSourceType: `${IPTC}trainedAlgorithmicMedia` }] } }],
      },
    },
    validation_state: "Trusted",
    validation_status: [],
  }),
  null,
);
const none = buildSignals(null, null);

function file(over: Partial<RecordFileInput> = {}): RecordFileInput {
  return { name: "clip.mp4", originalName: "clip.mp4", sizeBytes: 1234, sha256: SHA, role: "single", signals: veo, ...over };
}

describe("buildRecord", () => {
  it("builds a versioned record from one file with empty creator fields", () => {
    const r = buildRecord({ files: [file({ signals: none })], checkedOn: "2026-12-11" });
    expect(r.schema).toBe(RECORD_SCHEMA);
    expect(r.schema).toBe(1);
    expect(r.checkedOn).toBe("2026-12-11");
    expect(r.rulesLastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(r.files).toHaveLength(1);
    expect(r.files[0]).toMatchObject({ name: "clip.mp4", sizeBytes: 1234, sha256: SHA, c2pa: null, iptcDigitalSourceType: null });
    expect(r.project).toBeNull();
    expect(r.verdicts.map((v) => v.platform)).toEqual(["youtube", "instagram", "facebook", "tiktok"]);
    expect(r.verdicts.every((v) => v.lastVerified === r.rulesLastVerified)).toBe(true);
    expect(r.creator).toEqual({
      toolsUsed: [],
      promptsStoredAt: "",
      datePosted: "",
      platform: "",
      disclosure: { aiToggle: null, caption: "" },
      postUrl: "",
      notes: "",
    });
    expect(r.note).toBe(RECORD_FOOTER);
  });

  it("records the C2PA signals, hash and the platform verdict for a file with credentials", () => {
    const r = buildRecord({ files: [file()], checkedOn: "2026-12-11" });
    expect(r.files[0].c2pa).toMatchObject({
      tool: "Google C2PA Core Generator Library",
      signer: "Google C2PA Media Services 1P ICA G3",
      sourceTypes: ["trainedAlgorithmicMedia"],
    });
    expect(r.files[0].summary).toMatch(/Fully AI-generated/);
    expect(r.verdicts.find((v) => v.platform === "youtube")).toMatchObject({ verdict: "auto-label-permanent", verdictLabel: expect.stringContaining("permanent") });
  });

  it("uses the edited file name and falls back to the original when it is blank", () => {
    expect(buildRecord({ files: [file({ name: "Episode 12 final" })], checkedOn: "2026-12-11" }).files[0].name).toBe("Episode 12 final");
    expect(buildRecord({ files: [file({ name: "   " })], checkedOn: "2026-12-11" }).files[0].name).toBe("clip.mp4");
  });

  it("keeps every file of a project and flags a final export that lost the signals", () => {
    const r = buildRecord({
      files: [
        file({ name: "a.mp4", originalName: "a.mp4", role: "source", sha256: "1".repeat(64) }),
        file({ name: "b.mp4", originalName: "b.mp4", role: "source", sha256: "2".repeat(64) }),
        file({ name: "final.mp4", originalName: "final.mp4", role: "final", sha256: null, signals: none }),
      ],
      checkedOn: "2026-12-11",
    });
    expect(r.files.map((f) => [f.name, f.role, f.sha256])).toEqual([
      ["a.mp4", "source", "1".repeat(64)],
      ["b.mp4", "source", "2".repeat(64)],
      ["final.mp4", "final", null],
    ]);
    expect(r.project).toMatchObject({ sourceCount: 2, sourcesWithAi: 2, finalHasAi: false, provenanceLost: true });
    expect(r.project?.warning).toMatch(/dropped the AI metadata from 2 source clips/);
  });

  it("has no verdicts and no files for an empty record", () => {
    const r = buildRecord({ files: [], checkedOn: "2026-12-11" });
    expect(r.files).toEqual([]);
    expect(r.verdicts).toEqual([]);
    expect(recordToMarkdown(r)).toContain("No files.");
  });

  it("carries the questionnaire answers into the verdicts", () => {
    const r = buildRecord({
      files: [file({ signals: none })],
      answers: { role: "fully-ai", mistakable: true, realPerson: false, voice: "none", music: "no" },
      checkedOn: "2026-12-11",
    });
    expect(r.questionnaire.role).toBe("fully-ai");
    expect(r.verdicts.find((v) => v.platform === "instagram")?.verdict).toBe("must-disclose");
  });

  it("cleans what the creator typed", () => {
    const r = buildRecord({
      files: [file()],
      checkedOn: "2026-12-11",
      creator: {
        ...EMPTY_CREATOR,
        toolsUsed: [" Veo 3.1 ", "veo 3.1", "", "Suno"],
        promptsStoredAt: "  Notion → Episode 12 prompts ",
        datePosted: "2026-12-10",
        platform: "youtube",
        aiToggle: true,
        caption: "AI used for: the visuals (Veo 3.1).\r\nScript by me.",
        postUrl: "https://youtu.be/abc123",
        notes: "x".repeat(5000),
      },
    });
    expect(r.creator.toolsUsed).toEqual(["Veo 3.1", "Suno"]);
    expect(r.creator.promptsStoredAt).toBe("Notion → Episode 12 prompts");
    expect(r.creator).toMatchObject({ datePosted: "2026-12-10", platform: "youtube", postUrl: "https://youtu.be/abc123" });
    expect(r.creator.disclosure).toEqual({ aiToggle: true, caption: "AI used for: the visuals (Veo 3.1).\nScript by me." });
    expect(r.creator.notes).toHaveLength(2000);
  });

  it("drops invalid dates, platforms and non-web links", () => {
    const r = buildRecord({
      files: [file()],
      checkedOn: "2026-12-11",
      creator: { datePosted: "yesterday", platform: "myspace" as never, postUrl: "javascript:alert(1)" },
    });
    expect(r.creator).toMatchObject({ datePosted: "", platform: "", postUrl: "" });
    expect(cleanPostUrl("file:///etc/passwd")).toBe("");
    expect(cleanPostUrl("not a url")).toBe("");
    expect(cleanPostUrl(" https://example.com/a b ")).toBe("https://example.com/a%20b");
  });

  it("caps the tool list", () => {
    const many = Array.from({ length: 50 }, (_, i) => `Tool ${i}`);
    expect(cleanTools(many)).toHaveLength(MAX_TOOLS);
    expect(cleanTools(["x".repeat(500)])[0]).toHaveLength(80);
  });
});

describe("exports", () => {
  it("names the JSON file after the date and serialises the schema version", () => {
    expect(recordJsonFileName("2026-12-11")).toBe("provenance-record-2026-12-11.json");
    const r = buildRecord({ files: [file()], checkedOn: "2026-12-11" });
    const parsed = JSON.parse(recordToJson(r));
    expect(parsed.schema).toBe(1);
    expect(parsed).toEqual(JSON.parse(JSON.stringify(r)));
  });

  it("writes Markdown with the hash, signals, what was disclosed and the footer", () => {
    const r = buildRecord({
      files: [file()],
      answers: { role: "fully-ai", mistakable: true, realPerson: false, voice: "none", music: "no" },
      creator: { toolsUsed: ["Veo 3.1", "ElevenLabs"], platform: "youtube", aiToggle: true, caption: "AI used for: the visuals.", postUrl: "https://youtu.be/abc123", datePosted: "2026-12-10" },
      checkedOn: "2026-12-11",
    });
    const md = recordToMarkdown(r);
    expect(md).toMatch(/^# Provenance record/);
    expect(md).toContain(`\`${SHA}\``);
    expect(md).toContain("Google C2PA Core Generator Library");
    expect(md).toContain("trainedAlgorithmicMedia");
    expect(md).toContain("**Tools and models used:** Veo 3.1, ElevenLabs");
    expect(md).toContain("**Synthetic voice:** No synthetic voice");
    expect(md).toContain("**AI music:** No AI-generated music");
    expect(md).toContain("**AI disclosure switched on:** yes");
    expect(md).toContain("**Disclosure caption:** AI used for: the visuals.");
    expect(md).toContain("<https://youtu.be/abc123>");
    expect(md).toContain("rules checked 2026-12-04");
    expect(md.trimEnd().endsWith(RECORD_FOOTER)).toBe(true);
  });

  it("says 'not recorded' for empty fields and escapes Markdown in user text", () => {
    const empty = recordToMarkdown(buildRecord({ files: [file({ signals: none })], checkedOn: "2026-12-11" }));
    expect(empty).toContain("**Tools and models used:** not recorded");
    expect(empty).toContain("**AI disclosure switched on:** not recorded");
    const tricky = recordToMarkdown(
      buildRecord({ files: [file({ name: "a|b *c*.mp4", signals: none })], creator: { notes: "<script>x</script> | pipe" }, checkedOn: "2026-12-11" }),
    );
    expect(tricky).toContain("a\\|b \\*c\\*.mp4");
    expect(tricky).toContain("\\<script\\>x\\</script\\> \\| pipe");
  });

  it("includes the lost-signal warning for a project", () => {
    const md = recordToMarkdown(
      buildRecord({
        files: [file({ name: "src.mp4", role: "source" }), file({ name: "final.mp4", role: "final", signals: none })],
        checkedOn: "2026-12-11",
      }),
    );
    expect(md).toContain("**Warning:** Your export dropped the AI metadata from 1 source clip.");
    expect(md).toContain("| Final export |");
  });

  it("never suggests hiding or removing signals", () => {
    const md = recordToMarkdown(buildRecord({ files: [file()], checkedOn: "2026-12-11" }));
    expect(md).not.toMatch(/\b(strip|remove the label|hide)\b/i);
  });
});
