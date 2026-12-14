"use client";

import { useEffect, useId, useRef, useState } from "react";
import { readFileSignals } from "@/lib/c2paBrowser";
import { sha256File, type HashState } from "@/lib/fileHash";
import { ProvenanceRecordPanel, type PanelFile } from "./provenance-record";
import { extractFrames, type Frames } from "@/lib/framesBrowser";
import { frameSourceOf } from "@/lib/frames";
import { requestRealism } from "@/lib/realismClient";
import type { RealismKind, RealismResponse } from "@/lib/realismTypes";
import {
  BORDERLINE_ADVICE,
  OPINION_NOTE,
  REALISM_LABELS,
  SEND_DISCLOSURE,
  prefillAnswers,
  toAiLook,
  type AiLook as AiLookSummary,
} from "@/lib/realismUi";
import {
  EMPTY_ANSWERS,
  FOOTER_NOTE,
  MUSIC_OPTIONS,
  ROLE_OPTIONS,
  VERDICT_LABELS,
  VOICE_OPTIONS,
  buildLabelCheckMarkdown,
  verdictsForAll,
  type Answers,
  type AiRole,
  type MusicKind,
  type PlatformVerdict,
  type Verdict,
  type VoiceKind,
} from "@/lib/aiLabelVerdict";
import { MAX_PROJECT_FILES, buildProjectMarkdown, defaultFinalIndex, projectVerdict, type ProjectFile } from "@/lib/projectCheck";
import { DisputeAdviceCard } from "./dispute-guide";
import { HowToSayIt } from "./how-to-say-it";
import {
  ACCEPT_ATTRIBUTE,
  AUDIO_NO_SIGNALS_NOTE,
  NO_SIGNALS_MESSAGE,
  describeSourceType,
  isAudioFile,
  knownToolLabel,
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
  size: number;
  /** The file handle, kept only so "Ask the AI to look" can take pictures from it when (and if) the user asks. */
  file?: File;
  status: "reading" | "done" | "error";
  signals?: ProvenanceSignals;
  error?: string;
  /** SHA-256 for the provenance record, computed in this tab. */
  hash: HashState;
};

type ReadSignals = (file: File) => Promise<ProvenanceSignals>;
type HashFile = (file: File, opts: { onProgress: (doneBytes: number, totalBytes: number) => void; signal: AbortSignal }) => Promise<string>;
type ExtractFrames = (file: File) => Promise<Frames>;
type AskRealism = (images: readonly string[], kind: RealismKind) => Promise<RealismResponse>;

/** Files that never get read have nothing to hash. */
const ERROR_HASH: HashState = { status: "error" };

