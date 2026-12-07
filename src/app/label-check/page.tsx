import Link from "next/link";
import { LabelCheck } from "@/components/label-check";

export const metadata = {
  title: "AI label check — Tube Check",
  description:
    "See which AI signals (C2PA Content Credentials, IPTC source type) your image, video or audio file carries and which tool wrote them. Read in your browser; the file never leaves your device.",
};

export default function LabelCheckPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-5 py-12 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight">AI label check</h1>
      <p className="text-muted">
        YouTube and TikTok auto-label files that carry C2PA Content Credentials, and Instagram reads the IPTC
        <em> DigitalSourceType</em>. Drop a file to see, privately, which AI signals it carries and which tool put them
        there. Your file is read in your browser and never uploaded.
      </p>
      <LabelCheck />
      <Link href="/" className="font-medium text-link underline underline-offset-4">
        Back to home
      </Link>
    </div>
  );
}
