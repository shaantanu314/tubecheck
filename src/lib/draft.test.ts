import { describe, expect, it } from "vitest";
import { DRAFT_VIDEO_ID, draftToMarkdown, projectDraft, type DraftScan } from "./draft";
import type { Upload } from "./youtube";

const DAY = 24 * 60 * 60 * 1000;
const BASE = Date.parse("2026-06-01T12:00:00Z");
const NOW = new Date(BASE + 3 * DAY).toISOString();

function upload(i: number, over: Partial<Upload> = {}): Upload {
  return {
    videoId: `vid${String(i).padStart(8, "0")}`,
    title: `Title ${i}`,
    description: `Unique description ${i}`,
    publishedAt: new Date(BASE - i * 9 * DAY).toISOString(),
    durationSec: 300 + i * 97,
    viewCount: 1000,
    thumbnailUrl: "",
    isShort: false,
    ...over,
  };
}

const TOPICS = [
  "Fixing a leaking tap in an old bathroom",
  "Why sourdough starter fails in winter",
  "Cycling across Portugal with a broken derailleur",
  "Learning the cello at forty",
  "A beginner's guide to soldering circuit boards",
  "Restoring a 1970s radio",
  "Growing tomatoes on a tiny balcony",
  "How tides actually work",
];

/** A varied channel, one distinct script per video. */
function varied(): DraftScan {
  const uploads = TOPICS.map((t, i) =>
    upload(i, { title: t, description: `We look at ${t.toLowerCase()} and what went wrong.\nThanks for watching ${i}.` }),
  );
  const transcripts: Record<string, string> = {};
  uploads.forEach((u, i) => {
    transcripts[u.videoId] =
      `Welcome back everyone today we spend a long time on ${TOPICS[i].toLowerCase()} and the surprising things that went wrong in step ${i} ` +
      `and what I would change next time, with measurements ${i * 7} and notes about tools ${"abcdefgh"[i]} that surprised me during the whole project`;
  });
  return { uploads, transcripts };
}

/** A templated channel: one title skeleton and one shared description. */
function templated(): DraftScan {
  const animals = ["Cats", "Dogs", "Owls", "Frogs", "Bats", "Foxes", "Seals", "Otters"];
  const uploads = animals.map((a, i) =>
    upload(i, {
      title: `Top ${i + 3} ${a} You Didn't Know`,
      description: "Subscribe for more!\nFollow us on everything\nAll clips belong to their owners",
    }),
  );
  return { uploads, transcripts: {} };
}

