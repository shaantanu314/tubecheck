import type { Metadata } from "next";
import { Suspense } from "react";
import { SmoothScroll } from "@/components/smooth-scroll";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { YppBanner } from "@/components/ypp-banner";
import "./globals.css";

// cacheComponents forbids reading the clock during prerender; cache it instead.
async function currentYear() {
  "use cache";
  return new Date().getFullYear();
}

async function Footer() {
  return <SiteFooter year={await currentYear()} />;
}

const title = "Tube Check — will your videos trip YouTube's reused content review?";
const description =
  "Find which of your videos will trip YouTube's inauthentic / reused content review, before you apply or appeal.";

export const metadata: Metadata = {
  // Needed so the generated Open Graph / Twitter image URLs are absolute.
  metadataBase: new URL("https://tubecheck-beryl.vercel.app"),
  title,
  description,
  openGraph: { title, description, siteName: "Tube Check", type: "website" },
  twitter: { card: "summary_large_image", title, description },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <SmoothScroll />
        <SiteHeader />
        <Suspense fallback={null}>
          <YppBanner />
        </Suspense>
        <main id="content" className="flex flex-1 flex-col">
          {children}
        </main>
        <Footer />
      </body>
    </html>
  );
}
