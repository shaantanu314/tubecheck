"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useToday } from "@/lib/useToday";
import { newThresholdsPending, parseIsoDate } from "@/lib/yppRules";

/** Until 1 Feb 2027 (UTC): the YPP bar doubles for new applicants. It disappears by itself after that date. */
export function YppBanner() {
  const today = useToday();
  const pathname = usePathname();
  const time = today ? parseIsoDate(today) : null;
  if (time === null || !newThresholdsPending(new Date(time))) return null;
  return (
    <div role="region" aria-label="YouTube Partner Program change" className="border-b border-border bg-accent-soft px-5 py-2 text-center text-sm text-accent-text">
      New applicants need 8,000 watch hours from 1 Feb 2027.{" "}
      {pathname === "/check" ? (
        "Check your channel before you apply."
      ) : (
        <Link href="/check" className="font-medium underline underline-offset-4">
          Check your channel before you apply.
        </Link>
      )}
    </div>
  );
}
