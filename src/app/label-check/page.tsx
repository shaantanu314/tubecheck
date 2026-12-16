import Link from "next/link";
import { DisputeGuide } from "@/components/dispute-guide";
import { LabelCheck } from "@/components/label-check";
import { ProfileLabelPanel } from "@/components/profile-label-panel";

export const metadata = {
  title: "AI label check — Tube Check",
  description:
    "See which AI signals (C2PA Content Credentials, IPTC source type) your image, video or audio file carries and which tool wrote them. Read in your browser; the file is never uploaded.",
};

export default function LabelCheckPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-5 py-12 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight">AI label check</h1>
      <p className="text-muted">
        YouTube and TikTok auto-label files that carry C2PA Content Credentials, and Instagram reads the IPTC
        <em> DigitalSourceType</em>. Drop a file to see, privately, which AI signals it carries and which tool put them
        there. Your file is read in your browser and never uploaded. The one optional step that sends anything is
        “Ask the AI to look”, which sends up to 3 small pictures, only when you click it.
      </p>
      <p className="text-muted">
        Building a video from several AI clips? Drop the clips and your final export together (up to 30 files). Editing
        usually strips the AI metadata, so the project summary tells you when your export no longer carries what the
        clips did.
      </p>
      <LabelCheck />
      <ProfileLabelPanel />
      <DisputeGuide />
      <Link href="/" className="font-medium text-link underline underline-offset-4">
        Back to home
      </Link>
    </div>
  );
}
