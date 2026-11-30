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
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">
          Tube Check
        </p>
        <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">
          Will your videos trip YouTube&apos;s reused content review?
        </h1>
        <p className="text-lg leading-8 text-zinc-600 dark:text-zinc-400">
          Find which of your videos will trip YouTube&apos;s inauthentic / reused
          content review, before you apply or appeal.
        </p>
        <div>
          <Link
            href="/check"
            className="inline-flex h-12 w-full items-center justify-center rounded-full bg-foreground px-6 font-medium text-background transition-opacity hover:opacity-90 sm:w-auto"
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
              className="flex gap-4 rounded-xl border border-black/10 p-4 dark:border-white/15"
            >
              <span
                aria-hidden
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-foreground text-sm font-semibold text-background"
              >
                {i + 1}
              </span>
              <div className="flex flex-col gap-1">
                <h3 className="font-medium">{step.title}</h3>
                <p className="text-zinc-600 dark:text-zinc-400">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="flex flex-col gap-3 text-sm text-zinc-600 dark:text-zinc-400">
        <p>
          <strong className="font-medium text-foreground">Privacy:</strong>{" "}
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
