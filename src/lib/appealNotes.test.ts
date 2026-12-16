import { describe, expect, it } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import type { ActionItem } from "./actionItems";
import { appealNotesMarkdown, buildAppealNotes, emailFacts, type NotesScan } from "./appealNotes";
import type { RiskResult } from "./risk";
import { decodeEmail } from "./yppRules";

const clone = <T,>(x: T): T => structuredClone(x);

function scan(id: string, scannedAt: string, score: number, r: RiskResult = result): NotesScan {
  return { id, scannedAt, score, level: score >= 55 ? "high" : score >= 30 ? "medium" : "low", uploads, result: r };
}

/** The same channel after the title problem went away: the signal was checked and fired on no video. */
function fixed(): RiskResult {
  const r = clone(result);
  r.summary.signalBreakdown = r.summary.signalBreakdown.map((s) => ({ ...s, videosFired: 0 }));
  r.videos[0].reasons = [];
  return r;
}

function item(over: Partial<ActionItem>): ActionItem {
  return {
    id: "i1",
    channelId: "UCa",
    key: "plan:titleTemplate",
    signal: "titleTemplate",
    signals: ["titleTemplate"],
    videoIds: ["vid00000001"],
    title: "Rewrite the shared title template",
    detail: "",
    impact: 12,
    status: "done",
    note: "",
    createdAt: "2026-11-28T10:00:00Z",
    doneAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    ...over,
  };
}

const first = scan("a", "2026-11-28T10:00:00Z", 72);

