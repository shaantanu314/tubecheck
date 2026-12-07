import Link from "next/link";
import { LEVEL_LABEL } from "@/lib/report";
import type { ScanDiff, VideoMove } from "@/lib/rescan";

/** "What changed" since the scan before: the headline, then videos, new uploads and signals that cleared or appeared. */

const SHOWN = 5;

function Moves({ title, moves, tone }: { title: string; moves: VideoMove[]; tone: "text-risk-low" | "text-risk-high" }) {
  if (moves.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-sm font-semibold">
        {title} ({moves.length})
      </h3>
      <ul className="flex flex-col gap-1 text-sm">
        {moves.slice(0, SHOWN).map((m) => (
          <li key={m.videoId} className="break-words">
            {m.title} <span className={`font-medium ${tone}`}>{LEVEL_LABEL[m.from]} → {LEVEL_LABEL[m.to]}</span>{" "}
            <span className="text-muted">
              ({m.scoreFrom} → {m.scoreTo})
            </span>
          </li>
        ))}
      </ul>
      {moves.length > SHOWN ? <p className="text-sm text-muted">and {moves.length - SHOWN} more</p> : null}
    </div>
  );
}

export function WhatChanged({ diff, checkHref = "/check" }: { diff: ScanDiff; checkHref?: string }) {
  const quiet =
    diff.improved.length === 0 && diff.worsened.length === 0 && diff.newUploads.length === 0 && diff.cleared.length === 0 && diff.appeared.length === 0;
  const tone = diff.healthDelta > 0 ? "text-risk-low" : diff.healthDelta < 0 ? "text-risk-high" : "text-muted";
  return (
    <section aria-labelledby="changed-h" className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4">
      <div className="flex flex-col gap-1">
        <h2 id="changed-h" className="text-xl font-semibold">
          What changed
        </h2>
        <p className={`font-medium ${tone}`}>{diff.headline}</p>
        <p className="text-sm text-muted">
          Health went from {diff.healthBefore} to {diff.healthAfter} out of 100, compared with the scan of {diff.sinceLabel}.
        </p>
      </div>
      <Moves title="Videos that got safer" moves={diff.improved} tone="text-risk-low" />
      <Moves title="Videos that got riskier" moves={diff.worsened} tone="text-risk-high" />
      {diff.newUploads.length > 0 ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">
            New uploads since then ({diff.newUploads.length})
          </h3>
          <ul className="flex flex-col gap-1 text-sm">
            {diff.newUploads.slice(0, SHOWN).map((u) => (
              <li key={u.videoId} className="break-words">
                {u.title}
              </li>
            ))}
          </ul>
          {diff.newUploads.length > SHOWN ? <p className="text-sm text-muted">and {diff.newUploads.length - SHOWN} more</p> : null}
        </div>
      ) : null}
      {diff.cleared.length > 0 ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">Signals that cleared</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {diff.cleared.map((s) => (
              <li key={s.signal}>
                <span className="font-medium text-risk-low">{s.label}</span>: was on {s.before} video{s.before === 1 ? "" : "s"}, now on none
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {diff.appeared.length > 0 ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">Signals that appeared</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {diff.appeared.map((s) => (
              <li key={s.signal}>
                <span className="font-medium text-risk-high">{s.label}</span>: now on {s.after} video{s.after === 1 ? "" : "s"}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {quiet ? <p className="text-sm text-muted">Nothing moved between these two scans.</p> : null}
      {diff.notCompared.length > 0 ? (
        <p className="rounded-lg bg-surface-muted px-3 py-2 text-sm">
          This scan didn&apos;t include the captions or Studio export the earlier one used, so {diff.notCompared.join(", ")} couldn&apos;t be
          compared.{" "}
          <Link href={checkHref} className="font-medium text-link underline underline-offset-4">
            Check again with those files
          </Link>
        </p>
      ) : null}
    </section>
  );
}
