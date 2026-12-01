import type { Metadata } from "next";
import "./globals.css";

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
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
