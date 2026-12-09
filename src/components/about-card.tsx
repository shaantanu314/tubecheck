import { ABOUT_OUTLINE, aboutCheck } from "@/lib/aboutCheck";
import type { Upload } from "@/lib/youtube";

/** The channel's About section as a reviewer reads it: findings with one-line fixes and an outline. Not part of the score. */

const PREVIEW_CHARS = 600;

export function AboutCard({ description, uploads }: { description: string | undefined; uploads: readonly Pick<Upload, "title">[] }) {
  if (description === undefined) {
    return (
      <section aria-labelledby="about-h" className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4">
        <h3 id="about-h" className="text-lg font-semibold">
          About section
        </h3>
        <p className="text-sm text-muted">Not available for this scan. Re-scan the channel to check it.</p>
      </section>
    );
  }

  const { text, findings, languageChecked } = aboutCheck(description, uploads);
  const shown = text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS).trimEnd()}…` : text;

  return (
    <section aria-labelledby="about-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
      <div className="flex flex-col gap-1">
        <h3 id="about-h" className="text-lg font-semibold">
          About section
        </h3>
        <p className="text-sm text-muted">What the reviewer reads on your channel page before opening a video. It is not part of the 0–100 score.</p>
      </div>
      <blockquote className="break-words whitespace-pre-line rounded-xl bg-surface-muted px-4 py-3 text-sm">
        {shown || <span className="text-muted">Your About section is empty.</span>}
      </blockquote>
      {findings.length === 0 ? (
        <p className="text-sm">Nothing stands out. Keep it in step with what your videos cover.</p>
      ) : (
        <ul aria-label="About section findings" className="flex flex-col gap-2">
          {findings.map((f) => (
            <li key={f.id} className="flex flex-col gap-0.5 break-words text-sm">
              <span className="font-medium">{f.label}</span>
              <span className="text-muted">Fix: {f.fix}</span>
            </li>
          ))}
        </ul>
      )}
      {!languageChecked ? (
        <p className="text-sm text-muted">The wording checks only cover English text, so only the length was checked.</p>
      ) : null}
      <div className="flex flex-col gap-1">
        <h4 className="text-sm font-semibold">A suggested outline</h4>
        <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">
          {ABOUT_OUTLINE.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </div>
    </section>
  );
}
