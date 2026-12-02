import Link from "next/link";
import { CaptionDropzone } from "@/components/caption-dropzone";
import { StudioImport } from "@/components/studio-import";

export const metadata = { title: "Check your channel — Tube Check" };

export default function CheckPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-5 py-12 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight">Check your channel</h1>
      <p className="text-muted">
        The check flow is coming soon.
      </p>
      {/* Until the channel lookup UI lands (#15) there are no uploads to match against, so files stay unmatched. */}
      <CaptionDropzone uploads={[]} />
      <StudioImport uploads={[]} />
      <Link href="/" className="font-medium text-link underline underline-offset-4">
        Back to home
      </Link>
    </div>
  );
}
