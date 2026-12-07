"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { authClient } from "@/lib/auth-client";

/**
 * "Join the Pro waitlist": signed-in users only. The email shown is the account's (the server reads it from the session,
 * it is never sent from here), the consent box is required, and each user can join once.
 */

type State = { status: "idle" | "sending" | "joined" | "error"; message?: string };

export function ProWaitlist({ channelId }: { channelId: string }) {
  const { data, isPending } = authClient.useSession();
  const email = data?.user?.email ?? "";
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState<State>({ status: "idle" });
  const boxId = useId();

  // Already on the list (this user, from any browser)? Say so instead of showing the form.
  useEffect(() => {
    if (!email) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/waitlist");
        if (!res.ok) return;
        const body = (await res.json()) as { joined?: boolean };
        if (!cancelled && body.joined) setState({ status: "joined" });
      } catch {
        // The form simply stays available.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [email]);

  async function join() {
    if (!consent || state.status === "sending") return;
    setState({ status: "sending" });
    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId, consent: true }),
      });
      if (res.ok) {
        setState({ status: "joined" });
        return;
      }
      const body: unknown = await res.json().catch(() => null);
      const message = (body as { error?: unknown } | null)?.error;
      setState({ status: "error", message: typeof message === "string" && message ? message : "Something went wrong. Please try again." });
    } catch {
      setState({ status: "error", message: "We couldn't reach Tube Check. Check your connection and try again." });
    }
  }

  if (isPending) return null;
  if (!email) {
    return (
      <p className="text-sm text-muted">
        <Link href="/sign-in?next=%2Fcheck" className="font-medium text-link underline underline-offset-4">
          Sign in to join the Pro waitlist
        </Link>
        .
      </p>
    );
  }
  if (state.status === "joined") {
    return (
      <p role="status" className="rounded-xl bg-surface-muted px-4 py-3 text-sm">
        You&rsquo;re on the Pro waitlist with {email}. Nothing is charged and nothing has been bought.
      </p>
    );
  }
  return (
    <form
      className="flex flex-col gap-2 rounded-xl bg-surface-muted px-4 py-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        void join();
      }}
    >
      <p className="font-medium">Join the Pro waitlist</p>
      <p>
        Pro isn&rsquo;t available yet and has no price. Your email: <span className="font-medium">{email}</span> (from your account).
      </p>
      <label htmlFor={boxId} className="flex items-start gap-2">
        <input id={boxId} type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" />
        <span>
          I agree that Tube Check keeps my account email, this channel and today&rsquo;s date so it can tell me when Pro exists. Nothing else is
          kept, and nothing is sent until then.
        </span>
      </label>
      <div>
        <button
          type="submit"
          disabled={!consent || state.status === "sending"}
          className="rounded-xl bg-primary px-4 py-2 font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {state.status === "sending" ? "Joining…" : "Join the waitlist"}
        </button>
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-risk-high">
          {state.message}
        </p>
      )}
    </form>
  );
}
