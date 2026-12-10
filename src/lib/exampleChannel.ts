/**
 * The /example report: a bundled fixture for a clearly fictional channel, run through the real scoring.
 *
 * Nothing here comes from YouTube. The channel, its ID, the video IDs, titles and descriptions are all invented,
 * and there are no thumbnail images (only invented hashes), so the page needs no API call, no database and no images from anywhere. Pure
 * TypeScript: it runs the same code path as a real scan, so the example always shows what the report really does.
 *
 * When a new signal lands, add what it needs to this fixture (see the `no-data` note below).
 */
import { scoreChannel, type CaptionMetrics, type RiskResult } from "./risk";
import type { Upload } from "./youtube";

export const EXAMPLE_CHANNEL_TITLE = "Bramble & Thistle Garden Facts (example)";

/** The made-up channel's About text, so the About card has something to check (it mentions mass production on purpose). */
export const EXAMPLE_ABOUT = "Garden facts, uploaded daily. New videos every day, 24/7.";

/** Obviously not a real channel ID: "UC" + 22 characters, but spelled out. */
export const EXAMPLE_CHANNEL_ID = "UCEXAMPLE_FICTIONAL_0000";

/** The newest upload; everything else is placed before it. */
const NEWEST = Date.parse("2026-11-20T15:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const videoId = (i: number) => `exmpl_${String(i + 1).padStart(5, "0")}`; // 11 characters, never a real ID

/**
 * Fourteen videos built from one title template ("Top # * You Didn't Know"), with the same sponsor block, about the
 * same length and near-identical scripts. Each subject is a word no other title uses, so they share one skeleton.
 */
const TEMPLATED = [
  "Top 5 Wrens You Didn't Know",
  "Top 7 Brambles You Didn't Know",
  "Top 6 Dragonflies You Didn't Know",
  "Top 8 Toadstools You Didn't Know",
  "Top 5 Cowslips You Didn't Know",
  "Top 9 Hawkmoths You Didn't Know",
  "Top 4 Liverworts You Didn't Know",
  "Top 10 Earthworms You Didn't Know",
  "Top 6 Bumblebees You Didn't Know",
  "Top 7 Slugs You Didn't Know",
  "Top 5 Bracken You Didn't Know",
  "Top 8 Acorns You Didn't Know",
  "Top 6 Nettles You Didn't Know",
  "Top 9 Voles You Didn't Know",
];

/** Videos with their own subject, length and wording. */
const ORIGINAL = [
  "I let my lawn grow for a whole summer: what came up",
  "Building a hedgehog house from fallen oak",
  "Why my sourdough starter smells like pears",
  "A walk through the walled garden in the rain",
  "Planting 300 bulbs in one weekend, with a blister report",
  "The robin that adopted my greenhouse",
  "Reviewing every trowel I own",
  "Q&A: your questions about clay soil",
  "Pruning the old apple tree, step by step",
  "What the frost did to my dahlias",
  "Seed swap day at the village hall",
  "Fixing a leaking water butt with a bicycle inner tube",
  "Ten years of this allotment, in photos",
  "Foraging for sloes with my neighbour",
  "How I label seedlings so I stop mixing them up",
  "A quiet hour with the beehives",
  "Trying a no-dig bed: month three",
  "Wet-weather jobs for a greenhouse",
  "Saving seed from the sweet peas",
  "My notes on growing leeks, mistakes included",
  "Visiting a hedge-laying competition",
  "Why I stopped buying peat compost",
  "The pond three years on",
  "Autumn tidy-up, minus the fuss",
  "Splitting the rhubarb crown",
  "What I would tell my first-year gardener self",
];

const SPONSOR_BLOCK = [
  "Sponsored by ExampleSeeds (an invented company): use code THISTLE for 10% off",
  "Follow Bramble & Thistle on Instagram: @example_only",
  "Business enquiries: hello@example.invalid",
];

/** The templated videos reuse footage and say so in a disclaimer: the reused-content wording signal picks that up. */
const CREDIT_LINE = "All footage credits to the Example Wildlife Archive. No copyright infringement intended.";

const OWN_LINE = [
  "The notes and the full plant list are below.",
  "Thanks for watching, and for the comments on the last one.",
  "Everything here was shot this week in my own garden.",
];

/** Newest first: a burst of six templated videos, then originals and templated ones mixed. */
const ORDER: ("t" | "o")[] = [
  ..."tttttt",
  ..."oooooooo",
  ..."tttttttt",
  ..."oooooooooooooooooo",
].map((c) => c as "t" | "o");

/**
 * Invented 16-hex thumbnail hashes (not hashes of any image, there are no images here). The templated videos share one
 * hash with a few bits flipped each, as a reused layout would, and so do the originals that carry the sponsor block
 * (the same frame reused); the rest get unrelated ones.
 */
const TEMPLATE_HASH = "e0e0c3c3f0f0e0e0";

function templatedHash(n: number): string {
  // Flip 0 to 3 low bits of one hex digit: always within a Hamming distance of 3 of the shared hash.
  const digit = n % 16;
  const mask = [0, 1, 2, 4, 3, 5, 6, 7][n % 8];
  const chars = TEMPLATE_HASH.split("");
  chars[digit] = (parseInt(chars[digit], 16) ^ mask).toString(16);
  return chars.join("");
}

function originalHash(n: number): string {
  // A small deterministic generator (xorshift32), run twice for 64 bits.
  let x = (0x9e3779b1 * (n + 1)) >>> 0 || 1;
  const next = () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x;
  };
  for (let k = 0; k < 4; k++) next();
  return next().toString(16).padStart(8, "0") + next().toString(16).padStart(8, "0");
}

