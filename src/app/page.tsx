import Link from "next/link";
import { Hero } from "@/components/hero";
import { Workflow } from "@/components/workflow";

const steps = [
  {
    title: "Paste your channel",
    body: "Drop in your channel URL or @handle. We read your public uploads — nothing to install, no sign-in.",
  },
  {
    title: "Add captions or a Studio export (optional)",
    body: "Upload caption files (.srt, .vtt, .txt) and your YouTube Studio watch-time CSV for a sharper estimate.",
  },
  {
    title: "Get a ranked fix list",
    body: "See which videos look most like reused or mass-produced content, and what to change first.",
  },
];

const signals = [
  {
    title: "Repeated titles and descriptions",
    body: "Spots near-duplicate wording across your uploads, the pattern that makes a channel look templated.",
  },
  {
    title: "Similar spoken content",
    body: "Compares caption transcripts to find videos that say almost the same thing.",
  },
  {
    title: "Where your watch time comes from",
    body: "Uses your Studio export to see how much of your viewing rests on the most repetitive videos.",
  },
  {
    title: "What a reviewer would see",
    body: "Picks the handful of videos a human reviewer is most likely to sample, so you can fix those first.",
  },
];

const faqs = [
  {
    q: "Is this official YouTube advice?",
    a: "No. Tube Check is not affiliated with YouTube. It gives a risk estimate based on public signals, not YouTube's decision.",
  },
  {
    q: "Do you store my captions?",
    a: "No. Caption files and Studio exports are parsed locally in your browser, so the files themselves stay on your device.",
  },
  {
    q: "Do I need to sign in?",
    a: "No account is needed. Paste your channel and you get your report.",
  },
];

export default function Home() {
  return (
    <>
      <Hero />

      <section
        id="how-it-works"
        aria-labelledby="how-it-works-title"
        className="mx-auto w-full max-w-6xl scroll-mt-24 px-5 py-14"
      >
        <h2 id="how-it-works-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
          How it works
        </h2>
        <Workflow steps={steps} />
      </section>

      <section
        id="what-we-look-at"
        aria-labelledby="what-we-look-at-title"
        className="mx-auto w-full max-w-6xl scroll-mt-24 px-5 py-14"
      >
        <h2 id="what-we-look-at-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
          What we look at
        </h2>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {signals.map((s) => (
            <article key={s.title} className="rounded-xl border border-border bg-surface-muted p-5">
              <h3 className="font-medium">{s.title}</h3>
              <p className="mt-2 text-sm text-muted">{s.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section
        id="privacy"
        aria-labelledby="privacy-title"
        className="mx-auto w-full max-w-6xl scroll-mt-24 px-5 py-14"
      >
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-accent-soft p-6 text-muted sm:p-8">
          <h2 id="privacy-title" className="text-2xl font-semibold tracking-tight text-foreground">
            Private by design
          </h2>
          <p>
            <strong className="font-medium text-accent-text">Privacy:</strong>{" "}
            caption files and Studio exports are read in your browser and never
            uploaded.
          </p>
          <p>
            Not affiliated with YouTube. A risk estimate, not YouTube&apos;s
            decision.
          </p>
        </div>
      </section>

      <section
        id="faq"
        aria-labelledby="faq-title"
        className="mx-auto w-full max-w-3xl scroll-mt-24 px-5 py-14"
      >
        <h2 id="faq-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
          Questions
        </h2>
        <div className="mt-6 flex flex-col gap-3">
          {faqs.map((f) => (
            <details key={f.q} className="group rounded-xl border border-border bg-surface p-4">
              <summary className="cursor-pointer list-none font-medium marker:hidden [&::-webkit-details-marker]:hidden">
                <span className="flex items-center justify-between gap-4">
                  {f.q}
                  <span aria-hidden className="text-link transition-transform group-open:rotate-45">+</span>
                </span>
              </summary>
              <p className="mt-3 text-muted">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section aria-labelledby="cta-title" className="mx-auto w-full max-w-6xl px-5 pb-20 pt-6">
        <div className="flex flex-col items-start gap-5 rounded-3xl bg-primary p-8 text-primary-foreground sm:items-center sm:p-12 sm:text-center">
          <h2 id="cta-title" className="text-2xl font-semibold tracking-tight sm:text-4xl">
            See your risk before YouTube does
          </h2>
          <Link
            href="/check"
            className="inline-flex h-12 w-full items-center justify-center rounded-full bg-background px-7 font-medium text-foreground transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:w-auto"
          >
            Check my channel
          </Link>
        </div>
      </section>
    </>
  );
}
