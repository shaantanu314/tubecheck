import { Bento } from "@/components/bento";
import { Hero } from "@/components/hero";
import { HowItWorks } from "@/components/how-it-works";
import { LandingMotion } from "@/components/landing-motion";
import { MagneticLink } from "@/components/magnetic-link";
import { Marquee } from "@/components/marquee";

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
    a: "No. Caption files and Studio exports are parsed locally in your browser and we never store them. If you click the optional AI analysis, short caption excerpts, titles and descriptions are sent once to produce it, and we don't store them. They are processed by our AI provider (OpenRouter) and the model provider behind it.",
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

      <HowItWorks steps={steps} />

      <Marquee />

      <section
        id="what-we-look-at"
        aria-labelledby="what-we-look-at-title"
        className="mx-auto w-full max-w-6xl scroll-mt-24 px-5 py-20"
      >
        <h2 id="what-we-look-at-title" data-reveal className="text-2xl font-bold tracking-tight sm:text-4xl">
          What we look at
        </h2>
        <Bento signals={signals} />
      </section>

      <section
        id="privacy"
        aria-labelledby="privacy-title"
        className="mx-auto w-full max-w-6xl scroll-mt-24 px-5 py-14"
      >
        <div data-reveal className="relative flex flex-col gap-4 overflow-hidden rounded-3xl border border-border bg-accent-soft p-8 text-muted sm:p-12">
          <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-accent/25 blur-3xl" />
          <h2 id="privacy-title" className="relative text-3xl font-bold tracking-tight text-foreground sm:text-5xl">
            Private by design
          </h2>
          <p className="relative max-w-2xl text-lg">
            <strong className="font-semibold text-accent-text">Privacy:</strong>{" "}
            caption files and Studio exports are read in your browser. Caption text
            is sent only if you click the optional AI analysis.
          </p>
          <p className="relative max-w-2xl">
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
        <h2 id="faq-title" className="text-2xl font-bold tracking-tight sm:text-4xl">
          Questions
        </h2>
        <div className="faq mt-6 flex flex-col gap-3">
          {faqs.map((f) => (
            <details key={f.q} className="group rounded-2xl border border-border bg-surface p-5 transition-colors open:border-primary/60 hover:border-primary/40">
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

      <section aria-labelledby="cta-title" className="mx-auto w-full max-w-6xl px-5 pb-24 pt-10">
        <div data-reveal className="relative flex flex-col items-start gap-8 overflow-hidden rounded-[2rem] border border-border bg-surface p-8 sm:items-center sm:p-16 sm:text-center">
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-brand opacity-[0.12]" />
          <div aria-hidden className="pointer-events-none absolute -bottom-24 left-1/2 h-64 w-[36rem] -translate-x-1/2 rounded-full bg-glow/30 blur-3xl" />
          <h2 id="cta-title" className="relative text-balance text-4xl font-bold leading-[1.05] tracking-tight sm:text-6xl lg:text-7xl">
            See your risk{" "}
            <span className="bg-brand-text bg-clip-text text-transparent">before YouTube does</span>
          </h2>
          <MagneticLink
            href="/check"
            className="relative inline-flex h-14 w-full items-center justify-center rounded-full bg-primary px-9 text-lg font-semibold text-primary-foreground shadow-xl shadow-glow/30 transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:w-auto"
          >
            Check my channel
          </MagneticLink>
        </div>
      </section>

      <LandingMotion />
    </>
  );
}
