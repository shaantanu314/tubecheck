import { describe, expect, it } from "vitest";
import {
  countdownChecklist,
  daysUntil,
  daysUntilChange,
  formatDay,
  gapLines,
  newThresholdsPending,
  parseCount,
  parseIsoDate,
  rejectionDates,
  thresholdGap,
  yppMarkdown,
  YPP_RULES,
  type RejectionInput,
  type YppInputs,
} from "./yppRules";

const day = (iso: string) => new Date(`${iso}T15:30:00Z`);
const inputs = (over: Partial<YppInputs> = {}): YppInputs => ({ subscribers: null, watchHours: null, shortsViews: null, ...over });

describe("the 1 Feb 2027 change", () => {
  it("is pending until 1 Feb 2027 (UTC) and not after", () => {
    expect(newThresholdsPending(day("2026-12-07"))).toBe(true);
    expect(newThresholdsPending(new Date("2027-01-31T23:59:59Z"))).toBe(true);
    expect(newThresholdsPending(new Date("2027-02-01T00:00:00Z"))).toBe(false);
    expect(newThresholdsPending(day("2028-01-01"))).toBe(false);
    expect(newThresholdsPending(new Date("invalid"))).toBe(false);
  });

  it("counts the days left", () => {
    expect(daysUntilChange(day("2027-01-31"))).toBe(1);
    expect(daysUntilChange(day("2026-12-07"))).toBe(56);
    expect(daysUntilChange(day("2027-02-01"))).toBeNull();
  });
});

describe("daysUntil", () => {
  it("counts whole UTC days and clamps at 0", () => {
    expect(daysUntil("2027-02-01", day("2026-12-16"))).toBe(47);
    expect(daysUntil("2027-01-31", day("2027-01-30"))).toBe(1);
    expect(daysUntil("2027-01-31", day("2027-01-31"))).toBe(0);
    expect(daysUntil("2027-01-31", day("2027-02-01"))).toBe(0);
    expect(daysUntil("2027-01-31", day("2030-01-01"))).toBe(0);
  });

  it("gives 0 for an invalid date", () => {
    expect(daysUntil("nope", day("2026-12-16"))).toBe(0);
    expect(daysUntil("2027-01-31", new Date("invalid"))).toBe(0);
  });
});

