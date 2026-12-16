/**
 * Appeal notes: a facts-only summary of what the creator changed since the first scan, for reading from while writing an
 * appeal. Pure TypeScript (no DB, no network). It never says a channel is original or compliant: every line is either a
 * date, a number the creator entered, or "TubeCheck found / did not find / could not check".
 */
import { problemState, type ActionItem } from "./actionItems";
import { bucketSummary, BUCKET_STATUS_LABEL, type BucketStatus } from "./bucketSummary";
import { POLICY_BUCKETS } from "./policy";
import { LEVEL_LABEL } from "./report";
import type { Level, RiskResult } from "./risk";
import { formatScanDate } from "./scanFormat";
import { EMAIL_BUCKET_LABEL, EMAIL_TYPE_LABEL, formatDay, type EmailDecode } from "./yppRules";

/** A saved scan as the notes need it. */
export type NotesScan = {
  id: string;
  scannedAt: string;
  score: number;
  level: Level;
  uploads: readonly { videoId: string; title: string }[];
  result: RiskResult;
};

export type NotesScanLine = { date: string; score: number; level: Level };
export type NotesItem = { title: string; ticked: string; detail: string };
export type NotesBucket = { name: string; status: BucketStatus; found: string; videos: string[] };

export type AppealNotes = {
  channelTitle: string;
  firstScan: NotesScanLine;
  /** The latest scan, or `null` when the channel has only been scanned once. */
  latestScan: NotesScanLine | null;
  /** Every item the creator ticked as done, oldest tick first, with the date of the tick. */
  ticked: NotesItem[];
  /** Ticked items the latest scan did not find (or that an earlier re-scan marked done itself). */
  verified: NotesItem[];
  /** Ticked items the latest scan still found, could not check, or that were ticked after it. */
  notVerified: NotesItem[];
  /** Buckets as of the latest scan (the first scan when there is no re-scan). */
  buckets: NotesBucket[];
  bucketsAsOf: string;
};

const BUCKET_FOUND: Record<BucketStatus, string> = {
  risk: "TubeCheck found a risk signal",
  ok: "TubeCheck did not find a risk signal",
  "not-checked": "TubeCheck did not check this",
};

const line = (s: NotesScan): NotesScanLine => ({ date: formatScanDate(s.scannedAt), score: Math.round(s.score), level: s.level });

/** `scans` oldest first. Returns `null` when there are none. */
export function buildAppealNotes(args: { channelTitle: string; scans: readonly NotesScan[]; items: readonly ActionItem[] }): AppealNotes | null {
  const { scans, items } = args;
  if (scans.length === 0) return null;
  const first = scans[0];
  const latest = scans[scans.length - 1];
  const rescanned = latest.id !== first.id;
  const latestDate = formatScanDate(latest.scannedAt);

  // Order by the day the creator ticked it (doneAt, or the scan date for items TubeCheck verified); undated ticks go last.
  const tickedAt = (i: ActionItem) => i.verifiedAt ?? i.doneAt ?? "";
  const done = items
    .filter((i) => i.status === "done")
    .sort((a, b) => (tickedAt(a) || "\uffff").localeCompare(tickedAt(b) || "\uffff") || a.key.localeCompare(b.key));
  const ticked: NotesItem[] = [];
  const verified: NotesItem[] = [];
  const notVerified: NotesItem[] = [];
  for (const item of done) {
    const when = item.doneAt ? formatScanDate(item.doneAt) : null;
    const base = { title: item.title, ticked: item.verifiedAt ? formatScanDate(item.verifiedAt) : (when ?? "date not recorded") };
    ticked.push({ ...base, detail: item.verifiedAt ? `Marked done by TubeCheck after the scan of ${base.ticked}.` : when ? `Ticked as done on ${when}.` : "Ticked as done (date not recorded)." });
    if (item.verifiedAt) {
      verified.push({ ...base, detail: `TubeCheck did not find this problem in the scan of ${base.ticked}.` });
      continue;
    }
    if (!rescanned) {
      notVerified.push({ ...base, detail: "TubeCheck has not re-scanned the channel since the first scan." });
    } else if (!item.doneAt) {
      notVerified.push({ ...base, detail: `The tick date was not recorded, so TubeCheck cannot say whether it came before the scan of ${latestDate}.` });
    } else if (item.doneAt > latest.scannedAt) {
      notVerified.push({ ...base, detail: `Ticked after the latest scan (${latestDate}); TubeCheck has not re-scanned since.` });
    } else {
      const state = problemState(item, latest.result);
      if (state === "cleared") verified.push({ ...base, detail: `TubeCheck did not find this problem in the scan of ${latestDate}.` });
      else if (state === "present") notVerified.push({ ...base, detail: `TubeCheck still found this problem in the scan of ${latestDate}.` });
      else notVerified.push({ ...base, detail: `TubeCheck could not check this in the scan of ${latestDate}.` });
    }
  }

  const titles = new Map<string, string>();
  for (const s of scans) for (const u of s.uploads) titles.set(u.videoId, u.title);
  const buckets = bucketSummary(latest.result, POLICY_BUCKETS).map((b) => ({
    name: b.name,
    status: b.status,
    found: BUCKET_FOUND[b.status],
    videos: b.drivingVideoIds.map((id) => titles.get(id) ?? id),
  }));

  return {
    channelTitle: args.channelTitle,
    firstScan: line(first),
    latestScan: rescanned ? line(latest) : null,
    ticked,
    verified,
    notVerified,
    buckets,
    bucketsAsOf: latestDate,
  };
}

