/**
 * Text similarity toolkit for Tube Check. Pure TypeScript: no Node, DB or network imports,
 * so it can run in the browser (caption files never leave the device) and in server code.
 *
 * Everything here is deterministic: the same inputs always give the same outputs,
 * including MinHash signatures (fixed seed).
 */

// ---------------------------------------------------------------------------
// Normalisation and tokenising
// ---------------------------------------------------------------------------

const URL_RE = /(?:https?:\/\/|www\.)\S+/gi;
const HASHTAG_RE = /#[\p{L}\p{N}_]+/gu;
// Emoji and pictographs, plus the invisible joiners/selectors that glue them together.
const EMOJI_RE = /[\p{Extended_Pictographic}\p{Emoji_Modifier}‍︎️⃣]/gu;
const APOSTROPHE_RE = /['’`]/g; // "didn't" -> "didnt" rather than "didn t"
const NON_WORD_RE = /[^\p{L}\p{N}\s]+/gu;
const SPACE_RE = /\s+/g;

/** Lowercases and strips URLs, hashtags, emoji and punctuation; collapses whitespace. */
export function normalize(text: string): string {
  if (!text) return "";
  return text
    .toLowerCase()
    .replace(URL_RE, " ")
    .replace(HASHTAG_RE, " ")
    .replace(EMOJI_RE, " ")
    .replace(APOSTROPHE_RE, "")
    .replace(NON_WORD_RE, " ")
    .replace(SPACE_RE, " ")
    .trim();
}

function tokens(text: string): string[] {
  const n = normalize(text);
  return n ? n.split(" ") : [];
}

// ---------------------------------------------------------------------------
// Shingles, Jaccard
// ---------------------------------------------------------------------------

/**
 * Word k-grams of the normalised text, as a set of space-joined strings.
 * Text with fewer than k words yields a single shingle of all its words, so even
 * very short texts can be compared; empty text yields an empty set.
 */
export function shingles(text: string, k = 3): Set<string> {
  const size = Math.max(1, Math.floor(k));
  return shinglesFromTokens(tokens(text), size);
}

function shinglesFromTokens(words: string[], k: number): Set<string> {
  const out = new Set<string>();
  if (words.length === 0) return out;
  if (words.length <= k) {
    out.add(words.join(" "));
    return out;
  }
  for (let i = 0; i + k <= words.length; i++) out.add(words.slice(i, i + k).join(" "));
  return out;
}

/** |A ∩ B| / |A ∪ B|. Two empty sets have no evidence of similarity, so the result is 0 (never NaN). */
export function jaccard<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let inter = 0;
  for (const x of small) if (large.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

// ---------------------------------------------------------------------------
// MinHash
// ---------------------------------------------------------------------------

export type Signature = Uint32Array;

const EMPTY_SLOT = 0xffffffff;
const SEED = 0x9e3779b9;

/** mulberry32: tiny seeded PRNG, so hash parameters are identical on every machine. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0);
  };
}

// Hash i is x -> imul(h, A[i]) + B[i] (A odd, so it is a permutation of 32-bit ints).
// Parameters come from one sequential PRNG stream, so a 64-hash signature is a prefix of a 128-hash one.
const A: number[] = [];
const B: number[] = [];
const rand = prng(SEED);
function ensureParams(n: number) {
  while (A.length < n) {
    A.push(rand() | 1);
    B.push(rand());
  }
}

/** FNV-1a over UTF-16 code units, followed by a murmur3 finaliser for good bit mixing. */
function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h | 0;
}

function signatureOf(set: ReadonlySet<string>, numHashes: number): Signature {
  const sig = new Uint32Array(numHashes).fill(EMPTY_SLOT);
  ensureParams(numHashes);
  for (const shingle of set) {
    const h = hashString(shingle);
    for (let i = 0; i < numHashes; i++) {
      let x = (Math.imul(h, A[i]) + B[i]) | 0;
      x ^= x >>> 15;
      const v = x >>> 0;
      if (v < sig[i]) sig[i] = v;
    }
  }
  return sig;
}

/** MinHash signature of the text's word shingles (default 3-word shingles). Empty text gives an all-empty signature. */
export function minhash(text: string, numHashes = 128, k = 3): Signature {
  const n = Math.max(1, Math.floor(numHashes));
  return signatureOf(shingles(text, k), n);
}

function isEmptySignature(sig: Signature): boolean {
  for (let i = 0; i < sig.length; i++) if (sig[i] !== EMPTY_SLOT) return false;
  return true;
}

/**
 * Estimated Jaccard similarity of the texts behind two signatures: the share of matching slots.
 * Returns 0 if either text was empty. Signatures must have the same length.
 */
export function estimateSimilarity(a: Signature, b: Signature): number {
  if (a.length !== b.length) throw new RangeError("MinHash signatures must have the same length");
  if (a.length === 0 || isEmptySignature(a) || isEmptySignature(b)) return 0;
  let same = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i]) same++;
  return same / a.length;
}

