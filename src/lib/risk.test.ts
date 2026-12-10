import { describe, expect, it } from "vitest";
import { RISK_CONFIG, scoreChannel, type CaptionMetrics, type StudioMetrics } from "./risk";
import type { Upload } from "./youtube";

const DAY = 24 * 60 * 60 * 1000;
const BASE = Date.parse("2026-06-01T12:00:00Z");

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

/** A channel with different topics, lengths, dates and descriptions. */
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

/** A templated compilation channel: one title skeleton, one description, same length, uploaded in bulk. */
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

describe("scoreChannel", () => {
  it("scores a varied channel low", () => {
    const { videos, summary } = scoreChannel({ uploads: variedChannel() });
    expect(summary.overallLevel).toBe("low");
    expect(videos.every((v) => v.level === "low")).toBe(true);
    expect(videos.every((v) => v.score >= 0 && v.score <= 100)).toBe(true);
  });

  it("scores a templated compilation channel high with fix suggestions", () => {
    const { videos, summary } = scoreChannel({ uploads: templatedChannel() });
    expect(summary.overallLevel).toBe("high");
    expect(summary.findings.length).toBeGreaterThan(0);
    expect(summary.findings.length).toBeLessThanOrEqual(5);
    const worst = videos[0];
    expect(worst.level).toBe("high");
    const signals = worst.reasons.map((r) => r.signal);
    expect(signals).toContain("titleTemplate");
    expect(signals).toContain("descriptionBoilerplate");
    expect(signals).toContain("uploadBurst");
    for (const r of worst.reasons) {
      expect(r.message.length).toBeGreaterThan(10);
      expect(r.fix.length).toBeGreaterThan(10);
    }
    // The fix is written for this video: it names what sets the title apart from the others.
    const titleFix = worst.reasons.find((r) => r.signal === "titleTemplate")!.fix;
    expect(titleFix).toMatch(/sets this title apart/);
    expect(titleFix).toMatch(/Lead with what is specific to this video/);
  });

  it("uses captions when given: duplicate transcripts and low narration raise the score", () => {
    const uploads = variedChannel();
    const target = uploads[0].videoId;
    const without = scoreChannel({ uploads }).videos.find((v) => v.videoId === target)!;
    const captions: CaptionMetrics[] = uploads.map((u) => ({
      videoId: u.videoId,
      wordsPerMinute: u.videoId === target ? 12 : 140,
      transcriptNeighbour: u.videoId === target ? 0.9 : 0.1,
    }));
    const result = scoreChannel({ uploads, captions });
    const withCaps = result.videos.find((v) => v.videoId === target)!;
    expect(withCaps.score).toBeGreaterThan(without.score);
    expect(withCaps.reasons.map((r) => r.signal)).toEqual(
      expect.arrayContaining(["transcriptDuplicate", "lowNarration"]),
    );
    expect(result.summary.inputsUsed).toContain("captions");
  });

  it("renormalises when captions are missing instead of treating them as zero", () => {
    // Every available signal but two fires at full strength. The title-wording signals (reused content, shock themes)
    // can always be checked and are clear here (25 of the 90 available points), so the score is about 72, not the 65
    // that treating the missing signals as zero would give.
    const { videos, summary } = scoreChannel({ uploads: templatedChannel() });
    expect(videos[0].score).toBeGreaterThanOrEqual(70);
    expect(summary.inputsUsed).toEqual(["uploads"]);
    expect(summary.inputsNote).toMatch(/caption files/);
    expect(summary.inputsNote).toMatch(/Studio export/);
  });

  it("says the watch time came from YouTube Analytics when it did, and still counts it as watch-time input", () => {
    const uploads = templatedChannel();
    const studio = uploads.slice(0, 3).map((u, i) => ({ videoId: u.videoId, watchShare: 50 - i * 10 }));
    const fromApi = scoreChannel({ uploads, studio, studioSource: "analytics" }).summary;
    expect(fromApi.inputsUsed).toEqual(["uploads", "analytics"]);
    expect(fromApi.inputsNote).toMatch(/watch time from YouTube Analytics \(last 365 days\)/);
    expect(fromApi.inputsNote).not.toMatch(/Studio export\./);
    const fromCsv = scoreChannel({ uploads, studio }).summary;
    expect(fromCsv.inputsUsed).toEqual(["uploads", "studio"]);
    expect(fromCsv.inputsNote).toMatch(/your Studio export/);
    // The source only changes the wording: the same numbers give the same scores.
    expect(scoreChannel({ uploads, studio, studioSource: "analytics" }).videos.map((v) => v.score)).toEqual(
      scoreChannel({ uploads, studio }).videos.map((v) => v.score),
    );
  });

  it("ignores low narration on short videos and low neighbour similarity", () => {
    const uploads = variedChannel().map((u) => ({ ...u, durationSec: 120 + Number(u.videoId.slice(-1)) * 30 }));
    const captions: CaptionMetrics[] = uploads.map((u) => ({ videoId: u.videoId, wordsPerMinute: 5, transcriptNeighbour: 0.4 }));
    const { videos } = scoreChannel({ uploads, captions });
    for (const v of videos) {
      expect(v.reasons.map((r) => r.signal)).not.toContain("transcriptDuplicate");
      if (uploads.find((u) => u.videoId === v.videoId)!.durationSec <= 180) {
        expect(v.reasons.map((r) => r.signal)).not.toContain("lowNarration");
      }
    }
  });

  it("picks the reviewer set: most viewed, newest and (with Studio data) top watch time", () => {
    const uploads = Array.from({ length: 20 }, (_, i) =>
      upload(i, { title: TOPICS[i % 10] + ` ${i}`, viewCount: i === 19 ? 99_999 : 100 + i }),
    );
    const base = scoreChannel({ uploads });
    const set = base.videos.filter((v) => v.inReviewerSet);
    // 5 most viewed ∪ 5 newest (index 0..4 are newest) = 10 distinct videos here.
    expect(set).toHaveLength(10);
    const top = base.videos.find((v) => v.videoId === uploads[19].videoId)!;
    expect(top.reviewerReasons).toEqual(["most viewed"]);
    const newest = base.videos.find((v) => v.videoId === uploads[0].videoId)!;
    expect(newest.reviewerReasons).toContain("newest");

    const studio: StudioMetrics[] = uploads.map((u, i) => ({ videoId: u.videoId, watchShare: i === 10 ? 40 : 1 }));
    const withStudio = scoreChannel({ uploads, studio });
    const watched = withStudio.videos.find((v) => v.videoId === uploads[10].videoId)!;
    expect(watched.inReviewerSet).toBe(true);
    expect(watched.reviewerReasons).toContain("top watch time");
    expect(base.videos.find((v) => v.videoId === uploads[10].videoId)!.inReviewerSet).toBe(false);
    expect(withStudio.summary.inputsUsed).toContain("studio");
  });

  it("gives a video several reviewer reasons when several rules pick it", () => {
    const uploads = Array.from({ length: 8 }, (_, i) => upload(i, { viewCount: i === 0 ? 5000 : 10 }));
    const v = scoreChannel({ uploads }).videos.find((x) => x.videoId === uploads[0].videoId)!;
    expect(v.reviewerReasons).toEqual(["most viewed", "newest"]);
  });

  it("returns a stable order whatever order the uploads arrive in", () => {
    const uploads = templatedChannel();
    const a = scoreChannel({ uploads });
    const b = scoreChannel({ uploads: [...uploads].reverse() });
    expect(b.videos.map((v) => v.videoId)).toEqual(a.videos.map((v) => v.videoId));
    expect(b.videos.map((v) => v.score)).toEqual(a.videos.map((v) => v.score));
    const scores = a.videos.map((v) => v.score);
    expect(scores).toEqual([...scores].sort((x, y) => y - x));
  });

  it("handles empty and tiny channels", () => {
    const empty = scoreChannel({ uploads: [] });
    expect(empty.videos).toEqual([]);
    expect(empty.summary.overallLevel).toBe("low");
    const one = scoreChannel({ uploads: [upload(1)] });
    expect(one.videos).toHaveLength(1);
    expect(one.videos[0].inReviewerSet).toBe(true);
    expect(one.videos[0].level).toBe("low");
  });

  it("exposes every weight in one config object", () => {
    expect(Object.keys(RISK_CONFIG.weights).sort()).toEqual(
      ["aiPersonaSensitive", "descriptionBoilerplate", "durationUniformity", "lowNarration", "reusedMarkers", "shockTheme", "thumbnailTemplate", "titleTemplate", "transcriptDuplicate", "uploadBurst"],
    );
  });
});
