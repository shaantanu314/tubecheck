import Link from "next/link";
import { Suspense } from "react";
import { AgencyTable } from "@/components/agency-table";
import { ConnectYoutube } from "@/components/connect-youtube";
import { DeleteButton } from "@/components/delete-button";
import { RiskChip } from "@/components/risk-chip";
import { Sparkline } from "@/components/sparkline";
import { WeeklySummary } from "@/components/weekly-summary";
import { worsenedThisWeek } from "@/lib/agency";
import { getDb } from "@/lib/db";
import { formatScanDate } from "@/lib/scanFormat";
import { mongoScanStore } from "@/lib/scans";
import { SCAN_LIMITS, type ChannelRow } from "@/lib/scanTypes";
import { requirePageUser } from "@/lib/session";
import { getYoutubeAccount } from "@/lib/youtubeAccountServer";

export const metadata = { title: "My channels — Tube Check" };

async function Channels() {
  const user = await requirePageUser("/dashboard"); // redirects to /sign-in when signed out
  let rows: ChannelRow[];
  try {
    rows = await mongoScanStore(await getDb()).listChannels(user.id);
  } catch {
    return (
      <p role="alert" className="rounded-xl bg-risk-high-soft px-4 py-3 text-sm text-risk-high">
        We couldn&apos;t load your channels right now. Please try again in a moment.
      </p>
    );
  }
  if (rows.length === 0) {
    return (
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
        <p>
          Signed in as <span className="font-medium">{user.email}</span>. You haven&apos;t saved a scan yet.
        </p>
        <p className="text-muted">Check a channel while signed in and its report is saved here automatically.</p>
        <Link href="/check" className="font-medium text-link underline underline-offset-4">
          Check a channel
        </Link>
      </div>
    );
  }
  const atLimit = rows.length >= SCAN_LIMITS.maxChannels;
  const limitNote = atLimit ? (
    <p role="status" className="rounded-xl bg-surface-muted px-4 py-3 text-sm">
      You&apos;re using all {SCAN_LIMITS.maxChannels} channels this account can keep for now. Remove one to add another.
    </p>
  ) : null;
  if (rows.length >= 2) {
    return (
      <div className="flex flex-col gap-6">
        {limitNote}
        <WeeklySummary worsened={worsenedThisWeek(rows, new Date())} />
        <AgencyTable rows={rows} />
      </div>
    );
  }
  return (
    <>
      {limitNote}
      <ul aria-label="My channels" className="flex flex-col gap-3">
        {rows.map((c) => (
          <li key={c.channelId} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Link href={`/dashboard/${encodeURIComponent(c.channelId)}`} className="min-w-0 break-words text-lg font-semibold text-link underline underline-offset-4">
                {c.title}
              </Link>
              <Sparkline scores={c.history} />
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <RiskChip level={c.lastLevel} />
              <span>Score {Math.round(c.lastScore)} out of 100</span>
              <span>Last scanned {formatScanDate(c.lastScannedAt)}</span>
              <span>
                {c.scanCount} scan{c.scanCount === 1 ? "" : "s"}
              </span>
            </div>
            <div>
              <DeleteButton
                url={`/api/channels/${encodeURIComponent(c.channelId)}`}
                label="Remove channel"
                confirmLabel="Remove channel and its scans"
              />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

type Props = { searchParams: Promise<{ youtube?: string | string[] }> };

/** The Connect YouTube card. `?youtube=connect` is Google's return trip (finish the connection); `error` is a refusal. */
async function YoutubeCard({ searchParams }: Props) {
  const user = await requirePageUser("/dashboard");
  const { youtube } = await searchParams;
  const flag = Array.isArray(youtube) ? youtube[0] : youtube;

  let initial: { connected: boolean; channels: { channelId: string; title: string }[] } = { connected: false, channels: [] };
  try {
    const c = await (await getYoutubeAccount()).status(user.id);
    if (c) initial = { connected: true, channels: c.channels };
  } catch {
    // Connection status is optional here: the rest of the dashboard still works.
  }
  const googleReady = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

  return (
    <>
      {flag === "error" ? (
        <p role="alert" className="rounded-xl bg-risk-high-soft px-4 py-3 text-sm text-risk-high">
          Google didn&apos;t finish connecting your YouTube account. Try again and allow both YouTube permissions.
        </p>
      ) : null}
      <ConnectYoutube initial={initial} finishing={flag === "connect"} googleReady={googleReady} />
    </>
  );
}

export default function DashboardPage(props: Props) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-5 py-12 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight">My channels</h1>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Channels />
      </Suspense>
      <Suspense fallback={null}>
        <YoutubeCard {...props} />
      </Suspense>
      <Link href="/check" className="font-medium text-link underline underline-offset-4">
        Check another channel
      </Link>
    </div>
  );
}