describe("countdownChecklist", () => {
  it("records a verified terms deadline with its source", () => {
    expect(YPP_RULES.termsDeadline).toBe("2027-01-31");
    expect(YPP_RULES.termsSource.url).toMatch(/^https:\/\/support\.google\.com\/youtube\//);
    expect(parseIsoDate(YPP_RULES.termsVerified)).not.toBeNull();
  });

  it("lists the terms, apply-before and review steps with a day counter", () => {
    const c = countdownChecklist(day("2026-12-16"));
    expect(c?.title).toBe("Before 1 Feb 2027");
    expect(c?.daysLeft).toBe(47);
    expect(c?.daysLabel).toBe("47 days left");
    expect(c?.items[0].text).toContain("31 Jan 2027");
    expect(c?.items[0].text).toContain("46 days left");
    expect(c?.items[0].link?.url).toBe(YPP_RULES.termsSource.url);
    expect(c?.items[1].text).toContain("apply before 1 Feb 2027");
  });

  it("on 31 Jan: terms due today, one day to the change", () => {
    const c = countdownChecklist(day("2027-01-31"));
    expect(c?.daysLabel).toBe("1 day left");
    expect(c?.items[0].text).toContain("today is the last day");
  });

  it("is hidden from 1 Feb 2027 and for an invalid date", () => {
    expect(countdownChecklist(new Date("2027-01-31T23:59:59Z"))).not.toBeNull();
    expect(countdownChecklist(new Date("2027-02-01T00:00:00Z"))).toBeNull();
    expect(countdownChecklist(day("2028-01-01"))).toBeNull();
    expect(countdownChecklist(new Date("invalid"))).toBeNull();
  });
});

describe("thresholdGap", () => {
  it("compares with today's and the 2027 thresholds before the change", () => {
    const g = thresholdGap(inputs({ subscribers: 1200, watchHours: 2760, shortsViews: 3_000_000 }), day("2026-12-07"));
    expect(g.now.watchHours).toEqual({ needed: 4000, have: 2760, missing: 1240 });
    expect(g.next?.watchHours).toEqual({ needed: 8000, have: 2760, missing: 5240 });
    expect(g.now.subscribers.missing).toBe(0);
    expect(g.now.shortsViews.missing).toBe(7_000_000);
    expect(g.next?.shortsViews.missing).toBe(17_000_000);
    expect(g.now.meets).toBe(false);
    expect(g.daysUntilChange).toBe(56);
  });

  it("uses only the new thresholds from 1 Feb 2027", () => {
    const g = thresholdGap(inputs({ subscribers: 1200, watchHours: 5000 }), day("2027-02-01"));
    expect(g.next).toBeNull();
    expect(g.now.watchHours.needed).toBe(8000);
    expect(g.now.meets).toBeNull(); // hours fall short, but the Shorts views path isn't known
    expect(thresholdGap(inputs({ subscribers: 1200, watchHours: 5000, shortsViews: 0 }), day("2027-02-01")).now.meets).toBe(false);
  });

  it("meets the bar with subscribers AND (hours OR Shorts views), and the same numbers can pass today but not later", () => {
    const g = thresholdGap(inputs({ subscribers: 1000, watchHours: 4000, shortsViews: 0 }), day("2026-12-07"));
    expect(g.now.meets).toBe(true);
    expect(g.next?.meets).toBe(false);
    expect(thresholdGap(inputs({ subscribers: 999, watchHours: 9000, shortsViews: 0 }), day("2026-12-07")).now.meets).toBe(false);
    expect(thresholdGap(inputs({ subscribers: 5000, watchHours: 0, shortsViews: 10_000_000 }), day("2026-12-07")).now.meets).toBe(true);
  });

  it("says nothing is known while the numbers are empty", () => {
    const g = thresholdGap(inputs(), day("2026-12-07"));
    expect(g.now.meets).toBeNull();
    expect(g.now.watchHours.missing).toBeNull();
    expect(gapLines(inputs(), day("2026-12-07"))).toEqual([]);
  });
});

describe("gapLines", () => {
  it("reads like the issue: more hours before 1 Feb, more after", () => {
    expect(gapLines(inputs({ watchHours: 2760 }), day("2026-12-07"))).toEqual([
      "You need 1,240 more watch hours to apply before 1 Feb 2027; 5,240 after.",
    ]);
  });

  it("handles reaching today's bar but not the later one, and both", () => {
    expect(gapLines(inputs({ subscribers: 1500, watchHours: 4500 }), day("2026-12-07"))).toEqual([
      "You have enough subscribers, before and after 1 Feb 2027.",
      "You have enough watch hours to apply before 1 Feb 2027; after it you need 3,500 more.",
    ]);
  });

  it("drops the 'before' wording once the change has happened", () => {
    expect(gapLines(inputs({ watchHours: 5000 }), day("2027-03-01"))).toEqual(["You need 3,000 more watch hours."]);
    expect(gapLines(inputs({ watchHours: 9000 }), day("2027-03-01"))).toEqual(["You have enough watch hours."]);
  });
});

describe("parseCount", () => {
  it("reads plain numbers, thousands separators and blanks", () => {
    expect(parseCount("1,240")).toBe(1240);
    expect(parseCount(" 3 000 ")).toBe(3000);
    expect(parseCount("12.5")).toBe(12.5);
    expect(parseCount("")).toBeNull();
  });
  it("rejects negatives, text and exponents", () => {
    for (const bad of ["-5", "abc", "1e3", "1.2.3", "9999999999999"]) expect(parseCount(bad)).toBe("invalid");
  });
});

describe("dates", () => {
  it("accepts only real calendar dates", () => {
    expect(parseIsoDate("2026-12-07")).not.toBeNull();
    for (const bad of ["2026-02-30", "2026-13-01", "12/07/2026", "", "2026-1-5"]) expect(parseIsoDate(bad)).toBeNull();
    expect(parseIsoDate("2028-02-29")).not.toBeNull(); // leap day
    expect(formatDay("2027-02-01")).toBe("1 Feb 2027");
  });
});

describe("rejectionDates", () => {
  const base: RejectionInput = { type: "reused", first: true, appealRejected: false, emailDate: "2026-12-01" };

  it("first rejection: appeal within 21 days, reapply after 30", () => {
    const r = rejectionDates(base, day("2026-12-07"));
    expect(r).toMatchObject({ ok: true, appealBy: "2026-12-22", appealDaysLeft: 15, reapplyDays: 30, reapplyOn: "2026-12-31", note: null });
    if (r.ok) {
      expect(r.whatToDo).toContain("Appeal by 22 Dec 2026 (15 days left)");
      expect(r.whatToDo).toContain("reapply on 31 Dec 2026");
    }
  });

  it("a later rejection means 90 days before reapplying", () => {
    expect(rejectionDates({ ...base, first: false }, day("2026-12-07"))).toMatchObject({ ok: true, reapplyDays: 90, reapplyOn: "2027-03-01", appealBy: "2026-12-22" });
  });

  it("a rejected appeal can't be repeated and also means 90 days", () => {
    const r = rejectionDates({ ...base, appealRejected: true }, day("2026-12-07"));
    expect(r).toMatchObject({ ok: true, appealBy: null, appealDaysLeft: null, reapplyDays: 90, reapplyOn: "2027-03-01" });
    if (r.ok) expect(r.whatToDo).toContain("An appeal can't be repeated");
  });

  it("counts the last day of the appeal window, and says when it has passed", () => {
    const last = rejectionDates(base, day("2026-12-22"));
    expect(last).toMatchObject({ ok: true, appealDaysLeft: 0 });
    if (last.ok) expect(last.whatToDo).toContain("today is the last day");
    const late = rejectionDates(base, day("2026-12-23"));
    expect(late).toMatchObject({ ok: true, appealDaysLeft: -1 });
    if (late.ok) expect(late.whatToDo).toContain("The appeal window has passed");
    const open = rejectionDates(base, day("2027-02-10"));
    if (open.ok) expect(open.whatToDo).toContain("the waiting period is over");
  });

  it("uses singular for one day left, and crosses month and year ends", () => {
    const r = rejectionDates({ ...base, emailDate: "2026-12-15" }, day("2026-12-20"));
    expect(r).toMatchObject({ ok: true, appealBy: "2027-01-05", reapplyOn: "2027-01-14" });
    const one = rejectionDates({ ...base, emailDate: "2026-12-07" }, day("2026-12-27"));
    if (one.ok) expect(one.whatToDo).toContain("(1 day left)");
  });

  it("adds a caution when the rejection wasn't about reused or inauthentic content", () => {
    const r = rejectionDates({ ...base, type: "other" }, day("2026-12-07"));
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.note).toContain("deadlines in your own email");
  });

  it("refuses invalid and future dates", () => {
    expect(rejectionDates({ ...base, emailDate: "" }, day("2026-12-07"))).toEqual({ ok: false, error: "Enter the date of the email as a real date." });
    expect(rejectionDates({ ...base, emailDate: "2026-02-30" }, day("2026-12-07"))).toMatchObject({ ok: false });
    expect(rejectionDates({ ...base, emailDate: "2026-12-08" }, day("2026-12-07"))).toMatchObject({ ok: false, error: expect.stringContaining("future") });
    expect(rejectionDates({ ...base, emailDate: "2026-12-07" }, day("2026-12-07"))).toMatchObject({ ok: true });
  });
});

