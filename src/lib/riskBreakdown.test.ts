import { describe, expect, it } from "vitest";
import { allocateBreakdown, avoidText, RISK_CONFIG, scoreChannel, type CaptionMetrics, type RiskResult, type SignalId } from "./risk";
import type { Upload } from "./youtube";

const DAY = 24 * 60 * 60 * 1000;
const BASE = Date.parse("2026-06-01T12:00:00Z");
const SIGNALS: SignalId[] = [
  "titleTemplate",
  "descriptionBoilerplate",
  "durationUniformity",
  "transcriptDuplicate",
  "lowNarration",
  "uploadBurst",
  "aiPersonaSensitive",
  "reusedMarkers",
  "shockTheme",
  "thumbnailTemplate",
];

function upload(i: number, over: Partial<Upload> = {}): Upload {
  return {
    videoId: `vid${String(i).padStart(8, "0")}`,
    title: `Title ${i}`,
    description: `Unique description ${i}`,
    publishedAt: new Date(BASE - i * 9 * DAY).toISOString(),
    durationSec: 300,
    viewCount: 1000,
    thumbnailUrl: "",
    isShort: false,
    ...over,
  };
}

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

function variedChannel(): Upload[] {
  const lengths = [412, 1033, 287, 1811, 655, 950, 321, 1420, 720, 505];
  return TOPICS.map((t, i) =>
    upload(i, {
      title: t,
      description: `In this one we look at ${t.toLowerCase()} and what went wrong along the way.\nThanks for watching, ${i}.`,
      durationSec: lengths[i],
      viewCount: 500 + i * 137,
    }),
  );
}

/** Six unrelated videos: nothing repeats, so no signal fires. */
function cleanChannel(): Upload[] {
  const titles = [
    "Fixing a leaking tap",
    "Sourdough starter troubleshooting",
    "Portugal bike trip diary",
    "Cello lessons at forty",
    "Soldering basics explained",
    "Restoring grandfather's radio",
  ];
  const lengths = [412, 1033, 287, 1811, 655, 950];
  return titles.map((t, i) =>
    upload(i, { title: t, description: `${t}: what happened and what I learned in episode ${i * 7}.`, durationSec: lengths[i] }),
  );
}

function templatedChannel(): Upload[] {
  const animals = ["Cats", "Dogs", "Owls", "Frogs", "Bats", "Foxes", "Seals", "Otters", "Moles", "Lynxes"];
  return animals.map((a, i) =>
    upload(i, {
      title: `Top ${i + 3} ${a} You Didn't Know`,
      description: "Subscribe for more!\nFollow us on everything\nAll clips belong to their owners\nBusiness: team@example.com",
      durationSec: 600 + (i % 2) * 10,
      publishedAt: new Date(BASE - i * 2 * 60 * 60 * 1000).toISOString(),
      viewCount: 10_000 + i,
    }),
  );
}

/** A mix that fires several signals at fractional strengths, so rounding matters. */
function mixedChannel(): Upload[] {
  return templatedChannel().map((u, i) =>
    i % 3 === 0
      ? { ...u, title: TOPICS[i], description: `${TOPICS[i]} in detail.\nSubscribe for more!`, durationSec: 200 + i * 97 }
      : u,
  );
}

function captionsFor(uploads: Upload[], over: (u: Upload, i: number) => Partial<CaptionMetrics>): CaptionMetrics[] {
  return uploads.map((u, i) => ({ videoId: u.videoId, wordsPerMinute: 140, transcriptNeighbour: 0.1, ...over(u, i) }));
}

const CASES: { name: string; run: () => ReturnType<typeof scoreChannel> }[] = [
  { name: "varied channel", run: () => scoreChannel({ uploads: variedChannel() }) },
  { name: "templated channel", run: () => scoreChannel({ uploads: templatedChannel() }) },
  { name: "mixed channel", run: () => scoreChannel({ uploads: mixedChannel() }) },
  {
    name: "mixed channel with fractional caption signals",
    run: () => {
      const uploads = mixedChannel();
      return scoreChannel({
        uploads,
        captions: captionsFor(uploads, (_, i) => ({ wordsPerMinute: 8 + i * 3, transcriptNeighbour: 0.5 + i * 0.037 })),
      });
    },
  },
  {
    name: "captions for only some videos",
    run: () => {
      const uploads = templatedChannel();
      return scoreChannel({ uploads, captions: captionsFor(uploads.slice(0, 4), () => ({ transcriptNeighbour: 0.83, wordsPerMinute: 22 })) });
    },
  },
  { name: "two videos", run: () => scoreChannel({ uploads: [upload(1), upload(2)] }) },
  { name: "one video", run: () => scoreChannel({ uploads: [upload(1)] }) },
];

