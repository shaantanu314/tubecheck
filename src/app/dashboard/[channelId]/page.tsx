import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { DeleteButton } from "@/components/delete-button";
import { RiskChip } from "@/components/risk-chip";
import { ChannelHealthPanel } from "@/components/channel-health";
import { ChannelWorkspace } from "@/components/channel-workspace";
import { RescanButton } from "@/components/rescan-button";
import { WhatChanged } from "@/components/what-changed";
import { looksFixedKeys, type ActionItem } from "@/lib/actionItems";
import { getDb } from "@/lib/db";
import { buildHealth, isMetricId, type ChannelHealth, type HealthScan } from "@/lib/health";
import { diffScans, type ScanDiff } from "@/lib/rescan";
import { formatScanDate } from "@/lib/scanFormat";
import { mongoScanStore } from "@/lib/scans";
import { channelIdSchema, readSavedResult, scanIdSchema, type SavedScan, type ScanListItem } from "@/lib/scanTypes";
import { requirePageUser } from "@/lib/session";

export const metadata = { title: "Channel history — Tube Check" };

type Props = { params: Promise<{ channelId: string }>; searchParams: Promise<{ scan?: string | string[]; focus?: string | string[] }> };

async function History({ params, searchParams }: Props) {
  const { channelId } = await params;
  const { scan, focus } = await searchParams;
  if (!channelIdSchema.safeParse(channelId).success) notFound();
  const user = await requirePageUser(`/dashboard/${encodeURIComponent(channelId)}`);

  let list: ScanListItem[];
  let selected: SavedScan | null = null;
  let items: ActionItem[] = [];
  let looksFixed: string[] = [];
  let health: ChannelHealth | null = null;
  let diff: ScanDiff | null = null;
  try {
    const store = mongoScanStore(await getDb());
    list = await store.listScans(user.id, channelId);
    const wanted = Array.isArray(scan) ? scan[0] : scan;
    const id = wanted && scanIdSchema.safeParse(wanted).success && list.some((s) => s.id === wanted) ? wanted : list[0]?.id;
    selected = id ? await store.getScan(user.id, id) : null;
    if (selected) {
      // Every saved scan of this channel (a handful, newest first in `list`), oldest first for the trend.
      const all = (await Promise.all(list.map((s) => (s.id === selected!.id ? selected : store.getScan(user.id, s.id)))))
        .reverse()
        .flatMap((s): HealthScan[] => {
          const result = s ? readSavedResult(s) : null;
          return s && result ? [{ id: s.id, scannedAt: s.scannedAt, uploads: s.uploads, result }] : [];
        });
      health = buildHealth(all, selected.id);
      // What changed since the scan right before the one on screen (none for the first scan).
      const at = all.findIndex((s) => s.id === selected!.id);
      if (at > 0) diff = diffScans(all[at - 1], all[at]);
    }

    // Action items (derived now for a channel saved before they existed), and which open ones no longer show up in the
    // LATEST scan, whichever scan is on screen.
    items = await store.ensureActionItems(user.id, channelId);
    try {
      const latest = list[0] && selected && list[0].id !== selected.id ? await store.getScan(user.id, list[0].id) : selected;
      const result = latest ? readSavedResult(latest) : null; // a scan from an older scorer is skipped, not trusted
      if (result) looksFixed = [...looksFixedKeys(items, result)];
    } catch {
      // The hint is optional: the items themselves still show.
    }
  } catch {
    return (
      <p role="alert" className="rounded-xl bg-risk-high-soft px-4 py-3 text-sm text-risk-high">
        We couldn&apos;t load this channel right now. Please try again in a moment.
      </p>
    );
  }
  if (list.length === 0 || !selected) notFound();

  const focusId = Array.isArray(focus) ? focus[0] : focus;
  const tile = health && isMetricId(focusId) ? health.tiles.find((t) => t.id === focusId) : undefined;
  const focusProp = tile
    ? { label: tile.label, videoIds: tile.videoIds, clearHref: `/dashboard/${encodeURIComponent(channelId)}?scan=${selected.id}#videos` }
    : undefined;

  return (
    <>
      <h1 className="min-w-0 break-words text-3xl font-semibold tracking-tight">{selected.channelTitle}</h1>
      <RescanButton channelId={channelId} />
      <p>
        <Link href={`/dashboard/${encodeURIComponent(channelId)}/appeal-notes`} className="font-medium text-link underline underline-offset-4">
          Appeal notes: what you changed since the scan (printable)
        </Link>
      </p>
      {diff ? <WhatChanged diff={diff} checkHref={`/check?channel=${encodeURIComponent(channelId)}`} /> : null}
      {health ? <ChannelHealthPanel health={health} channelId={channelId} /> : null}
      <section aria-labelledby="scans-h" className="flex flex-col gap-3">
        <h2 id="scans-h" className="text-xl font-semibold">
          Scans
        </h2>
        <ul aria-label="Scans" className="flex flex-col gap-2">
          {list.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3">
              <Link
                href={`/dashboard/${encodeURIComponent(channelId)}?scan=${s.id}`}
                aria-current={s.id === selected.id ? "page" : undefined}
                className={`rounded-lg text-link underline underline-offset-4 ${s.id === selected.id ? "font-semibold" : ""}`}
              >
                {formatScanDate(s.scannedAt)}
              </Link>
              <span className="flex items-center gap-2 text-sm text-muted">
                <RiskChip level={s.level} /> {Math.round(s.score)} out of 100
              </span>
              <DeleteButton
                url={`/api/scans/${s.id}`}
                label="Delete scan"
                confirmLabel="Delete this scan"
                afterDelete={list.length === 1 ? "/dashboard" : `/dashboard/${encodeURIComponent(channelId)}`}
              />
            </li>
          ))}
        </ul>
      </section>
      <p className="text-sm text-muted">Showing the scan from {formatScanDate(selected.scannedAt)}.</p>
      <ChannelWorkspace key={`${list[0].id}:${selected.id}`} scan={selected} initialItems={items} looksFixed={looksFixed} focus={focusProp} />
    </>
  );
}

export default function ChannelPage(props: Props) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-5 py-12 sm:py-20">
      <Link href="/dashboard" className="font-medium text-link underline underline-offset-4">
        ← My channels
      </Link>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <History {...props} />
      </Suspense>
    </div>
  );
}
