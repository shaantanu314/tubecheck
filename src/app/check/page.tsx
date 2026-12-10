import Link from "next/link";
import { Suspense } from "react";
import { CheckFlow } from "@/components/check-flow";
import { EmailDecoder } from "@/components/email-decoder";
import { channelIdSchema } from "@/lib/scanTypes";

export const metadata = { title: "Check your channel — Tube Check" };

type Props = { searchParams: Promise<{ channel?: string | string[] }> };

/** "Re-scan with captions" from a channel's page arrives with `?channel=` and the channel already filled in. */
async function Flow({ searchParams }: Props) {
  const { channel } = await searchParams;
  const wanted = Array.isArray(channel) ? channel[0] : channel;
  const initialInput = wanted && channelIdSchema.safeParse(wanted).success ? wanted : "";
  return <CheckFlow initialInput={initialInput} />;
}

export default function CheckPage(props: Props) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-5 py-12 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight">Check your channel</h1>
      <p className="text-muted">
        Paste your channel, optionally add your captions and Studio export, and get a ranked list of fixes before you
        apply or appeal. It checks your channel against YouTube&rsquo;s generic/repetitive and reused-content rules;{" "}
        <Link href="/policy" className="font-medium text-link underline underline-offset-4">
          see what each rule means and what we can&rsquo;t check
        </Link>
        .{" "}
        <Link href="/example" className="font-medium text-link underline underline-offset-4">
          See an example report
        </Link>{" "}
        first if you want to know what you will get.
      </p>
      <EmailDecoder />
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Flow {...props} />
      </Suspense>
      <Link href="/" className="font-medium text-link underline underline-offset-4">
        Back to home
      </Link>
    </div>
  );
}