describe("yppMarkdown", () => {
  it("includes the numbers, the gaps, the dates and when the rules were checked", () => {
    const md = yppMarkdown({
      inputs: inputs({ subscribers: 1200, watchHours: 2760 }),
      rejection: { type: "inauthentic", first: true, appealRejected: false, emailDate: "2026-12-01" },
      today: day("2026-12-07"),
    });
    expect(md).toContain("## Where you stand");
    expect(md).toContain("As of 7 Dec 2026.");
    expect(md).toContain("- Watch hours (365 days): 2,760");
    expect(md).toContain("You need 1,240 more watch hours to apply before 1 Feb 2027; 5,240 after.");
    expect(md).toContain("- Appeal by: 22 Dec 2026");
    expect(md).toContain("- Earliest reapply date: 31 Dec 2026 (30 days after the email)");
    expect(md).toContain(`Rules last verified ${formatDay(YPP_RULES.lastVerified)}.`);
    expect(md).toContain("Not affiliated with YouTube");
  });

  it("leaves out the rejection section when there is none, and explains an invalid date", () => {
    const none = yppMarkdown({ inputs: inputs(), rejection: null, today: day("2026-12-07") });
    expect(none).not.toContain("My rejection");
    const bad = yppMarkdown({ inputs: inputs(), rejection: { type: "reused", first: true, appealRejected: false, emailDate: "nope" }, today: day("2026-12-07") });
    expect(bad).toContain("Enter the date of the email as a real date.");
  });
});

