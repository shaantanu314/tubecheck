import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";
import { safeNextPath } from "@/lib/nextPath";

export const metadata = { title: "Sign in — Tube Check" };

async function Form({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return <AuthForm mode="sign-in" next={safeNextPath(Array.isArray(next) ? next[0] : next)} />;
}

export default function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-5 py-12 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight">Sign in</h1>
      <p className="text-muted">Sign in to save your scans and come back to them. Checking a channel never needs an account.</p>
      <Suspense fallback={null}>
        <Form searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
