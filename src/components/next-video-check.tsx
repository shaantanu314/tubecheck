"use client";

import { useId, useState } from "react";
import { parseCaptionFile, validateCaptionFile } from "@/lib/captions";
import { draftToMarkdown, projectDraft, type Closest, type DraftProjection, type DraftScan } from "@/lib/draft";

/**
 * "Check your next video": compare a draft title, description and script with the channel just scanned.
 * Everything here runs in the browser. The draft is never sent anywhere: this component makes no network request.
 */

function readAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsText(file);
  });
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-xl border border-border bg-surface px-4 py-3">
      <dt className="text-sm font-medium text-muted">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

function closestText(c: Closest | null, none: string) {
  return c ? (
    <>
      <span className="font-semibold">{pct(c.similarity)}</span> similar to &ldquo;{c.title}&rdquo;
    </>
  ) : (
    none
  );
}

export function NextVideoCheck({ scan }: { scan: DraftScan }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [script, setScript] = useState("");
  const [fileError, setFileError] = useState("");
  const [result, setResult] = useState<DraftProjection | null>(null);
  const [copied, setCopied] = useState(false);
  const id = useId();

  const empty = title.trim() === "" && description.trim() === "" && script.trim() === "";

  async function onFile(file: File | undefined) {
    if (!file) return;
    setFileError("");
    const problem = validateCaptionFile(file);
    if (problem) return setFileError(problem);
    try {
      const parsed = parseCaptionFile(file.name, await readAsText(file));
      if (!parsed.ok) return setFileError(parsed.error);
      setScript(parsed.captions.text);
      setResult(null);
    } catch {
      setFileError("Could not read this file.");
    }
  }

  function check() {
    setCopied(false);
    setResult(projectDraft(scan, { title, description, script }));
  }

  async function copy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(draftToMarkdown(result));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const field = "w-full rounded-xl border border-border bg-surface px-4 py-3 text-base";

  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-4 rounded-2xl border border-border p-5">
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-h`} className="text-xl font-semibold tracking-tight">
          Check your next video
        </h2>
        <p className="text-sm text-muted">
          Paste a draft before you publish and see how it compares with this channel. It is checked in your browser and
          is never sent to a server.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-title`} className="font-medium">
          Draft title
        </label>
        <input
          id={`${id}-title`}
          type="text"
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className={field}
        />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-desc`} className="font-medium">
          Draft description
        </label>
        <textarea
          id={`${id}-desc`}
          rows={4}
          maxLength={5000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className={field}
        />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-script`} className="font-medium">
          Draft script <span className="text-sm font-normal text-muted">(optional)</span>
        </label>
        <textarea
          id={`${id}-script`}
          rows={6}
          value={script}
          onChange={(e) => setScript(e.target.value)}
          className={field}
        />
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label htmlFor={`${id}-file`} className="cursor-pointer rounded-lg border border-border px-3 py-1.5 font-medium">
            Or choose a .txt, .srt or .vtt file
          </label>
          <input
            id={`${id}-file`}
            type="file"
            accept=".txt,.srt,.vtt"
            className="sr-only"
            onChange={(e) => {
              void onFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <span role="alert" className="text-risk-high">
            {fileError}
          </span>
        </div>
      </div>

      <div>
        <button
          type="button"
          onClick={check}
          disabled={empty}
          className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          Check draft
        </button>
      </div>

      {result && result.hasInput && (
        <div className="flex flex-col gap-4" role="region" aria-label="Draft check result">
          <p className="rounded-xl bg-primary-soft px-4 py-3">
            Channel risk score: <span className="font-semibold">{result.score.current}</span> now (
            {result.score.currentLevel}), <span className="font-semibold">{result.score.projected}</span> if you publish this (
            {result.score.projectedLevel}).
          </p>
          <dl className="grid gap-2">
            <Row label="Most similar title">
              {closestText(result.title.closest, "No similar title on your channel.")}
              {result.title.matchesTemplate && (
                <span className="block text-sm text-risk-medium">
                  Follows the template &ldquo;{result.title.template}&rdquo; used by {result.title.templateCount} of your videos.
                </span>
              )}
            </Row>
            <Row label="Most similar description">
              {result.description.lines > 0 || result.description.closest
                ? closestText(result.description.closest, "No similar description on your channel.")
                : "No description added."}
              {result.description.lines > 0 && (
                <span className="block text-sm text-muted">
                  {result.description.boilerplateLines} of {result.description.lines} lines are repeated from your other
                  videos.
                </span>
              )}
            </Row>
            <Row label="Most similar script">
              {result.transcript.status === "checked"
                ? closestText(result.transcript.closest, "No similar script on your channel.")
                : result.transcript.status === "no-script"
                  ? "No script added."
                  : "Not checked: no transcripts for your channel were added."}
            </Row>
          </dl>
          <div>
            <h3 className="font-semibold">What to change</h3>
            <ul className="mt-1 list-disc pl-5">
              {result.suggestions.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
          {result.notes.length > 0 && (
            <ul className="list-disc pl-5 text-sm text-muted" aria-label="Limits of this check">
              {result.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <div>
            <button
              type="button"
              onClick={copy}
              className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium"
            >
              {copied ? "Copied" : "Copy as Markdown"}
            </button>
          </div>
        </div>
      )}
      {result && !result.hasInput && <p role="status">{result.notes[0]}</p>}
    </section>
  );
}
