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
  /** Last day to accept the updated YPP terms in YouTube Studio (UTC); after it, earning from the affected features stops. */
  termsDeadline: "2027-01-31",
  /** Where YouTube says so: the "To continue fully monetizing your content ... by January 31, 2027" notice. Checked on `termsVerified`. */
  termsSource: { label: "YouTube Help: accept the updated YPP terms", url: "https://support.google.com/youtube/answer/12843009" },
  termsVerified: "2026-12-16",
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

/**
 * What YouTube's emails to channels already in the Partner Program say, as data for `decodeEmail`. Day counts and
 * phrases are what YouTube's help page and creator reports said on `lastVerified`; change them here and nowhere else.
 */
export const EMAIL_RULES = {
  lastVerified: "2026-12-07",
  sources: [
    { label: "YouTube Help: appeal a YPP suspension", url: "https://support.google.com/youtube/answer/9564590?hl=en" },
    { label: "YouTube Help: monetization policies", url: "https://support.google.com/youtube/answer/1311392?hl=en" },
  ],
  /** Scheduled suspension: appeal inside this many days before the suspension date; a rejected appeal can't be repeated. */
  scheduledAppealDays: 7,
  /** Fewer days than this left on a scheduled suspension is shown as urgent, at the top. */
  urgentDaysLeft: 3,
  /** Suspension: days to appeal, days a decision usually takes, and days to wait before reapplying. */
  suspendedAppealDays: 21,
  decisionDays: 14,
  reapplyDays: 90,
  /**
   * Lowercase phrases that identify the email type. Checked in this order: the first type with a match wins, so a
   * "scheduled suspension" email that also says "appeal" is not read as an application rejection. Warnings such as
   * "you cannot submit another appeal" are NOT appeal-rejected phrases: a scheduled-suspension email says them too.
   */
  typePhrases: {
    "appeal-rejected": ["appeal was rejected", "appeal has been rejected", "rejected your appeal", "appeal was denied", "appeal has been denied", "appeal was unsuccessful", "unable to approve your appeal"],
    "scheduled-suspension": ["scheduled for suspension", "scheduled to be suspended", "scheduled suspension", "will be suspended", "suspension is scheduled", "will suspend your channel", "scheduled to suspend"],
    suspended: ["has been suspended", "was suspended", "have suspended", "channel is suspended", "suspended from the youtube partner program", "suspension from the youtube partner program", "your suspension"],
    "application-rejected": ["application was rejected", "application has been rejected", "rejected your application", "not approved", "not eligible", "unable to approve", "not accepted into the youtube partner program", "didn't meet", "did not meet", "ypp application", "partner program application"],
  },
  /** Lowercase phrases for each policy bucket (ids match `POLICY_BUCKETS` on /policy). "Inauthentic" is YouTube's umbrella name that now covers repetitive and mass-produced content. */
  bucketPhrases: {
    "generic-repetitive": ["generic or repetitive", "generic and repetitive", "repetitive content", "repetitious", "mass-produced", "mass produced", "low-value", "low value", "inauthentic", "minimal variation"],
    reused: ["reused content", "re-used content", "reused", "duplicative", "scraped content"],
    "off-putting": ["unsatisfying", "off-putting", "off putting"],
    "ai-persona": ["ai persona", "ai-generated persona", "ai personas", "ai-generated personas"],
  },
} as const;

export type EmailType = keyof typeof EMAIL_RULES.typePhrases;
export type EmailBucketId = keyof typeof EMAIL_RULES.bucketPhrases;
export const EMAIL_TYPES = Object.keys(EMAIL_RULES.typePhrases) as EmailType[];
export const EMAIL_TYPE_LABEL: Record<EmailType, string> = {
  "application-rejected": "Application rejected",
  "scheduled-suspension": "Scheduled suspension",
  suspended: "Suspended",
  "appeal-rejected": "Appeal rejected",
};
export const EMAIL_BUCKET_LABEL: Record<EmailBucketId, string> = {
  "generic-repetitive": "Generic or repetitive content",
  reused: "Reused content",
  "off-putting": "Unsatisfying or off-putting content",
  "ai-persona": "AI personas related to sensitive topics",
};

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

/** Whole days from `now` until the "YYYY-MM-DD" `date` (UTC); 0 on that day and after it, never negative. NaN-safe: invalid input gives 0. */
export function daysUntil(date: string, now: Date): number {
  const target = parseIsoDate(date);
  if (target === null || !Number.isFinite(now.getTime())) return 0;
  return Math.max(0, Math.round((target - startOfDay(now)) / DAY_MS));
}

