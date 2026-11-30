import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tube Check — will your videos trip YouTube's reused content review?",
  description:
    "Find which of your videos will trip YouTube's inauthentic / reused content review, before you apply or appeal.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
