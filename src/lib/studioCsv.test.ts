import { describe, expect, it } from "vitest";
import { joinStudioToUploads, parseStudioCsv, validateStudioFile } from "./studioCsv";

// SYNTHETIC fixture, hand-written to match the shape of YouTube Studio's "Table data.csv" export
// (Content = video ID, a "Total" row first, a BOM, quoted titles with commas). Not a real channel's data.
const STUDIO_CSV =
  "﻿Content,Video title,Video publish time,Duration,Views,Watch time (hours),Average view duration,Impressions click-through rate (%)\r\n" +
  "Total,,,,\"12,000\",\"100.0\",0:03:10,4.2\r\n" +
  'dQw4w9WgXcQ,"How I Fixed My Leaking Tap, Step by Step","Mar 3, 2025",612,"8,000",60.5,0:04:00,5.1\r\n' +
  'abcdefghijk,"Sourdough ""Starter"" Guide","Apr 9, 2025",301,3000,30.25,0:02:10,3.9\r\n' +
  "zzzzzzzzzzz,Deleted video,\"May 1, 2025\",90,1000,9.25,0:00:40,2.0\r\n";

const uploads = [
  { videoId: "dQw4w9WgXcQ", title: "How I Fixed My Leaking Tap, Step by Step" },
  { videoId: "abcdefghijk", title: "Sourdough \"Starter\" Guide" },
  { videoId: "mmmmmmmmmmm", title: "Unlisted in export" },
];

function ok(text: string) {
  const r = parseStudioCsv(text);
  if (!r.ok) throw new Error(r.error);
  return r;
}

describe("parseStudioCsv", () => {
  it("parses rows, skips the Total row, handles BOM, CRLF, quoted commas, escaped quotes and thousands separators", () => {
    const r = ok(STUDIO_CSV);
    expect(r.rows).toEqual([
      { videoId: "dQw4w9WgXcQ", title: "How I Fixed My Leaking Tap, Step by Step", watchHours: 60.5, views: 8000 },
      { videoId: "abcdefghijk", title: 'Sourdough "Starter" Guide', watchHours: 30.25, views: 3000 },
      { videoId: "zzzzzzzzzzz", title: "Deleted video", watchHours: 9.25, views: 1000 },
    ]);
  });

  it("lists columns it doesn't recognise, but not the ones it knowingly ignores", () => {
    expect(ok(STUDIO_CSV).unrecognisedColumns).toEqual(["Impressions click-through rate (%)"]);
  });

  it("accepts alias headers in any case and order", () => {
    const r = ok("VIDEO TITLE,watch time (HOURS),Video,VIEWS\nMy video,2.5,abcdefghijk,10\n");
    expect(r.rows).toEqual([{ videoId: "abcdefghijk", title: "My video", watchHours: 2.5, views: 10 }]);
  });

  it("works with only a title and watch time column", () => {
    const r = ok("Video title,Watch time (hours)\nTotal,5\nA,2\nB,3\n");
    expect(r.rows.map((x) => [x.videoId, x.title, x.watchHours, x.views])).toEqual([
      ["", "A", 2, 0],
      ["", "B", 3, 0],
    ]);
  });

  it("treats blanks and dashes as zero", () => {
    const r = ok("Content,Watch time (hours),Views\nabcdefghijk,—,\n");
    expect(r.rows[0]).toMatchObject({ watchHours: 0, views: 0 });
  });

  it("gives a clear error when the columns are missing", () => {
    for (const text of ["Date,Views\n2025-01-01,5\n", "Video title,Views\nA,5\n", "Watch time (hours),Views\n5,5\n"]) {
      const r = parseStudioCsv(text);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/video and watch time columns/);
    }
  });

  it("errors on empty input and on a file with only a header or Total row", () => {
    expect(parseStudioCsv("")).toEqual({ ok: false, error: "This file is empty." });
    expect(parseStudioCsv("Content,Watch time (hours)\nTotal,5\n")).toEqual({ ok: false, error: "No videos found in this file." });
  });
});

describe("validateStudioFile", () => {
  it("accepts csv and rejects other extensions, empty and oversize files", () => {
    expect(validateStudioFile({ name: "Table data.csv", size: 100 })).toBeNull();
    expect(validateStudioFile({ name: "data.xlsx", size: 100 })).toMatch(/\.csv/);
    expect(validateStudioFile({ name: "a.csv", size: 0 })).toMatch(/empty/);
    expect(validateStudioFile({ name: "a.csv", size: 6 * 1024 * 1024 })).toMatch(/5 MB/);
  });
});

describe("joinStudioToUploads", () => {
  const rows = ok(STUDIO_CSV).rows;

  it("joins by video ID, leaves unmatched rows aside, and uses all rows as the share denominator", () => {
    const j = joinStudioToUploads(rows, uploads);
    expect(j.totalWatchHours).toBeCloseTo(100, 6);
    expect(j.unmatched.map((r) => r.videoId)).toEqual(["zzzzzzzzzzz"]);
    const share = Object.fromEntries(j.metrics.map((m) => [m.videoId, m.watchShare]));
    expect(share.dQw4w9WgXcQ).toBeCloseTo(60.5, 6);
    expect(share.abcdefghijk).toBeCloseTo(30.25, 6);
    expect(share.mmmmmmmmmmm).toBeUndefined();
  });

  it("watch shares sum to ~100% when every row matches", () => {
    const j = joinStudioToUploads(rows.slice(0, 2), uploads);
    expect(j.unmatched).toEqual([]);
    expect(j.metrics.reduce((s, m) => s + m.watchShare, 0)).toBeCloseTo(100, 6);
  });

  it("falls back to an exact normalized title when there is no video ID", () => {
    const titleOnly = [
      { videoId: "", title: "HOW I fixed my leaking tap — step by step!", watchHours: 3, views: 0 },
      { videoId: "", title: "sourdough starter guide", watchHours: 1, views: 0 },
    ];
    const j = joinStudioToUploads(titleOnly, uploads);
    expect(j.unmatched).toEqual([]);
    const share = Object.fromEntries(j.metrics.map((m) => [m.videoId, m.watchShare]));
    expect(share.dQw4w9WgXcQ).toBeCloseTo(75, 6);
    expect(share.abcdefghijk).toBeCloseTo(25, 6);
  });

  it("prefers the ID over the title, and doesn't guess between uploads that share a title", () => {
    const dupes = [
      { videoId: "aaaaaaaaaaa", title: "Same title" },
      { videoId: "bbbbbbbbbbb", title: "Same title" },
    ];
    const j = joinStudioToUploads(
      [
        { videoId: "bbbbbbbbbbb", title: "Other", watchHours: 1, views: 0 },
        { videoId: "", title: "Same title", watchHours: 1, views: 0 },
      ],
      dupes,
    );
    expect(j.metrics).toEqual([{ videoId: "bbbbbbbbbbb", watchShare: 50 }]);
    expect(j.unmatched).toHaveLength(1);
  });

  it("returns zero shares when total watch time is zero", () => {
    const j = joinStudioToUploads([{ videoId: "abcdefghijk", title: "", watchHours: 0, views: 0 }], uploads);
    expect(j.metrics).toEqual([{ videoId: "abcdefghijk", watchShare: 0 }]);
  });
});
