"use client";

import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";
import { signInSchema, signUpSchema, validateAuthForm, type FieldErrors } from "@/lib/authForm";

/**
 * Sign-in and sign-up form: email + password, and "Continue with Google". Talks only to /api/auth through the
 * Better Auth client; no secret is used here. After success it does a full page load of `next` so server
 * components see the new session.
 */

type Mode = "sign-in" | "sign-up";

const COPY = {
  "sign-in": { title: "Sign in", submit: "Sign in", busy: "Signing in…", other: "sign-up", otherText: "New here?", otherLink: "Create an account" },
  "sign-up": { title: "Create your account", submit: "Create account", busy: "Creating account…", other: "sign-in", otherText: "Already have an account?", otherLink: "Sign in" },
} as const;

const GENERIC = "Something went wrong. Please try again.";

function friendly(error: { message?: string; status?: number } | null | undefined, mode: Mode): string {
  const msg = (error?.message ?? "").toLowerCase();
  if (error?.status === 429) return "Too many attempts. Please wait a minute and try again.";
  if (mode === "sign-in" && (error?.status === 401 || msg.includes("invalid"))) return "That email and password don't match.";
  if (mode === "sign-up" && (msg.includes("exist") || msg.includes("already"))) return "An account with this email already exists. Try signing in.";
  if (msg.includes("password")) return "Use a password between 8 and 128 characters.";
  return GENERIC;
}

export function AuthForm({ mode, next }: { mode: Mode; next: string }) {
  const c = COPY[mode];
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  const otherHref = `/${c.other}${next !== "/dashboard" ? `?next=${encodeURIComponent(next)}` : ""}`;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const values = {
      name: String(form.get("name") ?? ""),
      email: String(form.get("email") ?? ""),
      password: String(form.get("password") ?? ""),
    };
    const checked =
      mode === "sign-in" ? validateAuthForm(signInSchema, values) : validateAuthForm(signUpSchema, values);
    if (!checked.ok) {
      setErrors(checked.errors);
      setFormError("");
      return;
    }
    setErrors({});
    setFormError("");
    setBusy(true);
    try {
      const res =
        mode === "sign-in"
          ? await authClient.signIn.email({ email: checked.data.email, password: values.password })
          : await authClient.signUp.email({ name: values.name.trim(), email: checked.data.email, password: values.password });
      if (res.error) {
        setFormError(friendly(res.error, mode));
        setBusy(false);
        return;
      }
      window.location.assign(next);
    } catch {
      setFormError(GENERIC);
      setBusy(false);
    }
  }

  async function google() {
    if (busy) return;
    setFormError("");
    setBusy(true);
    try {
      const res = await authClient.signIn.social({ provider: "google", callbackURL: next });
      if (res?.error) {
        setFormError("Google sign-in isn't available right now. Use your email and password instead.");
        setBusy(false);
      }
    } catch {
      setFormError("Google sign-in isn't available right now. Use your email and password instead.");
      setBusy(false);
    }
  }

  const input =
    "min-w-0 rounded-xl border border-border bg-surface px-4 py-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

  return (
    <div className="flex flex-col gap-5">
      <button
        type="button"
        onClick={() => void google()}
        disabled={busy}
        className="rounded-xl border border-border bg-surface px-5 py-3 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
      >
        Continue with Google
      </button>
      <p className="text-center text-sm text-muted" aria-hidden="true">
        or use your email
      </p>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4" aria-label={c.title}>
        {mode === "sign-up" && (
          <Field id={`${id}-name`} label="Name" error={errors.name}>
            <input id={`${id}-name`} name="name" type="text" autoComplete="name" maxLength={80} aria-invalid={!!errors.name} aria-describedby={errors.name ? `${id}-name-e` : undefined} className={input} />
          </Field>
        )}
        <Field id={`${id}-email`} label="Email" error={errors.email}>
          <input id={`${id}-email`} name="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} aria-invalid={!!errors.email} aria-describedby={errors.email ? `${id}-email-e` : undefined} className={input} />
        </Field>
        <Field id={`${id}-password`} label="Password" error={errors.password} hint={mode === "sign-up" ? "At least 8 characters." : undefined}>
          <input id={`${id}-password`} name="password" type="password" autoComplete={mode === "sign-in" ? "current-password" : "new-password"} maxLength={128} aria-invalid={!!errors.password} aria-describedby={errors.password ? `${id}-password-e` : undefined} className={input} />
        </Field>
        {formError && (
          <p role="alert" className="break-words rounded-xl bg-risk-high-soft px-4 py-3 text-sm text-risk-high">
            {formError}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {busy ? c.busy : c.submit}
        </button>
      </form>
      {mode === "sign-in" && (
        <p className="text-sm text-muted">
          Forgot your password? Password reset by email isn&apos;t available yet, so please contact support.
        </p>
      )}
      <p className="text-sm">
        {c.otherText}{" "}
        <Link href={otherHref} className="font-medium text-link underline underline-offset-4">
          {c.otherLink}
        </Link>
      </p>
    </div>
  );
}

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {children}
      {hint && !error ? <p className="text-sm text-muted">{hint}</p> : null}
      {error ? (
        <p id={`${id}-e`} className="text-sm text-risk-high">
          {error}
        </p>
      ) : null}
    </div>
  );
}