function buildUploads(): { uploads: Upload[]; captions: CaptionMetrics[] } {
  const uploads: Upload[] = [];
  const captions: CaptionMetrics[] = [];

  // Video index of each templated video, so each can point at another one as its closest script.
  const templatedAt = ORDER.flatMap((kind, i) => (kind === "t" ? [i] : []));

  let publishedAt = NEWEST;
  let t = 0;
  let o = 0;
  ORDER.forEach((kind, i) => {
    const id = videoId(i);
    if (kind === "t") {
      const title = TEMPLATED[t];
      // The first six went up within one day, 2 hours apart; the rest weekly.
      publishedAt = i < 6 ? NEWEST - i * 2 * HOUR : publishedAt - 6 * DAY;
      const neighbour = videoId(templatedAt[(t + 1) % templatedAt.length]);
      uploads.push({
        videoId: id,
        title,
        description: `Today we go through the list, one by one.\n${CREDIT_LINE}\n${SPONSOR_BLOCK.join("\n")}`,
        publishedAt: new Date(publishedAt).toISOString(),
        // Every one about ten minutes, except the last two, which run longer and say something a little different.
        durationSec: t >= 12 ? 900 : 600 + ((t * 7) % 21) - 10,
        viewCount: 18_000 + ((t * 7919) % 41_000),
        thumbnailUrl: "",
        thumbHash: templatedHash(t),
        isShort: false,
      });
      captions.push({ videoId: id, wordsPerMinute: 150 + (t % 5), transcriptNeighbour: t >= 12 ? 0.52 : 0.72 + (t % 4) * 0.04, transcriptNeighbourId: neighbour });
      t++;
    } else {
      const title = ORIGINAL[o];
      publishedAt = publishedAt - (5 + (o % 4)) * DAY;
      // Some originals reuse the sponsor block too, so the lines repeat across more than half the channel.
      const sponsored = o % 3 !== 1 && o < 20;
      uploads.push({
        videoId: id,
        title,
        description: `${title}. ${OWN_LINE[o % 3]}${sponsored ? `\n${SPONSOR_BLOCK.join("\n")}` : ""}`,
        publishedAt: new Date(publishedAt).toISOString(),
        durationSec: 420 + ((o * 397) % 420), // 7 to 14 minutes
        viewCount: 2_000 + ((o * 6151) % 32_000),
        thumbnailUrl: "",
        thumbHash: sponsored ? templatedHash(o + 3) : originalHash(o),
        isShort: false,
      });
      captions.push({ videoId: id, wordsPerMinute: 120 + ((o * 11) % 40), transcriptNeighbour: 0.08 + ((o * 13) % 20) / 100, transcriptNeighbourId: null });
      o++;
    }
  });
  return { uploads, captions };
}

const built = buildUploads();

export const EXAMPLE_UPLOADS: readonly Upload[] = built.uploads;
export const EXAMPLE_CAPTIONS: readonly CaptionMetrics[] = built.captions;

/**
 * Scored by the real `scoreChannel`. `aiHost` is left out on purpose: we don't know whether this made-up channel uses
 * an AI voice, so that signal shows as "no data" and the example shows what the report says about it.
 */
export function exampleResult(): RiskResult {
  return scoreChannel({ uploads: EXAMPLE_UPLOADS, captions: EXAMPLE_CAPTIONS, studio: [] });
}
