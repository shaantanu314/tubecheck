import { describe, expect, it } from "vitest";
import { POLICY_BUCKETS } from "./policy";
import { evidenceLines, fixFor, messageFor } from "./evidence";
import { avoidText, RISK_CONFIG, scoreChannel, type RiskResult } from "./risk";
import type { Upload } from "./youtube";

const DAY = 24 * 60 * 60 * 1000;
const BASE = Date.parse("2026-06-01T12:00:00Z");

function upload(i: number, title: string, over: Partial<Upload> = {}): Upload {
  return {
    videoId: `vid${String(i).padStart(8, "0")}`,
    title,
    description: `Unique description ${i}`,
    publishedAt: new Date(BASE - i * 9 * DAY).toISOString(),
    durationSec: 300 + i * 37,
    viewCount: 1000,
    thumbnailUrl: "",
    isShort: false,
    ...over,
  };
}

const id = (i: number) => `vid${String(i).padStart(8, "0")}`;
const status = (r: RiskResult, i: number) => r.videos.find((v) => v.videoId === id(i))!.breakdown.find((b) => b.signal === "shockTheme")!;
const reason = (r: RiskResult, i: number) => r.videos.find((v) => v.videoId === id(i))!.reasons.find((x) => x.signal === "shockTheme");
const channel = (titles: string[]) => scoreChannel({ uploads: titles.map((t, i) => upload(i, t)) });

const varied = [
  "Setting up a home server",
  "Why I switched editors",
  "Weekend baking: sourdough basics",
  "Reviewing three budget keyboards",
  "A walk through Lisbon",
  "Learning to solder",
  "Garden update: tomatoes",
  "Q&A with my brother",
];

