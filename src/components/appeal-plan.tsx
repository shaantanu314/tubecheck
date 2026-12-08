"use client";

import { useId } from "react";
import { REJECTION_LABEL, type AppealPlan, type RejectionType } from "@/lib/appealPlan";

/**
 * The "Appeal video plan" section of the report: a timed outline for a short unlisted appeal video, built in the
 * browser from the scan. The creator says which policy the rejection named and whether they have appealed already.
 */

const TYPES: RejectionType[] = ["reused", "inauthentic"];

export function AppealPlanSection({
  plan,
  rejectionType,
  onRejectionType,
  alreadyAppealed,
  onAlreadyAppealed,
}: {
  plan: AppealPlan;
  rejectionType: RejectionType;
  onRejectionType: (type: RejectionType) => void;
  alreadyAppealed: boolean;
  onAlreadyAppealed: (value: boolean) => void;
}) {
  const name = useId();
  return (
    <section aria-labelledby="appeal-h" className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4">
      <div>
        <h3 id="appeal-h" className="text-lg font-semibold">
          Appeal video plan
        </h3>
        <p className="mt-1 text-sm text-muted">
          If your channel was rejected, one new unlisted video under 5 minutes is often the best appeal. This outline
          is filled in from your scan.
        </p>
      </div>

      <fieldset className="flex flex-col gap-2 text-sm">
        <legend className="font-medium">What did the rejection say?</legend>
        <div className="flex flex-wrap gap-4">
          {TYPES.map((t) => (
            <label key={t} className="flex items-center gap-2">
              <input
                type="radio"
                name={name}
                value={t}
                checked={rejectionType === t}
                onChange={() => onRejectionType(t)}
                className="h-4 w-4"
              />
              {REJECTION_LABEL[t]}
            </label>
          ))}
        </div>
        <label className="mt-1 flex items-center gap-2">
          <input
            type="checkbox"
            checked={alreadyAppealed}
            onChange={(e) => onAlreadyAppealed(e.target.checked)}
            className="h-4 w-4"
          />
          I have already appealed once
        </label>
      </fieldset>

      {plan.warning && (
        <p role="note" className="rounded-xl bg-risk-high-soft px-4 py-3 text-sm font-medium text-risk-high">
          {plan.warning}
        </p>
      )}

      <div>
        <h4 className="text-sm font-semibold">Before you record</h4>
        <ul aria-label="Before you record" className="mt-1 flex list-disc flex-col gap-1 pl-5 text-sm">
          {plan.checklist.map((c) => (
            <li key={c} className="break-words">
              {c}
            </li>
          ))}
        </ul>
      </div>

      <div>
        <h4 className="text-sm font-semibold">Outline (under 5 minutes)</h4>
        <ol aria-label="Appeal video outline" className="mt-1 flex flex-col gap-3 text-sm">
          {plan.steps.map((s) => (
            <li key={s.range} className="break-words">
              <p className="font-medium">
                <span className="tabular-nums">{s.range}</span> {s.title}
              </p>
              <ul className="mt-1 flex list-disc flex-col gap-1 pl-5 text-muted">
                {s.points.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </div>

      {plan.notes.length > 0 && (
        <ul aria-label="Notes on this plan" className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted">
          {plan.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      <p className="text-xs text-muted">{plan.disclaimer}</p>
    </section>
  );
}
