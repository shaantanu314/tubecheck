"use client";

import { useRef, useState } from "react";
import {
  ACTION_LIMITS,
  ACTION_STATUSES,
  BAND_LABEL,
  countByStatus,
  groupByImpact,
  impactText,
  STATUS_TEXT,
  type ActionItem,
  type ActionItemUpdate,
  type ActionStatus,
} from "@/lib/actionItems";
import { videoUrl } from "@/lib/report";
import { formatScanDate } from "@/lib/scanFormat";

/**
 * The Action items panel: the plan as a checklist grouped by impact (biggest first), with a status and a note per item.
 * Changes are saved with PATCH /api/action-items/[id] and shown at once; a failed save puts the old value back.
 * Nothing is closed for the user: "looks fixed" items only ask for confirmation.
 */

export function ActionItems({
  items,
  looksFixed,
  videoTitles,
  onChange,
}: {
  items: readonly ActionItem[];
  /** Keys of to do items whose problem no longer appears in the latest scan. */
  looksFixed: readonly string[];
  videoTitles: Readonly<Record<string, string>>;
  onChange: (item: ActionItem) => void;
}) {
  const counts = countByStatus(items);
  const groups = groupByImpact(items);
  const fixed = new Set(looksFixed);
  return (
    <section aria-labelledby="actions-h" className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="actions-h" className="text-xl font-semibold">
          Action items
        </h2>
        <p role="status" className="text-sm text-muted">
          {counts.todo} to do · {counts.done} done · {counts.wont_fix} won&apos;t fix
        </p>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted">Nothing to do: your latest scan has no fixes to suggest.</p>
      ) : (
        groups.map((g) => (
          <div key={g.band} className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-muted">{BAND_LABEL[g.band]}</h3>
            <ul className="flex flex-col gap-3">
              {g.items.map((item) => (
                <Item key={item.id} item={item} looksFixed={fixed.has(item.key)} videoTitles={videoTitles} onChange={onChange} />
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}

function Item({
  item,
  looksFixed,
  videoTitles,
  onChange,
}: {
  item: ActionItem;
  looksFixed: boolean;
  videoTitles: Readonly<Record<string, string>>;
  onChange: (item: ActionItem) => void;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(0);
  const [note, setNote] = useState(item.note);
  // Saves for one item run one after another, so a note saved on blur is never dropped (or overtaken) while a status
  // change is still in flight, and the last response always matches the last change.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const busy = pending > 0;

  function save(patch: ActionItemUpdate) {
    setError("");
    setPending((n) => n + 1);
    queue.current = queue.current.then(() => send(patch)).finally(() => setPending((n) => n - 1));
  }

  async function send(patch: ActionItemUpdate) {
    try {
      const res = await fetch(`/api/action-items/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const body: unknown = await res.json().catch(() => null);
      const saved = (body as { item?: ActionItem } | null)?.item;
      if (!res.ok || !saved) {
        setError("Couldn't save that change. Please try again.");
        if (patch.note !== undefined) setNote(item.note);
        return;
      }
      onChange(saved);
    } catch {
      setError("Couldn't reach Tube Check. Please try again.");
      if (patch.note !== undefined) setNote(item.note);
    }
  }

  const id = `item-${item.id}`;
  const label = "rounded-lg border border-border bg-surface px-2 py-1 text-sm";
  return (
    <li className={`flex flex-col gap-2 rounded-xl border border-border p-3 ${item.status === "todo" ? "bg-surface" : "bg-surface-muted"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className={`min-w-0 break-words font-medium ${item.status === "todo" ? "" : "text-muted line-through"}`}>{item.title}</p>
        <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-accent-text">
          {impactText(item.impact)}
        </span>
      </div>
      <p className="break-words text-sm text-muted">{item.detail}</p>
      {item.status === "done" && item.verifiedAt ? (
        <p className="w-fit rounded-full bg-risk-low-soft px-2.5 py-0.5 text-xs font-semibold text-risk-low">
          Done (verified): gone in the scan of {formatScanDate(item.verifiedAt)}
        </p>
      ) : null}
      {item.videoIds.length > 0 && (
        <p className="break-words text-sm">
          <span className="font-medium">Videos: </span>
          {item.videoIds.map((v, i) => (
            <span key={v}>
              {i > 0 ? ", " : ""}
              <a href={videoUrl(v)} target="_blank" rel="noopener noreferrer" className="text-link underline underline-offset-4">
                {videoTitles[v] ?? v}
                <span className="sr-only"> (opens YouTube in a new tab)</span>
              </a>
            </span>
          ))}
        </p>
      )}
      {looksFixed && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg bg-risk-low-soft px-3 py-2 text-sm text-risk-low">
          <span className="font-medium">Looks fixed — confirm.</span> This no longer shows up in your latest scan.
          <button type="button" disabled={busy} onClick={() => save({ status: "done" })} className="rounded-lg border border-risk-low bg-surface px-2.5 py-1 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60">
            Mark as done
          </button>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-status`} className="text-sm font-medium">
          Status
        </label>
        <select
          id={`${id}-status`}
          aria-label={`Status for ${item.title}`}
          value={item.status}
          disabled={busy}
          onChange={(e) => save({ status: e.target.value as ActionStatus })}
          className={label}
        >
          {ACTION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_TEXT[s]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-note`} className="text-sm font-medium">
          Note
        </label>
        <textarea
          id={`${id}-note`}
          aria-label={`Note for ${item.title}`}
          rows={2}
          maxLength={ACTION_LIMITS.noteChars}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => {
            if (note.trim() !== item.note) save({ note });
          }}
          placeholder="Optional: what you changed or why you're skipping it"
          className="min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
        />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-risk-high">
          {error}
        </p>
      ) : null}
    </li>
  );
}
