"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * A two-step delete: the first click asks "Really delete?", the second calls the API (DELETE `url`) and refreshes.
 * `afterDelete` sends the user elsewhere (e.g. back to the dashboard when a whole channel was removed).
 */
export function DeleteButton({
  url,
  label,
  confirmLabel,
  afterDelete,
}: {
  url: string;
  label: string;
  confirmLabel: string;
  afterDelete?: string;
}) {
  const router = useRouter();
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [error, setError] = useState("");

  async function remove() {
    setStep("busy");
    setError("");
    try {
      const res = await fetch(url, { method: "DELETE" });
      if (!res.ok && res.status !== 404) {
        setError("Couldn't delete. Please try again.");
        setStep("confirm");
        return;
      }
      if (afterDelete) router.push(afterDelete);
      router.refresh();
    } catch {
      setError("Couldn't reach Tube Check. Please try again.");
      setStep("confirm");
    }
  }

  const base = "rounded-lg border px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {step === "idle" ? (
        <button type="button" onClick={() => setStep("confirm")} className={`${base} border-border bg-surface`}>
          {label}
        </button>
      ) : (
        <>
          <button type="button" onClick={() => void remove()} disabled={step === "busy"} className={`${base} border-risk-high bg-risk-high-soft text-risk-high disabled:opacity-60`}>
            {step === "busy" ? "Deleting…" : confirmLabel}
          </button>
          <button type="button" onClick={() => setStep("idle")} disabled={step === "busy"} className={`${base} border-border bg-surface`}>
            Cancel
          </button>
        </>
      )}
      {error ? (
        <span role="alert" className="text-sm text-risk-high">
          {error}
        </span>
      ) : null}
    </span>
  );
}
