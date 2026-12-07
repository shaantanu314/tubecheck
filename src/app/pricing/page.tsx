import Link from "next/link";
import { DEEP_AUDIT } from "@/lib/deepAudit";

export const metadata = { title: "Pricing — Tube Check" };

export default function PricingPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-5 py-12 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight">Pricing</h1>
      <p className="text-muted">
        Tube Check is free to use today. There are no prices, no plans to buy and no checkout: nothing on this site takes payment.
      </p>
      <section aria-labelledby="free-h" className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-5">
        <h2 id="free-h" className="text-xl font-semibold">
          Free
        </h2>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
          <li>The metadata scan of every public video on a channel, with the evidence behind each finding.</li>
          <li>Saved scans, action items and your score over time when you sign in.</li>
          <li>
            A <strong>deep audit of {DEEP_AUDIT.size} videos per channel</strong> (every {DEEP_AUDIT.windowDays} days): automatic transcripts for a channel you
            own, and the AI-written analysis. The {DEEP_AUDIT.size} riskiest videos a reviewer is likely to open are picked for you, and you can swap them.
          </li>
        </ul>
      </section>
      <section aria-labelledby="pro-h" className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-5">
        <h2 id="pro-h" className="text-xl font-semibold">
          Pro <span className="text-sm font-normal text-muted">(coming soon, not available yet)</span>
        </h2>
        <p className="text-sm">The deep audit for every video on a channel, not just {DEEP_AUDIT.size}. We haven&rsquo;t decided a price, and you can&rsquo;t buy it yet.</p>
        <p className="text-sm text-muted">
          Want to hear when it exists? Run a check, then use &ldquo;Join the Pro waitlist&rdquo; under the deep-audit section. We keep your account
          email, the channel you were looking at and the time you agreed, and nothing else.
        </p>
      </section>
      <div className="flex flex-wrap gap-4">
        <Link href="/check" className="font-medium text-link underline underline-offset-4">
          Check my channel
        </Link>
        <Link href="/" className="font-medium text-link underline underline-offset-4">
          Back to home
        </Link>
      </div>
    </div>
  );
}
