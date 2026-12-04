import Link from "next/link";
import { Suspense } from "react";
import { requirePageUser } from "@/lib/session";

export const metadata = { title: "Dashboard — Tube Check" };

async function Greeting() {
  const user = await requirePageUser("/dashboard"); // redirects to /sign-in when signed out
  return (
    <p className="text-muted">
      Signed in as <span className="font-medium text-foreground">{user.email}</span>. Your saved scans will appear here.
    </p>
  );
}

export default function DashboardPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-5 py-12 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight">Dashboard</h1>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Greeting />
      </Suspense>
      <Link href="/check" className="font-medium text-link underline underline-offset-4">
        Check a channel
      </Link>
    </div>
  );
}
