import { describe, expect, it } from "vitest";
import { buildHealth, deltaText, healthScore, isMetricId, METRIC_IDS, type HealthScan } from "./health";
import { scoreChannel, type CaptionMetrics } from "./risk";
import type { Upload } from "./youtube";

const DAY = 24 * 60 * 60 * 1000;
const SCAN_1 = "2026-11-28T10:00:00.000Z";
const SCAN_2 = "2026-12-04T10:00:00.000Z";
const NOW = Date.parse(SCAN_1);

function upload(i: number, over: Partial<Upload> = {}): Upload {
  return {
    videoId: `vid${String(i).padStart(8, "0")}`,
    title: `Title ${i}`,
    description: `Unique description ${i}`,
    publishedAt: new Date(NOW - (i + 1) * 9 * DAY).toISOString(),
    durationSec: 300,
    viewCount: 1000 - i,
    thumbnailUrl: "",
    isShort: false,
    ...over,
  };
}

const ANIMALS = ["Cats", "Dogs", "Owls", "Frogs", "Bats", "Foxes", "Seals", "Otters", "Moles", "Lynxes"];
const TOPICS = [
  "Fixing a leaking tap in an old bathroom",
  "Why sourdough starter fails in winter",
  "Cycling across Portugal with a broken derailleur",
  "Learning the cello at forty",
  "A beginner's guide to soldering circuit boards",
  "Restoring a 1970s radio",
  "Growing tomatoes on a tiny balcony",
  "How tides actually work",
  "Building a bookshelf from pallets",
  "Reading old maps of Lisbon",
];
const LENGTHS = [412, 1033, 287, 1811, 655, 950, 321, 1420, 720, 505];

/** Templated titles, the same description lines, near-identical lengths and an upload burst in the last days. */
function riskyUploads(): Upload[] {
  return ANIMALS.map((a, i) =>
    upload(i, {
      title: `Top ${i + 3} ${a} You Didn't Know`,
      description: "Subscribe for more!\nFollow us on everything\nAll clips belong to their owners\nBusiness: team@example.com",
      durationSec: 600 + (i % 2) * 10,
      publishedAt: new Date(NOW - i * 2 * 60 * 60 * 1000).toISOString(),
    }),
  );
}

function variedUploads(): Upload[] {
  return TOPICS.map((t, i) =>
    upload(i, {
      title: t,
      description: `In this one we look at ${t.toLowerCase()} and what went wrong along the way.\nThanks for watching, ${i}.`,
      durationSec: LENGTHS[i],
    }),
  );
}

function captions(uploads: Upload[], over: (i: number) => Partial<CaptionMetrics>): CaptionMetrics[] {
  return uploads.map((u, i) => ({ videoId: u.videoId, wordsPerMinute: 140, transcriptNeighbour: 0.1, ...over(i) }));
}

function scan(id: string, scannedAt: string, uploads: Upload[], capt?: CaptionMetrics[]): HealthScan {
  return { id, scannedAt, uploads, result: scoreChannel({ uploads, captions: capt }) };
}

const tile = (h: NonNullable<ReturnType<typeof buildHealth>>, id: string) => h.tiles.find((t) => t.id === id)!;

describe("healthScore", () => {
  it("is 100 minus the risk score, kept inside 0..100", () => {
    expect(healthScore(0)).toBe(100);
    expect(healthScore(56)).toBe(44);
    expect(healthScore(100)).toBe(0);
    expect(healthScore(-5)).toBe(100);
    expect(healthScore(250)).toBe(0);
    expect(healthScore(Number.NaN)).toBe(0);
  });

  it("never rises when risk rises", () => {
    let last = Infinity;
    for (let risk = 0; risk <= 100; risk++) {
      const h = healthScore(risk);
      expect(h).toBeLessThanOrEqual(last);
      last = h;
    }
  });

  it("scores a templated channel lower than a varied one", () => {
    const bad = scoreChannel({ uploads: riskyUploads() }).summary.overallScore;
    const good = scoreChannel({ uploads: variedUploads() }).summary.overallScore;
    expect(bad).toBeGreaterThan(good);
    expect(healthScore(bad)).toBeLessThan(healthScore(good));
  });
});