describe("per-video score breakdown", () => {
  for (const c of CASES) {
    it(`lists every signal once and sums to the score: ${c.name}`, () => {
      const { videos } = c.run();
      for (const v of videos) {
        expect(v.breakdown.map((b) => b.signal)).toEqual(SIGNALS);
        const pointsSum = v.breakdown.reduce((a, b) => a + b.points, 0);
        expect(pointsSum).toBe(v.score);
        const maxSum = v.breakdown.reduce((a, b) => a + b.maxPoints, 0);
        expect(maxSum).toBe(100);
        for (const b of v.breakdown) {
          expect(Number.isInteger(b.points)).toBe(true);
          expect(b.points).toBeGreaterThanOrEqual(0);
          expect(b.points).toBeLessThanOrEqual(b.maxPoints);
          if (b.status === "no-data") {
            expect(b.maxPoints).toBe(0);
            expect(b.points).toBe(0);
          }
          if (b.status === "clear") expect(b.points).toBe(0);
        }
        // Fired in the breakdown exactly when there is a reason for it.
        const fired = v.breakdown.filter((b) => b.status === "fired").map((b) => b.signal).sort();
        expect(fired).toEqual(v.reasons.map((r) => r.signal).sort());
      }
    });
  }

  it("says how to unlock a signal that had no data", () => {
    const { videos } = scoreChannel({ uploads: variedChannel() });
    const v = videos[0];
    const transcript = v.breakdown.find((b) => b.signal === "transcriptDuplicate")!;
    const narration = v.breakdown.find((b) => b.signal === "lowNarration")!;
    expect(transcript.status).toBe("no-data");
    expect(transcript.unlockedBy).toMatch(/Add caption files/);
    expect(narration.status).toBe("no-data");
    expect(narration.unlockedBy).toMatch(/Add a caption file/);
    // Signals that had data have no hint.
    expect(v.breakdown.find((b) => b.signal === "titleTemplate")!.unlockedBy).toBeUndefined();
  });

  it("explains why narration wasn't checked on a short video even with captions", () => {
    const uploads = variedChannel().map((u) => ({ ...u, durationSec: 120 }));
    const { videos } = scoreChannel({ uploads, captions: captionsFor(uploads, () => ({})) });
    const narration = videos[0].breakdown.find((b) => b.signal === "lowNarration")!;
    expect(narration.status).toBe("no-data");
    expect(narration.unlockedBy).toMatch(/longer than 3 minutes/);
  });

  it("explains why a tiny channel can't be compared", () => {
    const { videos } = scoreChannel({ uploads: [upload(1)] });
    const b = videos[0].breakdown;
    expect(b.find((x) => x.signal === "descriptionBoilerplate")!.unlockedBy).toMatch(/at least 2 videos/);
    expect(b.find((x) => x.signal === "durationUniformity")!.unlockedBy).toMatch(/at least 5 videos/);
  });
});

