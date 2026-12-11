"use client";

import { useId, useState } from "react";
import type { Answers } from "@/lib/aiLabelVerdict";
import type { HashState } from "@/lib/fileHash";
import type { ProvenanceSignals } from "@/lib/provenance";
import {
  EMPTY_CREATOR,
  MAX_TEXT_LENGTH,
  MAX_TOOLS,
  MAX_TOOL_LENGTH,
  MAX_URL_LENGTH,
  POST_PLATFORMS,
  RECORD_FOOTER,
  TOOL_SUGGESTIONS,
  buildRecord,
  cleanTools,
  recordJsonFileName,
  recordMarkdownFileName,
  recordToJson,
  recordToMarkdown,
  type CreatorFields,
  type PostPlatform,
} from "@/lib/provenanceRecord";

/**
 * "Provenance record" panel under the verdicts on /label-check. It builds a record from what the page already
 * knows plus what only the creator knows, and downloads it as Markdown or JSON. Nothing is uploaded or saved.
 */

export type PanelFile = {
  id: number;
  name: string;
  sizeBytes: number;
  hash: HashState;
  signals: ProvenanceSignals;
  role: "single" | "source" | "final";
};

const inputClass = "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm";
const buttonClass =
  "rounded-xl border border-border bg-surface px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";

