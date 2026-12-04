import type { Upload } from "@/lib/youtube";

export const DAY = 24 * 60 * 60 * 1000;
export const BASE = Date.parse("2026-06-01T12:00:00Z");

export function upload(i: number, over: Partial<Upload> = {}): Upload {
  return {
    videoId: `vid${String(i).padStart(8, "0")}`,
    title: `Unrelated title number ${i} about ${["tides", "radios", "cellos", "tomatoes", "maps", "tapes", "kites", "bridges"][i % 8]}`,
    description: `Unique description ${i} with its own words ${i * 31}.`,
    publishedAt: new Date(BASE - i * 9 * DAY).toISOString(),
    durationSec: 300 + i * 137,
    viewCount: 1000,
    thumbnailUrl: "",
    isShort: false,
    ...over,
  };
}

/** Six videos, three of which share one title pattern; the others are unrelated. */
export function templatedTitles(): Upload[] {
  return [
    upload(0, { title: "Top 3 Cats You Didn't Know" }),
    upload(1, { title: "Top 4 Dogs You Didn't Know" }),
    upload(2, { title: "Top 5 Owls You Didn't Know" }),
    upload(3, { title: "How tides actually work" }),
    upload(4, { title: "Restoring a 1970s radio" }),
    upload(5, { title: "Learning the cello at forty" }),
  ];
}

/** Eight videos with a sponsor block and links repeated in every description, plus a line of their own. */
export function repeatedDescriptions(): Upload[] {
  const block = "Sponsored by ExampleCo: use code TUBE for 10% off\nFollow me on Instagram\nBusiness: team@example.com";
  return Array.from({ length: 8 }, (_, i) =>
    upload(i, {
      title: ["Fixing a tap", "Sourdough woes", "Portugal by bike", "Cello at forty", "Soldering basics", "Old radios", "Balcony tomatoes", "Pallet shelves"][i],
      description: `${i === 0 ? "" : `What I learned in episode ${i} today.\n`}${block}`,
    }),
  );
}

/** Ten videos that all run about 10 minutes. */
export function sameLength(): Upload[] {
  const titles = ["Tap", "Starter", "Portugal", "Cello", "Solder", "Radio", "Tomatoes", "Tides", "Shelves", "Maps"];
  return titles.map((t, i) => upload(i, { title: `${t} diary`, durationSec: 600 + (i % 3) * 5, description: `About ${t} ${i * 17}` }));
}

/** Six videos uploaded within a few hours of each other, plus two from other weeks. */
export function burst(): Upload[] {
  const titles = ["Clip one", "Clip two", "Clip three", "Clip four", "Clip five", "Clip six", "Later thing", "Earlier thing"];
  return titles.map((t, i) =>
    upload(i, {
      title: `${t} ${["mountains", "rivers", "forests", "deserts", "glaciers", "islands", "caves", "lakes"][i]}`,
      publishedAt: new Date(i < 6 ? BASE - i * 3 * 60 * 60 * 1000 : BASE - (i + 3) * 7 * DAY).toISOString(),
      durationSec: 200 + i * 211,
    }),
  );
}