const TRI_WORDS: Record<Tri, string> = { yes: "Yes", no: "No", "not-checked": "Not checked" };

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="shrink-0 text-muted sm:w-48">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Result({ signals, fileName }: { signals: ProvenanceSignals; fileName: string }) {
  const { c2pa, iptcDigitalSourceType } = signals;
  const hasSignal = signals.hasAnySignal;
  const known = knownToolLabel(signals);
  return (
    <div className="flex flex-col gap-3">
      <p className={`font-medium ${hasSignal ? "" : "text-muted"}`}>{summariseSignals(signals)}</p>
      {known && <p className="text-sm font-medium">{known}</p>}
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
      {!hasSignal && isAudioFile(fileName) && <p className="text-sm text-muted">{AUDIO_NO_SIGNALS_NOTE}</p>}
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

function Choice({
  legend,
  name,
  options,
  value,
  onChange,
}: {
  legend: string;
  name: string;
  options: readonly { value: string; label: string }[];
  value: string | null;
  onChange: (v: string) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="flex flex-col gap-1 text-sm">
        {options.map((o) => (
          <label key={o.value} className="inline-flex items-start gap-2">
            <input type="radio" name={name} className="mt-1" checked={value === o.value} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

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

/** The five questions about the finished video. Answers stay in this tab; nothing is saved or sent. */
function Questionnaire({ uid, answers, setAnswers }: { uid: string; answers: Answers; setAnswers: React.Dispatch<React.SetStateAction<Answers>> }) {
  return (
    <>
      <p className="text-sm text-muted">Five quick questions. Nothing you answer is saved or sent anywhere.</p>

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
      <Choice
        legend="Is the voice a synthetic voice?"
        name={`${uid}-voice`}
        options={VOICE_OPTIONS}
        value={answers.voice}
        onChange={(v) => setAnswers((a) => ({ ...a, voice: v as VoiceKind }))}
      />
      <Choice
        legend="Is AI-generated music a main part of the video?"
        name={`${uid}-music`}
        options={MUSIC_OPTIONS}
        value={answers.music}
        onChange={(v) => setAnswers((a) => ({ ...a, music: v as MusicKind }))}
      />
    </>
  );
}

function ChannelScanCard() {
  return (
    <section aria-label="Channel review" className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4">
      <h4 className="font-semibold">Mass-produced channels face a separate review</h4>
      <p className="text-sm text-muted">
        YouTube also reviews whole channels for repetitive or reused content. Tube Check can scan your channel for that.
      </p>
      <a href="/check" className="w-fit rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white">
        Scan my channel
      </a>
    </section>
  );
}

function VerdictCards({ results }: { results: readonly (PlatformVerdict & { fromFiles?: string[] })[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2" aria-label="Verdict per platform">
      {results.map((v) => (
        <li key={v.platform} className="flex flex-col gap-2 rounded-xl border border-border bg-surface-muted p-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <h5 className="font-semibold">{v.name}</h5>
            <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${VERDICT_STYLE[v.verdict]}`}>{VERDICT_LABELS[v.verdict]}</span>
          </div>
          <p>{v.reason}</p>
          {v.fromFiles && v.fromFiles.length > 0 && (
            <p className="break-words text-xs text-muted">Strictest verdict from: {v.fromFiles.join(", ")}</p>
          )}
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
  );
}

function CopyButton({ build }: { build: () => string }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(build());
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }
  return (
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
  );
}

/**
 * Opt-in "Ask the AI to look". The only step on this page that sends anything off the device: up to 3 small pictures
 * taken in the browser, sent when (and only when) the button is clicked. The result is advice and pre-fills the
 * questionnaire; the user's own answers always win.
 */
function AiLook({
  file,
  look,
  onResult,
  extract,
  ask,
}: {
  file: File;
  look: (AiLookSummary & { label: string }) | null;
  onResult: (r: RealismResponse) => void;
  extract: ExtractFrames;
  ask: AskRealism;
}) {
  const [state, setState] = useState<"idle" | "working" | "error">("idle");
  const [error, setError] = useState("");

  async function run() {
    setState("working");
    setError("");
    try {
      const frames = await extract(file);
      onResult(await ask(frames.images, frames.kind));
      setState("idle");
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "The AI look didn't work this time. You can answer the question yourself.");
      setState("error");
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface-muted p-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={state === "working"}
          onClick={() => void run()}
          className="rounded-xl border border-border bg-surface px-4 py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {state === "working" ? "Looking…" : "Ask the AI to look (sends up to 3 small pictures)"}
        </button>
      </div>
      <p className="text-xs text-muted">{SEND_DISCLOSURE}</p>
      <div role="status" aria-live="polite">
        {state === "error" && <p className="text-risk-high">{error}</p>}
        {look && state !== "working" && (
          <div className="flex flex-col gap-1">
            <p className="font-medium">
              {look.unclear ? "No clear answer" : look.label}
              {!look.unclear && <span className="font-normal text-muted"> · {look.confidence} confidence</span>}
            </p>
            {!look.unclear && <p>{look.reason}</p>}
            {(look.unclear || look.realism === "borderline") && <p>{BORDERLINE_ADVICE}</p>}
            <p className="text-xs text-muted">
              {OPINION_NOTE}.
              {look.unclear || look.realism === "borderline"
                ? " Your answers below are unchanged."
                : " We pre-selected the matching answers below. Change them if you know better."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/** What do I have to disclose, and where? Answers and results stay in this tab; only the optional AI look sends pictures. */
function Verdicts({
  fileName,
  file,
  record,
  signals,
  extract,
  ask,
}: {
  fileName: string;
  file?: File;
  /** What the provenance record needs from the entry. */
  record: { id: number; size: number; hash: HashState };
  signals: ProvenanceSignals;
  extract: ExtractFrames;
  ask: AskRealism;
}) {
  const [answers, setAnswers] = useState<Answers>(EMPTY_ANSWERS);
  const [look, setLook] = useState<AiLookSummary | null>(null);
  const uid = useId();
  const results = verdictsForAll(signals, answers);

  return (
    <section aria-labelledby={`${uid}-h`} className="mt-4 flex flex-col gap-4 border-t border-border pt-4">
      <h4 id={`${uid}-h`} className="font-semibold">
        Do you need to disclose it?
      </h4>
      {file && frameSourceOf(file) !== null && (
        <AiLook
          file={file}
          look={look ? { ...look, label: REALISM_LABELS[look.realism] } : null}
          extract={extract}
          ask={ask}
          onResult={(r) => {
            setLook(toAiLook(r));
            setAnswers((a) => prefillAnswers(a, r));
          }}
        />
      )}
      <Questionnaire uid={uid} answers={answers} setAnswers={setAnswers} />
      <VerdictCards results={results} />
      <DisputeAdviceCard verdicts={results.map((r) => r.verdict)} signalsFound={signals.hasAiSignal} />
      <ChannelScanCard />
      <HowToSayIt answers={answers} results={results} />
      <CopyButton
        build={() =>
          buildLabelCheckMarkdown({
            fileName,
            summary: summariseSignals(signals),
            signals,
            answers,
            aiLook: look ?? undefined,
            generatedOn: new Date().toISOString().slice(0, 10),
          })
        }
      />
      <p className="text-xs text-muted">{FOOTER_NOTE}</p>
      <ProvenanceRecordPanel files={[{ id: record.id, name: fileName, sizeBytes: record.size, hash: record.hash, signals, role: "single" }]} answers={answers} />
    </section>
  );
}

/**
 * Several files at once: one is the final export, the rest are the sources it was built from. Editing strips
 * C2PA, so the summary checks the sources and the export together. Everything stays in this tab.
 */
function ProjectSummary({ files, finalId, onPickFinal }: { files: { id: number; name: string; size: number; hash: HashState; signals: ProvenanceSignals }[]; finalId: number | null; onPickFinal: (id: number | "none") => void }) {
  const [answers, setAnswers] = useState<Answers>(EMPTY_ANSWERS);
  const uid = useId();
  const projectFiles: ProjectFile[] = files.map((f) => ({ name: f.name, role: f.id === finalId ? "final" : "source", signals: f.signals }));
  const result = projectVerdict(projectFiles, answers);

  return (
    <section aria-labelledby={`${uid}-h`} className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4">
      <h3 id={`${uid}-h`} className="text-lg font-semibold">
        Project summary
      </h3>

      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium">Which file is the final export?</legend>
        <div className="flex flex-col gap-1 text-sm">
          {files.map((f) => (
            <label key={f.id} className="inline-flex items-start gap-2">
              <input type="radio" name={`${uid}-final`} className="mt-1" checked={finalId === f.id} onChange={() => onPickFinal(f.id)} />
              <span className="min-w-0 break-words">{f.name}</span>
            </label>
          ))}
          <label className="inline-flex items-start gap-2">
            <input type="radio" name={`${uid}-final`} className="mt-1" checked={finalId === null} onChange={() => onPickFinal("none")} />
            <span>None, they are all sources</span>
          </label>
        </div>
        <p className="text-xs text-muted">The largest video is picked for you. Every other file counts as a source clip.</p>
      </fieldset>

      <dl className="flex flex-col gap-2 text-sm">
        <Row label="Source clips">{result.sourceCount}</Row>
        <Row label="Sources with AI signals">
          {result.sourcesWithAi === 0
            ? "None"
            : `${result.sourcesWithAi}: ${result.aiTools.map((t) => `${t.tool} (${t.count})`).join(", ")}`}
        </Row>
        <Row label="Final export still has them">
          {result.finalHasAi === null ? "No final export chosen" : result.finalHasAi ? "Yes" : "No"}
        </Row>
      </dl>

      {result.warning && (
        <p role="alert" className="rounded-xl border border-risk-high p-3 text-sm font-medium text-risk-high">
          {result.warning}
        </p>
      )}
      {result.untrustedAiSources > 0 && (
        <p className="text-sm text-muted">
          {result.untrustedAiSources} of those {result.untrustedAiSources === 1 ? "sources is" : "sources are"} signed by someone who isn&rsquo;t on the C2PA trust list, so a platform may not read{" "}
          {result.untrustedAiSources === 1 ? "its" : "their"} credentials.
        </p>
      )}

      <h4 className="font-semibold">Do you need to disclose it?</h4>
      <Questionnaire uid={uid} answers={answers} setAnswers={setAnswers} />
      <p className="text-sm text-muted">The strictest verdict across all files wins, for each platform.</p>
      <VerdictCards results={result.platforms} />
      <DisputeAdviceCard verdicts={result.platforms.map((r) => r.verdict)} signalsFound={files.some((f) => f.signals.hasAiSignal)} />
      <ChannelScanCard />
      <HowToSayIt answers={answers} results={result.platforms} />
      <CopyButton build={() => buildProjectMarkdown({ files: projectFiles, answers, generatedOn: new Date().toISOString().slice(0, 10) })} />
      <p className="text-xs text-muted">{FOOTER_NOTE}</p>
      <ProvenanceRecordPanel
        files={files.map((f): PanelFile => ({ id: f.id, name: f.name, sizeBytes: f.size, hash: f.hash, signals: f.signals, role: f.id === finalId ? "final" : "source" }))}
        answers={answers}
      />
    </section>
  );
}

export function LabelCheck({
  readSignals = readFileSignals,
  hashFile = sha256File,
  extract = extractFrames,
  ask = requestRealism,
}: {
  readSignals?: ReadSignals;
  hashFile?: HashFile;
  extract?: ExtractFrames;
  ask?: AskRealism;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [dragging, setDragging] = useState(false);
  // The person's choice of final export: an entry id, "none", or null for "pick the largest video for me".
  const [finalChoice, setFinalChoice] = useState<number | "none" | null>(null);
  const nextId = useRef(1);
  // Files are read one at a time so a big batch doesn't hold several files in memory at once.
  const queue = useRef<Promise<void>>(Promise.resolve());
  // Hashing is a second one-at-a-time queue, so a 500 MB hash doesn't hold up reading the next file's signals.
  const hashQueue = useRef<Promise<void>>(Promise.resolve());
  const hashControllers = useRef(new Map<number, AbortController>());
  const inputId = useId();

  function patch(id: number, change: Partial<Entry>) {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...change } : e)));
  }

  // Leaving the page (or removing a file) stops its hashing.
  useEffect(() => {
    const controllers = hashControllers.current;
    return () => controllers.forEach((c) => c.abort());
  }, []);

  function removeEntry(id: number) {
    hashControllers.current.get(id)?.abort();
    hashControllers.current.delete(id);
    setEntries((prev) => prev.filter((p) => p.id !== id));
  }

  function startHash(id: number, file: File) {
    const controller = new AbortController();
    hashControllers.current.set(id, controller);
    hashQueue.current = hashQueue.current.then(async () => {
      if (controller.signal.aborted) return;
      try {
        const sha256 = await hashFile(file, {
          signal: controller.signal,
          onProgress: (doneBytes, totalBytes) => patch(id, { hash: { status: "hashing", doneBytes, totalBytes } }),
        });
        patch(id, { hash: { status: "done", sha256 } });
      } catch {
        if (!controller.signal.aborted) patch(id, { hash: { status: "error" } });
      } finally {
        hashControllers.current.delete(id);
      }
    });
  }

  function addFiles(list: FileList | File[]) {
    const files = Array.from(list);
    if (files.length === 0) return;
    const added: Entry[] = [];
    // `entries` is the list as of this render; files added in the same event count too.
    const room = Math.max(0, MAX_PROJECT_FILES - entries.length);
    let accepted = 0;
    for (const file of files) {
      const id = nextId.current++;
      if (accepted >= room) {
        added.push({ id, name: file.name, size: file.size, status: "error", hash: ERROR_HASH, error: `Only ${MAX_PROJECT_FILES} files at a time. Remove a file to add this one.` });
        continue;
      }
      accepted++;
      const problem = validateLabelFile(file);
      if (problem) {
        added.push({ id, name: file.name, size: file.size, status: "error", hash: ERROR_HASH, error: problem });
        continue;
      }
      added.push({ id, name: file.name, size: file.size, file, status: "reading", hash: { status: "hashing", doneBytes: 0, totalBytes: file.size } });
      startHash(id, file);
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

  const projectMode = entries.length >= 2;
  const done = entries.flatMap((e) => (e.status === "done" && e.signals ? [{ id: e.id, name: e.name, size: e.size, hash: e.hash, signals: e.signals }] : []));
  // An explicit pick wins; if that file was removed, fall back to the largest video again.
  let finalId: number | null = null;
  if (finalChoice !== "none") {
    const picked = typeof finalChoice === "number" ? done.find((d) => d.id === finalChoice) : undefined;
    const i = defaultFinalIndex(done);
    finalId = picked?.id ?? (i === null ? null : done[i].id);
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
        <span className="text-sm text-muted">jpg, png, webp, heic, avif, mp4, mov, m4a, mp3 or wav, up to 1 GB each. Drop up to 30 to check a whole project.</span>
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
      <p className="text-sm font-medium text-accent-text">Your file is read in your browser and never uploaded.</p>
      <p className="text-sm text-muted">
        The one optional step that sends anything is “Ask the AI to look”: it sends up to 3 small pictures taken from
        your file, only when you click it.
      </p>

      {projectMode && done.length > 0 && (
        <ProjectSummary
          files={done}
          finalId={finalId}
          onPickFinal={setFinalChoice}
        />
      )}

      {entries.length > 0 && (
        <ul className="flex flex-col gap-4" aria-label="Results">
          {entries.map((e) => (
            <li key={e.id} className="rounded-xl border border-border bg-surface p-4">
              <div className="flex items-start justify-between gap-3">
                <h3 className="min-w-0 break-words font-semibold">{e.name}</h3>
                <button
                  type="button"
                  onClick={() => removeEntry(e.id)}
                  className="shrink-0 text-sm text-muted underline underline-offset-4 hover:text-foreground"
                  aria-label={`Remove ${e.name}`}
                >
                  Remove
                </button>
              </div>
              <div className="mt-3" role="status">
                {e.status === "reading" && <p className="text-sm text-muted">Reading…</p>}
                {e.status === "error" && <p className="text-sm text-risk-high">{e.error}</p>}
                {e.status === "done" && e.signals && <Result signals={e.signals} fileName={e.name} />}
              </div>
              {e.status === "done" && e.signals && !projectMode && <Verdicts fileName={e.name} file={e.file} record={{ id: e.id, size: e.size, hash: e.hash }} signals={e.signals} extract={extract} ask={ask} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
