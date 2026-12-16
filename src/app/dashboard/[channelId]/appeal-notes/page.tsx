import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AppealNotesView } from "@/components/appeal-notes";
import { buildAppealNotes, type NotesScan } from "@/lib/appealNotes";
import { getDb } from "@/lib/db";
import { mongoScanStore } from "@/lib/scans";
import { channelIdSchema, readSavedResult } from "@/lib/scanTypes";
import { requirePageUser } from "@/lib/session";

export const metadata = { title: "Appeal notes — Tube Check" };

type Props = { params: Promise<{ channelId: string }> };

async function Notes({ params }: Props) {
  const { channelId } = await params;
  if (!channelIdSchema.safeParse(channelId).success) notFound();
  const user = await requirePageUser(`/dashboard/${encodeURIComponent(channelId)}/appeal-notes`);

  let notes;
  try {
    // Every read below filters by the signed-in user's id, so only their own saved scans and items are ever used.
    const store = mongoScanStore(await getDb());
    const list = await store.listScans(user.id, channelId);
    const saved = await Promise.all(list.map((s) => store.getScan(user.id, s.id)));
    const title = saved.find((s) => s)?.channelTitle ?? "Channel"; // newest first
    const scans = [...saved].reverse().flatMap((s): NotesScan[] => {
      const result = s ? readSavedResult(s) : null; // a scan from an older scorer is skipped, not trusted
      return s && result ? [{ id: s.id, scannedAt: s.scannedAt, score: s.score, level: s.level, uploads: s.uploads, result }] : [];
    });
    const items = await store.ensureActionItems(user.id, channelId);
    notes = buildAppealNotes({ channelTitle: title, scans, items });
  } catch {
    return (
      <p role="alert" className="rounded-xl bg-risk-high-soft px-4 py-3 text-sm text-risk-high">
        We couldn&apos;t load the appeal notes right now. Please try again in a moment.
      </p>
    );
  }
  if (!notes) notFound();
  return <AppealNotesView notes={notes} backHref={`/dashboard/${encodeURIComponent(channelId)}`} />;
}

export default function AppealNotesPage(props: Props) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-5 py-12 sm:py-20">
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Notes {...props} />
      </Suspense>
      <Link href="/dashboard" className="no-print font-medium text-link underline underline-offset-4">
        ← My channels
      </Link>
    </div>
  );
}