describe("buildHealth", () => {
  const risky = riskyUploads();
  const riskyCaptions = captions(risky, (i) => ({
    wordsPerMinute: 20 + i,
    transcriptNeighbour: i < 4 ? 0.9 : 0.1,
    transcriptNeighbourId: i === 0 ? risky[1].videoId : i === 1 ? risky[0].videoId : i === 2 ? risky[3].videoId : i === 3 ? risky[2].videoId : null,
  }));
  const varied = variedUploads();
  const variedCaptions = captions(varied, () => ({ wordsPerMinute: 150 }));
  const first = scan("a".repeat(24), SCAN_1, risky, riskyCaptions);
  const second = scan("b".repeat(24), SCAN_2, varied, variedCaptions);

  it("returns null for an unknown scan", () => {
    expect(buildHealth([first], "c".repeat(24))).toBeNull();
    expect(buildHealth([], "c".repeat(24))).toBeNull();
  });

  it("first scan: score, no delta, no comparison", () => {
    const h = buildHealth([first], first.id)!;
    expect(h.health).toBe(healthScore(first.result.summary.overallScore));
    expect(h.delta).toBeNull();
    expect(h.previousHealth).toBeNull();
    expect(h.firstScan).toBe(true);
    expect(h.series).toEqual([h.health]);
    for (const t of h.tiles) {
      expect(t.previous).toBeNull();
      expect(t.change).toBeNull();
    }
  });

  it("has a tile for every metric id, in order", () => {
    const h = buildHealth([first], first.id)!;
    expect(h.tiles.map((t) => t.id)).toEqual([...METRIC_IDS]);
  });

  it("computes tile values from a risky scan", () => {
    const h = buildHealth([first], first.id)!;
    expect(tile(h, "titleTemplate").value).toBe(100);
    expect(tile(h, "titleTemplate").valueText).toBe("100%");
    expect(tile(h, "descriptionBoilerplate").value).toBeGreaterThan(50);
    expect(tile(h, "durationUniformity").value).toBe(100);
    // Two pairs (0-1 and 2-3), each seen from both sides.
    expect(tile(h, "duplicateTranscripts").value).toBe(2);
    expect(tile(h, "duplicateTranscripts").valueText).toBe("2 pairs");
    expect(tile(h, "duplicateTranscripts").videoIds.sort()).toEqual(risky.slice(0, 4).map((u) => u.videoId).sort());
    expect(tile(h, "narration").value).toBe(Math.round(riskyCaptions.map((c) => c.wordsPerMinute as number).sort((a, b) => a - b).slice(4, 6).reduce((a, b) => a + b) / 2));
    expect(tile(h, "uploadBursts").value).toBe(10);
    expect(tile(h, "reviewerSet").valueText).toMatch(/^(Low|Medium|High) \(\d+ risk\)$/);
    expect(tile(h, "reviewerSet").videoIds.length).toBeGreaterThan(0);
  });

  it("a stored reason without evidence doesn't break the duplicate-transcripts tile", () => {
    const stored = scan("9".repeat(24), SCAN_1, risky, riskyCaptions);
    for (const v of stored.result.videos) for (const r of v.reasons) delete (r as { evidence?: unknown }).evidence;
    const h = buildHealth([stored], stored.id)!;
    expect(tile(h, "duplicateTranscripts").value).toBeGreaterThan(0);
  });

  it("counts only bursts in the 30 days before the scan", () => {
    const old = risky.map((u, i) => ({ ...u, publishedAt: new Date(NOW - 90 * DAY - i * 60 * 60 * 1000).toISOString() }));
    const h = buildHealth([scan("d".repeat(24), SCAN_1, old)], "d".repeat(24))!;
    expect(tile(h, "uploadBursts").value).toBe(0);
    expect(tile(h, "uploadBursts").videoIds).toEqual([]);
  });

  it("deltas and trends across two scans (a fix shows as better)", () => {
    const h = buildHealth([first, second], second.id)!;
    expect(h.firstScan).toBe(false);
    expect(h.previousHealth).toBe(buildHealth([first], first.id)!.health);
    expect(h.delta).toBe(h.health - h.previousHealth!);
    expect(h.delta).toBeGreaterThan(0);
    expect(h.series).toHaveLength(2);
    expect(h.previousScannedAt).toBe(SCAN_1);

    const t = tile(h, "titleTemplate");
    expect(t.value).toBeLessThan(100);
    expect(t.previous).toBe(100);
    expect(t.change).toEqual({ direction: "better", moved: "down", text: "Down from 100%: better" });
    expect(t.trend).toEqual([100, t.value]);

    const n = tile(h, "narration");
    expect(n.change?.direction).toBe("better"); // more words per minute is safer
    expect(n.change?.moved).toBe("up"); // ...so the number went up while the change is an improvement
    expect(n.change?.text).toMatch(/^Up from \d+ words\/min: better$/);
    expect(tile(h, "duplicateTranscripts").change?.direction).toBe("better");
  });

  it("marks a worse change and no change", () => {
    const h = buildHealth([second, first], first.id)!;
    expect(h.delta).toBeLessThan(0);
    const before = tile(h, "titleTemplate").previous!;
    expect(before).toBeLessThan(100);
    expect(tile(h, "titleTemplate").change).toEqual({ direction: "worse", moved: "up", text: `Up from ${before}%: worse` });
    expect(tile(h, "narration").change?.direction).toBe("worse");
    const same = buildHealth([first, scan("e".repeat(24), SCAN_2, risky, riskyCaptions)], "e".repeat(24))!;
    expect(same.delta).toBe(0);
    expect(tile(same, "titleTemplate").change).toEqual({ direction: "same", moved: "same", text: "No change from 100%" });
  });

  it("compares the selected scan with the one before it, not the newest", () => {
    const third = scan("f".repeat(24), "2026-12-05T10:00:00.000Z", risky, riskyCaptions);
    const h = buildHealth([first, second, third], second.id)!;
    expect(h.previousScannedAt).toBe(SCAN_1);
    expect(h.series).toHaveLength(3);
  });

  describe("empty states", () => {
    const bare = scan("1".repeat(24), SCAN_1, varied);
    const h = buildHealth([bare], bare.id)!;

    it("metrics without captions say what unlocks them", () => {
      expect(tile(h, "duplicateTranscripts").value).toBeNull();
      expect(tile(h, "duplicateTranscripts").valueText).toBeNull();
      expect(tile(h, "duplicateTranscripts").emptyNote).toMatch(/captions or connect YouTube/);
      expect(tile(h, "narration").value).toBeNull();
      expect(tile(h, "narration").emptyNote).toMatch(/captions or connect YouTube/);
    });

    it("keeps a value for metrics that need no captions", () => {
      expect(tile(h, "titleTemplate").emptyNote).toBeNull();
      expect(tile(h, "uploadBursts").value).toBe(0);
    });

    it("says when a scan saved before narration was tracked has captions but no stored rate", () => {
      const legacy = scan("2".repeat(24), SCAN_1, varied, variedCaptions);
      delete legacy.result.summary.metrics;
      const lh = buildHealth([legacy], legacy.id)!;
      expect(tile(lh, "narration").value).toBeNull();
      expect(tile(lh, "narration").emptyNote).toMatch(/Scan again/);
    });

    it("too few uploads: share metrics say why", () => {
      const one = scan("3".repeat(24), SCAN_1, [upload(0)]);
      const oh = buildHealth([one], one.id)!;
      expect(tile(oh, "descriptionBoilerplate").value).toBeNull();
      expect(tile(oh, "descriptionBoilerplate").emptyNote).toMatch(/at least 2 uploads/);
      expect(tile(oh, "durationUniformity").emptyNote).toMatch(/at least 5 uploads/);
    });

    it("no earlier data: no change line even when the scan before had no value", () => {
      const h2 = buildHealth([bare, first], first.id)!;
      expect(tile(h2, "narration").previous).toBeNull();
      expect(tile(h2, "narration").change).toBeNull();
      expect(tile(h2, "narration").trend).toHaveLength(1);
    });
  });
});

describe("helpers", () => {
  it("deltaText", () => {
    expect(deltaText(12, "28 Nov 2026")).toBe("Up 12 since 28 Nov 2026");
    expect(deltaText(-3, "28 Nov 2026")).toBe("Down 3 since 28 Nov 2026");
    expect(deltaText(0, "28 Nov 2026")).toBe("No change since 28 Nov 2026");
  });

  it("isMetricId only accepts known ids", () => {
    expect(isMetricId("titleTemplate")).toBe(true);
    expect(isMetricId("nope")).toBe(false);
    expect(isMetricId(undefined)).toBe(false);
  });
});