describe("per-video plan", () => {
  it("names the biggest contributors first and estimates the score after fixing them", () => {
    const { videos } = scoreChannel({ uploads: mixedChannel() });
    const worst = videos[0];
    expect(worst.plan.fixFirst.length).toBeGreaterThan(0);
    expect(worst.plan.fixFirst.length).toBeLessThanOrEqual(3);
    expect(worst.plan.scoreAfter).toBeLessThan(worst.score);
    // Ordered by points, biggest first.
    const pts = worst.plan.fixFirst.map((id) => worst.breakdown.find((b) => b.signal === id)!.points);
    expect(pts).toEqual([...pts].sort((a, b) => b - a));
    // The estimate is the score minus what those signals added (within rounding).
    const removed = pts.reduce((a, b) => a + b, 0);
    expect(Math.abs(worst.plan.scoreAfter - (worst.score - removed))).toBeLessThanOrEqual(2);
    expect(worst.plan.levelAfter).toBe(
      worst.plan.scoreAfter >= RISK_CONFIG.levels.high ? "high" : worst.plan.scoreAfter >= RISK_CONFIG.levels.medium ? "medium" : "low",
    );
  });

  it("leaves a clean video alone", () => {
    const { videos } = scoreChannel({ uploads: cleanChannel() });
    expect(videos.every((v) => v.reasons.length === 0)).toBe(true);
    for (const v of videos) {
      expect(v.plan.fixFirst).toEqual([]);
      expect(v.plan.scoreAfter).toBe(v.score);
      expect(v.plan.levelAfter).toBe(v.level);
    }
  });
});

describe("channel summary: levels, plan and avoid list", () => {
  it("reads the level ranges from the config", () => {
    const { summary } = scoreChannel({ uploads: variedChannel() });
    expect(summary.levels).toEqual([
      { level: "low", from: 0, to: RISK_CONFIG.levels.medium - 1 },
      { level: "medium", from: RISK_CONFIG.levels.medium, to: RISK_CONFIG.levels.high - 1 },
      { level: "high", from: RISK_CONFIG.levels.high, to: 100 },
    ]);
    expect(summary.scoreExplanation).toMatch(/average of the/);
  });

  it("reports every signal across the channel", () => {
    const { summary, videos } = scoreChannel({ uploads: templatedChannel() });
    expect(summary.signalBreakdown.map((s) => s.signal)).toEqual(SIGNALS);
    const title = summary.signalBreakdown.find((s) => s.signal === "titleTemplate")!;
    expect(title.weight).toBe(RISK_CONFIG.weights.titleTemplate);
    expect(title.videosFired).toBe(videos.filter((v) => v.reasons.some((r) => r.signal === "titleTemplate")).length);
    expect(title.videosChecked).toBe(videos.length);
    expect(title.averageStrength).toBeGreaterThan(0);
    const transcripts = summary.signalBreakdown.find((s) => s.signal === "transcriptDuplicate")!;
    expect(transcripts.videosChecked).toBe(0);
  });

  it("orders plan steps by how much they lower the score, with a falling running estimate", () => {
    const { summary, videos } = scoreChannel({ uploads: mixedChannel() });
    const { plan } = summary;
    expect(plan.length).toBeGreaterThan(1);
    expect(plan.length).toBeLessThanOrEqual(5);

    const basis = videos.filter((v) => v.inReviewerSet);
    const gain = (id: SignalId) =>
      basis.reduce((a, v) => a + (v.breakdown.find((b) => b.signal === id)?.points ?? 0), 0) / basis.length;
    const gains = plan.map((s) => gain(s.signal));
    // Integer points are rounded, so allow a point of slack between neighbours.
    for (let i = 1; i < gains.length; i++) expect(gains[i]).toBeLessThanOrEqual(gains[i - 1] + 1);

    const scores = plan.map((s) => s.scoreAfter);
    for (let i = 1; i < scores.length; i++) expect(scores[i]).toBeLessThanOrEqual(scores[i - 1]);
    // The first step removes about the average points that signal added to the reviewer set.
    expect(Math.abs(scores[0] - (summary.overallScore - gains[0]))).toBeLessThanOrEqual(2);
    expect(scores[0]).toBeLessThan(summary.overallScore);
  });

  it("points each step at real videos where the signal fired", () => {
    const { summary, videos } = scoreChannel({ uploads: templatedChannel() });
    for (const step of summary.plan) {
      expect(step.startWith.length).toBeGreaterThan(0);
      expect(step.startWith.length).toBeLessThanOrEqual(3);
      for (const id of step.startWith) {
        const v = videos.find((x) => x.videoId === id)!;
        expect(v.reasons.map((r) => r.signal)).toContain(step.signal);
      }
      expect(step.videosAffected).toBe(videos.filter((v) => v.reasons.some((r) => r.signal === step.signal)).length);
      expect(step.action.length).toBeGreaterThan(10);
    }
  });

  it("has no plan and no avoid list for a clean channel", () => {
    const { summary } = scoreChannel({ uploads: cleanChannel() });
    expect(summary.plan).toEqual([]);
    expect(summary.avoid).toEqual([]);
  });

  it("lists a guardrail for each signal that fired, with numbers from the config", () => {
    const { summary } = scoreChannel({ uploads: templatedChannel() });
    const ids = summary.avoid.map((a) => a.signal);
    expect(ids).toEqual(expect.arrayContaining(["titleTemplate", "descriptionBoilerplate", "uploadBurst"]));
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of summary.avoid) expect(a.text).toBe(avoidText(a.signal));
  });

  it("builds the guardrail text from RISK_CONFIG", () => {
    const c = RISK_CONFIG;
    expect(avoidText("titleTemplate")).toContain(`more than ${c.titleTemplateMinGroup - 1} titles`);
    expect(avoidText("descriptionBoilerplate")).toContain(`${Math.round(c.boilerplate.from * 100)}%`);
    expect(avoidText("durationUniformity")).toContain(`±${Math.round(c.duration.tolerance * 100)}%`);
    expect(avoidText("transcriptDuplicate")).toContain(`${Math.round(c.transcriptNeighbourMin * 100)}%`);
    expect(avoidText("lowNarration")).toContain(`${c.lowNarration.maxWordsPerMinute} spoken words`);
    expect(avoidText("lowNarration")).toContain(`${c.lowNarration.minDurationSec / 60} minutes`);
    expect(avoidText("uploadBurst")).toContain(`more than ${c.burst.minUploads - 1} videos in 24 hours`);
  });

  it("is deterministic whatever order the uploads arrive in", () => {
    const uploads = mixedChannel();
    const a = scoreChannel({ uploads });
    const b = scoreChannel({ uploads: [...uploads].reverse() });
    expect(b.summary).toEqual(a.summary);
    expect(b.videos.map((v) => v.breakdown)).toEqual(a.videos.map((v) => v.breakdown));
  });

  it("handles an empty channel", () => {
    const { summary } = scoreChannel({ uploads: [] });
    expect(summary.plan).toEqual([]);
    expect(summary.avoid).toEqual([]);
    expect(summary.signalBreakdown).toHaveLength(10);
    expect(summary.scoreExplanation).toMatch(/all 0 videos/);
  });
});

