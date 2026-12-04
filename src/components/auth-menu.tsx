"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";

/**
 * The header's account control: "Sign in" when signed out, an avatar menu (Dashboard, Sign out) when signed in.
 * The session is read in the browser, so the rest of the site stays statically rendered. While it loads, nothing
 * is shown (no flash of the wrong state).
 */

type User = { name?: string | null; email?: string | null; image?: string | null };

function useAccount(): { pending: boolean; user: User | null } {
  const { data, isPending } = authClient.useSession();
  return { pending: isPending, user: data?.user ?? null };
}

/** Signs out (clearing the cookie), then returns home and refreshes so server components drop the old session. */
function useSignOut() {
  const router = useRouter();
  return async () => {
    try {
      await authClient.signOut();
    } finally {
      router.push("/");
      router.refresh();
    }
  };
}

function Avatar({ user }: { user: User }) {
  const initial = (user.name || user.email || "?").trim().charAt(0).toUpperCase();
  return user.image ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={user.image} alt="" width={32} height={32} referrerPolicy="no-referrer" className="h-8 w-8 rounded-full object-cover" />
  ) : (
    <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent-text">
      {initial}
    </span>
  );
}

export function AuthMenu() {
  const { pending, user } = useAccount();
  const signOut = useSignOut();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  if (pending) return null;
  if (!user) {
    return (
      <Link href="/sign-in" className="rounded-lg px-3 py-2 text-sm font-medium text-muted transition-colors hover:text-foreground">
        Sign in
      </Link>
    );
  }
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={() => setOpen((v) => !v)}
        className="rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <Avatar user={user} />
      </button>
      {open && (
        <div role="menu" aria-label="Account" className="absolute right-0 top-11 z-50 flex min-w-52 flex-col rounded-xl border border-border bg-surface p-1 shadow-lg">
          <p className="break-all px-3 py-2 text-xs text-muted">{user.email}</p>
          <Link role="menuitem" href="/dashboard" onClick={() => setOpen(false)} className="rounded-lg px-3 py-2 text-sm font-medium hover:bg-surface-muted">
            Dashboard
          </Link>
          <button role="menuitem" type="button" onClick={() => void signOut()} className="rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-surface-muted">
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/** The same choices inside the mobile menu, as plain links and a button. */
export function AuthMobileLinks({ onNavigate }: { onNavigate: () => void }) {
  const { pending, user } = useAccount();
  const signOut = useSignOut();
  if (pending) return null;
  const cls = "rounded-lg py-3 text-left text-base font-medium text-foreground";
  if (!user) {
    return (
      <Link href="/sign-in" onClick={onNavigate} className={cls}>
        Sign in
      </Link>
    );
  }
  return (
    <>
      <Link href="/dashboard" onClick={onNavigate} className={cls}>
        Dashboard
      </Link>
      <button type="button" onClick={() => void signOut()} className={cls}>
        Sign out
      </button>
    </>
  );
}
