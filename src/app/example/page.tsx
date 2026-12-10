import Link from "next/link";
import { ReportView } from "@/components/report-view";
import { EXAMPLE_ABOUT, EXAMPLE_CHANNEL_TITLE, EXAMPLE_UPLOADS, exampleResult } from "@/lib/exampleChannel";

/**
 * A real report for a made-up channel, so a first-time visitor can see the output before pasting anything.
 * Statically rendered from a bundled fixture: no YouTube API call, no database call, no request of any kind.
 * (The app uses cacheComponents, so a page is static unless it reads the request: no cookies, headers or
 * search params here. `next build` lists it as "○ (Static)".)
 */

export const metadata = {
  title: "Example report — Tube Check",
  description: "See what a Tube Check report looks like, using a made-up channel. No sign-in, nothing to paste.",
};

export default function ExamplePage() {
  const result = exampleResult();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-5 py-12 sm:py-20">
      <p role="note" aria-label="Example report" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-accent-soft px-4 py-3 text-sm font-medium text-accent-text">
        <span>Example report for a made-up channel.</span>
        <Link href="/check" className="underline underline-offset-4">
          Check your own →
        </Link>
      </p>
      <ReportView channelTitle={EXAMPLE_CHANNEL_TITLE} uploads={EXAMPLE_UPLOADS} result={result} about={{ description: EXAMPLE_ABOUT }} hideAi />
      <Link href="/check" className="font-medium text-link underline underline-offset-4">
        Check your own channel
      </Link>
    </div>
  );
}
