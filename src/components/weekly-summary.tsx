import Link from "next/link";
import type { Worsened } from "@/lib/agency";
import { LEVEL_LABEL } from "@/lib/scan";

/** "What got worse this week", from the saved scans. Shown on the page only: there is no email yet. */
export function WeeklySummary({ worsened }: { worsened: Worsened[] }) {
  return (
    <section aria-labelledby="worse-this-week" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
      <h2 id="worse-this-week" className="text-xl font-semibold">
        What got worse this week
      </h2>
      {worsened.length === 0 ? (
        <p className="text-sm text-muted">No channel&apos;s score rose in the last 7 days. Re-scan a channel to see its latest change.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {worsened.map((w) => (
            <li key={w.channelId} className="flex flex-wrap items-baseline gap-x-2">
              <Link href={`/dashboard/${encodeURIComponent(w.channelId)}`} className="break-words font-medium text-link underline underline-offset-4">
                {w.title}
              </Link>
              <span>
                score {w.from} → {w.to} (+{w.change})
              </span>
              {w.levelFrom !== w.levelTo ? (
                <span className="text-muted">
                  {LEVEL_LABEL[w.levelFrom]} → {LEVEL_LABEL[w.levelTo]}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
