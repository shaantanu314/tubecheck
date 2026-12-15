import Link from "next/link";
import { POLICY_BUCKETS, POLICY_DISCLAIMER, REVIEWER_LOOKS_AT } from "@/lib/policy";
import type { SignalId } from "@/lib/risk";
import { SHORTS_REACH_CHECK_YOURSELF, SHORTS_REACH_ID, SHORTS_REACH_NAME, SHORTS_REACH_POLICY as SR } from "@/lib/shortsReach";

export const metadata = {
  title: "YouTube's inauthentic content rules, in plain English — Tube Check",
  description:
    "The four buckets in YouTube's inauthentic content policy (generic or repetitive, reused, unsatisfying or off-putting, AI personas on sensitive topics), what Tube Check checks for each, and what to look at yourself.",
};

const SIGNAL_LABEL: Record<SignalId, string> = {
  titleTemplate: "Title templates",
  descriptionBoilerplate: "Repeated description text",
  durationUniformity: "Videos that all run the same length",
  transcriptDuplicate: "Repeated scripts",
  lowNarration: "Low narration",
  uploadBurst: "Upload bursts",
  aiPersonaSensitive: "AI personas on sensitive topics",
  reusedMarkers: "Reused-content wording",
  shockTheme: "Repeated shock themes",
  thumbnailTemplate: "Templated thumbnails",
};

export default function PolicyPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-5 py-12 sm:py-20">
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">YouTube&rsquo;s inauthentic content rules, in plain English</h1>
        <p className="text-muted">
          YouTube&rsquo;s monetization policy names four kinds of problem. If you got an email quoting one of them, find it
          below to see what it means, what Tube Check looks at, and what only you can check.
        </p>
      </header>

      {POLICY_BUCKETS.map((b) => (
        <section key={b.id} aria-labelledby={`${b.id}-h`} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
          <h2 id={`${b.id}-h`} className="text-xl font-semibold">
            {b.name}
          </h2>
          <p>{b.summary}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <h3 className="text-sm font-semibold">Not allowed (examples)</h3>
              <ul className="mt-1 list-disc pl-5 text-sm">
                {b.notAllowed.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-sm font-semibold">Allowed (examples)</h3>
              {b.allowed.length > 0 ? (
                <ul className="mt-1 list-disc pl-5 text-sm">
                  {b.allowed.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-muted">YouTube lists no allowed examples for this one.</p>
              )}
            </div>
          </div>
          <div>
            <h3 className="text-sm font-semibold">What Tube Check checks</h3>
            {b.signals.length > 0 ? (
              <ul className="mt-1 list-disc pl-5 text-sm">
                {b.signals.map((s) => (
                  <li key={s}>{SIGNAL_LABEL[s]}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm text-muted">Nothing yet. Tube Check does not check this one.</p>
            )}
          </div>
          <div>
            <h3 className="text-sm font-semibold">What we can&rsquo;t check (and what to look at yourself)</h3>
            <ul className="mt-1 list-disc pl-5 text-sm">
              {b.checkYourself.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
          <p className="text-xs text-muted">
            Source:{" "}
            <a href={b.source} className="text-link underline underline-offset-4" rel="noopener noreferrer">
              YouTube Help
            </a>
            . Last checked {b.lastVerified}. Examples are paraphrased.
          </p>
        </section>
      ))}

      <section aria-labelledby={`${SHORTS_REACH_ID}-h`} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
        <h2 id={`${SHORTS_REACH_ID}-h`} className="text-xl font-semibold">
          {SHORTS_REACH_NAME}
        </h2>
        <p>{SR.summary}</p>
        <div>
          <h3 className="text-sm font-semibold">Does not count as original (per YouTube&rsquo;s Creator Liaison)</h3>
          <ul className="mt-1 list-disc pl-5 text-sm">
            {SR.notOriginal.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
        <p className="text-sm">{SR.ownClips}</p>
        <p className="text-sm">{SR.noWayToCheck}</p>
        <div>
          <h3 className="text-sm font-semibold">What to look at yourself</h3>
          <ul className="mt-1 list-disc pl-5 text-sm">
            {SHORTS_REACH_CHECK_YOURSELF.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-muted">
          Sources:{" "}
          {SR.sources.map((src, i) => (
            <span key={src.href}>
              {i > 0 && ", "}
              <a href={src.href} className="text-link underline underline-offset-4" rel="noopener noreferrer">
                {src.label}
              </a>
            </span>
          ))}
          . Last checked {SR.lastVerified}. Reported by news outlets; we have not read YouTube&rsquo;s own announcement.
        </p>
      </section>

      <section aria-labelledby="reviewers-h" className="flex flex-col gap-2">
        <h2 id="reviewers-h" className="text-xl font-semibold">
          What reviewers look at
        </h2>
        <p className="text-sm text-muted">YouTube says a reviewer may focus on these parts of your channel, among others:</p>
        <ul className="list-disc pl-5">
          {REVIEWER_LOOKS_AT.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </section>

      <div className="flex flex-wrap gap-4">
        <Link href="/check" className="font-medium text-link underline underline-offset-4">
          Check my channel
        </Link>
        <Link href="/" className="font-medium text-link underline underline-offset-4">
          Back to home
        </Link>
      </div>
      <p className="text-xs text-muted">{POLICY_DISCLAIMER}</p>
    </div>
  );
}
