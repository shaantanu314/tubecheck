"use client";

import { useId, useState } from "react";
import type { Answers, PlatformVerdict } from "@/lib/aiLabelVerdict";
import { CAPTION_TOGGLE_NOTE, LABEL_RESEARCH, RESEARCH_SUMMARY, STYLE_NOTE } from "@/lib/aiLabelResearch";
import { disclosureCaption } from "@/lib/disclosureCaption";

/**
 * "How to say it" card under the verdicts: a caption line in the creator's own words, plus what the research
 * says about labels. Shown only when at least one platform needs a disclosure or will auto-label the file.
 * Text stays in this tab; nothing is saved or sent.
 */

export function needsDisclosure(results: readonly Pick<PlatformVerdict, "verdict">[]): boolean {
  return results.some((r) => r.verdict === "must-disclose" || r.verdict === "auto-label-permanent" || r.verdict === "auto-label-likely");
}

export function HowToSayIt({ answers, results }: { answers: Answers; results: readonly Pick<PlatformVerdict, "verdict">[] }) {
  const uid = useId();
  const [toolsText, setToolsText] = useState("");
  // `null` = show the generated line; a string = the person's own edit.
  const [edited, setEdited] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  if (!needsDisclosure(results)) return null;

  const tools = toolsText.split(",");
  const generated = disclosureCaption(answers, tools);
  const caption = edited ?? generated ?? "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(caption);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <section aria-labelledby={`${uid}-h`} className="flex flex-col gap-3 rounded-xl border border-border bg-surface-muted p-3 text-sm">
      <h5 id={`${uid}-h`} className="font-semibold">
        How to say it
      </h5>
      <p className="text-muted">
        Viewers tend to react better to a line that says which parts used AI than to a bare platform label. Write what is true for your video.
      </p>

      <div className="flex flex-col gap-1">
        <label htmlFor={`${uid}-tools`} className="font-medium">
          Tools or models you used (optional)
        </label>
        <input
          id={`${uid}-tools`}
          type="text"
          className="w-full rounded-lg border border-border bg-surface px-3 py-2"
          placeholder="e.g. Veo 3.1, ElevenLabs, Suno"
          maxLength={300}
          value={toolsText}
          onChange={(e) => {
            setToolsText(e.target.value);
            setEdited(null);
          }}
        />
        <p className="text-xs text-muted">Separate with commas. Writing and editing tools such as ChatGPT or CapCut are left out of the line.</p>
      </div>

      {generated === null && edited === null ? (
        <p className="text-muted">Your answers don&rsquo;t call for an AI caption line.</p>
      ) : (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${uid}-caption`} className="font-medium">
            Caption line
          </label>
          <textarea
            id={`${uid}-caption`}
            className="w-full rounded-lg border border-border bg-surface px-3 py-2"
            rows={2}
            maxLength={500}
            value={caption}
            onChange={(e) => setEdited(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void copy()}
              disabled={caption.trim() === ""}
              className="rounded-xl border border-border bg-surface px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            >
              Copy caption
            </button>
            <span role="status" className="text-sm text-muted">
              {copyState === "copied" && "Copied."}
              {copyState === "failed" && "Couldn't copy. Your browser blocked clipboard access."}
            </span>
          </div>
        </div>
      )}
      <p className="text-xs text-muted">{CAPTION_TOGGLE_NOTE}</p>

      <div className="flex flex-col gap-2 border-t border-border pt-3">
        <h6 className="font-medium">What the research says</h6>
        <ul className="flex flex-col gap-2">
          {LABEL_RESEARCH.map((r) => (
            <li key={r.id} className="flex flex-col gap-0.5">
              <span className="font-medium">{r.heading}</span>
              <span>{r.text}</span>
              <span className="text-xs text-muted">
                Read {r.lastVerified} ·{" "}
                {r.sources.map((s, i) => (
                  <span key={s.url}>
                    {i > 0 && ", "}
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-link underline underline-offset-4">
                      {s.label}
                    </a>
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
        <p className="font-medium">{RESEARCH_SUMMARY}</p>
      </div>

      <p className="border-t border-border pt-3 text-muted">{STYLE_NOTE}</p>
    </section>
  );
}