describe("shockTheme signal", () => {
  it("fires when most titles are rescue / disaster formats, and never says anything about the video itself", () => {
    const titles = [
      "Puppy trapped in a storm drain",
      "Earthquake hits the coast",
      "Abandoned dog rescued",
      "Tsunami warning footage",
      "Explosion at the harbour",
      "Crying puppy rescue",
      "Weekend vlog",
      "Cooking pasta",
      "Q&A",
      "Desk setup",
    ];
    const r = channel(titles);
    for (const i of [0, 1, 2, 3, 4, 5]) expect(status(r, i).status, titles[i]).toBe("fired");
    for (const i of [6, 7, 8, 9]) expect(status(r, i).status, titles[i]).toBe("clear");
    const hit = reason(r, 0)!;
    expect(hit.evidence).toMatchObject({ signal: "shockTheme", themedVideos: 6, total: 10, celebrityDeath: false });
    expect(hit.message).toMatch(/title-level hint, not a judgment of the video/);
    expect(hit.message).toContain("6 of your 10 videos");
    const f = r.summary.findings.find((x) => x.signal === "shockTheme")!;
    expect(f.videosAffected).toBe(6);
    expect(f.headline).toMatch(/6 of your 10 titles repeat shock themes/);
    expect(f.headline).toMatch(/title-level hint/);
  });

  it("stays clear for one news video about an earthquake on a varied channel", () => {
    const r = channel(["Earthquake: what to do in the first minute", ...varied]);
    expect(status(r, 0).status).toBe("clear");
    expect(reason(r, 0)).toBeUndefined();
    // Even two themed titles are below the minimum of three videos.
    const two = channel(["Earthquake report", "Tsunami explained", ...varied.slice(0, 2)]);
    expect(two.videos.every((v) => v.breakdown.find((b) => b.signal === "shockTheme")!.status === "clear")).toBe(true);
    // And a themed share under the threshold stays clear.
    const few = channel(["Earthquake report", "Tsunami explained", "Wildfire safety", ...Array.from({ length: 12 }, (_, k) => `Plain video ${k}`)]);
    expect(few.videos.every((v) => v.breakdown.find((b) => b.signal === "shockTheme")!.status === "clear")).toBe(true);
  });

  it("gives 'RIP <Name>' titles extra weight and a specific message", () => {
    const titles = ["RIP Tom Hanks", "Famous Actor Dies At 80", "Sad news: singer passed away", "Hurricane footage", "Garden update", "Cooking", "Desk tour", "Q&A", "Bike repair", "Trip notes"];
    const r = channel(titles);
    const celeb = reason(r, 0)!;
    const plain = reason(r, 3)!;
    expect(celeb.evidence).toMatchObject({ celebrityDeath: true });
    expect(celeb.strength).toBeGreaterThan(plain.strength);
    expect(celeb.message).toMatch(/celebrity death/);
    expect(celeb.message).toMatch(/realistic fake deaths and disasters are explicitly not allowed/);
    expect(fixFor(celeb.evidence)).toMatch(/Never present a made-up death or disaster as real/);
    expect(fixFor(plain.evidence)).not.toMatch(/made-up/);
    expect(reason(r, 1)!.evidence).toMatchObject({ celebrityDeath: true }); // a death word and a name
    expect(reason(r, 2)!.evidence).toMatchObject({ celebrityDeath: false }); // no name
    expect(r.summary.findings.find((x) => x.signal === "shockTheme")!.headline).toMatch(/read[s]? like a celebrity death/);
  });

  it("matches RIP only in capitals, and common title words are not names", () => {
    const r = channel(["Rip the band-aid off", "How To Plan A Funeral", "RIP Tom Hanks", "Died Hard review", "Hurricane Season", "Cooking"]);
    expect(reason(r, 0)).toBeUndefined();
    expect(reason(r, 1)?.evidence).toMatchObject({ celebrityDeath: false });
    expect(reason(r, 2)?.evidence).toMatchObject({ celebrityDeath: true });
  });

  it("detects shock framing, and all-caps detection ignores short acronyms", () => {
    const titles = [
      "You won't believe what happened",
      "YOU WON’T BELIEVE THIS",
      "WATCH THIS NOW",
      "BREAKING: new update",
      "How NASA and the FBI test rockets",
      "AI and CIA and FBI explained",
      "Quiet vlog",
    ];
    const r = channel(titles);
    const terms = (i: number) => {
      const e = reason(r, i)?.evidence;
      return e && e.signal === "shockTheme" ? e.themes.map((t) => t.term) : [];
    };
    expect(terms(0)).toEqual(["you won't believe"]);
    expect(terms(1)).toEqual(["you won't believe"]); // curly apostrophe, all caps title already framed
    expect(terms(2)).toEqual(["all-caps title"]);
    expect(terms(3)).toEqual(["BREAKING"]);
    expect(terms(4)).toEqual([]);
    expect(terms(5)).toEqual([]);
    expect(status(r, 4).status).toBe("clear");
  });

  it("is case-insensitive for themes and uses whole words only", () => {
    const r = channel(["EARTHQUAKE news", "Tsunami news", "wildfire news", "crashing my own code", "Hurricanes explained", "Plain"]);
    expect(status(r, 0).status).toBe("fired");
    expect(status(r, 1).status).toBe("fired");
    expect(status(r, 2).status).toBe("fired");
    expect(status(r, 3).status).toBe("clear"); // "crashing" is not "crash"
    expect(status(r, 4).status).toBe("clear"); // "Hurricanes" is not "hurricane"
  });

  it("strength grows with the share of themed titles, up to full strength", () => {
    const some = channel(["Tsunami", "Earthquake", "Wildfire", ...Array.from({ length: 7 }, (_, k) => `Plain ${k}`)]); // 30%
    const most = channel(["Tsunami", "Earthquake", "Wildfire", "Explosion", "Hurricane", "Crash", "Plain 1", "Plain 2"]); // 75%
    expect(reason(some, 0)!.strength).toBeCloseTo(RISK_CONFIG.shockTheme.minShare / RISK_CONFIG.shockTheme.fullShare);
    expect(reason(most, 0)!.strength).toBe(1);
  });

  it("only looks at the newest uploads", () => {
    const old = Array.from({ length: 10 }, (_, k) => upload(100 + k, "Tsunami footage"));
    const fresh = Array.from({ length: RISK_CONFIG.shockTheme.recent }, (_, k) => upload(k, `Plain video ${k}`));
    const r = scoreChannel({ uploads: [...fresh, ...old] });
    expect(r.videos.every((v) => v.breakdown.find((b) => b.signal === "shockTheme")!.status === "clear")).toBe(true);
  });

  it("never crashes on empty or non-English titles and can always be checked", () => {
    const r = channel(["", "Землетрясение в городе", "地震のニュース 😀", "Plain"]);
    expect(r.videos.every((v) => v.breakdown.find((b) => b.signal === "shockTheme")!.status === "clear")).toBe(true);
    expect(scoreChannel({ uploads: [] }).summary.signalBreakdown.find((s) => s.signal === "shockTheme")).toBeDefined();
  });

  it("maps to the Off-putting bucket, with avoid and evidence text", () => {
    expect(POLICY_BUCKETS.find((b) => b.signals.includes("shockTheme"))!.id).toBe("off-putting");
    const r = channel(["Tsunami", "Earthquake", "Wildfire", "Plain"]);
    const e = reason(r, 0)!.evidence;
    expect(avoidText("shockTheme")).toMatch(/never present a made-up death or disaster as real/);
    expect(fixFor(e)).toMatch(/story arc/);
    expect(fixFor(e)).toMatch(/label fiction as fiction/);
    expect(fixFor(e)).toMatch(/stop repeating the same shock format/);
    expect(evidenceLines(e).join("\n")).toContain("Title theme: disaster (matched “tsunami”)");
    expect(messageFor(e)).toContain("disaster (“tsunami”)");
    expect(r.summary.avoid.map((a) => a.signal)).toContain("shockTheme");
  });
});
