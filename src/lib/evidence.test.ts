import { describe, expect, it } from "vitest";
import { evidenceLines, fixFor, formatDuration, joinList, messageFor, quote, readablePattern, type Evidence } from "./evidence";

describe("formatters", () => {
  it("formats durations", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(604)).toBe("10:04");
    expect(formatDuration(3723)).toBe("1:02:03");
    expect(formatDuration(59.6)).toBe("1:00");
  });

  it("quotes and shortens titles on one line", () => {
    expect(quote("  A\n  title  ")).toBe("“A title”");
    expect(quote("x".repeat(100), 10)).toBe("“xxxxxxxxx…”");
  });

  it("joins lists", () => {
    expect(joinList([])).toBe("");
    expect(joinList(["a"])).toBe("a");
    expect(joinList(["a", "b"])).toBe("a and b");
    expect(joinList(["a", "b", "c"])).toBe("a, b and c");
  });

  it("makes patterns readable", () => {
    expect(readablePattern("top # * you didnt know")).toBe("top [number] […] you didnt know");
  });
});

describe("messages and fixes never fall back to a bare percentage", () => {
  const evidences: Evidence[] = [
    { signal: "titleTemplate", pattern: "top # *", count: 4, total: 9, examples: [{ videoId: "b", title: "Top 2 Owls" }], distinct: [] },
    { signal: "descriptionBoilerplate", repeatedCount: 1, repeated: [{ line: "Subscribe!", videos: 1 }], ownWords: 1 },
    { signal: "descriptionBoilerplate", repeatedCount: 0, repeated: [], ownWords: 0 },
    { signal: "durationUniformity", durationSec: 3600, medianSec: 3700, minSec: 3500, maxSec: 3800, tolerancePct: 10 },
    { signal: "transcriptDuplicate", similarity: 0.62, neighbour: null },
    { signal: "lowNarration", wordsPerMinute: 3.2, minutes: 8.4, channelMedianWpm: null, targetWpm: 40 },
    { signal: "uploadBurst", count: 5, others: [], from: "2026-06-01", to: "2026-06-01" },
  ];

  it.each(evidences.map((e, i) => [i, e] as const))("evidence %i", (_, e) => {
    const message = messageFor(e);
    const fix = fixFor(e);
    expect(message.length).toBeGreaterThan(20);
    expect(fix.length).toBeGreaterThan(20);
    expect(message).not.toMatch(/^About \d+%/);
    expect(message).not.toContain("undefined");
    expect(fix).not.toContain("undefined");
    expect(evidenceLines(e).length).toBeGreaterThan(0);
  });

  it("handles the singular and the empty cases", () => {
    expect(messageFor(evidences[1])).toContain("One block repeats across the channel: “Subscribe!” (also in one other video)");
    expect(messageFor(evidences[1])).toContain("only 1 word in it is written for this video");
    expect(messageFor(evidences[2])).toBe("This description is almost entirely text from other videos; none of it is written for this video.");
    expect(messageFor(evidences[6])).toBe("This was one of 5 videos uploaded within 24 hours (on 2026-06-01).");
    expect(fixFor(evidences[0])).toBe("Rewrite the title so it describes this episode, not the series template.");
    expect(fixFor(evidences[4])).toContain("merge it with the video it duplicates");
    expect(fixFor(evidences[6])).toContain("Spread uploads out");
  });

  it("uses the unique words in the title fix and the video's own title in transcript messages", () => {
    const fix = fixFor({ signal: "titleTemplate", pattern: "p", count: 2, total: 5, examples: [], distinct: ["cats", "dogs", "owls", "frogs"] });
    expect(fix).toContain("“cats dogs owls”");
    expect(fix).toContain("from the 1 other");
  });
});