describe("buildAppealNotes", () => {
  it("returns null for a channel with no readable scan", () => {
    expect(buildAppealNotes({ channelTitle: "T", scans: [], items: [] })).toBeNull();
  });

  it("without a re-scan: one scan line, ticked items listed as not verified", () => {
    const n = buildAppealNotes({ channelTitle: "My Channel", scans: [first], items: [item({})] })!;
    expect(n.firstScan).toEqual({ date: "28 Nov 2026", score: 72, level: "high" });
    expect(n.latestScan).toBeNull();
    expect(n.ticked).toEqual([{ title: "Rewrite the shared title template", ticked: "1 Dec 2026", detail: "Ticked as done on 1 Dec 2026." }]);
    expect(n.verified).toEqual([]);
    expect(n.notVerified[0].detail).toMatch(/has not re-scanned/);
    expect(appealNotesMarkdown(n)).toContain("No re-scan yet");
  });

  it("with a re-scan: splits ticked items into verified and not verified, and lists every bucket", () => {
    const later = scan("b", "2026-12-06T10:00:00Z", 44, fixed());
    const items = [
      item({ id: "1" }),
      item({ id: "2", key: "plan:descriptionBoilerplate", signal: "descriptionBoilerplate", signals: ["descriptionBoilerplate"], title: "Rewrite descriptions", doneAt: "2026-12-02T10:00:00Z", updatedAt: "2026-12-02T10:00:00Z" }),
      item({ id: "3", key: "video:vid00000001", title: "Fix one video", verifiedAt: "2026-12-06T10:00:00Z", doneAt: undefined, updatedAt: "2026-12-06T10:00:01Z" }),
      item({ id: "4", key: "plan:titleTemplate", title: "Ticked late", doneAt: "2026-12-07T10:00:00Z", updatedAt: "2026-12-07T10:00:00Z" }),
      item({ id: "5", status: "todo", title: "Not ticked" }),
      item({ id: "6", status: "wont_fix", title: "Skipped" }),
    ];
    const n = buildAppealNotes({ channelTitle: "My Channel", scans: [first, later], items })!;
    expect(n.latestScan).toEqual({ date: "6 Dec 2026", score: 44, level: "medium" });
    expect(n.ticked.map((t) => t.title)).toEqual(["Rewrite the shared title template", "Rewrite descriptions", "Fix one video", "Ticked late"]);
    expect(n.verified.map((t) => t.title)).toEqual(["Rewrite the shared title template", "Fix one video"]);
    expect(n.verified[0].detail).toBe("TubeCheck did not find this problem in the scan of 6 Dec 2026.");
    expect(n.notVerified.map((t) => t.title)).toEqual(["Rewrite descriptions", "Ticked late"]);
    expect(n.notVerified[0].detail).toBe("TubeCheck could not check this in the scan of 6 Dec 2026.");
    expect(n.notVerified[1].detail).toMatch(/Ticked after the latest scan/);
    expect(n.buckets.length).toBeGreaterThan(0);
    expect(n.buckets.every((b) => b.found.startsWith("TubeCheck "))).toBe(true);
  });

  it("lists an item the re-scan still found as not verified", () => {
    const n = buildAppealNotes({ channelTitle: "T", scans: [first, scan("b", "2026-12-06T10:00:00Z", 70)], items: [item({})] })!;
    expect(n.verified).toEqual([]);
    expect(n.notVerified[0].detail).toBe("TubeCheck still found this problem in the scan of 6 Dec 2026.");
  });

  it("dates the tick from doneAt, not updatedAt, which a re-scan or note edit moves", () => {
    const later = scan("b", "2026-12-06T10:00:00Z", 70);
    // ticked 1 Dec; the 6 Dec re-scan (and a note edit on 8 Dec) bumped updatedAt past the latest scan
    const n = buildAppealNotes({ channelTitle: "T", scans: [first, later], items: [item({ updatedAt: "2026-12-08T10:00:00Z" })] })!;
    expect(n.ticked).toEqual([{ title: "Rewrite the shared title template", ticked: "1 Dec 2026", detail: "Ticked as done on 1 Dec 2026." }]);
    expect(n.notVerified[0].detail).toBe("TubeCheck still found this problem in the scan of 6 Dec 2026.");
    expect(n.notVerified[0].detail).not.toMatch(/Ticked after/);
  });

  it("orders ticks by doneAt and says when the date was not recorded", () => {
    const later = scan("b", "2026-12-06T10:00:00Z", 44, fixed());
    const items = [
      item({ id: "1", title: "No date", doneAt: undefined, updatedAt: "2026-11-29T10:00:00Z" }),
      item({ id: "2", key: "plan:descriptionBoilerplate", title: "Second", doneAt: "2026-12-03T10:00:00Z", updatedAt: "2026-11-30T10:00:00Z" }),
      item({ id: "3", key: "video:vid00000001", title: "First", doneAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-09T10:00:00Z" }),
    ];
    const n = buildAppealNotes({ channelTitle: "T", scans: [first, later], items })!;
    expect(n.ticked.map((t) => t.title)).toEqual(["First", "Second", "No date"]);
    expect(n.ticked[2]).toEqual({ title: "No date", ticked: "date not recorded", detail: "Ticked as done (date not recorded)." });
    expect(n.notVerified.find((t) => t.title === "No date")?.detail).toMatch(/tick date was not recorded/);
  });

  it("states facts only", () => {
    const later = scan("b", "2026-12-06T10:00:00Z", 44, fixed());
    const n = buildAppealNotes({ channelTitle: "T", scans: [first, later], items: [item({})] })!;
    const md = appealNotesMarkdown(n);
    expect(md).toContain("Risk score, then → now: 72 → 44");
    expect(md).not.toMatch(/(this channel is|your channel is|is original)/i);
    expect(md).toContain("Not a guarantee");
  });

  it("puts the decoded email, its bucket, deadline and days left at the top of the Markdown", () => {
    const d = decodeEmail("Your channel is scheduled for suspension from the YouTube Partner Program because of reused content.", "2026-12-05", new Date("2026-12-10T15:00:00Z"));
    const facts = emailFacts(d, "2026-12-05")!;
    expect(facts.join("\n")).toMatch(/Scheduled suspension/);
    expect(facts.join("\n")).toMatch(/by 12 Dec 2026 \(2 days left\)/);
    const n = buildAppealNotes({ channelTitle: "T", scans: [first], items: [] })!;
    const md = appealNotesMarkdown(n, facts);
    expect(md.indexOf("## My YouTube email")).toBeGreaterThan(-1);
    expect(md.indexOf("## My YouTube email")).toBeLessThan(md.indexOf("## Scans"));
    expect(appealNotesMarkdown(n)).not.toContain("My YouTube email");
  });

  it("leaves the email out when it was not recognised", () => {
    expect(emailFacts(decodeEmail("hello", "2026-12-05", new Date("2026-12-10T15:00:00Z")), "2026-12-05")).toBeNull();
    expect(emailFacts({ ok: false, error: "x" }, "2026-12-05")).toBeNull();
  });
});