// ---------------------------------------------------------------------------
// Regression: only fired signals get points, and the points add up to the score
// ---------------------------------------------------------------------------

const DISTINCT_TITLES = [
  "Fixing a leaking tap",
  "Sourdough starter troubleshooting",
  "Portugal bike trip diary",
  "Cello lessons at forty",
  "Soldering basics explained",
  "Restoring grandfather's radio",
  "Tomatoes on a balcony",
  "How the tides work",
  "Bookshelf from old pallets",
  "Reading maps of Lisbon",
  "Why my kettle keeps tripping",
  "Chess openings for beginners",
];

function checkBreakdownInvariants(result: RiskResult, label: string) {
  for (const v of result.videos) {
    const fired = v.breakdown.filter((b) => b.status === "fired");
    expect(
      fired.reduce((a, b) => a + b.points, 0),
      `${label}: fired points sum to the score`,
    ).toBe(v.score);
    for (const b of v.breakdown) {
      if (b.status !== "fired") expect(b.points, `${label}: ${b.signal} is ${b.status}`).toBe(0);
      expect(b.points, `${label}: ${b.signal} points <= max`).toBeLessThanOrEqual(b.maxPoints);
    }
    expect(
      v.breakdown.reduce((a, b) => a + b.maxPoints, 0),
      `${label}: maxima sum to 100`,
    ).toBe(100);
  }
}

