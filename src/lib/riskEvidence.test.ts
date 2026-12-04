import { describe, expect, it } from "vitest";
import { burst, repeatedDescriptions, sameLength, templatedTitles, upload } from "@/test/channels";
import { scoreChannel, type CaptionMetrics, type Reason } from "./risk";
import type { Evidence } from "./evidence";

function reasonOf<S extends Evidence["signal"]>(
  result: ReturnType<typeof scoreChannel>,
  videoId: string,
  signal: S,
): { reason: Reason; evidence: Extract<Evidence, { signal: S }> } {
  const reason = result.videos.find((v) => v.videoId === videoId)!.reasons.find((r) => r.signal === signal)!;
  expect(reason).toBeDefined();
  return { reason, evidence: reason.evidence as Extract<Evidence, { signal: S }> };
}

describe("title template evidence", () => {
  const uploads = templatedTitles();
  const result = scoreChannel({ uploads });
  const { reason, evidence } = reasonOf(result, uploads[0].videoId, "titleTemplate");

  it("carries the shared pattern, counts, the other titles with it and what sets this one apart", () => {
    expect(evidence.pattern).toBe("top # * you didnt know");
    expect(evidence.count).toBe(3);
    expect(evidence.total).toBe(6);
    expect(evidence.examples.map((e) => e.title)).toEqual(["Top 4 Dogs You Didn't Know", "Top 5 Owls You Didn't Know"]);
    expect(evidence.examples.map((e) => e.videoId)).toEqual([uploads[1].videoId, uploads[2].videoId]);
    expect(evidence.distinct).toEqual(["cats"]);
  });

  it("quotes the user's own titles in the message and names the unique word in the fix", () => {
    expect(reason.message).toContain("3 of your 6 videos are titled with the same pattern");
    expect(reason.message).toContain("“top [number] […] you didnt know”");
    expect(reason.message).toContain("“Top 4 Dogs You Didn't Know”");
    expect(reason.message).toContain("“Top 5 Owls You Didn't Know”");
    expect(reason.fix).toContain("“cats”");
    expect(reason.fix).toContain("sets this title apart from the 2 others");
  });

  it("words a channel-wide pattern differently from a small group, and says 'and N more'", () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      upload(i, { title: `Top ${i + 3} ${["Cats", "Dogs", "Owls", "Frogs", "Bats", "Foxes", "Seals", "Otters", "Moles", "Lynxes"][i]} You Didn't Know` }),
    );
    const r = reasonOf(scoreChannel({ uploads: many }), many[0].videoId, "titleTemplate").reason;
    expect(r.message).toContain("Most of your channel (10 of 10 videos)");
    expect(r.message).toMatch(/and 6 more\./);
    expect(reason.message).toContain("3 of your 6 videos are titled with the same pattern");
  });

  it("lists every example in the evidence lines", async () => {
    const { evidenceLines } = await import("./evidence");
    const lines = evidenceLines(evidence);
    expect(lines).toContain("Same pattern: “Top 4 Dogs You Didn't Know”");
    expect(lines[0]).toContain("3 of 6 videos");
  });
});

describe("description boilerplate evidence", () => {
  const uploads = repeatedDescriptions();
  const result = scoreChannel({ uploads });
  const { reason, evidence } = reasonOf(result, uploads[1].videoId, "descriptionBoilerplate");

  it("names the repeated lines, how many other videos repeat them and how many words are original", () => {
    expect(evidence.repeatedCount).toBe(3);
    expect(evidence.repeated).toHaveLength(3);
    expect(evidence.repeated.map((r) => r.line)).toEqual([
      "Sponsored by ExampleCo: use code TUBE for 10% off",
      "Follow me on Instagram",
      "Business: team@example.com",
    ]);
    expect(evidence.repeated.every((r) => r.videos === 7)).toBe(true);
    expect(evidence.ownWords).toBe(7); // "What I learned in episode 1 today."
  });

  it("quotes a repeated line and says the description has little original text", () => {
    expect(reason.message).toContain("3 lines repeat across the channel");
    expect(reason.message).toContain("“Sponsored by ExampleCo: use code TUBE for 10% off”");
    expect(reason.message).toContain("also in 7 other videos");
    expect(reason.message).toContain("only 7 words in it are written for this video");
    expect(reason.message).not.toMatch(/About \d+%/);
    expect(reason.fix).toContain("Open the description with 2–3 sentences written for this video");
    expect(reason.fix).toContain("and the other 2 repeated lines");
  });

  it("says 'none of it is written for this video' when the description is all repeated", () => {
    const r = reasonOf(result, uploads[0].videoId, "descriptionBoilerplate");
    expect(r.evidence.ownWords).toBe(0);
    expect(r.reason.message).toContain("none of it is written for this video");
    expect(r.reason.fix).toContain("no original text today");
  });

  it("words a single repeated block differently", () => {
    const block = "Join the newsletter at example.com/news";
    const ups = Array.from({ length: 6 }, (_, i) =>
      upload(i, { title: `Episode about ${["alpha", "beta", "gamma", "delta", "kappa", "sigma"][i]}`, description: `Words that are only mine ${i}.\n${block}` }),
    );
    const r = reasonOf(scoreChannel({ uploads: ups }), ups[0].videoId, "descriptionBoilerplate");
    expect(r.evidence.repeatedCount).toBe(1);
    expect(r.reason.message).toContain("One block repeats across the channel");
  });
});

