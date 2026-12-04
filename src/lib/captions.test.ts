import { describe, expect, it } from "vitest";
import {
  deriveCaptionMetrics,
  matchCaptionToVideo,
  MAX_CAPTION_BYTES,
  parseCaptionFile,
  parseCaptions,
  validateCaptionFile,
} from "./captions";

const SRT = `﻿1\r
00:00:01,000 --> 00:00:03,500\r
Hello and welcome\r
to the <i>channel</i>.\r
\r
2\r
00:00:04,000 --> 00:00:05,000\r
[Music]\r
\r
3\r
00:00:05,000 --> 00:00:08,000\r
Today we fix a <c.colorE5E5E5>leaking</c> tap &amp; more.\r
`;

const VTT = `WEBVTT
Kind: captions
Language: en

NOTE this is a comment
spanning two lines

STYLE
::cue { color: red }

cue-1
00:01.000 --> 00:03.500 align:start position:0%
Hello and welcome
to the <00:00:02.000><c>channel</c>.

00:00:03.000 --> 00:00:05.000
{\\an8}[Applause]
Overlapping cue here.

01:00:00.000 --> 01:00:02.000
♪ ♪
`;

describe("parseCaptions", () => {
  it("parses srt: strips numbers, timestamps, tags, [Music], CRLF and BOM", () => {
    const r = parseCaptions("a.srt", SRT);
    expect(r.text).toBe("Hello and welcome to the channel. Today we fix a leaking tap & more.");
    expect(r.words).toBe(13); // "&" is not a word
    // cue 1 = 2.5s, cue 2 is only [Music] so it is skipped, cue 3 = 3s
    expect(r.spokenSeconds).toBeCloseTo(5.5, 3);
  });

  it("parses vtt: skips header, NOTE and STYLE blocks, cue ids, settings, music; merges overlapping cues", () => {
    const r = parseCaptions("a.en.vtt", VTT);
    expect(r.text).toBe("Hello and welcome to the channel. Overlapping cue here.");
    expect(r.text).not.toMatch(/WEBVTT|NOTE|cue-1|align|Applause|♪|\{/);
    // 1.0–3.5 and 3.0–5.0 overlap -> union 1.0–5.0 = 4s. The ♪-only cue adds nothing.
    expect(r.spokenSeconds).toBeCloseTo(4, 3);
    expect(r.words).toBe(9);
  });

  it("parses plain text with null timing and strips [Music]-style tokens", () => {
    const r = parseCaptions("script.txt", "﻿First line.\r\n[Music]\r\n\r\nSecond   line here.\r\n");
    expect(r.text).toBe("First line. Second line here.");
    expect(r.words).toBe(5);
    expect(r.spokenSeconds).toBeNull();
  });

  it("detects timed content for unknown extensions", () => {
    const r = parseCaptions("captions", "00:00:01,000 --> 00:00:02,000\nhi there\n");
    expect(r.spokenSeconds).toBeCloseTo(1, 3);
    expect(r.words).toBe(2);
  });

  it("keeps a numeric line that is real speech", () => {
    const r = parseCaptions("a.srt", "1\n00:00:01,000 --> 00:00:02,000\nthe year was\n2024\n");
    expect(r.text).toBe("the year was 2024");
  });
});

describe("validateCaptionFile / parseCaptionFile", () => {
  it("rejects oversize, empty and unsupported files", () => {
    expect(validateCaptionFile({ name: "a.srt", size: 100 })).toBeNull();
    expect(validateCaptionFile({ name: "a.vtt", size: MAX_CAPTION_BYTES })).toBeNull();
    expect(validateCaptionFile({ name: "a.srt", size: MAX_CAPTION_BYTES + 1 })).toMatch(/2 MB/);
    expect(validateCaptionFile({ name: "a.srt", size: 0 })).toMatch(/empty/);
    expect(validateCaptionFile({ name: "a.pdf", size: 10 })).toMatch(/\.srt, \.vtt and \.txt/);
    expect(validateCaptionFile({ name: "noext", size: 10 })).not.toBeNull();
  });

  it("rejects files with no spoken text", () => {
    const r = parseCaptionFile("a.srt", "1\n00:00:01,000 --> 00:00:02,000\n[Music]\n");
    expect(r).toEqual({ ok: false, error: "No spoken text found in this file." });
    expect(parseCaptionFile("a.txt", "   \n\n").ok).toBe(false);
    expect(parseCaptionFile("a.txt", "hello").ok).toBe(true);
  });
});

const uploads = [
  { videoId: "dQw4w9WgXcQ", title: "How I Fixed My Leaking Tap" },
  { videoId: "abcdefghijk", title: "Sourdough Starter Troubleshooting Guide" },
  { videoId: "ZZZZZZZZZZZ", title: "Cycling Across Portugal" },
];

describe("matchCaptionToVideo", () => {
  it("matches by 11-char video ID in the file name first", () => {
    expect(matchCaptionToVideo("Cycling Across Portugal [abcdefghijk].en.srt", uploads)).toEqual({
      videoId: "abcdefghijk",
      method: "id",
      similarity: 1,
    });
    expect(matchCaptionToVideo("dQw4w9WgXcQ.vtt", uploads)?.videoId).toBe("dQw4w9WgXcQ");
  });

  it("matches by normalised title (>= 0.6), ignoring extension, language suffix, case and punctuation", () => {
    const m = matchCaptionToVideo("how_i_fixed_my_leaking_tap.en-US.srt", uploads);
    expect(m).toMatchObject({ videoId: "dQw4w9WgXcQ", method: "title" });
    expect(m!.similarity).toBe(1);
    const fuzzy = matchCaptionToVideo("Sourdough starter troubleshooting.txt", uploads);
    expect(fuzzy?.videoId).toBe("abcdefghijk");
    expect(fuzzy!.similarity).toBeGreaterThanOrEqual(0.6);
    expect(fuzzy!.similarity).toBeLessThan(1);
  });

  it("returns null when nothing matches well enough", () => {
    expect(matchCaptionToVideo("holiday-footage-final.srt", uploads)).toBeNull();
    expect(matchCaptionToVideo("Cycling.srt", uploads)).toBeNull(); // 1 of 3 words: 0.33
    expect(matchCaptionToVideo(".srt", uploads)).toBeNull();
    expect(matchCaptionToVideo("x.srt", [])).toBeNull();
  });

  it("prefers an ID match over a better-looking title", () => {
    const m = matchCaptionToVideo("How I Fixed My Leaking Tap ZZZZZZZZZZZ.srt", uploads);
    expect(m).toMatchObject({ videoId: "ZZZZZZZZZZZ", method: "id" });
  });
});

describe("deriveCaptionMetrics", () => {
  const script = (n: number) =>
    Array.from({ length: n }, (_, i) => `word${i % 40}x alpha${i % 7}y beta${i % 13}z`).join(" ");
  const cap = (text: string) => parseCaptions("a.txt", text);

  it("computes words per minute from the video duration", () => {
    const m = deriveCaptionMetrics([{ videoId: "a", captions: cap("one two three four five six") }], [
      { videoId: "a", durationSec: 120 },
    ]);
    expect(m).toEqual([{ videoId: "a", wordsPerMinute: 3, transcriptNeighbour: null, transcriptNeighbourId: null }]);
  });

  it("finds the most similar other transcript with MinHash", () => {
    const a = script(200);
    const b = a + " plus a short unique tail about something else entirely";
    const c = Array.from({ length: 300 }, (_, i) => `qq${i}w zz${i * 3}k`).join(" ");
    const out = deriveCaptionMetrics(
      [
        { videoId: "a", captions: cap(a) },
        { videoId: "b", captions: cap(b) },
        { videoId: "c", captions: cap(c) },
      ],
      [
        { videoId: "a", durationSec: 600 },
        { videoId: "b", durationSec: 600 },
        { videoId: "c", durationSec: 600 },
      ],
    );
    const by = Object.fromEntries(out.map((x) => [x.videoId, x]));
    expect(by.a.transcriptNeighbour).toBeGreaterThan(0.8);
    expect(by.b.transcriptNeighbour).toBeGreaterThan(0.8);
    expect(by.c.transcriptNeighbour).toBeLessThan(0.2);
    // And says which video that is.
    expect(by.a.transcriptNeighbourId).toBe("b");
    expect(by.b.transcriptNeighbourId).toBe("a");
    expect(["a", "b"]).toContain(by.c.transcriptNeighbourId);
  });

  it("breaks ties between equally similar transcripts by video ID, whatever the input order", () => {
    const same = script(120);
    const items = ["z", "y", "x"].map((id) => ({ videoId: id, captions: cap(same) }));
    const uploads = items.map((i) => ({ videoId: i.videoId, durationSec: 300 }));
    const forward = deriveCaptionMetrics(items, uploads);
    const reversed = deriveCaptionMetrics([...items].reverse(), uploads);
    const id = (out: typeof forward, v: string) => out.find((x) => x.videoId === v)!.transcriptNeighbourId;
    expect(id(forward, "z")).toBe("x");
    expect(id(reversed, "z")).toBe("x");
    expect(id(forward, "x")).toBe("y");
    expect(id(reversed, "x")).toBe("y");
  });

  it("keeps the longest file when two match the same video, and null wpm for unknown durations", () => {
    const out = deriveCaptionMetrics(
      [
        { videoId: "a", captions: cap("short one") },
        { videoId: "a", captions: cap("a much longer caption file with many words") },
      ],
      [],
    );
    expect(out).toHaveLength(1);
    expect(out[0].wordsPerMinute).toBeNull();
  });
});

describe("deriveCaptionTexts", () => {
  it("keeps one truncated excerpt per video, preferring the file with more words", async () => {
    const { deriveCaptionTexts } = await import("./captions");
    const mk = (text: string) => ({ text, words: text.split(" ").length, spokenSeconds: null });
    const out = deriveCaptionTexts(
      [
        { videoId: "a", captions: mk("short one") },
        { videoId: "a", captions: mk("a much longer transcript for the same video") },
        { videoId: "b", captions: mk("x".repeat(50)) },
      ],
      10,
    );
    expect(out.a).toBe("a much lon");
    expect(out.b).toBe("xxxxxxxxxx");
  });
});
