import { describe, expect, it } from "vitest";
import {
  ACCEPT_ATTRIBUTE,
  AUDIO_NO_SIGNALS_NOTE,
  MAX_LABEL_FILE_BYTES,
  NO_SIGNALS_MESSAGE,
  buildSignals,
  classifySourceType,
  describeSourceType,
  isAudioFile,
  isImageFile,
  knownToolLabel,
  parseManifestStore,
  parseXmpDigitalSourceType,
  shortSourceType,
  summariseSignals,
  validateLabelFile,
} from "./provenance";

const IPTC = "http://cv.iptc.org/newscodes/digitalsourcetype/";

/** A Veo-style manifest: signed by Google, on the trust list, created by a trained model. */
const googleTrusted = {
  active_manifest: "urn:c2pa:google-1",
  manifests: {
    "urn:c2pa:google-1": {
      claim_generator_info: [{ name: "Google C2PA Core Generator Library", version: "1.0" }],
      signature_info: { alg: "Es256", issuer: "Google LLC", common_name: "Google C2PA Media Services 1P ICA G3" },
      assertions: [
        {
          label: "c2pa.actions.v2",
          data: {
            actions: [
              { action: "c2pa.created", digitalSourceType: `${IPTC}trainedAlgorithmicMedia`, softwareAgent: { name: "Veo 3.1" } },
            ],
          },
        },
      ],
    },
  },
  validation_state: "Trusted",
  validation_status: [{ code: "signingCredential.trusted" }, { code: "claimSignature.validated" }],
};

/** A manifest from an image model whose signing certificate isn't on the trust list. */
const untrustedSigner = {
  active_manifest: "urn:c2pa:flux-1",
  manifests: {
    "urn:c2pa:flux-1": {
      claim_generator: "flux-api/2.0 c2pa-rs/0.40",
      signature_info: { alg: "Es256", issuer: "Example Labs CA" },
      assertions: [
        { label: "c2pa.actions", data: { actions: [{ action: "c2pa.created", digitalSourceType: `${IPTC}trainedAlgorithmicMedia` }] } },
      ],
    },
  },
  validation_state: "Valid",
  validation_status: [{ code: "signingCredential.untrusted" }],
};

/** Real footage edited in Photoshop with generative fill: an older camera manifest sits underneath. */
const compositeEdited = {
  active_manifest: "urn:c2pa:ps-2",
  manifests: {
    "urn:c2pa:ps-2": {
      claim_generator_info: [{ name: "Adobe Photoshop", version: "27.0" }],
      signature_info: { common_name: "Adobe Content Authenticity" },
      assertions: [
        {
          label: "c2pa.actions.v2",
          data: {
            actions: [
              { action: "c2pa.opened" },
              { action: "c2pa.placed", digitalSourceType: `${IPTC}compositeWithTrainedAlgorithmicMedia`, softwareAgent: "Adobe Firefly" },
            ],
          },
        },
      ],
    },
    "urn:c2pa:cam-1": {
      claim_generator_info: [{ name: "Leica M11-P" }],
      assertions: [{ label: "c2pa.actions", data: { actions: [{ action: "c2pa.created", digitalSourceType: `${IPTC}digitalCapture` }] } }],
    },
  },
  validation_state: "Valid",
  validation_status: [],
};

describe("shortSourceType / describeSourceType", () => {
  it("reduces URIs and bare codes to the short code", () => {
    expect(shortSourceType(`${IPTC}trainedAlgorithmicMedia`)).toBe("trainedAlgorithmicMedia");
    expect(shortSourceType("http://c2pa.org/digitalsourcetype/trainedAlgorithmicData/")).toBe("trainedAlgorithmicData");
    expect(shortSourceType("digitalCapture")).toBe("digitalCapture");
  });

  it("explains codes in plain words", () => {
    expect(describeSourceType(`${IPTC}trainedAlgorithmicMedia`)).toBe("Fully AI-generated");
    expect(describeSourceType("compositeWithTrainedAlgorithmicMedia")).toBe("Real media edited with AI");
    expect(describeSourceType("digitalCapture")).toBe("Camera capture");
    expect(describeSourceType("somethingNew")).toBe("somethingNew");
  });

  it("classifies codes", () => {
    expect(classifySourceType("trainedAlgorithmicMedia")).toBe("fully-ai");
    expect(classifySourceType("compositeWithTrainedAlgorithmicMedia")).toBe("edited-with-ai");
    expect(classifySourceType("algorithmicallyEnhanced")).toBe("enhanced");
    expect(classifySourceType("digitalCapture")).toBe("camera");
    expect(classifySourceType("screenCapture")).toBe("other");
  });
});