describe("duration, narration, transcript and burst evidence", () => {
  it("shows this video's length against the median, shortest and longest", () => {
    const uploads = sameLength();
    const { reason, evidence } = reasonOf(scoreChannel({ uploads }), uploads[0].videoId, "durationUniformity");
    expect(evidence.durationSec).toBe(600);
    expect(evidence.medianSec).toBe(605);
    expect(evidence.minSec).toBe(600);
    expect(evidence.maxSec).toBe(610);
    expect(evidence.tolerancePct).toBe(10);
    expect(reason.message).toContain("runs 10:00");
    expect(reason.message).toContain("median of 10:05");
    expect(reason.message).toContain("only range from 10:00 to 10:10");
    expect(reason.fix).toContain("near 10:05");
  });

  it("names the most similar video and words the similarity by how close it is", () => {
    const uploads = templatedTitles();
    const mk = (similarity: number): CaptionMetrics[] =>
      uploads.map((u, i) => ({
        videoId: u.videoId,
        wordsPerMinute: 150,
        transcriptNeighbour: i === 0 ? similarity : 0.1,
        transcriptNeighbourId: i === 0 ? uploads[3].videoId : uploads[0].videoId,
      }));
    const near = reasonOf(scoreChannel({ uploads, captions: mk(0.95) }), uploads[0].videoId, "transcriptDuplicate");
    expect(near.evidence.neighbour).toEqual({ videoId: uploads[3].videoId, title: "How tides actually work" });
    expect(near.reason.message).toBe("Its transcript is almost word for word the same as “How tides actually work” (95% similar).");
    expect(near.reason.fix).toContain("merge it with “How tides actually work”");

    const mid = reasonOf(scoreChannel({ uploads, captions: mk(0.75) }), uploads[0].videoId, "transcriptDuplicate");
    expect(mid.reason.message).toContain("overlaps heavily with");
    const low = reasonOf(scoreChannel({ uploads, captions: mk(0.55) }), uploads[0].videoId, "transcriptDuplicate");
    expect(low.reason.message).toContain("shares a lot of wording with");
  });

  it("copes with an unknown neighbour", () => {
    const uploads = templatedTitles();
    const captions: CaptionMetrics[] = uploads.map((u, i) => ({ videoId: u.videoId, wordsPerMinute: 150, transcriptNeighbour: i === 0 ? 0.8 : 0.1 }));
    const r = reasonOf(scoreChannel({ uploads, captions }), uploads[0].videoId, "transcriptDuplicate");
    expect(r.evidence.neighbour).toBeNull();
    expect(r.reason.message).toContain("another video's");
  });

  it("compares narration with the channel's other captioned videos", () => {
    const uploads = [0, 1, 2, 3].map((i) => upload(i, { title: `Different topic ${["a", "b", "c", "d"][i]} here`, durationSec: 900 }));
    const captions: CaptionMetrics[] = uploads.map((u, i) => ({
      videoId: u.videoId,
      wordsPerMinute: i === 0 ? 12 : 130 + i * 10,
      transcriptNeighbour: 0.1,
    }));
    const { reason, evidence } = reasonOf(scoreChannel({ uploads, captions }), uploads[0].videoId, "lowNarration");
    expect(evidence.channelMedianWpm).toBe(150);
    expect(reason.message).toBe("Only about 12 spoken words per minute across 15 minutes; the median for your other captioned videos is about 150.");
    expect(reason.fix).toContain("at least 40 words per minute");
  });

  it("names the other uploads in the same 24 hours", () => {
    const uploads = burst();
    const { reason, evidence } = reasonOf(scoreChannel({ uploads }), uploads[2].videoId, "uploadBurst");
    expect(evidence.count).toBe(6);
    // Oldest first, never this video, capped at 4 (a fifth other video is in the window).
    expect(evidence.others.map((o) => o.title)).toEqual([
      "Clip six islands",
      "Clip five glaciers",
      "Clip four deserts",
      "Clip two rivers",
    ]);
    expect(evidence.others).toHaveLength(4);
    expect(evidence.others.map((o) => o.videoId)).not.toContain(uploads[2].videoId);
    expect(evidence.from).toBe("2026-05-31");
    expect(evidence.to).toBe("2026-06-01");
    expect(reason.message).toContain("This was one of 6 videos uploaded within 24 hours (between 2026-05-31 and 2026-06-01)");
    expect(reason.message).toMatch(/along with “Clip/);
    expect(reason.fix).toContain("hold back the weakest of the 6");
  });
});

