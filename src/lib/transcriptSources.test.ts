import { describe, expect, it } from "vitest";
import { chunk, mergeTranscripts, pickVideosToFetch } from "./transcriptSources";

const cap = (text: string) => ({ text, words: text.split(" ").length, spokenSeconds: null });

describe("mergeTranscripts", () => {
  it("lets an uploaded file win over a fetched transcript for the same video", () => {
    const r = mergeTranscripts([{ videoId: "a", captions: cap("uploaded text here") }], [{ videoId: "a", captions: cap("fetched") }, { videoId: "b", captions: cap("only fetched") }]);
    expect(r.sources).toEqual({ a: "uploaded", b: "auto" });
    expect(r.items.map((i) => [i.videoId, i.captions.text])).toEqual([["a", "uploaded text here"], ["b", "only fetched"]]);
  });

  it("is empty with nothing", () => {
    expect(mergeTranscripts([], [])).toEqual({ items: [], sources: {} });
  });
});

describe("pickVideosToFetch", () => {
  const ups = [
    { videoId: "a", viewCount: 10, publishedAt: "2026-01-01T00:00:00Z" },
    { videoId: "b", viewCount: 500, publishedAt: "2026-01-01T00:00:00Z" },
    { videoId: "c", viewCount: 500, publishedAt: "2026-06-01T00:00:00Z" },
    { videoId: "d", viewCount: 1, publishedAt: "2026-01-01T00:00:00Z" },
  ];
  it("takes the most viewed (newest first on ties) that have no transcript", () => {
    expect(pickVideosToFetch(ups, {}, 3)).toEqual(["c", "b", "a"]);
    expect(pickVideosToFetch(ups, { c: "auto" }, 2)).toEqual(["b", "a"]);
    expect(pickVideosToFetch(ups, {}, 0)).toEqual([]);
  });
  it("does not reorder its input", () => {
    const copy = [...ups];
    pickVideosToFetch(ups, {}, 4);
    expect(ups).toEqual(copy);
  });
});

describe("chunk", () => {
  it("splits into batches", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 5)).toEqual([]);
  });
});
