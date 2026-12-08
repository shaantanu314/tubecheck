"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { useToday } from "@/lib/useToday";
import {
  decodeEmail,
  EMAIL_BUCKET_LABEL,
  EMAIL_RULES,
  EMAIL_TYPE_LABEL,
  emailMarkdown,
  formatDay,
  parseIsoDate,
  type EmailDecode,
} from "@/lib/yppRules";

/**
 * "Decode your YouTube email": paste the text of the email YouTube sent about the Partner Program and see which kind it is,
 * which policy bucket it quotes, and which deadline applies. The text is read in the browser and never sent anywhere:
 * this component makes no network request.
 */

const field = "w-full rounded-lg border border-border bg-surface px-3 py-2 text-base";
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export type DecodedEmail = { decode: EmailDecode; emailDate: string };

export function EmailDecoder({
  embedded = false,
  onResult,
}: {
  /** Inside the report's "Where you stand" card, where the manual rejection form sits right below. */
  embedded?: boolean;
  onResult?: (result: DecodedEmail | null) => void;
}) {
  const today = useToday();
  const id = useId();
  const [text, setText] = useState("");
  const [date, setDate] = useState("");
  const [result, setResult] = useState<DecodedEmail | null>(null);
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");

  function update(next: DecodedEmail | null) {
    setResult(next);
    setCopied("idle");
    onResult?.(next);
  }

  function decode() {
    const emailDate = date || today || "";
    const now = today && parseIsoDate(today) !== null ? new Date(parseIsoDate(today) as number) : new Date();
    update({ decode: decodeEmail(text, emailDate, now), emailDate });
  }

  async function copy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(emailMarkdown(result.decode, result.emailDate).join("\n"));
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }

  const d = result?.decode;

  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-h`} className="text-lg font-semibold">
          Decode your YouTube email
        </h3>
        <p className="text-sm text-muted">
          Paste the email YouTube sent you. It is read in your browser and is never sent or stored. We only look for the kind of
          email and the reason it quotes.
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-text`} className="text-sm font-medium">
          Email text
        </label>
        <textarea
          id={`${id}-text`}
          rows={6}
          maxLength={20000}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (result) update(null);
          }}
          className={field}
        />
      </div>
      <div className="flex flex-col gap-1 sm:max-w-xs">
        <label htmlFor={`${id}-date`} className="text-sm font-medium">
          Email date
        </label>
        <input
          id={`${id}-date`}
          type="date"
          value={date || today || ""}
          max={today ?? undefined}
          onChange={(e) => {
            setDate(e.target.value);
            if (result) update(null);
          }}
          className={field}
        />
      </div>
      <div>
        <button
          type="button"
          onClick={decode}
          disabled={text.trim() === ""}
          className={`rounded-xl bg-primary px-5 py-2 font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-60 ${focus}`}
        >
          Decode email
        </button>
      </div>

      {d && !d.ok && (
        <p role="alert" className="text-sm text-risk-high">
          {d.error}
        </p>
      )}

      {d && d.ok && (
        <div role="region" aria-label="Decoded email" className="flex flex-col gap-3 text-sm">
          {d.urgent && d.deadline && (
            <p role="alert" className="rounded-xl bg-risk-high-soft px-4 py-3 font-semibold text-risk-high">
              Urgent: {d.deadline.daysLeft === 0 ? "today is the last day" : `${d.deadline.daysLeft} day${d.deadline.daysLeft === 1 ? "" : "s"} left`}{" "}
              to appeal this scheduled suspension (by {formatDay(d.deadline.by)}).
            </p>
          )}
          {d.noMatch ? (
            <p>
              We couldn&rsquo;t match this email to a known type or reason.{" "}
              {embedded ? "Use the My rejection form below with the dates in your email." : "Use the dates in your email, or the My rejection form under Where you stand on your report."}
            </p>
          ) : (
            <>
              <p>
                <span className="font-medium">Type: </span>
                {d.type ? EMAIL_TYPE_LABEL[d.type] : "not recognised"}
              </p>
              <div>
                <span className="font-medium">Policy: </span>
                {d.buckets.length > 0 ? (
                  <ul className="mt-1 list-disc pl-5">
                    {d.buckets.map((b) => (
                      <li key={b}>
                        <Link href={`/policy#${b}-h`} className="text-link underline underline-offset-4">
                          {EMAIL_BUCKET_LABEL[b]}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span>no reason recognised. See the four buckets on </span>
                )}
                {d.buckets.length === 0 && (
                  <Link href="/policy" className="text-link underline underline-offset-4">
                    /policy
                  </Link>
                )}
              </div>
              {d.deadline && (
                <p>
                  <span className="font-medium">{d.deadline.label}: </span>
                  by {formatDay(d.deadline.by)}
                  {d.deadline.daysLeft >= 0 ? ` (${d.deadline.daysLeft} day${d.deadline.daysLeft === 1 ? "" : "s"} left)` : " (that window has passed)"}
                </p>
              )}
              {d.canAppealAgain !== null && (
                <p>
                  <span className="font-medium">Another appeal possible: </span>
                  {d.canAppealAgain ? "yes" : "no, so make this one count"}
                </p>
              )}
              {d.reapplyOn && (
                <p>
                  <span className="font-medium">Earliest reapply date: </span>
                  {formatDay(d.reapplyOn)}
                </p>
              )}
            </>
          )}
          <p className="font-medium">{d.whatToDo}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void copy()} className={`rounded-xl border border-border bg-surface px-4 py-2 text-sm font-medium ${focus}`}>
              Copy email result as Markdown
            </button>
            <span role="status" className="text-muted">
              {copied === "done" ? "Copied." : copied === "failed" ? "Couldn't copy. Select the text and copy it yourself." : ""}
            </span>
          </div>
        </div>
      )}

      <p className="text-xs text-muted">
        Email rules checked against YouTube&rsquo;s help pages on {formatDay(EMAIL_RULES.lastVerified)}. An estimate, not a promise of
        reinstatement.
      </p>
    </section>
  );
}