describe("parseManifestStore", () => {
  it("reads a trusted, fully AI-generated (Veo-style) manifest", () => {
    const c2pa = parseManifestStore(googleTrusted);
    expect(c2pa).toEqual({
      tool: "Google C2PA Core Generator Library",
      signer: "Google C2PA Media Services 1P ICA G3",
      otherTools: ["Veo 3.1"],
      signatureValid: "yes",
      onTrustList: "yes",
      digitalSourceTypes: ["trainedAlgorithmicMedia"],
    });
    const signals = buildSignals(c2pa, null);
    expect(signals.aiClass).toBe("fully-ai");
    expect(signals.hasAiSignal).toBe(true);
    expect(summariseSignals(signals)).toBe("Fully AI-generated");
  });

  it("flags a manifest whose signer is not on the trust list", () => {
    const c2pa = parseManifestStore(untrustedSigner);
    expect(c2pa?.tool).toBe("flux-api");
    expect(c2pa?.signer).toBe("Example Labs CA");
    expect(c2pa?.signatureValid).toBe("yes");
    expect(c2pa?.onTrustList).toBe("no");
    expect(c2pa?.digitalSourceTypes).toEqual(["trainedAlgorithmicMedia"]);
    expect(buildSignals(c2pa, null).hasAiSignal).toBe(true);
  });

  it("reads a composite / edited manifest and keeps the AI claim above the camera origin", () => {
    const c2pa = parseManifestStore(compositeEdited);
    expect(c2pa?.tool).toBe("Adobe Photoshop");
    expect(c2pa?.digitalSourceTypes).toEqual(["compositeWithTrainedAlgorithmicMedia", "digitalCapture"]);
    expect(c2pa?.otherTools).toEqual(["Adobe Firefly", "Leica M11-P"]);
    expect(c2pa?.onTrustList).toBe("not-checked");
    const signals = buildSignals(c2pa, null);
    expect(signals.aiClass).toBe("edited-with-ai");
    expect(summariseSignals(signals)).toBe("Real media edited with AI");
  });

  it("reports an invalid signature", () => {
    const c2pa = parseManifestStore({ ...googleTrusted, validation_state: "Invalid", validation_status: [{ code: "claimSignature.mismatch" }] });
    expect(c2pa?.signatureValid).toBe("no");
    expect(c2pa?.onTrustList).toBe("not-checked");
  });

  it("returns null when there is no manifest", () => {
    expect(parseManifestStore(null)).toBeNull();
    expect(parseManifestStore({})).toBeNull();
    expect(parseManifestStore({ manifests: {} })).toBeNull();
    expect(parseManifestStore("nope")).toBeNull();
  });

  it("tolerates odd shapes without throwing", () => {
    const c2pa = parseManifestStore({ manifests: { a: { assertions: [null, { label: 5 }, { label: "c2pa.actions", data: { actions: [7, {}] } }] } } });
    expect(c2pa).not.toBeNull();
    expect(c2pa?.digitalSourceTypes).toEqual([]);
    expect(buildSignals(c2pa, null).aiClass).toBe("none");
  });
});

describe("parseXmpDigitalSourceType", () => {
  it("reads a flat exifr-style value", () => {
    expect(parseXmpDigitalSourceType({ DigitalSourceType: `${IPTC}trainedAlgorithmicMedia` })).toBe("trainedAlgorithmicMedia");
  });

  it("reads a prefixed or nested value, and an rdf resource object", () => {
    expect(parseXmpDigitalSourceType({ "Iptc4xmpExt:DigitalSourceType": "compositeWithTrainedAlgorithmicMedia" })).toBe(
      "compositeWithTrainedAlgorithmicMedia",
    );
    expect(parseXmpDigitalSourceType({ rdf: { Description: { DigitalSourceType: { resource: `${IPTC}digitalCapture` } } } })).toBe("digitalCapture");
  });

  it("returns null when absent", () => {
    expect(parseXmpDigitalSourceType({ Creator: "Someone" })).toBeNull();
    expect(parseXmpDigitalSourceType(undefined)).toBeNull();
    expect(parseXmpDigitalSourceType("text")).toBeNull();
  });

  it("works as IPTC-only signals", () => {
    const signals = buildSignals(null, parseXmpDigitalSourceType({ DigitalSourceType: `${IPTC}trainedAlgorithmicMedia` }));
    expect(signals.c2pa).toBeNull();
    expect(signals.iptcDigitalSourceType).toBe("trainedAlgorithmicMedia");
    expect(signals.aiClass).toBe("fully-ai");
    expect(signals.hasAnySignal).toBe(true);
  });
});

