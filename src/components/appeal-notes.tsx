"use client";

import Link from "next/link";
import { useState } from "react";
import { EmailDecoder, type DecodedEmail } from "@/components/email-decoder";
import { appealNotesMarkdown, emailFacts, type AppealNotes, type NotesItem } from "@/lib/appealNotes";
import { BUCKET_STATUS_LABEL } from "@/lib/bucketSummary";
import { LEVEL_LABEL } from "@/lib/report";

/**
 * Appeal notes: facts only, to read from while writing an appeal. Print it (the nav is hidden and each section starts a page)
 * or copy it as Markdown. The pasted YouTube email is decoded in the browser and its text is never sent or stored.
 */

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const button = `rounded-xl border border-border bg-surface px-4 py-2 text-sm font-semibold hover:bg-background ${focus}`;

function Items({ rows, empty }: { rows: NotesItem[]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {rows.map((r, i) => (
        <li key={`${r.title}-${i}`} className="break-words">
          <span className="font-medium">{r.title}</span>
          <br />
          <span className="text-muted">{r.detail}</span>
        </li>
      ))}
    </ul>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="appeal-section flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
      <h2 id={id} className="text-xl font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function AppealNotesView({ notes, backHref }: { notes: AppealNotes; backHref: string }) {
  const [email, setEmail] = useState<DecodedEmail | null>(null);
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const facts = email ? emailFacts(email.decode, email.emailDate) : null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(appealNotesMarkdown(notes, facts));
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <div className="appeal-notes flex flex-col gap-6">
      <div className="no-print flex flex-col gap-3">
        <Link href={backHref} className="font-medium text-link underline underline-offset-4">
          ← Back to the channel
        </Link>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => window.print()} className={button}>
            Print
          </button>
          <button type="button" onClick={copy} className={button}>
            Copy as Markdown
          </button>
          <span role="status" className="self-center text-sm text-muted">
            {copied === "done" ? "Copied." : copied === "failed" ? "Couldn't copy. Select the text instead." : ""}
          </span>
        </div>
        <EmailDecoder onResult={setEmail} />
      </div>

      <h1 className="min-w-0 break-words text-3xl font-semibold tracking-tight">Appeal notes: {notes.channelTitle}</h1>
      <p className="text-sm text-muted">
        Facts from TubeCheck scans and from the action items you ticked. These are notes to read from, not an appeal text. Not affiliated
        with YouTube. Not a guarantee.
      </p>

      {facts ? (
        <Section id="notes-email-h" title="My YouTube email">
          <ul className="flex flex-col gap-1 text-sm">
            {facts.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section id="notes-scans-h" title="Scans">
        <ul className="flex flex-col gap-1 text-sm">
          <li>
            First scan: {notes.firstScan.date}, risk score {notes.firstScan.score} out of 100 ({LEVEL_LABEL[notes.firstScan.level].toLowerCase()})
          </li>
          {notes.latestScan ? (
            <>
              <li>
                Latest re-scan: {notes.latestScan.date}, risk score {notes.latestScan.score} out of 100 (
                {LEVEL_LABEL[notes.latestScan.level].toLowerCase()})
              </li>
              <li>
                Risk score, then → now: {notes.firstScan.score} → {notes.latestScan.score} (higher is riskier)
              </li>
            </>
          ) : (
            <li>No re-scan yet: TubeCheck has only scanned this channel once.</li>
          )}
        </ul>
      </Section>

      <Section id="notes-ticked-h" title="Action items I ticked">
        <Items rows={notes.ticked} empty="None ticked yet." />
      </Section>

      <Section id="notes-verified-h" title="Verified by a re-scan">
        <Items rows={notes.verified} empty="TubeCheck has not verified any ticked item." />
      </Section>

      <Section id="notes-unverified-h" title="Not verified">
        <Items rows={notes.notVerified} empty="Nothing ticked is unverified." />
      </Section>

      <Section id="notes-buckets-h" title={`Policy buckets (scan of ${notes.bucketsAsOf})`}>
        <ul className="flex flex-col gap-2 text-sm">
          {notes.buckets.map((b) => (
            <li key={b.name} className="break-words">
              <span className="font-medium">{b.name}</span>: {BUCKET_STATUS_LABEL[b.status]}. {b.found}
              {b.videos.length > 0 ? `, mainly in: ${b.videos.join("; ")}` : ""}.
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
