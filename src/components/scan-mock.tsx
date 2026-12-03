import { RiskChip } from "./risk-chip";
import { SCAN_VIDEOS, scanSummary, scoreLevel } from "@/lib/scan";

/**
 * Decorative "channel scan" card: fake videos get scanned and flip to risk chips.
 * The default markup is the finished state (what reduced-motion users and no-JS see);
 * `Hero` animates it by toggling `data-state` on each `[data-scan-row]`
 * ("pending" shows the "Scanning" pill, anything else shows the final chip).
 */
export function ScanMock() {
  return (
    <div data-scan-root className="relative w-full max-w-md">
      <p className="sr-only">{scanSummary()}</p>
      <div
        aria-hidden
        className="relative overflow-hidden rounded-2xl border border-border bg-surface/90 shadow-2xl shadow-glow/20 backdrop-blur"
      >
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand text-xs font-bold text-primary-foreground">
            SC
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">@sample-channel</p>
            <p className="text-xs text-muted">Example scan · {SCAN_VIDEOS.length} recent uploads</p>
          </div>
          <span className="rounded-full bg-primary-soft px-2.5 py-1 text-xs font-medium text-link">Demo</span>
        </div>

        <ul data-scan-list className="relative divide-y divide-border">
          {SCAN_VIDEOS.map((v) => (
            <li key={v.title} data-scan-row data-score={v.score} className="group/row flex items-center gap-3 px-4 py-3">
              <span className="relative h-10 w-[4.5rem] shrink-0 overflow-hidden rounded-md bg-surface-muted">
                <span className="absolute inset-0 bg-brand opacity-30" />
                <span className="absolute bottom-1 right-1 h-1.5 w-6 rounded bg-foreground/30" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{v.title}</span>
                <span className="block text-xs text-muted">{v.meta}</span>
              </span>
              <span className="flex w-[7.5rem] shrink-0 flex-col items-end gap-1">
                <RiskChip level={scoreLevel(v.score)} className="group-data-[state=pending]/row:hidden" />
                <span className="hidden items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-1 text-xs font-semibold text-muted group-data-[state=pending]/row:inline-flex">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
                  Scanning
                </span>
                <span className="text-xs tabular-nums text-muted">
                  Score <span data-score-value className="font-semibold text-foreground">{v.score}</span>
                </span>
              </span>
            </li>
          ))}
          <li aria-hidden data-scan-line className="pointer-events-none absolute inset-x-0 top-0 h-px opacity-0">
            <span className="absolute inset-x-0 -top-6 h-12 bg-gradient-to-b from-transparent via-glow/25 to-transparent" />
            <span className="absolute inset-x-0 top-0 h-0.5 bg-brand shadow-[0_0_18px_2px_var(--glow)]" />
          </li>
        </ul>
      </div>
    </div>
  );
}
