const PHRASES = [
  "same intro",
  "same script",
  "templated titles",
  "copy-pasted descriptions",
  "identical runtimes",
  "upload bursts",
  "reused footage",
  "no narration",
];

function Row({ hidden }: { hidden?: boolean }) {
  return (
    <ul
      aria-hidden={hidden || undefined}
      className={`flex shrink-0 items-center gap-8 pr-8 ${hidden ? "motion-reduce:hidden" : "motion-reduce:flex-wrap motion-reduce:justify-center"}`}
    >
      {PHRASES.map((p, i) => (
        <li key={p} className="flex items-center gap-8 whitespace-nowrap">
          <span className={`text-3xl font-bold tracking-tight sm:text-5xl ${i % 2 ? "text-muted" : "bg-brand-text bg-clip-text text-transparent"}`}>{p}</span>
          <span aria-hidden className="h-2 w-2 rounded-full bg-primary" />
        </li>
      ))}
    </ul>
  );
}

/** Big-type band of the red flags a reviewer notices. Pure CSS: pauses on hover, static when motion is reduced. */
export function Marquee() {
  return (
    <section aria-label="What reviewers notice" className="overflow-hidden border-y border-border py-8">
      <div className="flex w-max animate-marquee hover:[animation-play-state:paused] motion-reduce:w-auto motion-reduce:animate-none motion-reduce:justify-center">
        <Row />
        <Row hidden />
      </div>
    </section>
  );
}
