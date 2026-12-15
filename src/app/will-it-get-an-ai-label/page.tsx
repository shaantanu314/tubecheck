import Link from "next/link";
import { AI_LABEL_RULES, PLATFORM_ORDER } from "@/lib/aiLabelRules";
import { siteUrl } from "@/lib/siteUrl";

const title = "Will it get an AI label? What YouTube, Instagram and TikTok require — Tube Check";
const description =
  "Which AI-disclosure rule applies on YouTube, Instagram and TikTok, and why a label can appear on your own file. Check a file privately in your browser; it is never uploaded.";
const path = "/will-it-get-an-ai-label";

export const metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title, description, url: path, siteName: "Tube Check", type: "website" },
  twitter: { card: "summary_large_image", title, description },
};

const PLATFORMS = PLATFORM_ORDER.filter((id) => id !== "facebook").map((id) => AI_LABEL_RULES[id]);

export default function WillItGetAnAiLabelPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "Tube Check AI label check",
    url: `${siteUrl()}/label-check`,
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Any (web browser)",
    description,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  };
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-5 py-12 sm:py-20">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">Will my video or photo get an AI label?</h1>
        <p className="text-muted">
          It depends on two things: whether your file carries an AI signal the platform reads, and whether the content is
          realistic AI content you were meant to disclose. Here is the rule on each platform, in a minute.
        </p>
        <Link href="/label-check" className="w-fit rounded-xl bg-accent px-5 py-3 font-medium text-white">
          Check your file privately
        </Link>
      </header>

      <section aria-labelledby="rules-h" className="flex flex-col gap-3">
        <h2 id="rules-h" className="text-xl font-semibold">The rules, platform by platform</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" aria-label="AI label rules">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="py-2 pr-3">Platform</th>
                <th scope="col" className="py-2 pr-3">What to disclose</th>
                <th scope="col" className="py-2 pr-3">Added automatically</th>
                <th scope="col" className="py-2">Source</th>
              </tr>
            </thead>
            <tbody>
              {PLATFORMS.map((p) => (
                <tr key={p.id} className="border-b border-border align-top">
                  <th scope="row" className="py-3 pr-3 font-medium">{p.name}</th>
                  <td className="py-3 pr-3">{p.rule}</td>
                  <td className="py-3 pr-3">{p.autoLabel.text}</td>
                  <td className="py-3">
                    <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-link underline underline-offset-4">
                      Source
                    </a>
                    <div className="text-xs text-muted">Last verified {p.lastVerified}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted">Platforms change these rules. Not legal advice; not affiliated with any platform.</p>
      </section>

      <section aria-labelledby="faq-h" className="flex flex-col gap-4">
        <h2 id="faq-h" className="text-xl font-semibold">Common questions</h2>
        <div>
          <h3 className="font-semibold">Why does Instagram say &ldquo;AI info&rdquo; on my own photo?</h3>
          <p className="text-muted">
            Some editing tools write an AI signal into the file&rsquo;s metadata, and Instagram reads it. The tool may have
            added it even if you only retouched the picture. Drop the file in the checker to see which signal it carries
            and which tool wrote it.
          </p>
        </div>
        <div>
          <h3 className="font-semibold">Does the label hurt reach?</h3>
          <p className="text-muted">{AI_LABEL_RULES.youtube.name}: {AI_LABEL_RULES.youtube.consequences}</p>
        </div>
        <div>
          <h3 className="font-semibold">Can I remove the label?</h3>
          <p className="text-muted">
            No. Stripping signals from realistic AI content is what platforms penalise. If a label is wrong, appeal it.{" "}
            <Link href="/label-check#label-wrong" className="text-link underline underline-offset-4">
              See the per-platform dispute guide
            </Link>
            .
          </p>
        </div>
      </section>
    </div>
  );
}