describe("channel findings", () => {
  it("writes findings with real numbers, example videos and ordering by effect on the score", () => {
    const uploads = templatedTitles();
    const { summary } = scoreChannel({ uploads });
    const f = summary.findings.find((x) => x.signal === "titleTemplate")!;
    expect(f.headline).toBe("3 of your 6 videos share the title pattern “top [number] […] you didnt know”.");
    expect(f.videosAffected).toBe(3);
    expect(f.examples).toHaveLength(3);
    expect(f.examples.every((id) => uploads.slice(0, 3).some((u) => u.videoId === id))).toBe(true);
    expect(summary.findings.length).toBeLessThanOrEqual(5);
  });

  it("says when only Shorts or only long-form videos are affected", () => {
    const ups = templatedTitles().map((u, i) => ({ ...u, isShort: i < 3 || i === 5 }));
    // The three templated videos are Shorts; the other Short and two long-form videos are not templated.
    const f = scoreChannel({ uploads: ups }).summary.findings.find((x) => x.signal === "titleTemplate")!;
    expect(f.formatNote).toBe("Only your Shorts are affected (3 of 4).");

    const longOnly = templatedTitles();
    const g = scoreChannel({ uploads: longOnly.map((u, i) => ({ ...u, isShort: i >= 3 })) }).summary.findings.find((x) => x.signal === "titleTemplate")!;
    expect(g.formatNote).toBe("Only your long-form videos are affected (3 of 3).");

    const mixed = scoreChannel({ uploads: longOnly.map((u, i) => ({ ...u, isShort: i % 2 === 0 })) }).summary.findings.find((x) => x.signal === "titleTemplate")!;
    expect(mixed.formatNote).toMatch(/^Shorts: \d of \d\. Long-form: \d of \d\.$/);

    const none = scoreChannel({ uploads: longOnly }).summary.findings.find((x) => x.signal === "titleTemplate")!;
    expect(none.formatNote).toBeNull();
  });

  it("quotes the most repeated description line and the burst date", () => {
    const d = scoreChannel({ uploads: repeatedDescriptions() }).summary.findings.find((x) => x.signal === "descriptionBoilerplate")!;
    expect(d.headline).toContain("8 of 8 descriptions are mostly lines repeated from other videos");
    expect(d.headline).toContain("“Sponsored by ExampleCo: use code TUBE for 10% off”");
    expect(d.headline).toContain("appears in 8 videos");

    const b = scoreChannel({ uploads: burst() }).summary.findings.find((x) => x.signal === "uploadBurst")!;
    expect(b.headline).toMatch(/6 of your 8 videos went up in bursts; the busiest was 6 uploads within 24 hours around 2026-05-31\./);
  });

  it("describes duration and transcript patterns with numbers", () => {
    const l = scoreChannel({ uploads: sameLength() }).summary.findings.find((x) => x.signal === "durationUniformity")!;
    expect(l.headline).toBe("10 of your 10 videos run within 10% of 10:05, and your lengths only range from 10:00 to 10:10.");

    const uploads = templatedTitles();
    const captions: CaptionMetrics[] = uploads.map((u, i) => ({
      videoId: u.videoId,
      wordsPerMinute: 10,
      transcriptNeighbour: i < 2 ? 0.9 : 0.1,
      transcriptNeighbourId: uploads[i < 2 ? 1 - i : 0].videoId,
    }));
    const { summary } = scoreChannel({ uploads: uploads.map((u) => ({ ...u, durationSec: 600 })), captions });
    const t = summary.findings.find((x) => x.signal === "transcriptDuplicate")!;
    expect(t.headline).toContain("2 videos have a script that is at least 50% similar");
    expect(t.headline).toContain("(90%)");
    const n = summary.findings.find((x) => x.signal === "lowNarration")!;
    expect(n.headline).toContain("about 10 spoken words per minute");
  });

  it("gives no findings for a clean channel", () => {
    expect(scoreChannel({ uploads: [upload(0), upload(1)] }).summary.findings).toEqual([]);
  });

  it("is deterministic whatever order the uploads arrive in", () => {
    for (const make of [templatedTitles, repeatedDescriptions, burst, sameLength]) {
      const uploads = make();
      const a = scoreChannel({ uploads });
      const b = scoreChannel({ uploads: [...uploads].reverse() });
      expect(b.summary.findings).toEqual(a.summary.findings);
      const byId = (r: typeof a) => Object.fromEntries(r.videos.map((v) => [v.videoId, v.reasons.map((x) => [x.message, x.fix])]));
      expect(byId(b)).toEqual(byId(a));
    }
  });
});