/** The decoded YouTube email as lines for the top of the notes; `null` when there is nothing recognised to show. */
export function emailFacts(d: EmailDecode, emailDate: string): string[] | null {
  if (!d.ok || d.noMatch) return null;
  const out = [`Email dated ${formatDay(emailDate)}${d.type ? `: ${EMAIL_TYPE_LABEL[d.type]}` : ""}`];
  if (d.buckets.length > 0) out.push(`Policy bucket the email quotes: ${d.buckets.map((b) => EMAIL_BUCKET_LABEL[b]).join(", ")}`);
  if (d.deadline) {
    const left = d.deadline.daysLeft;
    const days = left < 0 ? "deadline passed" : left === 1 ? "1 day left" : `${left} days left`;
    out.push(`${d.deadline.label}: by ${formatDay(d.deadline.by)} (${days})`);
  }
  return out;
}

const scanText = (s: NotesScanLine) => `${s.date}, risk score ${s.score} out of 100 (${LEVEL_LABEL[s.level].toLowerCase()})`;

/** The notes as Markdown. `email` (from `emailFacts`) goes first when given. The email's own text is never included. */
export function appealNotesMarkdown(n: AppealNotes, email?: string[] | null): string {
  const out: string[] = [`# Appeal notes: ${n.channelTitle}`, ""];
  if (email && email.length > 0) out.push("## My YouTube email", "", ...email.map((l) => `- ${l}`), "");
  out.push("## Scans", "", `- First scan: ${scanText(n.firstScan)}`);
  if (n.latestScan) {
    out.push(`- Latest re-scan: ${scanText(n.latestScan)}`, `- Risk score, then → now: ${n.firstScan.score} → ${n.latestScan.score} (higher is riskier)`);
  } else {
    out.push("- No re-scan yet: TubeCheck has only scanned this channel once.");
  }
  const list = (heading: string, rows: NotesItem[], empty: string) => {
    out.push("", `## ${heading}`, "");
    if (rows.length === 0) out.push(empty);
    for (const r of rows) out.push(`- ${r.title}: ${r.detail}`);
  };
  list("Action items I ticked", n.ticked, "None ticked yet.");
  list("Verified by a re-scan", n.verified, "TubeCheck has not verified any ticked item.");
  list("Not verified", n.notVerified, "Nothing ticked is unverified.");
  out.push("", `## Policy buckets (scan of ${n.bucketsAsOf})`, "");
  for (const b of n.buckets) {
    out.push(`- ${b.name}: ${BUCKET_STATUS_LABEL[b.status]}. ${b.found}${b.videos.length > 0 ? `, mainly in: ${b.videos.join("; ")}` : ""}.`);
  }
  out.push("", "_Facts from TubeCheck scans and the creator's own ticks. Not affiliated with YouTube. Not a guarantee._", "");
  return out.join("\n");
}
