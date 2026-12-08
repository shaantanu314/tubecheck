"use client";

import { useId, useRef, useState } from "react";
import { readFileSignals } from "@/lib/c2paBrowser";
import {
  EMPTY_ANSWERS,
  FOOTER_NOTE,
  ROLE_OPTIONS,
  VERDICT_LABELS,
  buildLabelCheckMarkdown,
  verdictsForAll,
  type Answers,
  type AiRole,
  type Verdict,
} from "@/lib/aiLabelVerdict";
import {
  ACCEPT_ATTRIBUTE,
  NO_SIGNALS_MESSAGE,
  describeSourceType,
  summariseSignals,
  validateLabelFile,
  type ProvenanceSignals,
  type Tri,
} from "@/lib/provenance";

/**
 * Drop zone and results for /label-check. Files are read in the browser only: this component and the modules it
 * calls make no network request that carries file bytes. The C2PA WASM loads on the first file, not with the page.
 */

type Entry = {
  id: number;
  name: string;
  status: "reading" | "done" | "error";
  signals?: ProvenanceSignals;
  error?: string;
};

type ReadSignals = (file: File) => Promise<ProvenanceSignals>;

const TRI_WORDS: Record<Tri, string> = { yes: "Yes", no: "No", "not-checked": "Not checked" };

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="shrink-0 text-muted sm:w-48">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Result({ signals }: { signals: ProvenanceSignals }) {
  const { c2pa, iptcDigitalSourceType } = signals;
  const hasSignal = signals.hasAnySignal;
  return (
    <div className="flex flex-col gap-3">
      <p className={`font-medium ${hasSignal ? "" : "text-muted"}`}>{summariseSignals(signals)}</p>
      <dl className="flex flex-col gap-2 text-sm">
        <Row label="C2PA manifest present">{c2pa ? "Yes" : "No"}</Row>
        {c2pa && (
          <>
            <Row label="Tool (claim generator)">{c2pa.tool ?? "Not named"}</Row>
            {c2pa.otherTools.length > 0 && <Row label="Other tools named">{c2pa.otherTools.join(", ")}</Row>}
            <Row label="Signed by">{c2pa.signer ?? "Not named"}</Row>
            <Row label="Signature valid">{TRI_WORDS[c2pa.signatureValid]}</Row>
            <Row label="On the C2PA trust list">{TRI_WORDS[c2pa.onTrustList]}</Row>
            <Row label="Source type in C2PA actions">
              {c2pa.digitalSourceTypes.length > 0
                ? c2pa.digitalSourceTypes.map((t) => `${describeSourceType(t)} (${t})`).join("; ")
                : "None stated"}
            </Row>
          </>
        )}
        <Row label="IPTC source type (XMP)">
          {iptcDigitalSourceType ? `${describeSourceType(iptcDigitalSourceType)} (${iptcDigitalSourceType})` : "None found"}
        </Row>
      </dl>
      {!hasSignal && <p className="text-sm text-muted">{NO_SIGNALS_MESSAGE}</p>}
    </div>
  );
}

const VERDICT_STYLE: Record<Verdict, string> = {
  "auto-label-permanent": "border-risk-high text-risk-high",
  "auto-label-likely": "border-risk-medium text-risk-medium",
  "must-disclose": "border-risk-high text-risk-high",
  "no-label-needed": "border-border text-muted",
  unclear: "border-border text-muted",
};

