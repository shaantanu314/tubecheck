import Link from "next/link";
import { Logo } from "./logo";

export function SiteFooter({ year }: { year: number }) {
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto grid w-full max-w-6xl gap-10 px-5 py-12 md:grid-cols-[2fr_1fr_1.5fr]">
        <div className="flex flex-col gap-3">
          <Logo />
          <p className="max-w-xs text-sm text-muted">
            Find which of your videos will trip YouTube&apos;s reused content
            review, before you apply or appeal.
          </p>
        </div>

        <nav aria-label="Footer" className="flex flex-col gap-3 text-sm">
          <h2 className="font-semibold">Product</h2>
          <Link href="/check" className="text-muted hover:text-foreground">Check my channel</Link>
          <Link href="/policy" className="text-muted hover:text-foreground">YouTube rules</Link>
          <Link href="/label-check" className="text-muted hover:text-foreground">AI label check</Link>
          <Link href="/will-it-get-an-ai-label" className="text-muted hover:text-foreground">Will it get an AI label?</Link>
          <Link href="/#how-it-works" className="text-muted hover:text-foreground">How it works</Link>
          <Link href="/#faq" className="text-muted hover:text-foreground">FAQ</Link>
          <Link href="/pricing" className="text-muted hover:text-foreground">Pricing</Link>
        </nav>

        <div className="flex flex-col gap-3 text-sm">
          <h2 className="font-semibold">Good to know</h2>
          <p className="text-muted">
            <Link href="/privacy" className="font-medium text-accent-text hover:underline">Privacy</Link>
            :{" "}
            caption files and Studio exports are read in your browser. Caption text
            is sent only if you click the optional AI analysis. See the{" "}
            <Link href="/privacy" className="text-accent-text hover:underline">privacy page</Link>{" "}
            for details.
          </p>
          <p className="text-muted">
            Not affiliated with YouTube. A risk estimate, not YouTube&apos;s
            decision.
          </p>
        </div>
      </div>
      <div className="border-t border-border">
        <p className="mx-auto w-full max-w-6xl px-5 py-5 text-xs text-muted">
          © {year} Tube Check
        </p>
      </div>
    </footer>
  );
}
