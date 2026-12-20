"use client";

import { useId, useState } from "react";
import { EmailDecoder, type DecodedEmail } from "@/components/email-decoder";
import { useToday } from "@/lib/useToday";
import {
  countdownChecklist,
  formatDay,
  gapLines,
  newThresholdsPending,
  parseCount,
  parseIsoDate,
  REJECTION_LABEL,
  REJECTION_TYPES,
  rejectionDates,
  thresholdGap,
  yppMarkdown,
  YPP_RULES,
  type RejectionInput,
  type RejectionType,
  type YppInputs,
} from "@/lib/yppRules";

/**
 * "Where you stand": the creator's numbers against today's and the 1 Feb 2027 YouTube Partner Program thresholds, and a
 * small form for the appeal and reapply dates after a rejection. Everything is worked out in the browser from what is
 * typed here; nothing is sent or stored.
 */

const field = "min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-base";
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

function NumberField({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  const id = useId();
  const parsed = parseCount(value);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={parsed === "invalid"}
        aria-describedby={`${id}-hint`}
        className={field}
      />
      <p id={`${id}-hint`} className={`text-xs ${parsed === "invalid" ? "text-risk-high" : "text-muted"}`}>
        {parsed === "invalid" ? "Enter a whole number, for example 1,240." : (hint ?? "")}
      </p>
    </div>
  );
}