describe("projectDraft", () => {
  it("flags an identical script and projects a higher channel score", () => {
    const scan = varied();
    const copied = scan.transcripts[scan.uploads[2].videoId];
    const p = projectDraft(scan, { title: "A brand new unrelated idea about gardens", description: "", script: copied, publishedAt: NOW });
    expect(p.transcript.status).toBe("checked");
    expect(p.transcript.closest?.videoId).toBe(scan.uploads[2].videoId);
    expect(p.transcript.closest?.similarity).toBeGreaterThan(0.9);
    expect(p.suggestions.join(" ")).toMatch(/similar to “Cycling across Portugal.*Change the angle or the structure, not just the words/);
    expect(p.score.projected).toBeGreaterThan(p.score.current);
    expect(p.score.delta).toBe(p.score.projected - p.score.current);
    expect(p.suggestions.join(" ")).toMatch(/raise your channel score from/);
  });

  it("detects a draft title that follows the channel's title template", () => {
    const scan = templated();
    const p = projectDraft(scan, { title: "Top 12 Weasels You Didn't Know", description: "", script: "", publishedAt: NOW });
    expect(p.title.matchesTemplate).toBe(true);
    expect(p.title.templateCount).toBe(8);
    expect(p.title.template).toContain("top #");
    expect(p.suggestions.join(" ")).toMatch(/same template as 8 of your videos/);
  });

  it("counts description lines that repeat across the channel", () => {
    const scan = templated();
    const description = "Subscribe for more!\nFollow us on everything\nAll clips belong to their owners\nOne fresh line about this video";
    const p = projectDraft(scan, { title: "Weasels", description, script: "", publishedAt: NOW });
    expect(p.description.lines).toBe(4);
    expect(p.description.boilerplateLines).toBe(3);
    expect(p.description.closest?.similarity).toBeGreaterThan(0);
    expect(p.suggestions.join(" ")).toMatch(/3 of 4 description lines are repeated/);
  });

  it("reports a unique draft as its own video, with no score increase", () => {
    const scan = varied();
    const p = projectDraft(scan, {
      title: "What I learned from keeping bees all summer",
      description: "A diary of one summer with two hives, the stings, the honey and the mistakes.",
      script:
        "In June we collected the first swarm from a neighbour's garden and learned how little we knew about bees, smoke and patience, and then the honey came.",
      publishedAt: NOW,
    });
    expect(p.transcript.status).toBe("checked");
    expect(p.transcript.closest?.similarity ?? 0).toBeLessThan(0.2);
    expect(p.title.matchesTemplate).toBe(false);
    expect(p.score.delta).toBeLessThanOrEqual(0);
    expect(p.suggestions).toEqual(["Nothing in this draft repeats your channel's patterns. It reads as its own video."]);
    expect(p.notes).toEqual([]);
  });

  it("degrades to title and description when no transcripts were uploaded, and says so", () => {
    const scan: DraftScan = { uploads: varied().uploads, transcripts: {} };
    const p = projectDraft(scan, {
      title: "Fixing a leaking tap in an old bathroom",
      description: "We look at fixing a leaking tap in an old bathroom and what went wrong.\nThanks for watching 0.",
      script: "Some script that cannot be compared because no transcripts exist for this channel at all.",
      publishedAt: NOW,
    });
    expect(p.transcript.status).toBe("no-transcripts");
    expect(p.transcript.closest).toBeNull();
    expect(p.notes.join(" ")).toMatch(/No transcripts were added.*title and description only/);
    expect(p.title.closest?.similarity).toBe(1);
    expect(p.title.closest?.videoId).toBe(scan.uploads[0].videoId);
    expect(p.suggestions.join(" ")).toMatch(/similar to “Fixing a leaking tap/);
  });

  it("says when no script was added", () => {
    const p = projectDraft(varied(), { title: "Something new", description: "", script: "  ", publishedAt: NOW });
    expect(p.transcript.status).toBe("no-script");
    expect(p.notes.join(" ")).toMatch(/No script was added/);
  });

  it("handles an empty draft without changing the score", () => {
    const p = projectDraft(varied(), { title: "", description: "", script: "", publishedAt: NOW });
    expect(p.hasInput).toBe(false);
    expect(p.score.delta).toBe(0);
    expect(p.notes).toEqual(["Add a title, a description or a script to check."]);
  });

  it("never mutates the scan and never leaks the draft id into results", () => {
    const scan = varied();
    const before = JSON.stringify(scan);
    const p = projectDraft(scan, { title: "x y z", description: "d", script: "a script of a few words here", publishedAt: NOW });
    expect(JSON.stringify(scan)).toBe(before);
    expect(JSON.stringify(p)).not.toContain(DRAFT_VIDEO_ID);
  });

  it("is deterministic and copies as Markdown", () => {
    const scan = templated();
    const draft = { title: "Top 12 Weasels You Didn't Know", description: "Subscribe for more!", script: "", publishedAt: NOW };
    const a = projectDraft(scan, draft);
    expect(projectDraft(scan, draft)).toEqual(a);
    const md = draftToMarkdown(a);
    expect(md).toContain("# Draft check");
    expect(md).toContain(`Channel score: ${a.score.current} now, ${a.score.projected} if published`);
  });
});
