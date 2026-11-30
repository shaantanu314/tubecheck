import Link from "next/link";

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

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-12 px-5 py-12 sm:py-20">
      <section className="flex flex-col gap-5">
        <p className="inline-flex w-fit items-center rounded-full bg-primary-soft px-3 py-1 text-sm font-medium tracking-wide text-link">
          Tube Check
        </p>
        <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">
          Will your videos trip YouTube&apos;s reused content review?
        </h1>
        <p className="text-lg leading-8 text-muted">
          Find which of your videos will trip YouTube&apos;s inauthentic / reused
          content review, before you apply or appeal.
        </p>
        <div>
          <Link
            href="/check"
            className="inline-flex h-12 w-full items-center justify-center rounded-full bg-primary px-6 font-medium text-primary-foreground shadow-lg shadow-primary/25 transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:w-auto"
          >
            Check my channel
          </Link>
        </div>
      </section>

      <section aria-labelledby="how-it-works" className="flex flex-col gap-5">
        <h2 id="how-it-works" className="text-2xl font-semibold tracking-tight">
          How it works
        </h2>
        <ol className="flex flex-col gap-4">
          {steps.map((step, i) => (
            <li
              key={step.title}
              className="flex gap-4 rounded-xl border border-border bg-surface p-4 shadow-sm"
            >
              <span
                aria-hidden
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground"
              >
                {i + 1}
              </span>
              <div className="flex flex-col gap-1">
                <h3 className="font-medium">{step.title}</h3>
                <p className="text-muted">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border bg-accent-soft p-4 text-sm text-muted">
        <p>
          <strong className="font-medium text-accent-text">Privacy:</strong>{" "}
          caption files and Studio exports are read in your browser and never
          uploaded.
        </p>
        <p>
          Not affiliated with YouTube. A risk estimate, not YouTube&apos;s
          decision.
        </p>
      </section>
    </main>
  );
}
