import Link from "next/link";
import { CheckFlow } from "@/components/check-flow";

export const metadata = { title: "Check your channel — Tube Check" };

export default function CheckPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-5 py-12 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight">Check your channel</h1>
      <p className="text-muted">
        Paste your channel, optionally add your captions and Studio export, and get a ranked list of fixes before you
        apply or appeal.
      </p>
      <CheckFlow />
      <Link href="/" className="font-medium text-link underline underline-offset-4">
        Back to home
      </Link>
    </div>
  );
}
