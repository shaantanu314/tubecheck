import Link from "next/link";
import { TrendLine } from "@/components/trend-line";
import { deltaText, type ChannelHealth, type MetricTile } from "@/lib/health";
import { formatScanDate } from "@/lib/scanFormat";

/** The "is my channel getting safer?" panel: health score, then one tile per metric with its trend. */

const CHANGE_CLASS = { better: "text-risk-low", worse: "text-risk-high", same: "text-muted" } as const;
/** The arrow follows the number (up or down), the colour follows better or worse, so the arrow always matches the wording. */
const MOVED_ICON = { up: "▲", down: "▼", same: "=" } as const;

function Tile({ tile, href }: { tile: MetricTile; href: string }) {
  return (
    <li className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4">
      <h3 className="text-sm font-semibold">{tile.label}</h3>
      {tile.value === null ? (
        <p className="text-sm text-muted">{tile.emptyNote}</p>
      ) : (
        <>
          <p className="text-2xl font-semibold tabular-nums">{tile.valueText}</p>
          {tile.change ? (
            <p className={`text-sm font-medium ${CHANGE_CLASS[tile.change.direction]}`}>
              <span aria-hidden="true">{MOVED_ICON[tile.change.moved]}</span> {tile.change.text}
            </p>
          ) : (
            <p className="text-sm text-muted">
              {tile.previous === null ? "No earlier scan to compare with yet." : "Not available in the scan before."}
            </p>
          )}
          {tile.trend.length > 1 ? (
            <TrendLine values={tile.trend} label={`${tile.label} across saved scans`} />
          ) : null}
        </>
      )}
      <p className="text-xs text-muted">{tile.about}</p>
      {tile.value !== null && tile.videoIds.length > 0 ? (
        <Link href={href} className="text-sm font-medium text-link underline underline-offset-4">
          Show the {tile.videoIds.length} video{tile.videoIds.length === 1 ? "" : "s"}{" "}
          <span className="sr-only">behind {tile.label}</span>
        </Link>
      ) : tile.value !== null ? (
        <p className="text-sm text-muted">No videos behind this number.</p>
      ) : null}
    </li>
  );
}

export function ChannelHealthPanel({ health, channelId }: { health: ChannelHealth; channelId: string }) {
  const base = `/dashboard/${encodeURIComponent(channelId)}`;
  const since = health.previousScannedAt ? formatScanDate(health.previousScannedAt) : "";
  return (
    <section aria-labelledby="health-h" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-surface p-5">
        <div className="flex flex-col gap-1">
          <h2 id="health-h" className="text-sm font-semibold text-muted">
            Channel health
          </h2>
          <p className="flex items-baseline gap-2">
            <span className="text-6xl font-semibold tabular-nums leading-none">{health.health}</span>
            <span className="text-muted">out of 100</span>
          </p>
          {health.delta !== null ? (
            <p className={`text-sm font-medium ${health.delta > 0 ? "text-risk-low" : health.delta < 0 ? "text-risk-high" : "text-muted"}`}>
              <span aria-hidden="true">{health.delta > 0 ? "▲" : health.delta < 0 ? "▼" : "="}</span>{" "}
              {deltaText(health.delta, since)}
            </p>
          ) : (
            <p className="text-sm text-muted">Scan again after fixing things to see progress.</p>
          )}
          <p className="text-xs text-muted">100 means no risk found: health is 100 minus the overall risk score.</p>
        </div>
        {health.series.length > 1 ? (
          <TrendLine values={health.series} label="Health across saved scans" domain={[0, 100]} width={160} height={48} />
        ) : null}
      </div>
      <ul aria-label="Health metrics" className="grid gap-3 sm:grid-cols-2">
        {health.tiles.map((t) => (
          <Tile key={t.id} tile={t} href={`${base}?scan=${health.scanId}&focus=${t.id}#videos`} />
        ))}
      </ul>
    </section>
  );
}