describe("no signals", () => {
  it("says so clearly and does not claim the file is safe", () => {
    const signals = buildSignals(null, null);
    expect(signals).toEqual({ c2pa: null, iptcDigitalSourceType: null, aiClass: "none", hasAiSignal: false, hasAnySignal: false });
    expect(summariseSignals(signals)).toBe("No AI metadata found");
    expect(NO_SIGNALS_MESSAGE).toContain("SynthID");
    expect(NO_SIGNALS_MESSAGE).toContain("not a guarantee");
  });

  it("treats a camera capture as a signal but not an AI one", () => {
    const signals = buildSignals(null, "digitalCapture");
    expect(signals.hasAnySignal).toBe(true);
    expect(signals.hasAiSignal).toBe(false);
    expect(summariseSignals(signals)).toBe("Camera capture");
  });
});

describe("validateLabelFile", () => {
  it("accepts the listed types", () => {
    for (const name of ["a.jpg", "a.JPEG", "a.png", "a.webp", "a.heic", "a.avif", "a.mp4", "a.mov", "a.m4a", "a.mp3", "a.wav"]) {
      expect(validateLabelFile({ name, size: 10 })).toBeNull();
    }
  });

  it("rejects other types, empty files and files over 1 GB with a clear message", () => {
    expect(validateLabelFile({ name: "notes.pdf", size: 10 })).toMatch(/isn't supported/);
    expect(validateLabelFile({ name: "noext", size: 10 })).toMatch(/isn't supported/);
    expect(validateLabelFile({ name: "a.mp4", size: 0 })).toMatch(/empty/);
    expect(validateLabelFile({ name: "a.mp4", size: MAX_LABEL_FILE_BYTES + 1 })).toMatch(/larger than 1 GB/);
    expect(validateLabelFile({ name: "a.mp4", size: MAX_LABEL_FILE_BYTES })).toBeNull();
  });

  it("builds the accept attribute and recognises images", () => {
    expect(ACCEPT_ATTRIBUTE).toContain(".jpg");
    expect(ACCEPT_ATTRIBUTE).toContain(".wav");
    expect(isImageFile("x.PNG")).toBe(true);
    expect(isImageFile("x.mp4")).toBe(false);
  });
});

describe("audio files", () => {
  /** A Suno-style manifest: signed by Suno's tool, source type "trained model". */
  const sunoStore = {
    active_manifest: "urn:c2pa:suno-1",
    manifests: {
      "urn:c2pa:suno-1": {
        claim_generator_info: [{ name: "Suno", version: "1.0" }],
        signature_info: { issuer: "Suno, Inc.", common_name: "Suno Credentials" },
        assertions: [{ label: "c2pa.actions.v2", data: { actions: [{ action: "c2pa.created", digitalSourceType: `${IPTC}trainedAlgorithmicMedia` }] } }],
      },
    },
    validation_state: "Trusted",
    validation_status: [],
  };

  it("labels a Suno-style claim as made with Suno, and still counts it as an AI signal", () => {
    const s = buildSignals(parseManifestStore(sunoStore), null);
    expect(knownToolLabel(s)).toBe("Made with Suno (AI music)");
    expect(s.hasAiSignal).toBe(true);
  });

  it("matches on the signer when the claim generator doesn't name the tool", () => {
    const store = structuredClone(sunoStore);
    store.manifests["urn:c2pa:suno-1"].claim_generator_info = [{ name: "C2PA Library", version: "1.0" }];
    expect(knownToolLabel(buildSignals(parseManifestStore(store), null))).toBe("Made with Suno (AI music)");
  });

  it("shows unknown generators under their raw name (no friendly label)", () => {
    const s = buildSignals(parseManifestStore(googleTrusted), null);
    expect(knownToolLabel(s)).toBeNull();
    expect(s.c2pa?.tool).toBe("Google C2PA Core Generator Library");
  });

  it("a plain mp3 has no signals and no friendly label", () => {
    const plain = buildSignals(null, null);
    expect(plain.hasAnySignal).toBe(false);
    expect(knownToolLabel(plain)).toBeNull();
    expect(isAudioFile("voiceover.mp3")).toBe(true);
    expect(isAudioFile("song.WAV")).toBe(true);
    expect(isAudioFile("clip.mp4")).toBe(false);
    expect(AUDIO_NO_SIGNALS_NOTE).toBe(
      "Some voice and music tools hide a watermark instead of metadata (for example ElevenLabs). We can't read those here, so no metadata is not proof the audio isn't AI.",
    );
  });
});