// ---------------------------------------------------------------------------
// Title templates
// ---------------------------------------------------------------------------

export type TitleTemplate = {
  /** The shared skeleton, e.g. "top # * you didnt know" (# = a number, * = a rare word). */
  template: string;
  /** Group id, numbered from 0 in order of first appearance. */
  group: number;
  /** How many titles share this skeleton (1 = not templated). */
  groupSize: number;
  /** The words of this title that fell outside the skeleton, i.e. what makes it different (normalised, in order). */
  distinct: string[];
};

const NUMBER_RE = /^\d+(?:[a-z]{1,2})?$/; // 10, 2024, 5th, 10k

/**
 * Finds title skeletons shared across a channel: numbers become "#" and tokens that appear in
 * few titles become "*", so "Top 10 Cats You Didn't Know" and "Top 7 Dogs You Didn't Know"
 * collapse to the same skeleton. A word is "rare" when fewer than `minTitleShare` of the titles
 * (at least 2 titles) contain it. Titles with no literal word left in their skeleton are never grouped.
 * Results line up with the input array.
 */
export function titleTemplate(titles: readonly string[], minTitleShare = 0.05): TitleTemplate[] {
  const words = titles.map(tokens);
  const minDf = Math.max(2, Math.ceil(titles.length * minTitleShare));

  const df = new Map<string, number>();
  for (const ws of words) {
    for (const w of new Set(ws)) if (!NUMBER_RE.test(w)) df.set(w, (df.get(w) ?? 0) + 1);
  }

  const skeletons = words.map((ws, i) => {
    const out: string[] = [];
    const distinct: string[] = [];
    let literal = 0;
    for (const w of ws) {
      let t: string;
      if (NUMBER_RE.test(w)) t = "#";
      else if ((df.get(w) ?? 0) < minDf) {
        t = "*";
        distinct.push(w);
      } else {
        t = w;
        literal++;
      }
      if (t === "*" && out[out.length - 1] === "*") continue; // collapse runs of rare words
      out.push(t);
    }
    // No literal word: nothing to call a template. Keep it unique so it never groups.
    return { key: literal > 0 ? out.join(" ") : `\u0000${i}`, text: out.join(" "), distinct };
  });

  const sizes = new Map<string, number>();
  for (const s of skeletons) sizes.set(s.key, (sizes.get(s.key) ?? 0) + 1);

  const ids = new Map<string, number>();
  return skeletons.map((s) => {
    if (!ids.has(s.key)) ids.set(s.key, ids.size);
    return { template: s.text, group: ids.get(s.key)!, groupSize: sizes.get(s.key)!, distinct: s.distinct };
  });
}

// ---------------------------------------------------------------------------
// Description boilerplate
// ---------------------------------------------------------------------------