export type CountdownItem = { text: string; link?: { label: string; url: string } };
export type Countdown = { title: string; daysLeft: number; daysLabel: string; items: CountdownItem[] };

const plural = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** The "Before 1 Feb 2027" checklist; `null` from `changeDate` on, so nothing shows after the change. */
export function countdownChecklist(now: Date): Countdown | null {
  if (!newThresholdsPending(now)) return null;
  const change = formatDay(YPP_RULES.changeDate);
  const deadline = formatDay(YPP_RULES.termsDeadline);
  const termsLeft = daysUntil(YPP_RULES.termsDeadline, now);
  const daysLeft = daysUntil(YPP_RULES.changeDate, now);
  const termsWhen = termsLeft === 0 ? "today is the last day" : `${plural(termsLeft)} left`;
  return {
    title: `Before ${change}`,
    daysLeft,
    daysLabel: `${plural(daysLeft)} left`,
    items: [
      {
        text: `Accept the updated YPP terms in YouTube Studio by ${deadline} (${termsWhen}). After that you stop earning from the affected monetization features until you accept.`,
        link: YPP_RULES.termsSource,
      },
      { text: `If you are close to today's bar (${YPP_RULES.today.watchHours.toLocaleString("en-US")} watch hours or ${(YPP_RULES.today.shortsViews / 1_000_000).toLocaleString("en-US")}M Shorts views), apply before ${change}.` },
      { text: "Check your channel for reused and inauthentic content before you apply." },
    ],
  };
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
// Decode a YouTube email
// ---------------------------------------------------------------------------

export type EmailDecode =
  | { ok: false; error: string }
  | {
      ok: true;
      /** `null` when no phrase for an email type matched. */
      type: EmailType | null;
      buckets: EmailBucketId[];
      /** The phrases that matched, as written in the rules (not the email's text). */
      matched: string[];
      /** Neither an email type nor a bucket was recognised. */
      noMatch: boolean;
      /** The deadline that applies; `null` when none can be worked out. */
      deadline: { label: string; by: string; daysLeft: number } | null;
      /** True only for a scheduled suspension with fewer than `urgentDaysLeft` days left. */
      urgent: boolean;
      /** `null` when the email type is unknown. */
      canAppealAgain: boolean | null;
      /** Earliest day to reapply ("YYYY-MM-DD"); `null` when it can't be worked out. */
      reapplyOn: string | null;
      whatToDo: string;
    };

function findPhrases(text: string, phrases: readonly string[]): string[] {
  return phrases.filter((p) => text.includes(p));
}

/**
 * Reads the text of a YouTube email (it stays in the browser) and works out which kind of email it is, which policy
 * bucket(s) it quotes, the deadline that applies and the earliest reapply date. `emailDate` is the day the email
 * arrived ("YYYY-MM-DD"); `today` is passed in so results are the same in tests and on screen. An estimate, never a promise.
 */
export function decodeEmail(text: string, emailDate: string, today: Date = new Date()): EmailDecode {
  const sent = parseIsoDate(emailDate);
  if (sent === null) return { ok: false, error: "Enter the date of the email as a real date." };
  if (!Number.isFinite(today.getTime())) return { ok: false, error: "Today's date isn't available." };
  const now = startOfDay(today);
  if (sent > now) return { ok: false, error: "That date is in the future. Enter the date the email arrived." };

  const lower = text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ");
  const matched: string[] = [];

  let type: EmailType | null = null;
  for (const t of EMAIL_TYPES) {
    const hits = findPhrases(lower, EMAIL_RULES.typePhrases[t]);
    if (hits.length > 0) {
      type = t;
      matched.push(...hits);
      break;
    }
  }
  const buckets: EmailBucketId[] = [];
  for (const id of Object.keys(EMAIL_RULES.bucketPhrases) as EmailBucketId[]) {
    const hits = findPhrases(lower, EMAIL_RULES.bucketPhrases[id]);
    if (hits.length > 0) {
      buckets.push(id);
      matched.push(...hits);
    }
  }

  const E = EMAIL_RULES;
  const daysLeftFor = (days: number) => Math.round((addDays(sent, days) - now) / DAY_MS);
  const left = (n: number) => (n < 0 ? "that window has passed" : n === 0 ? "today is the last day" : `${n} day${n === 1 ? "" : "s"} left`);
  let deadline: { label: string; by: string; daysLeft: number } | null = null;
  let canAppealAgain: boolean | null = null;
  let reapplyOn: string | null = null;
  let whatToDo = "";

  if (type === "scheduled-suspension") {
    const daysLeft = daysLeftFor(E.scheduledAppealDays);
    deadline = { label: "Appeal before the suspension", by: isoDay(addDays(sent, E.scheduledAppealDays)), daysLeft };
    canAppealAgain = false;
    whatToDo =
      `You have ${E.scheduledAppealDays} days from the email to appeal before the suspension (${left(daysLeft)}). If that appeal is rejected you can't appeal again, ` +
      `so send one appeal that fixes or explains what the review flagged. The exact suspension date is in your email.`;
  } else if (type === "suspended") {
    const daysLeft = daysLeftFor(E.suspendedAppealDays);
    deadline = { label: "Appeal the suspension", by: isoDay(addDays(sent, E.suspendedAppealDays)), daysLeft };
    canAppealAgain = true;
    reapplyOn = isoDay(addDays(sent, E.reapplyDays));
    whatToDo =
      `Appeal within ${E.suspendedAppealDays} days of the email (${left(daysLeft)}); decisions take up to ${E.decisionDays} days. ` +
      `Otherwise fix what the review flagged and reapply ${E.reapplyDays} days after the email, on ${formatDay(reapplyOn)}.`;
  } else if (type === "appeal-rejected") {
    canAppealAgain = false;
    reapplyOn = isoDay(addDays(sent, E.reapplyDays));
    whatToDo = `An appeal can't be repeated. Fix what the review flagged, then reapply ${E.reapplyDays} days after the email, on ${formatDay(reapplyOn)}.`;
  } else if (type === "application-rejected") {
    const r = rejectionDates({ type: "other", first: true, appealRejected: false, emailDate }, today);
    if (r.ok && r.appealBy) {
      deadline = { label: "Appeal the rejection", by: r.appealBy, daysLeft: r.appealDaysLeft ?? 0 };
      canAppealAgain = true;
      reapplyOn = r.reapplyOn;
      whatToDo = `Appeal by ${formatDay(r.appealBy)} (${left(r.appealDaysLeft ?? 0)}) if you think the review was wrong. Otherwise fix what it flagged and reapply on ${formatDay(r.reapplyOn)} (${r.reapplyDays} days after the email; ${E.reapplyDays} days if this isn't your first rejection).`;
    }
  } else if (buckets.length > 0) {
    whatToDo = "This email quotes a policy reason, but we couldn't tell which kind of email it is. Use the dates in your email, or the form below.";
  } else {
    whatToDo = "We couldn't match this email to a known type or reason. Use the form below with the dates in your email.";
  }

  return {
    ok: true,
    type,
    buckets,
    matched,
    noMatch: type === null && buckets.length === 0,
    deadline,
    urgent: type === "scheduled-suspension" && deadline !== null && deadline.daysLeft >= 0 && deadline.daysLeft < E.urgentDaysLeft,
    canAppealAgain,
    reapplyOn,
    whatToDo,
  };
}

/** The decoded email as Markdown. The email text itself is never included. */
export function emailMarkdown(d: EmailDecode, emailDate: string): string[] {
  if (!d.ok) return ["### My YouTube email", "", d.error];
  const out = ["### My YouTube email", ""];
  if (d.noMatch) return [...out, "Not recognised: use the dates in the email.", ""];
  if (d.urgent) out.push("**Urgent: less than 3 days left to appeal.**");
  out.push(`- Type: ${d.type ? EMAIL_TYPE_LABEL[d.type] : "not recognised"}; email dated ${formatDay(emailDate)}`);
  if (d.buckets.length > 0) out.push(`- Policy: ${d.buckets.map((b) => EMAIL_BUCKET_LABEL[b]).join(", ")}`);
  if (d.deadline) out.push(`- ${d.deadline.label}: by ${formatDay(d.deadline.by)}`);
  if (d.canAppealAgain !== null) out.push(`- Another appeal possible: ${d.canAppealAgain ? "yes" : "no"}`);
  if (d.reapplyOn) out.push(`- Earliest reapply date: ${formatDay(d.reapplyOn)}`);
  out.push(`- What to do now: ${d.whatToDo}`, "");
  return out;
}

// ---------------------------------------------------------------------------
// Copy as Markdown
// ---------------------------------------------------------------------------

/** The card's content as Markdown, with every date written out. Sections with nothing entered are left out. */
export function yppMarkdown(args: {
  inputs: YppInputs;
  rejection: RejectionInput | null;
  today: Date;
  /** A decoded YouTube email and the date it was decoded for. */
  email?: { decode: EmailDecode; emailDate: string } | null;
}): string {
  const { inputs, rejection, today, email } = args;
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
  if (email) lines.push("", ...emailMarkdown(email.decode, email.emailDate));
  lines.push("", `Rules last verified ${formatDay(YPP_RULES.lastVerified)}. ${YPP_RULES.notice}`, "");
  return lines.join("\n");
}