function download(fileName: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function HashLine({ hash }: { hash: HashState }) {
  if (hash.status === "hashing") {
    const pct = hash.totalBytes > 0 ? Math.round((hash.doneBytes / hash.totalBytes) * 100) : 0;
    return (
      <span className="flex items-center gap-2 text-xs text-muted">
        <progress className="h-1.5 w-24" value={pct} max={100} aria-label="Hashing progress" />
        Hashing in your browser… {pct}%
      </span>
    );
  }
  if (hash.status === "error") return <span className="text-xs text-risk-high">Couldn&rsquo;t compute the hash. The record will say so.</span>;
  return (
    <span className="break-all text-xs text-muted">
      SHA-256 <code>{hash.sha256}</code>
    </span>
  );
}

export function ProvenanceRecordPanel({ files, answers }: { files: PanelFile[]; answers: Answers }) {
  const uid = useId();
  const [names, setNames] = useState<Record<number, string>>({});
  const [creator, setCreator] = useState<CreatorFields>(EMPTY_CREATOR);
  const [toolDraft, setToolDraft] = useState("");

  const hashing = files.filter((f) => f.hash.status === "hashing").length;
  const set = <K extends keyof CreatorFields>(key: K, value: CreatorFields[K]) => setCreator((c) => ({ ...c, [key]: value }));

  function addTool() {
    const next = cleanTools([...creator.toolsUsed, toolDraft]);
    set("toolsUsed", next);
    setToolDraft("");
  }

  function currentRecord() {
    return buildRecord({
      files: files.map((f) => ({
        name: names[f.id] ?? f.name,
        originalName: f.name,
        sizeBytes: f.sizeBytes,
        sha256: f.hash.status === "done" ? f.hash.sha256 : null,
        role: f.role,
        signals: f.signals,
      })),
      answers,
      creator,
      checkedOn: new Date().toISOString().slice(0, 10),
    });
  }

  function exportAs(kind: "md" | "json") {
    const record = currentRecord();
    if (kind === "json") download(recordJsonFileName(record.checkedOn), recordToJson(record), "application/json");
    else download(recordMarkdownFileName(record.checkedOn), recordToMarkdown(record), "text/markdown");
  }

  return (
    <section aria-labelledby={`${uid}-h`} className="mt-4 flex flex-col gap-4 border-t border-border pt-4">
      <h4 id={`${uid}-h`} className="font-semibold">
        Provenance record
      </h4>
      <p className="text-sm text-muted">
        Keep a record of what you made and what you disclosed, in case a platform labels a post or limits your reach and you need to explain. It is built here from the
        checks above plus what you add; nothing is uploaded or saved.
      </p>

      <div className="flex flex-col gap-3">
        {files.map((f) => (
          <div key={f.id} className="flex flex-col gap-1">
            <label className="text-sm" htmlFor={`${uid}-name-${f.id}`}>
              Name in the record{files.length > 1 ? (f.role === "final" ? " (final export)" : " (source)") : ""}
            </label>
            <input
              id={`${uid}-name-${f.id}`}
              type="text"
              className={inputClass}
              value={names[f.id] ?? f.name}
              maxLength={200}
              onChange={(e) => setNames((n) => ({ ...n, [f.id]: e.target.value }))}
            />
            <HashLine hash={f.hash} />
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">Tools and models used</p>
        {creator.toolsUsed.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Tools added">
            {creator.toolsUsed.map((t) => (
              <li key={t} className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted px-3 py-1 text-sm">
                {t}
                <button
                  type="button"
                  className="text-muted hover:text-foreground"
                  aria-label={`Remove ${t}`}
                  onClick={() => set("toolsUsed", creator.toolsUsed.filter((x) => x !== t))}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2">
          <input
            type="text"
            className={inputClass}
            list={`${uid}-tools`}
            aria-label="Add a tool or model"
            placeholder="e.g. Veo 3.1, Suno, ElevenLabs"
            value={toolDraft}
            maxLength={MAX_TOOL_LENGTH}
            disabled={creator.toolsUsed.length >= MAX_TOOLS}
            onChange={(e) => setToolDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addTool();
              }
            }}
          />
          <datalist id={`${uid}-tools`}>
            {TOOL_SUGGESTIONS.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          <button type="button" className={buttonClass} onClick={addTool} disabled={toolDraft.trim() === ""}>
            Add
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-sm font-medium" htmlFor={`${uid}-prompts`}>
          Where your prompts or script are stored
        </label>
        <input
          id={`${uid}-prompts`}
          type="text"
          className={inputClass}
          maxLength={MAX_TEXT_LENGTH}
          placeholder="e.g. Notion page “Episode 12”, or ~/Projects/ep12/prompts.txt"
          value={creator.promptsStoredAt}
          onChange={(e) => set("promptsStoredAt", e.target.value)}
        />
        <p className="text-xs text-muted">A note about where they are, not the prompts themselves.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium" htmlFor={`${uid}-platform`}>
            Platform you posted on
          </label>
          <select
            id={`${uid}-platform`}
            className={inputClass}
            value={creator.platform}
            onChange={(e) => set("platform", e.target.value as PostPlatform | "")}
          >
            <option value="">Not recorded</option>
            {POST_PLATFORMS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium" htmlFor={`${uid}-date`}>
            Date posted
          </label>
          <input id={`${uid}-date`} type="date" className={inputClass} value={creator.datePosted} onChange={(e) => set("datePosted", e.target.value)} />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-sm font-medium" htmlFor={`${uid}-url`}>
          Link to the post
        </label>
        <input
          id={`${uid}-url`}
          type="url"
          className={inputClass}
          maxLength={MAX_URL_LENGTH}
          placeholder="https://"
          value={creator.postUrl}
          onChange={(e) => set("postUrl", e.target.value)}
        />
      </div>

      <div className="flex flex-col gap-1">
        <p id={`${uid}-disclosed`} className="text-sm font-medium">
          What you disclosed
        </p>
        <div role="radiogroup" aria-labelledby={`${uid}-disclosed`} className="flex flex-wrap gap-4 text-sm">
          {(
            [
              [true, "AI toggle was on"],
              [false, "AI toggle was off"],
              [null, "Not recorded"],
            ] as const
          ).map(([value, label]) => (
            <label key={String(value)} className="inline-flex items-center gap-2">
              <input type="radio" name={`${uid}-toggle`} checked={creator.aiToggle === value} onChange={() => set("aiToggle", value)} />
              {label}
            </label>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-sm font-medium" htmlFor={`${uid}-caption`}>
          Disclosure caption you used
        </label>
        <textarea
          id={`${uid}-caption`}
          className={inputClass}
          rows={2}
          maxLength={MAX_TEXT_LENGTH}
          value={creator.caption}
          onChange={(e) => set("caption", e.target.value)}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-sm font-medium" htmlFor={`${uid}-notes`}>
          Notes (optional)
        </label>
        <textarea
          id={`${uid}-notes`}
          className={inputClass}
          rows={2}
          maxLength={MAX_TEXT_LENGTH}
          value={creator.notes}
          onChange={(e) => set("notes", e.target.value)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={buttonClass} disabled={hashing > 0} onClick={() => exportAs("md")}>
          Download Markdown
        </button>
        <button type="button" className={buttonClass} disabled={hashing > 0} onClick={() => exportAs("json")}>
          Download JSON
        </button>
        <span role="status" className="text-sm text-muted">
          {hashing > 0 && `Waiting for ${hashing === 1 ? "1 file hash" : `${hashing} file hashes`} to finish.`}
        </span>
      </div>
      <p className="text-xs text-muted">{RECORD_FOOTER}</p>
    </section>
  );
}
