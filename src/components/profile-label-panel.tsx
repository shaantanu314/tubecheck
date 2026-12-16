"use client";

import { useId, useState } from "react";
import { AI_LABEL_RULES, type PlatformId } from "@/lib/aiLabelRules";
import {
  EMPTY_PROFILE_ANSWERS,
  PROFILE_OUTCOME_DETAIL,
  PROFILE_OUTCOME_LABELS,
  profileOutcome,
  type ProfileAnswers,
} from "@/lib/profileLabel";

const META_PLATFORMS: readonly PlatformId[] = ["instagram", "facebook"];

function YesNo({ legend, name, value, onChange }: { legend: string; name: string; value: boolean | null; onChange: (v: boolean) => void }) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="flex gap-4 text-sm">
        {([true, false] as const).map((v) => (
          <label key={String(v)} className="inline-flex items-center gap-2">
            <input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} />
            {v ? "Yes" : "No"}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Meta's account-level AI label. Answers stay in this tab; nothing is saved or sent. */
export function ProfileLabelPanel() {
  const uid = useId();
  const [answers, setAnswers] = useState<ProfileAnswers>(EMPTY_PROFILE_ANSWERS);
  const outcome = profileOutcome(answers);

  return (
    <section aria-labelledby={`${uid}-h`} className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4">
      <h2 id={`${uid}-h`} className="text-xl font-semibold tracking-tight">
        Does my account need the AI-generated profile label?
      </h2>
      <p className="text-sm text-muted">Instagram and Facebook have an account-level label, separate from the label on a single post. Two questions. Nothing you answer is saved or sent.</p>

      <YesNo
        legend="Does the profile show an AI-generated person presented as a person?"
        name={`${uid}-ai-person`}
        value={answers.aiPerson}
        onChange={(v) => setAnswers((a) => ({ ...a, aiPerson: v }))}
      />
      <YesNo
        legend="Do you appear as yourself and only use AI tools?"
        name={`${uid}-yourself`}
        value={answers.yourself}
        onChange={(v) => setAnswers((a) => ({ ...a, yourself: v }))}
      />

      {outcome && (
        <div role="status" className="flex flex-col gap-3 text-sm">
          <p>
            <span className="font-semibold">Result: {PROFILE_OUTCOME_LABELS[outcome]}.</span> {PROFILE_OUTCOME_DETAIL[outcome]}
          </p>
          {outcome !== "not-needed" && (
            <ul className="flex flex-col gap-3">
              {META_PLATFORMS.map((id) => {
                const rule = AI_LABEL_RULES[id];
                const n = rule.profileLabel;
                if (!n) return null;
                return (
                  <li key={id} className="flex flex-col gap-1 rounded-xl border border-border p-3">
                    <h3 className="font-semibold">{rule.name}</h3>
                    <p>{n.text}</p>
                    <p>
                      <span className="font-medium">Where to switch it on:</span> {n.switchOn}
                    </p>
                    <p>
                      <span className="font-medium">If you were notified:</span> {n.notified}
                    </p>
                    <p>
                      <span className="font-medium">Appeal:</span> {n.appeal}
                    </p>
                    <p className="text-muted">{n.caveat}</p>
                    <p className="text-xs text-muted">
                      Checked {n.lastVerified} ·{" "}
                      <a href={n.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-link underline underline-offset-4">
                        Source
                      </a>
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <div className="flex flex-col gap-1 text-sm">
        <h3 className="font-semibold">Reported, not confirmed</h3>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          {AI_LABEL_RULES.instagram.reported?.map((r) => (
            <li key={r.text}>
              {r.text}{" "}
              <a href={r.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-link underline underline-offset-4">
                Source
              </a>{" "}
              (checked {r.lastVerified})
            </li>
          ))}
        </ul>
      </div>
      <p className="text-xs text-muted">Not legal advice; not affiliated with Meta. Label honestly: platforms penalise unlabelled realistic AI content.</p>
    </section>
  );
}
