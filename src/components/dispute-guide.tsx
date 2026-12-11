import Link from "next/link";
import { AI_LABEL_RULES, PLATFORM_ORDER } from "@/lib/aiLabelRules";
import { GATHER_CHECKLIST, disputeAdviceForAll } from "@/lib/disputeAdvice";
import type { Verdict } from "@/lib/aiLabelVerdict";

/**
 * "Label wrong, or reach dropped?" Static guide per platform (from `aiLabelRules.ts`, so it can be updated
 * without touching this file) and a small card under the verdicts that says whether the label is probably right.
 * Nothing here suggests removing or hiding AI signals.
 */

export const DISPUTE_SECTION_ID = "label-wrong";

export function DisputeGuide() {
  return (
    <section id={DISPUTE_SECTION_ID} aria-labelledby={`${DISPUTE_SECTION_ID}-h`} className="flex scroll-mt-6 flex-col gap-4">
      <h2 id={`${DISPUTE_SECTION_ID}-h`} className="text-xl font-semibold tracking-tight">
        Label wrong, or reach dropped?
      </h2>
      <p className="text-muted">
        Photographers and designers often see an &ldquo;AI info&rdquo; label after using an upscaler or a generative-fill tool. What each platform says you can do is
        below. If the file really is AI-made or AI-changed and could pass as real, the label is probably right: disclose it and keep a record.
      </p>

      <ul className="flex flex-col gap-4">
        {PLATFORM_ORDER.map((p) => {
          const rule = AI_LABEL_RULES[p];
          const d = rule.disputeSteps;
          return (
            <li key={p} className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4 text-sm">
              <h3 className="font-semibold">{rule.name}</h3>
              <ol className="list-decimal space-y-1 pl-5">
                {d.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              {d.cannotChange.length > 0 && (
                <div>
                  <p className="font-medium">Can&rsquo;t be changed:</p>
                  <ul className="list-disc space-y-1 pl-5">
                    {d.cannotChange.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="font-medium">{d.caveat}</p>
              <p className="text-xs text-muted">
                Checked {d.lastVerified} ·{" "}
                <a href={d.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-link underline underline-offset-4">
                  Source
                </a>
              </p>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-col gap-1 text-sm">
        <h3 className="font-semibold">What to gather before you appeal</h3>
        <ul className="list-disc space-y-1 pl-5">
          {GATHER_CHECKLIST.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
        <p className="text-muted">You don&rsquo;t need a platform account for any of this; the checks on this page run in your browser.</p>
      </div>
    </section>
  );
}

/** Under the verdicts: is the label probably right, or can you appeal? Links to the guide above. */
export function DisputeAdviceCard({ verdicts, signalsFound }: { verdicts: readonly Verdict[]; signalsFound: boolean | null }) {
  const advice = disputeAdviceForAll(verdicts, signalsFound);
  const showChecklist = advice.kind === "can-appeal";
  return (
    <section aria-label="Label wrong, or reach dropped?" className="flex flex-col gap-2 rounded-xl border border-border bg-surface-muted p-3 text-sm">
      <h5 className="font-semibold">Label wrong, or reach dropped?</h5>
      <p className="font-medium">{advice.headline}</p>
      <p>{advice.detail}</p>
      {showChecklist && (
        <ul className="list-disc space-y-1 pl-5">
          {GATHER_CHECKLIST.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
      )}
      <Link href={`#${DISPUTE_SECTION_ID}`} className="w-fit font-medium text-link underline underline-offset-4">
        What each platform says you can do
      </Link>
    </section>
  );
}
