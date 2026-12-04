import { describe, expect, it } from "vitest";
import {
  boilerplateDetails,
  boilerplateShare,
  estimateSimilarity,
  jaccard,
  minhash,
  nearestNeighbours,
  normalize,
  shingles,
  titleTemplate,
} from "./similarity";

/** Seeded generator so fixtures are the same on every run. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random text drawn from a prefix-tagged vocabulary, so different vocabularies never overlap. */
function randomText(words: number, seed: number, vocabTag = "w", vocabSize = 5000): string {
  const r = rng(seed);
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(`${vocabTag}${Math.floor(r() * vocabSize).toString(36)}x`);
  return out.join(" ");
}

describe("normalize", () => {
  it("lowercases, strips URLs, hashtags, emoji and punctuation, and collapses whitespace", () => {
    expect(normalize("  Check THIS out!!! 🔥🔥 https://example.com/a?b=1  #Shorts #fyp   Don't miss it… ")).toBe(
      "check this out dont miss it",
    );
    expect(normalize("Visit www.example.com now")).toBe("visit now");
    expect(normalize("Top-10: cats,\n\tdogs & more")).toBe("top 10 cats dogs more");
    expect(normalize("👨‍👩‍👧 family ❤️")).toBe("family");
  });

  it("handles empty input", () => {
    expect(normalize("")).toBe("");
    expect(normalize("   \n ")).toBe("");
    expect(normalize("🔥 #tag https://x.y")).toBe("");
  });

  it("keeps non-latin letters", () => {
    expect(normalize("Привет, мир!")).toBe("привет мир");
  });
});

describe("shingles and jaccard", () => {
  it("builds word k-grams", () => {
    expect([...shingles("a b c d", 2)]).toEqual(["a b", "b c", "c d"]);
    expect([...shingles("The cat sat on the mat", 3)]).toEqual(["the cat sat", "cat sat on", "sat on the", "on the mat"]);
  });

  it("gives one shingle for short text and none for empty text", () => {
    expect([...shingles("hello world", 3)]).toEqual(["hello world"]);
    expect(shingles("", 3).size).toBe(0);
    expect(shingles("🔥!!", 3).size).toBe(0);
  });

  it("computes Jaccard without NaN", () => {
    const a = shingles("a b c d e", 2);
    expect(jaccard(a, a)).toBe(1);
    expect(jaccard(shingles("a b c d", 2), shingles("c d e f", 2))).toBeCloseTo(1 / 5);
    expect(jaccard(new Set<string>(), new Set<string>())).toBe(0);
    expect(jaccard(a, new Set<string>())).toBe(0);
    expect(jaccard(shingles("a b c", 2), shingles("x y z", 2))).toBe(0);
  });
});

describe("minhash", () => {
  it("is deterministic, with a pinned prefix so signatures stay comparable across versions", () => {
    const a = minhash("the quick brown fox jumps over the lazy dog");
    const b = minhash("the quick brown fox jumps over the lazy dog");
    expect(a).toEqual(b);
    expect(a).toHaveLength(128);
    expect(Array.from(a.slice(0, 3))).toMatchInlineSnapshot(`
      [
        498682300,
        285092556,
        655341,
      ]
    `);
  });

  it("64-hash signatures are a prefix of 128-hash ones", () => {
    const text = randomText(200, 1);
    expect(Array.from(minhash(text, 64))).toEqual(Array.from(minhash(text, 128).slice(0, 64)));
  });

  it("identical texts score 1; ignoring case, punctuation, links and emoji", () => {
    const text = randomText(500, 2);
    expect(estimateSimilarity(minhash(text), minhash(text))).toBe(1);
    expect(estimateSimilarity(minhash("Hello, World! Good morning to you all 🔥 https://x.io"), minhash("hello world good morning to you all"))).toBe(1);
  });

  it("unrelated texts score about 0", () => {
    const a = minhash(randomText(2000, 3, "a"));
    const b = minhash(randomText(2000, 4, "b"));
    expect(estimateSimilarity(a, b)).toBeLessThan(0.05);
  });

  it("tracks real similarity for near-duplicates", () => {
    const base = randomText(1000, 5);
    const words = base.split(" ");
    // Replace the last 20% of words -> true 3-shingle Jaccard is roughly 0.66.
    const edited = [...words.slice(0, 800), ...randomText(200, 6, "z").split(" ")].join(" ");
    const truth = jaccard(shingles(base), shingles(edited));
    expect(truth).toBeGreaterThan(0.55);
    expect(truth).toBeLessThan(0.75);
    expect(Math.abs(estimateSimilarity(minhash(base), minhash(edited)) - truth)).toBeLessThan(0.15);
  });

  it("handles empty and very short text without NaN", () => {
    const empty = minhash("");
    const short = minhash("hi");
    const other = minhash("a full sentence about nothing in particular");
    for (const [x, y] of [[empty, empty], [empty, short], [short, other], [short, minhash("hi")]] as const) {
      const s = estimateSimilarity(x, y);
      expect(Number.isNaN(s)).toBe(false);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(1);
    }
    expect(estimateSimilarity(empty, empty)).toBe(0);
    expect(estimateSimilarity(short, minhash("Hi!"))).toBe(1);
  });

  it("rejects signatures of different sizes", () => {
    expect(() => estimateSimilarity(minhash("a b c", 64), minhash("a b c", 128))).toThrow(RangeError);
  });
});

