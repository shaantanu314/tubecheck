/**
 * YouTube Partner Program (YPP) rules as data, plus the pure functions that use them.
 *
 * Pure TypeScript (no DB, no network, no clock unless a date is passed in), so it runs in the browser and every
 * result is testable for any date. The numbers and windows below are what YouTube and creator reports said on
 * `lastVerified`; when YouTube changes them, change them here and nowhere else. Always an estimate, never a promise.
 */

export const YPP_RULES = {
  /** When the numbers below were last checked against the sources. */
  lastVerified: "2026-12-04",
  /** First day the higher thresholds apply to new applicants (UTC). Existing partners are unaffected. */
  changeDate: "2027-02-01",
  sources: [
    { label: "YouTube Help: YPP eligibility", url: "https://support.google.com/youtube/answer/12843009" },
    { label: "Reused content rejections: 21 / 30 / 90-day windows", url: "https://air.io/en/youtube-hacks/reused-content-monetization-rejected" },
  ],
  /** What a new applicant needs: subscribers AND (watch hours OR Shorts views). */
  today: { subscribers: 1_000, watchHours: 4_000, shortsViews: 10_000_000 },
  from2027: { subscribers: 1_000, watchHours: 8_000, shortsViews: 20_000_000 },
  windows: {
    /** Days after the rejection email in which an appeal can be sent. */
    appealDays: 21,
    /** Days to wait before reapplying after a first rejection. */
    reapplyFirstDays: 30,
    /** Days to wait after a later rejection or a rejected appeal. */
    reapplyLaterDays: 90,
    /** How long an appeal decision usually takes. */
    appealDecisionDays: 14,
  },
  /** Shown with every result. */
  notice: "Based on YouTube's published rules and creator reports. Not affiliated with YouTube. Not a guarantee of approval.",
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight UTC of a "YYYY-MM-DD" string; `null` when it isn't a real calendar date. */
export function parseIsoDate(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? t : null;
}

/** "YYYY-MM-DD" in UTC. */
export function isoDay(time: number | Date): string {
  return new Date(time).toISOString().slice(0, 10);
}

/** "1 Feb 2027". */
export function formatDay(iso: string): string {
  const t = parseIsoDate(iso);
  if (t === null) return iso;
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

const startOfDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const changeTime = parseIsoDate(YPP_RULES.changeDate) as number;

/** True until the higher thresholds start (`changeDate`, UTC). Date-driven: nothing to switch off by hand. */
export function newThresholdsPending(date: Date): boolean {
  return Number.isFinite(date.getTime()) && startOfDay(date) < changeTime;
}

/** Whole days from `date` until the higher thresholds start; `null` once they do. */
export function daysUntilChange(date: Date): number | null {
  return newThresholdsPending(date) ? Math.round((changeTime - startOfDay(date)) / DAY_MS) : null;
}

// ---------------------------------------------------------------------------
// Thresholds
// ---------------------------------------------------------------------------

/** What the creator typed; `null` = left empty. */
export type YppInputs = { subscribers: number | null; watchHours: number | null; shortsViews: number | null };

export type Gap = { needed: number; have: number | null; /** How much is still missing; 0 once reached, `null` when not entered. */ missing: number | null };

export type TierGap = {
  subscribers: Gap;
  watchHours: Gap;
  shortsViews: Gap;
  /** Subscribers reached AND (watch hours OR Shorts views reached). `null` while a needed number is missing. */
  meets: boolean | null;
};

const gap = (needed: number, have: number | null): Gap => ({
  needed,
  have,
  missing: have === null ? null : Math.max(0, needed - have),
});

function tierGap(rules: { subscribers: number; watchHours: number; shortsViews: number }, inputs: YppInputs): TierGap {
  const subscribers = gap(rules.subscribers, inputs.subscribers);
  const watchHours = gap(rules.watchHours, inputs.watchHours);
  const shortsViews = gap(rules.shortsViews, inputs.shortsViews);
  // True once subscribers and one of the two paths are reached; false once something is known to fall short (the
  // subscribers, or both paths); otherwise not known yet.
  const path = [watchHours.missing, shortsViews.missing];
  let meets: boolean | null = null;
  if (subscribers.missing === 0 && path.includes(0)) meets = true;
  else if ((subscribers.missing !== null && subscribers.missing > 0) || path.every((m) => m !== null && m > 0)) meets = false;
  return { subscribers, watchHours, shortsViews, meets };
}

export type ThresholdGap = {
  /** The thresholds in force on `date`. */
  now: TierGap;
  /** The higher thresholds, only while they are still ahead. */
  next: TierGap | null;
  daysUntilChange: number | null;
};

/** Compares the numbers with the thresholds in force on `date` and, before 1 Feb 2027, with the higher ones after it. */
export function thresholdGap(inputs: YppInputs, date: Date): ThresholdGap {
  const pending = newThresholdsPending(date);
  return {
    now: tierGap(pending ? YPP_RULES.today : YPP_RULES.from2027, inputs),
    next: pending ? tierGap(YPP_RULES.from2027, inputs) : null,
    daysUntilChange: daysUntilChange(date),
  };
}

const n = (x: number) => x.toLocaleString("en-US");

/** "You need 1,240 more hours to apply before 1 Feb 2027; 5,240 after." One line per measure, empty when nothing is entered. */
export function gapLines(inputs: YppInputs, date: Date): string[] {
  const g = thresholdGap(inputs, date);
  const lines: string[] = [];
  const measures = [
    { key: "subscribers", noun: "subscribers" },
    { key: "watchHours", noun: "watch hours" },
    { key: "shortsViews", noun: "Shorts views" },
  ] as const;
  for (const { key, noun } of measures) {
    const now = g.now[key];
    if (now.missing === null) continue;
    const next = g.next?.[key];
    const day = formatDay(YPP_RULES.changeDate);
    if (!next || next.missing === null) {
      lines.push(now.missing === 0 ? `You have enough ${noun}.` : `You need ${n(now.missing)} more ${noun}.`);
    } else if (now.missing === 0 && next.missing === 0) {
      lines.push(`You have enough ${noun}, before and after ${day}.`);
    } else if (now.missing === 0) {
      lines.push(`You have enough ${noun} to apply before ${day}; after it you need ${n(next.missing)} more.`);
    } else {
      lines.push(`You need ${n(now.missing)} more ${noun} to apply before ${day}; ${n(next.missing)} after.`);
    }
  }
  return lines;
}

/** Turns what was typed into a count: "1,240" → 1240; blank → null; anything else (negative, text, 1.5e3) → "invalid". */
export function parseCount(raw: string): number | null | "invalid" {
  const t = raw.replace(/[,\s]/g, "");
  if (t === "") return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return "invalid";
  const x = Number(t);
  return Number.isFinite(x) && x <= 1e12 ? x : "invalid";
}

// ---------------------------------------------------------------------------
// Rejections
// ---------------------------------------------------------------------------

export const REJECTION_TYPES = ["reused", "inauthentic", "other"] as const;
export type RejectionType = (typeof REJECTION_TYPES)[number];
export const REJECTION_LABEL: Record<RejectionType, string> = {
  reused: "Reused content",
  inauthentic: "Inauthentic content",
  other: "Something else",
};

export type RejectionInput = {
  type: RejectionType;
  /** This is the first rejection of the channel. */
  first: boolean;
  /** An appeal was already sent and rejected. */
  appealRejected: boolean;
  /** Date of the rejection email, "YYYY-MM-DD". */
  emailDate: string;
};

export type RejectionDates =
  | {
      ok: true;
      /** Last day to appeal ("YYYY-MM-DD"); `null` when an appeal was already rejected. */
      appealBy: string | null;
      /** Days left to appeal today (0 = last day); `null` when there is no appeal window, negative once it has passed. */
      appealDaysLeft: number | null;
      reapplyDays: 30 | 90;
      /** Earliest day to reapply ("YYYY-MM-DD"). */
      reapplyOn: string;
      /** One line on what to do now. */
      whatToDo: string;
      /** Extra caution for rejections that aren't about reused / inauthentic content. */
      note: string | null;
    }
  | { ok: false; error: string };

const addDays = (t: number, days: number) => t + days * DAY_MS;

/**
 * The appeal-by and earliest reapply dates for a rejection, and one line on what to do now.
 * `today` is passed in so the result is the same in tests and on screen.
 */
export function rejectionDates(input: RejectionInput, today: Date = new Date()): RejectionDates {
  const sent = parseIsoDate(input.emailDate);
  if (sent === null) return { ok: false, error: "Enter the date of the email as a real date." };
  if (!Number.isFinite(today.getTime())) return { ok: false, error: "Today's date isn't available." };
  const now = startOfDay(today);
  if (sent > now) return { ok: false, error: "That date is in the future. Enter the date the email arrived." };

  const w = YPP_RULES.windows;
  const reapplyDays = input.first && !input.appealRejected ? w.reapplyFirstDays : w.reapplyLaterDays;
  const reapplyOn = isoDay(addDays(sent, reapplyDays));
  const appealBy = input.appealRejected ? null : isoDay(addDays(sent, w.appealDays));
  const appealDaysLeft = appealBy === null ? null : Math.round((addDays(sent, w.appealDays) - now) / DAY_MS);
  const reapplyOpen = now >= addDays(sent, reapplyDays);

  let whatToDo: string;
  if (appealBy === null) {
    whatToDo = reapplyOpen
      ? `An appeal can't be repeated. Fix what the review flagged, then reapply: the waiting period is over.`
      : `An appeal can't be repeated. Fix what the review flagged, then reapply on ${formatDay(reapplyOn)}.`;
  } else if (appealDaysLeft !== null && appealDaysLeft >= 0) {
    const left = appealDaysLeft === 0 ? "today is the last day" : `${appealDaysLeft} day${appealDaysLeft === 1 ? "" : "s"} left`;
    whatToDo =
      `Appeal by ${formatDay(appealBy)} (${left}) if you think the review was wrong; decisions take about ${w.appealDecisionDays} days. ` +
      `If your channel really does reuse or mass-produce content, fix it and reapply on ${formatDay(reapplyOn)} instead.`;
  } else {
    whatToDo = reapplyOpen
      ? "The appeal window has passed. Fix what the review flagged, then reapply: the waiting period is over."
      : `The appeal window has passed. Fix what the review flagged, then reapply on ${formatDay(reapplyOn)}.`;
  }

  return {
    ok: true,
    appealBy,
    appealDaysLeft,
    reapplyDays,
    reapplyOn,
    whatToDo,
    note:
      input.type === "other"
        ? "These windows come from reports about reused and inauthentic content rejections. For another reason, use the deadlines in your own email."
        : null,
  };
}

// ---------------------------------------------------------------------------
// Copy as Markdown
// ---------------------------------------------------------------------------

/** The card's content as Markdown, with every date written out. Sections with nothing entered are left out. */
export function yppMarkdown(args: { inputs: YppInputs; rejection: RejectionInput | null; today: Date }): string {
  const { inputs, rejection, today } = args;
  const lines: string[] = ["## Where you stand (YouTube Partner Program)", "", `As of ${formatDay(isoDay(today))}.`, ""];
  const gaps = gapLines(inputs, today);
  const g = thresholdGap(inputs, today);
  const row = (label: string, value: number | null) => (value === null ? null : `- ${label}: ${n(value)}`);
  lines.push(
    ...[row("Subscribers", inputs.subscribers), row("Watch hours (365 days)", inputs.watchHours), row("Shorts views (90 days)", inputs.shortsViews)].filter(
      (l): l is string => l !== null,
    ),
  );
  if (gaps.length > 0) lines.push("", ...gaps.map((l) => `- ${l}`));
  const t = YPP_RULES.today;
  const f = YPP_RULES.from2027;
  lines.push(
    "",
    g.next
      ? `Thresholds: ${n(t.subscribers)} subscribers and ${n(t.watchHours)} watch hours or ${n(t.shortsViews)} Shorts views today; ${n(f.watchHours)} hours or ${n(f.shortsViews)} Shorts views from ${formatDay(YPP_RULES.changeDate)}.`
      : `Thresholds: ${n(f.subscribers)} subscribers and ${n(f.watchHours)} watch hours or ${n(f.shortsViews)} Shorts views.`,
  );
  if (rejection) {
    const r = rejectionDates(rejection, today);
    lines.push("", "### My rejection", "");
    if (!r.ok) {
      lines.push(r.error);
    } else {
      lines.push(`- Type: ${REJECTION_LABEL[rejection.type]}; email dated ${formatDay(rejection.emailDate)}`);
      lines.push(r.appealBy ? `- Appeal by: ${formatDay(r.appealBy)}` : "- Appeal: already rejected, can't be repeated");
      lines.push(`- Earliest reapply date: ${formatDay(r.reapplyOn)} (${r.reapplyDays} days after the email)`);
      lines.push(`- What to do now: ${r.whatToDo}`);
      if (r.note) lines.push(`- Note: ${r.note}`);
    }
  }
  lines.push("", `Rules last verified ${formatDay(YPP_RULES.lastVerified)}. ${YPP_RULES.notice}`, "");
  return lines.join("\n");
}
