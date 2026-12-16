"use client";

import Link from "next/link";
import { useState } from "react";
import { DeleteButton } from "@/components/delete-button";
import { RescanButton } from "@/components/rescan-button";
import { RiskChip } from "@/components/risk-chip";
import { filterByLevel, scoreChange, SORTS, sortChannels, type LevelFilter, type SortKey } from "@/lib/agency";
import { LEVEL_LABEL } from "@/lib/scan";
import { formatScanDate } from "@/lib/scanFormat";
import type { ChannelRow } from "@/lib/scanTypes";

const selectClass = "rounded-lg border border-border bg-surface px-2 py-1.5 text-sm";

/** What the score did since the previous scan, in words as well as a sign, since colour alone isn't enough. */
export function ChangeCell({ change }: { change: number | null }) {
  if (change === null) return <span className="text-muted">First scan</span>;
  if (change === 0) return <span className="text-muted">No change</span>;
  return change > 0 ? (
    <span className="font-medium text-risk-high">+{change} (worse)</span>
  ) : (
    <span className="font-medium text-risk-low">−{Math.abs(change)} (better)</span>
  );
}

/** Every saved channel in one table, with sort and a filter by risk level. Shown from two channels up. */
export function AgencyTable({ rows }: { rows: ChannelRow[] }) {
  const [sort, setSort] = useState<SortKey>("risk");
  const [level, setLevel] = useState<LevelFilter>("all");
  const shown = sortChannels(filterByLevel(rows, level), sort);

  return (
    <section aria-labelledby="all-channels" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="all-channels" className="text-xl font-semibold">
          All channels
        </h2>
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="flex flex-col gap-1">
            Sort by
            <select className={selectClass} value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              {Object.entries(SORTS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Risk level
            <select className={selectClass} value={level} onChange={(e) => setLevel(e.target.value as LevelFilter)}>
              <option value="all">All levels</option>
              {(["high", "medium", "low"] as const).map((l) => (
                <option key={l} value={l}>
                  {LEVEL_LABEL[l]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
        <table className="w-full min-w-176 text-left text-sm">
          <thead className="text-muted">
            <tr className="border-b border-border">
              <th scope="col" className="px-4 py-3 font-medium">Channel</th>
              <th scope="col" className="px-4 py-3 font-medium">Health</th>
              <th scope="col" className="px-4 py-3 font-medium">Since last scan</th>
              <th scope="col" className="px-4 py-3 font-medium">Open items</th>
              <th scope="col" className="px-4 py-3 font-medium">Last scan</th>
              <th scope="col" className="px-4 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((c) => (
              <tr key={c.channelId} className="border-b border-border last:border-b-0 align-top">
                <th scope="row" className="px-4 py-3 font-semibold">
                  <Link href={`/dashboard/${encodeURIComponent(c.channelId)}`} className="break-words text-link underline underline-offset-4">
                    {c.title}
                  </Link>
                </th>
                <td className="px-4 py-3">
                  <div className="flex flex-col items-start gap-1">
                    <RiskChip level={c.lastLevel} />
                    <span className="text-muted">Score {Math.round(c.lastScore)} / 100</span>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <ChangeCell change={scoreChange(c)} />
                </td>
                <td className="px-4 py-3">{c.openItems}</td>
                <td className="px-4 py-3 whitespace-nowrap">{formatScanDate(c.lastScannedAt)}</td>
                <td className="px-4 py-3">
                  <div className="flex flex-col items-start gap-2">
                    <RescanButton channelId={c.channelId} compact name={c.title} />
                    <DeleteButton
                      url={`/api/channels/${encodeURIComponent(c.channelId)}`}
                      label="Remove channel"
                      confirmLabel="Remove channel and its scans"
                    />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length === 0 ? (
        <p role="status" className="text-sm text-muted">
          No channel has this risk level right now.
        </p>
      ) : null}
    </section>
  );
}