function YesNo({
  legend,
  name,
  value,
  onChange,
}: {
  legend: string;
  name: string;
  value: boolean | null;
  onChange: (v: boolean) => void;
}) {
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

/** What do I have to disclose, and where? Answers and results stay in this tab; nothing is saved or sent. */
function Verdicts({ fileName, signals }: { fileName: string; signals: ProvenanceSignals }) {
  const [answers, setAnswers] = useState<Answers>(EMPTY_ANSWERS);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const uid = useId();
  const results = verdictsForAll(signals, answers);

  async function copy() {
    const md = buildLabelCheckMarkdown({
      fileName,
      summary: summariseSignals(signals),
      signals,
      answers,
      generatedOn: new Date().toISOString().slice(0, 10),
    });
    try {
      await navigator.clipboard.writeText(md);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <section aria-labelledby={`${uid}-h`} className="mt-4 flex flex-col gap-4 border-t border-border pt-4">
      <h4 id={`${uid}-h`} className="font-semibold">
        Do you need to disclose it?
      </h4>
      <p className="text-sm text-muted">Four quick questions. Nothing you answer is saved or sent anywhere.</p>

      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium">What did AI do?</legend>
        <div className="flex flex-col gap-1 text-sm">
          {ROLE_OPTIONS.map((o) => (
            <label key={o.value} className="inline-flex items-start gap-2">
              <input
                type="radio"
                name={`${uid}-role`}
                className="mt-1"
                checked={answers.role === o.value}
                onChange={() => setAnswers((a) => ({ ...a, role: o.value as AiRole }))}
              />
              <span>{o.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <YesNo
        legend="Could a viewer mistake it for a real photo, video or recording?"
        name={`${uid}-mistakable`}
        value={answers.mistakable}
        onChange={(v) => setAnswers((a) => ({ ...a, mistakable: v }))}
      />
      <YesNo
        legend="Does it show a real person saying or doing something they didn't?"
        name={`${uid}-real`}
        value={answers.realPerson}
        onChange={(v) => setAnswers((a) => ({ ...a, realPerson: v }))}
      />
      <YesNo
        legend="Is AI-made music or voice the main focus?"
        name={`${uid}-audio`}
        value={answers.aiAudioFocus}
        onChange={(v) => setAnswers((a) => ({ ...a, aiAudioFocus: v }))}
      />

      <ul className="grid gap-3 sm:grid-cols-2" aria-label="Verdict per platform">
        {results.map((v) => (
          <li key={v.platform} className="flex flex-col gap-2 rounded-xl border border-border bg-surface-muted p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <h5 className="font-semibold">{v.name}</h5>
              <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${VERDICT_STYLE[v.verdict]}`}>
                {VERDICT_LABELS[v.verdict]}
              </span>
            </div>
            <p>{v.reason}</p>
            <p className="text-muted">
              <span className="font-medium text-foreground">Where to set it:</span> {v.toggle}
            </p>
            <p className="text-xs text-muted">
              Checked {v.lastVerified} ·{" "}
              <a href={v.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-link underline underline-offset-4">
                Source
              </a>
            </p>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void copy()}
          className="rounded-xl border border-border bg-surface px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Copy as Markdown
        </button>
        <span role="status" className="text-sm text-muted">
          {copyState === "copied" && "Copied."}
          {copyState === "failed" && "Couldn't copy. Your browser blocked clipboard access."}
        </span>
      </div>
      <p className="text-xs text-muted">{FOOTER_NOTE}</p>
    </section>
  );
}

export function LabelCheck({ readSignals = readFileSignals }: { readSignals?: ReadSignals }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [dragging, setDragging] = useState(false);
  const nextId = useRef(1);
  // Files are read one at a time so a big batch doesn't hold several files in memory at once.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const inputId = useId();

  function patch(id: number, change: Partial<Entry>) {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...change } : e)));
  }

  function addFiles(list: FileList | File[]) {
    const files = Array.from(list);
    if (files.length === 0) return;
    const added: Entry[] = [];
    for (const file of files) {
      const id = nextId.current++;
      const problem = validateLabelFile(file);
      if (problem) {
        added.push({ id, name: file.name, status: "error", error: problem });
        continue;
      }
      added.push({ id, name: file.name, status: "reading" });
      queue.current = queue.current.then(async () => {
        try {
          patch(id, { status: "done", signals: await readSignals(file) });
        } catch (err) {
          patch(id, { status: "error", error: err instanceof Error ? err.message : "Could not read this file." });
        }
      });
    }
    setEntries((prev) => [...prev, ...added]);
  }

  return (
    <section aria-labelledby={`${inputId}-h`} className="flex flex-col gap-4">
      <h2 id={`${inputId}-h`} className="sr-only">
        Check a file
      </h2>

      <label
        htmlFor={inputId}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          addFiles(e.dataTransfer.files);
        }}
        className={`flex cursor-pointer flex-col items-center gap-1 rounded-2xl border-2 border-dashed px-4 py-10 text-center focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
          dragging ? "border-primary bg-primary-soft" : "border-border bg-surface"
        }`}
      >
        <span className="font-medium">Drop an image, video or audio file, or click to choose</span>
        <span className="text-sm text-muted">jpg, png, webp, heic, avif, mp4, mov, m4a, mp3 or wav, up to 1 GB each</span>
        <input
          id={inputId}
          type="file"
          multiple
          accept={ACCEPT_ATTRIBUTE}
          className="sr-only"
          onChange={(e) => {
            addFiles(e.target.files ?? []);
            e.target.value = ""; // allow choosing the same file again
          }}
        />
      </label>
      <p className="text-sm font-medium text-accent-text">Your file never leaves your device.</p>

      {entries.length > 0 && (
        <ul className="flex flex-col gap-4" aria-label="Results">
          {entries.map((e) => (
            <li key={e.id} className="rounded-xl border border-border bg-surface p-4">
              <div className="flex items-start justify-between gap-3">
                <h3 className="min-w-0 break-words font-semibold">{e.name}</h3>
                <button
                  type="button"
                  onClick={() => setEntries((prev) => prev.filter((p) => p.id !== e.id))}
                  className="shrink-0 text-sm text-muted underline underline-offset-4 hover:text-foreground"
                  aria-label={`Remove ${e.name}`}
                >
                  Remove
                </button>
              </div>
              <div className="mt-3" role="status">
                {e.status === "reading" && <p className="text-sm text-muted">Reading…</p>}
                {e.status === "error" && <p className="text-sm text-risk-high">{e.error}</p>}
                {e.status === "done" && e.signals && <Result signals={e.signals} />}
              </div>
              {e.status === "done" && e.signals && <Verdicts fileName={e.name} signals={e.signals} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