export type Boilerplate = {
  /** Share (0..1) of the description's lines that are repeated across the channel. */
  share: number;
  /** How many distinct repeated lines this description has. */
  repeatedCount: number;
  /** The most repeated of them (at most 3): the line as written (trimmed) and how many *other* videos repeat it. */
  repeated: { line: string; videos: number }[];
  /** Words in the lines that are not repeated, i.e. text written for this video. */
  ownWords: number;
};

const MAX_LINE_CHARS = 120;

function trimLine(line: string): string {
  const t = line.replace(SPACE_RE, " ").trim();
  return t.length > MAX_LINE_CHARS ? `${t.slice(0, MAX_LINE_CHARS - 1).trimEnd()}…` : t;
}

/**
 * For each description: which of its lines appear in at least half of the channel's descriptions (and in at
 * least 2 of them: links, socials, "subscribe" blocks, sponsor reads...), how many other videos repeat each,
 * and how many words are original. Lines are compared after normalize(), so link-only lines (which normalise
 * to nothing) are ignored. With fewer than 2 descriptions there is nothing to compare, so nothing is repeated.
 * Results line up with the input array.
 */
export function boilerplateDetails(descriptions: readonly string[]): Boilerplate[] {
  const lines = descriptions.map((d) =>
    (d ?? "")
      .split(/\r?\n/)
      .map((raw) => ({ raw, key: normalize(raw) }))
      .filter((l) => l.key.length > 0),
  );
  const compare = descriptions.length >= 2;

  const df = new Map<string, number>();
  if (compare) for (const ls of lines) for (const k of new Set(ls.map((l) => l.key))) df.set(k, (df.get(k) ?? 0) + 1);

  // At least half of the descriptions, and never fewer than 2: a line only one video has isn't shared.
  const needed = Math.max(2, descriptions.length / 2);
  return lines.map((ls) => {
    if (ls.length === 0) return { share: 0, repeatedCount: 0, repeated: [], ownWords: 0 };
    let shared = 0;
    let ownWords = 0;
    const repeated = new Map<string, { line: string; videos: number }>();
    for (const l of ls) {
      const count = compare ? (df.get(l.key) ?? 0) : 0;
      if (count >= needed) {
        shared++;
        if (!repeated.has(l.key)) repeated.set(l.key, { line: trimLine(l.raw), videos: count - 1 });
      } else {
        ownWords += l.key.split(" ").length;
      }
    }
    const top = [...repeated.values()].sort((a, b) => b.videos - a.videos); // stable: ties keep first-seen order
    return { share: shared / ls.length, repeatedCount: top.length, repeated: top.slice(0, 3), ownWords };
  });
}

/** For each description, the share (0..1) of its lines that are repeated across the channel (see boilerplateDetails). */
export function boilerplateShare(descriptions: readonly string[]): number[] {
  return boilerplateDetails(descriptions).map((b) => b.share);
}

// ---------------------------------------------------------------------------
// Nearest neighbours
// ---------------------------------------------------------------------------

export type Neighbour = { index: number; score: number };

/**
 * For each item (a text, or a MinHash signature from minhash()), the most similar *other* item.
 * Returns null for an item when no other item scores at least `threshold`. Ties go to the lowest index.
 * Texts are hashed with the default 128-hash signature.
 */
export function nearestNeighbours(
  items: readonly (string | Signature)[],
  threshold = 0,
): (Neighbour | null)[] {
  const sigs = items.map((it) => (typeof it === "string" ? minhash(it) : it));
  const best: (Neighbour | null)[] = sigs.map(() => null);

  const consider = (i: number, j: number, score: number) => {
    if (score < threshold || score <= 0) return;
    const cur = best[i];
    if (!cur || score > cur.score || (score === cur.score && j < cur.index)) best[i] = { index: j, score };
  };

  for (let i = 0; i < sigs.length; i++) {
    for (let j = i + 1; j < sigs.length; j++) {
      const score = estimateSimilarity(sigs[i], sigs[j]);
      consider(i, j, score);
      consider(j, i, score);
    }
  }
  return best;
}