// ---------------------------------------------------------------------------
// decodeEmail
// ---------------------------------------------------------------------------

import { decodeEmail, EMAIL_BUCKET_LABEL, EMAIL_RULES, EMAIL_TYPES, emailMarkdown, yppMarkdown as md } from "./yppRules";

describe("EMAIL_RULES", () => {
  it("has sources and a lastVerified date, and only lowercase phrases", () => {
    expect(EMAIL_RULES.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(EMAIL_RULES.sources.every((s) => s.url.startsWith("https://"))).toBe(true);
    const all = [...Object.values(EMAIL_RULES.typePhrases), ...Object.values(EMAIL_RULES.bucketPhrases)].flat();
    expect(all.every((p) => p === p.toLowerCase())).toBe(true);
    expect(EMAIL_TYPES).toHaveLength(4);
  });
});

describe("decodeEmail", () => {
  const TODAY = new Date("2026-12-10T15:00:00Z");

  it("decodes a scheduled suspension and marks it urgent with fewer than 3 days left", () => {
    const text = "Your channel is scheduled for suspension from the YouTube Partner Program because of reused content.";
    const d = decodeEmail(text, "2026-12-05", TODAY);
    if (!d.ok) throw new Error("expected ok");
    expect(d.type).toBe("scheduled-suspension");
    expect(d.buckets).toEqual(["reused"]);
    expect(d.deadline).toEqual({ label: "Appeal before the suspension", by: "2026-12-12", daysLeft: 2 });
    expect(d.urgent).toBe(true);
    expect(d.canAppealAgain).toBe(false);
    expect(d.whatToDo).toMatch(/can't appeal again/);
    // 3 days left is not yet urgent.
    const later = decodeEmail(text, "2026-12-06", TODAY);
    expect(later.ok && later.deadline?.daysLeft).toBe(3);
    expect(later.ok && later.urgent).toBe(false);
  });

  it("keeps a scheduled suspension that warns about a rejected appeal as a scheduled suspension", () => {
    const text =
      "Your channel is scheduled for suspension from the YouTube Partner Program for reused content. You can appeal within 7 days before the suspension. " +
      "If your appeal is rejected, you cannot submit another appeal. You can't submit another appeal after a rejection.";
    const d = decodeEmail(text, "2026-12-09", TODAY);
    if (!d.ok) throw new Error("expected ok");
    expect(d.type).toBe("scheduled-suspension");
    expect(d.deadline).toEqual({ label: "Appeal before the suspension", by: "2026-12-16", daysLeft: 6 });
    expect(d.buckets).toEqual(["reused"]);
    expect(d.reapplyOn).toBeNull();
    // Just under the threshold it is still urgent, from the same sample.
    const urgent = decodeEmail(text, "2026-12-05", TODAY);
    expect(urgent.ok && urgent.type).toBe("scheduled-suspension");
    expect(urgent.ok && urgent.urgent).toBe(true);
  });

  it("decodes a suspension: 21 days to appeal, 90 to reapply", () => {
    const d = decodeEmail("Your channel has been suspended from the YouTube Partner Program. Reason: Inauthentic content: mass-produced videos.", "2026-12-01", TODAY);
    if (!d.ok) throw new Error("expected ok");
    expect(d.type).toBe("suspended");
    expect(d.buckets).toEqual(["generic-repetitive"]);
    expect(d.deadline).toEqual({ label: "Appeal the suspension", by: "2026-12-22", daysLeft: 12 });
    expect(d.canAppealAgain).toBe(true);
    expect(d.reapplyOn).toBe("2027-03-01");
    expect(d.urgent).toBe(false);
  });

  it("decodes a rejected appeal: no second appeal, reapply 90 days later", () => {
    const d = decodeEmail("We reviewed your appeal. Your appeal was rejected. Unsatisfying or off-putting content.", "2026-12-08", TODAY);
    if (!d.ok) throw new Error("expected ok");
    expect(d.type).toBe("appeal-rejected");
    expect(d.buckets).toEqual(["off-putting"]);
    expect(d.deadline).toBeNull();
    expect(d.canAppealAgain).toBe(false);
    expect(d.reapplyOn).toBe("2027-03-08");
  });

  it("decodes a rejected application using the 21-day appeal and 30-day reapply windows", () => {
    const d = decodeEmail("Your YPP application was rejected. AI personas related to sensitive topics.", "2026-12-04", TODAY);
    if (!d.ok) throw new Error("expected ok");
    expect(d.type).toBe("application-rejected");
    expect(d.buckets).toEqual(["ai-persona"]);
    expect(d.deadline?.by).toBe("2026-12-25");
    expect(d.reapplyOn).toBe("2027-01-03");
    expect(d.canAppealAgain).toBe(true);
  });

  it("reads curly apostrophes and mixed case, and can find several buckets", () => {
    const d = decodeEmail("YOUR APPEAL WAS DENIED. Generic or repetitive content and Reused content", "2026-12-08", TODAY);
    if (!d.ok) throw new Error("expected ok");
    expect(d.type).toBe("appeal-rejected");
    expect(d.buckets).toEqual(["generic-repetitive", "reused"]);
    const e = decodeEmail("Your channel didn’t meet the Partner Program requirements.", "2026-12-08", TODAY);
    expect(e.ok && e.type).toBe("application-rejected");
  });

  it("says so when nothing matches, so the manual form is the fallback", () => {
    const d = decodeEmail("Thanks for being a creator. Here are tips for growing your channel.", "2026-12-08", TODAY);
    if (!d.ok) throw new Error("expected ok");
    expect(d.noMatch).toBe(true);
    expect(d.type).toBeNull();
    expect(d.deadline).toBeNull();
    expect(d.whatToDo).toMatch(/couldn't match/);
    expect(emailMarkdown(d, "2026-12-08").join("\n")).toMatch(/Not recognised/);
  });

  it("keeps a recognised reason even when the email type is unclear", () => {
    const d = decodeEmail("There is an issue with reused content on your channel.", "2026-12-08", TODAY);
    if (!d.ok) throw new Error("expected ok");
    expect(d.noMatch).toBe(false);
    expect(d.type).toBeNull();
    expect(d.buckets).toEqual(["reused"]);
  });

  it("rejects an email date in the future or not a real date", () => {
    const f = decodeEmail("Your channel has been suspended.", "2026-12-11", TODAY);
    expect(f.ok).toBe(false);
    expect(!f.ok && f.error).toMatch(/in the future/);
    const bad = decodeEmail("Your channel has been suspended.", "2026-02-31", TODAY);
    expect(!bad.ok && bad.error).toMatch(/real date/);
  });

  it("reports a passed window with negative days left, never urgent", () => {
    const d = decodeEmail("scheduled for suspension", "2026-11-01", TODAY);
    if (!d.ok) throw new Error("expected ok");
    expect(d.deadline?.daysLeft).toBeLessThan(0);
    expect(d.urgent).toBe(false);
    expect(d.whatToDo).toMatch(/that window has passed/);
  });

  it("goes into the Copy as Markdown text, without the email's own words", () => {
    const text = "Your channel has been suspended: reused content. SECRET-LINE";
    const decode = decodeEmail(text, "2026-12-01", TODAY);
    const out = md({ inputs: { subscribers: null, watchHours: null, shortsViews: null }, rejection: null, today: TODAY, email: { decode, emailDate: "2026-12-01" } });
    expect(out).toContain("### My YouTube email");
    expect(out).toContain("Type: Suspended");
    expect(out).toContain(EMAIL_BUCKET_LABEL.reused);
    expect(out).toContain("22 Dec 2026");
    expect(out).not.toContain("SECRET-LINE");
  });
});