describe("titleTemplate", () => {
  const titles = [
    "Top 10 Cats You Didn't Know",
    "Top 7 Dogs You Didn't Know",
    "Top 5 Birds You Didn't Know",
    "Minecraft Survival Part 1",
    "Minecraft Survival Part 2",
    "Minecraft Survival Part 3",
    "How I built a shed in my garden",
  ];
  const result = titleTemplate(titles);

  it("groups templated titles and reports group sizes", () => {
    expect(result[0].group).toBe(result[1].group);
    expect(result[1].group).toBe(result[2].group);
    expect(result[0].groupSize).toBe(3);
    expect(result[0].template).toBe("top # * you didnt know");

    expect(result[3].group).toBe(result[4].group);
    expect(result[4].group).toBe(result[5].group);
    expect(result[3].groupSize).toBe(3);
    expect(result[3].template).toBe("minecraft survival part #");

    expect(result[0].group).not.toBe(result[3].group);
  });

  it("leaves one-off titles alone", () => {
    expect(result[6].groupSize).toBe(1);
    expect(result[6].group).not.toBe(result[0].group);
  });

  it("numbers groups from 0 in order of first appearance and lines up with the input", () => {
    expect(result).toHaveLength(titles.length);
    expect(result.map((r) => r.group)).toEqual([0, 0, 0, 1, 1, 1, 2]);
  });

  it("masks rare words so 'Part N' series with different subjects still group", () => {
    const r = titleTemplate(["Zelda Part 1", "Mario Part 2", "Sonic Part 3", "Kirby Part 4"]);
    expect(new Set(r.map((x) => x.group)).size).toBe(1);
    expect(r[0].groupSize).toBe(4);
    expect(r[0].template).toBe("* part #");
  });

  it("never groups titles that have no common words", () => {
    const r = titleTemplate(["Alpha 1", "Beta 2", "Gamma 3"]);
    expect(r.map((x) => x.groupSize)).toEqual([1, 1, 1]);
    expect(new Set(r.map((x) => x.group)).size).toBe(3);
  });

  it("handles empty input and empty titles", () => {
    expect(titleTemplate([])).toEqual([]);
    const r = titleTemplate(["", "🔥", ""]);
    expect(r.every((x) => x.groupSize === 1)).toBe(true);
  });
});

describe("boilerplateShare", () => {
  const footer = "Subscribe for more!\nFollow me on Instagram\nBusiness: me@example.com";
  const descriptions = [
    `Today I make soup.\n${footer}`,
    `Today I fix a bike.\n${footer}`,
    `Unboxing a new phone.\n${footer}`,
    "Totally unique description\nwith its own lines",
  ];
  const shares = boilerplateShare(descriptions);

  it("measures the share of lines found in at least half of the descriptions", () => {
    expect(shares[0]).toBeCloseTo(3 / 4);
    expect(shares[1]).toBeCloseTo(3 / 4);
    expect(shares[2]).toBeCloseTo(3 / 4);
    expect(shares[3]).toBe(0);
  });

  it("matches lines ignoring case, punctuation and links", () => {
    const s = boilerplateShare(["Hello there\nSUBSCRIBE!!!", "Other words\nsubscribe", "More words\nSubscribe?", "x y z\nhttps://a.example"]);
    expect(s[0]).toBeCloseTo(1 / 2);
    expect(s[3]).toBe(0); // a link-only line normalises to nothing
  });

  it("uses a 50% threshold (inclusive) and ignores lines only one video has", () => {
    expect(boilerplateShare(["shared line\nonly mine a", "shared line\nonly mine b"])).toEqual([0.5, 0.5]);
    // 2 of 4 descriptions share "half": exactly 50% counts; the unique lines don't.
    const s = boilerplateShare(["half\nu1", "half\nu2", "u3", "u4"]);
    expect(s).toEqual([0.5, 0.5, 0, 0]);
  });

  it("handles empty descriptions and tiny channels without NaN", () => {
    expect(boilerplateShare([])).toEqual([]);
    expect(boilerplateShare(["only one description"])).toEqual([0]);
    expect(boilerplateShare(["", "  \n ", "text"])).toEqual([0, 0, 0]);
  });
});