describe("breakdown regression: clear signals never get points", () => {
  it("handles two full-strength signals whose maxima both round down (reviewer's repro)", () => {
    // 10 unrelated titles, unique descriptions, all 170 s long, one hour apart, captions for every video.
    const uploads = DISTINCT_TITLES.slice(0, 10).map((t, i) =>
      upload(i, {
        title: t,
        description: `Notes for ${t}, number ${i * 13}.`,
        durationSec: 170,
        publishedAt: new Date(BASE - i * 60 * 60 * 1000).toISOString(),
      }),
    );
    const captions: CaptionMetrics[] = uploads.map((u) => ({ videoId: u.videoId, wordsPerMinute: 150, transcriptNeighbour: 0.1 }));
    const result = scoreChannel({ uploads, captions });
    checkBreakdownInvariants(result, "repro");

    const v = result.videos.find((x) => x.videoId === uploads[0].videoId)!;
    const by = Object.fromEntries(v.breakdown.map((b) => [b.signal, b]));
    expect(by.durationUniformity.status).toBe("fired");
    expect(by.uploadBurst.status).toBe("fired");
    expect(by.titleTemplate.status).toBe("clear");
    expect(by.titleTemplate.points).toBe(0);
    expect(by.lowNarration.status).toBe("no-data");
    expect(by.durationUniformity.points + by.uploadBurst.points).toBe(v.score);
  });

  it("keeps the maxima at 100 while points never exceed them (rounding case with three small maxima)", () => {
    // Maxima 0.5, 0.5 and 99; the first two fire fully and the third half way: 0.5 + 0.5 + 49.5 -> 51.
    const { points, maxima } = allocateBreakdown([0.5, 0.5, 99], [0.5, 0.5, 49.5], 51);
    expect(points.reduce((a, b) => a + b, 0)).toBe(51);
    expect(maxima.reduce((a, b) => a + b, 0)).toBe(100);
    points.forEach((p, k) => expect(p).toBeLessThanOrEqual(maxima[k]));
  });

  it("gives no points to a signal that did not fire, even when others round up", () => {
    // Fired: 16 and 11 exactly (cap 16 and 11); clear: 28.3 maximum with exact 0. The score is 28 after rounding.
    const { points } = allocateBreakdown([16.4, 11.4, 28.2, 44], [16.4, 11.4, 0, 0], 28);
    expect(points[2]).toBe(0);
    expect(points[3]).toBe(0);
    expect(points[0] + points[1]).toBe(28);
  });

  it("holds for 400 seeded random channels, with and without captions", () => {
    let seed = 20261203;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
    let fired = 0;
    for (let c = 0; c < 400; c++) {
      const n = 1 + Math.floor(rand() * 14);
      const templated = rand() < 0.4;
      const sameDescription = rand() < 0.4;
      const fixedLength = rand() < 0.4;
      const bursty = rand() < 0.4;
      const uploads = Array.from({ length: n }, (_, i) =>
        upload(i, {
          title: templated ? `Top ${i + 3} ${DISTINCT_TITLES[i % 12].split(" ")[0]} You Didn't Know` : DISTINCT_TITLES[i % 12] + (i >= 12 ? ` ${i}` : ""),
          description: sameDescription ? "Subscribe for more!\nFollow us\nBusiness: team@example.com" : `Own words about video ${i * 7}.`,
          durationSec: fixedLength ? pick([170, 600, 605]) : Math.floor(60 + rand() * 1500),
          publishedAt: new Date(BASE - (bursty ? i * Math.floor(1 + rand() * 3) * 60 * 60 * 1000 : i * 9 * DAY)).toISOString(),
          viewCount: Math.floor(rand() * 5000),
        }),
      );
      const withCaptions = rand() < 0.6;
      const captions: CaptionMetrics[] | undefined = withCaptions
        ? uploads
            .filter(() => rand() < 0.8)
            .map((u) => ({
              videoId: u.videoId,
              wordsPerMinute: rand() < 0.1 ? null : Math.floor(rand() * 160),
              transcriptNeighbour: rand() < 0.1 ? null : rand(),
            }))
        : undefined;
      const result = scoreChannel({ uploads, captions });
      checkBreakdownInvariants(result, `channel ${c}`);
      fired += result.videos.filter((v) => v.reasons.length > 0).length;
    }
    // The generator really does exercise firing signals.
    expect(fired).toBeGreaterThan(300);
  });
});

// ---------------------------------------------------------------------------
// The plan against a real re-score
// ---------------------------------------------------------------------------