export function YppStanding({ studioWatchHours }: { /** Total watch hours from the Studio export, when one was added. */ studioWatchHours?: number | null }) {
  const today = useToday();
  const date = today ? new Date(parseIsoDate(today) ?? NaN) : null;
  const ids = { type: useId(), date: useId() };

  const [subs, setSubs] = useState("");
  const [hours, setHours] = useState(studioWatchHours && studioWatchHours > 0 ? String(Math.round(studioWatchHours)) : "");
  const prefilled = !!studioWatchHours && studioWatchHours > 0 && hours === String(Math.round(studioWatchHours));
  const [shorts, setShorts] = useState("");

  const [rejType, setRejType] = useState<RejectionType>("reused");
  const [first, setFirst] = useState(true);
  const [appealRejected, setAppealRejected] = useState(false);
  const [emailDate, setEmailDate] = useState("");
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const [email, setEmail] = useState<DecodedEmail | null>(null);

  const num = (raw: string) => {
    const p = parseCount(raw);
    return p === "invalid" ? null : p;
  };
  const inputs: YppInputs = { subscribers: num(subs), watchHours: num(hours), shortsViews: num(shorts) };
  const rejection: RejectionInput | null = emailDate ? { type: rejType, first, appealRejected, emailDate } : null;

  if (!date) return null; // the date is read in the browser; nothing is rendered from the build date

  const pending = newThresholdsPending(date);
  const countdown = countdownChecklist(date);
  const gaps = gapLines(inputs, date);
  const g = thresholdGap(inputs, date);
  const dates = rejection ? rejectionDates(rejection, date) : null;
  const t = YPP_RULES.today;
  const f = YPP_RULES.from2027;
  const verdict = g.now.meets === true ? "With these numbers you meet today's bar." : g.now.meets === false ? "With these numbers you don't meet the bar yet." : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(yppMarkdown({ inputs, rejection, today: date as Date, email }));
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <section aria-labelledby="ypp-h" className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4">
      <div className="flex flex-col gap-1">
        <h3 id="ypp-h" className="text-lg font-semibold">
          Where you stand
        </h3>
        <p className="text-sm text-muted">
          {pending
            ? `New applicants need ${f.watchHours.toLocaleString("en-US")} watch hours or ${(f.shortsViews / 1_000_000).toLocaleString("en-US")}M Shorts views from ${formatDay(YPP_RULES.changeDate)} (today: ${t.watchHours.toLocaleString("en-US")} hours or ${(t.shortsViews / 1_000_000).toLocaleString("en-US")}M), plus ${f.subscribers.toLocaleString("en-US")} subscribers. Existing partners are not affected.`
            : `New applicants need ${f.subscribers.toLocaleString("en-US")} subscribers and ${f.watchHours.toLocaleString("en-US")} watch hours or ${(f.shortsViews / 1_000_000).toLocaleString("en-US")}M Shorts views.`}
        </p>
      </div>

      {countdown ? (
        <div className="flex flex-col gap-2 rounded-xl border border-border p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="text-sm font-semibold">{countdown.title}</h4>
            <p className="text-sm font-medium">{countdown.daysLabel}</p>
          </div>
          <ul className="list-disc pl-5 text-sm">
            {countdown.items.map((i) => (
              <li key={i.text}>
                {i.text}
                {i.link ? (
                  <>
                    {" "}
                    <a href={i.link.url} target="_blank" rel="noopener noreferrer" className="text-link underline underline-offset-4">
                      {i.link.label}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <NumberField label="Subscribers" value={subs} onChange={setSubs} />
        <NumberField
          label="Watch hours, last 365 days"
          value={hours}
          onChange={setHours}
          hint={prefilled ? "Filled in from your Studio export: check it covers the last 365 days." : undefined}
        />
        <NumberField label="Shorts views, last 90 days" value={shorts} onChange={setShorts} />
      </div>

      <div role="status" className="flex flex-col gap-1 text-sm">
        {gaps.length === 0 ? <p className="text-muted">Enter your numbers to see how far you are from the bar.</p> : null}
        {gaps.map((l) => (
          <p key={l}>{l}</p>
        ))}
        {verdict ? <p className="font-medium">{verdict}</p> : null}
        {pending && g.daysUntilChange !== null ? (
          <p className="text-muted">
            {g.daysUntilChange} day{g.daysUntilChange === 1 ? "" : "s"} until the higher bar. You also need to pass the inauthentic and reused content review, so check your channel before you apply.
          </p>
        ) : null}
      </div>

      <EmailDecoder embedded onResult={setEmail} />

      <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-3">
        <legend className="px-1 text-sm font-semibold">My rejection</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.type} className="text-sm font-medium">
              Reason in the email
            </label>
            <select id={ids.type} value={rejType} onChange={(e) => setRejType(e.target.value as RejectionType)} className={field}>
              {REJECTION_TYPES.map((r) => (
                <option key={r} value={r}>
                  {REJECTION_LABEL[r]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.date} className="text-sm font-medium">
              Date of the email
            </label>
            <input id={ids.date} type="date" value={emailDate} max={today ?? undefined} onChange={(e) => setEmailDate(e.target.value)} className={field} />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={first} onChange={(e) => setFirst(e.target.checked)} className="h-4 w-4" />
          This is my first rejection
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={appealRejected} onChange={(e) => setAppealRejected(e.target.checked)} className="h-4 w-4" />
          I already appealed and the appeal was rejected
        </label>
        {dates === null ? (
          <p className="text-sm text-muted">Enter the date of the email to see your appeal and reapply dates.</p>
        ) : dates.ok ? (
          <div role="status" className="flex flex-col gap-1 text-sm">
            <p>
              <span className="font-medium">Appeal by: </span>
              {dates.appealBy ? formatDay(dates.appealBy) : "an appeal can't be repeated"}
            </p>
            <p>
              <span className="font-medium">Earliest reapply date: </span>
              {formatDay(dates.reapplyOn)} ({dates.reapplyDays} days after the email)
            </p>
            <p className="font-medium">{dates.whatToDo}</p>
            {dates.note ? <p className="text-muted">{dates.note}</p> : null}
          </div>
        ) : (
          <p role="alert" className="text-sm text-risk-high">
            {dates.error}
          </p>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void copy()} className={`rounded-xl border border-border bg-surface px-4 py-2 text-sm font-medium ${focus}`}>
          Copy as Markdown
        </button>
        <p role="status" className="text-sm text-muted">
          {copied === "done" ? "Copied." : copied === "failed" ? "Couldn't copy. Select the text and copy it yourself." : ""}
        </p>
      </div>

      <p className="text-xs text-muted">
        Rules last verified {formatDay(YPP_RULES.lastVerified)}. {YPP_RULES.notice} Sources:{" "}
        {YPP_RULES.sources.map((s, i) => (
          <span key={s.url}>
            {i > 0 ? ", " : ""}
            <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-link underline underline-offset-4">
              {s.label}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </span>
        ))}
        .
      </p>
    </section>
  );
}