describe("nearestNeighbours", () => {
  const base = randomText(600, 10);
  const items = [
    base,
    randomText(600, 11, "p"),
    base + " " + randomText(30, 12, "q"), // near copy of item 0
    randomText(600, 13, "r"),
    "",
  ];

  it("finds the most similar other item and its score", () => {
    const nn = nearestNeighbours(items);
    expect(nn[0]?.index).toBe(2);
    expect(nn[2]?.index).toBe(0);
    expect(nn[0]!.score).toBeGreaterThan(0.8);
    expect(nn[0]!.score).toBe(nn[2]!.score);
    expect(nn[4]).toBeNull(); // empty text matches nothing
  });

  it("applies the threshold", () => {
    const nn = nearestNeighbours(items, 0.5);
    expect(nn[0]?.index).toBe(2);
    expect(nn[1]).toBeNull();
    expect(nn[3]).toBeNull();
  });

  it("accepts precomputed signatures and never returns the item itself", () => {
    const sigs = items.map((t) => minhash(t));
    const nn = nearestNeighbours(sigs, 0.5);
    expect(nn.map((n) => n?.index ?? null)).toEqual([2, null, 0, null, null]);
    const dup = nearestNeighbours(["same words here again", "same words here again"]);
    expect(dup[0]).toEqual({ index: 1, score: 1 });
    expect(dup[1]).toEqual({ index: 0, score: 1 });
  });

  it("handles 0 and 1 items", () => {
    expect(nearestNeighbours([])).toEqual([]);
    expect(nearestNeighbours(["just me"])).toEqual([null]);
  });
});

describe("performance", () => {
  it("compares 200 transcripts of ~2,000 words in under 1 second", () => {
    const texts = Array.from({ length: 200 }, (_, i) => randomText(2000, 100 + i, "v", 3000));
    const start = performance.now();
    const nn = nearestNeighbours(texts, 0.1);
    const elapsed = performance.now() - start;
    expect(nn).toHaveLength(200);
    expect(elapsed).toBeLessThan(1000);
  });
});

describe("titleTemplate distinct words", () => {
  it("returns the words that fall outside the skeleton, in order", () => {
    const r = titleTemplate(["Top 3 Cats You Didn't Know", "Top 4 Dogs You Didn't Know", "Top 5 Owls You Didn't Know", "How tides work"]);
    expect(r[0].template).toBe("top # * you didnt know");
    expect(r.slice(0, 3).map((x) => x.distinct)).toEqual([["cats"], ["dogs"], ["owls"]]);
    expect(r[3].distinct.length).toBeGreaterThan(0);
  });

  it("joins several rare words and ignores numbers", () => {
    const r = titleTemplate(["Review: red velvet cake part 1", "Review: green velvet curtain part 2", "Review: blue velvet couch part 3"]);
    expect(r[0].distinct).toEqual(["red", "cake"]);
  });
});

describe("boilerplateDetails", () => {
  const block = "Follow me on Instagram\nSponsored by ExampleCo";
  const descriptions = [`Only mine here today.\n${block}`, `Another own line for two.\n${block}`, `${block}`, "Totally unique\nwith its own lines"];
  const d = boilerplateDetails(descriptions);

  it("keeps the same share as boilerplateShare", () => {
    expect(d.map((x) => x.share)).toEqual(boilerplateShare(descriptions));
  });

  it("lists the repeated lines as written, how many other videos have them, and the original word count", () => {
    expect(d[0].repeatedCount).toBe(2);
    expect(d[0].repeated).toEqual([
      { line: "Follow me on Instagram", videos: 2 },
      { line: "Sponsored by ExampleCo", videos: 2 },
    ]);
    expect(d[0].ownWords).toBe(4); // "Only mine here today."
    expect(d[2].ownWords).toBe(0);
    expect(d[3]).toEqual({ share: 0, repeatedCount: 0, repeated: [], ownWords: 6 });
  });

  it("trims long lines and keeps at most three, most repeated first", () => {
    const long = "word ".repeat(60).trim();
    const lines = ["a one", "b two", "c three", "d four", long];
    const ds = Array.from({ length: 4 }, (_, i) => `own ${i}\n${lines.slice(0, 5).join("\n")}`);
    ds.push(`${lines[4]}`);
    const out = boilerplateDetails(ds);
    expect(out[0].repeated).toHaveLength(3);
    expect(out[0].repeatedCount).toBe(5);
    const trimmed = boilerplateDetails(ds)[0].repeated.concat(boilerplateDetails(ds)[4].repeated);
    for (const r of trimmed) expect(r.line.length).toBeLessThanOrEqual(120);
    expect(out[4].repeated[0].line.endsWith("…")).toBe(true);
  });

  it("repeats nothing with fewer than two descriptions", () => {
    expect(boilerplateDetails(["only me\nonly me"])).toEqual([{ share: 0, repeatedCount: 0, repeated: [], ownWords: 4 }]);
    expect(boilerplateDetails([])).toEqual([]);
  });
});