/** Returns the same channel with one signal made clear (everything else untouched). */
function withSignalCleared(uploads: Upload[], signal: SignalId): Upload[] {
  return uploads.map((u, i) => {
    switch (signal) {
      case "titleTemplate":
        return { ...u, title: DISTINCT_TITLES[i % 12] };
      case "descriptionBoilerplate":
        return { ...u, description: `Written just for ${DISTINCT_TITLES[i % 12]}: part ${i * 11}.` };
      case "durationUniformity":
        return { ...u, durationSec: 150 + i * 311 };
      case "uploadBurst":
        return { ...u, publishedAt: new Date(BASE - i * 9 * DAY).toISOString() };
      default:
        return u;
    }
  });
}

const scoreById = (r: RiskResult) => new Map(r.videos.map((v) => [v.videoId, v.score]));

describe("plan estimates match a real re-score", () => {
  it("per video: fixing the only fired signal gives the score of a re-run without it", () => {
    // Six videos go up within 24 hours; everything else about them is distinct, so only uploadBurst fires.
    const uploads = DISTINCT_TITLES.slice(0, 10).map((t, i) =>
      upload(i, {
        title: t,
        description: `Notes for ${t}, number ${i * 13}.`,
        durationSec: 150 + i * 311,
        publishedAt: new Date(i < 6 ? BASE - i * 3 * 60 * 60 * 1000 : BASE - (i + 3) * 9 * DAY).toISOString(),
      }),
    );
    const before = scoreChannel({ uploads });
    const after = scoreChannel({ uploads: withSignalCleared(uploads, "uploadBurst") });
    const newScore = scoreById(after);

    const targets = before.videos.filter((v) => v.plan.fixFirst.length === 1 && v.plan.fixFirst[0] === "uploadBurst");
    expect(targets.length).toBeGreaterThanOrEqual(5);
    for (const v of targets) {
      expect(v.score).toBeGreaterThan(0);
      expect(Math.abs(v.plan.scoreAfter - newScore.get(v.videoId)!)).toBeLessThanOrEqual(1);
    }

    // Channel plan: the first step's estimate matches the new average over the same (original reviewer-set) videos.
    const step = before.summary.plan[0];
    expect(step.signal).toBe("uploadBurst");
    const reviewerIds = before.videos.filter((v) => v.inReviewerSet).map((v) => v.videoId);
    const newAverage = reviewerIds.reduce((a, id) => a + newScore.get(id)!, 0) / reviewerIds.length;
    expect(Math.abs(step.scoreAfter - newAverage)).toBeLessThanOrEqual(1);
  });

  for (const signal of ["titleTemplate", "descriptionBoilerplate", "durationUniformity", "uploadBurst"] as const) {
    it(`channel plan on a templated channel: the first step (${signal}) lines up with re-scoring with it cleared`, () => {
      const uploads = templatedChannel();
      const before = scoreChannel({ uploads });
      const reviewerIds = before.videos.filter((v) => v.inReviewerSet).map((v) => v.videoId);
      const firstSignal = before.summary.plan[0].signal;

      // Re-score with whichever signal the plan puts first; also check the signal under test per video.
      const afterFirst = scoreById(scoreChannel({ uploads: withSignalCleared(uploads, firstSignal) }));
      const avg = reviewerIds.reduce((a, id) => a + afterFirst.get(id)!, 0) / reviewerIds.length;
      expect(Math.abs(before.summary.plan[0].scoreAfter - avg)).toBeLessThanOrEqual(1);

      // Each signal's breakdown points are what a re-score without it removes (within rounding).
      const after = scoreById(scoreChannel({ uploads: withSignalCleared(uploads, signal) }));
      for (const v of before.videos) {
        const pts = v.breakdown.find((b) => b.signal === signal)!.points;
        expect(Math.abs(after.get(v.videoId)! - (v.score - pts))).toBeLessThanOrEqual(1);
      }
    });
  }
});

describe("summary.metrics", () => {
  it("stores the median spoken words per minute of the captioned videos", () => {
    const uploads = variedChannel();
    const { summary } = scoreChannel({ uploads, captions: captionsFor(uploads, (_, i) => ({ wordsPerMinute: 100 + i * 10 })) });
    expect(summary.metrics).toEqual({ medianWordsPerMinute: 145 });
  });

  it("is null without captions", () => {
    expect(scoreChannel({ uploads: variedChannel() }).summary.metrics).toEqual({ medianWordsPerMinute: null });
  });
});
