import {
  STORED_DATA,
  NO_SALE_OR_SHARING_STATEMENT,
} from "@/lib/privacy";
import {
  DISCONNECT_YOUTUBE_EXPLANATION,
  DELETE_SAVED_CHANNELS_EXPLANATION,
  YOUTUBE_API_SERVICES_STATEMENT,
  YOUTUBE_TERMS_URL,
  GOOGLE_PRIVACY_POLICY_URL,
} from "@/lib/privacyControls";

export const metadata = {
  title: "Privacy policy — Tube Check",
  description:
    "What Tube Check stores, how it handles your data, what Disconnect YouTube and deleting a saved channel do, and its use of YouTube API Services.",
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-5 py-12 sm:py-20">
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">Privacy policy</h1>
        <p className="text-muted">{NO_SALE_OR_SHARING_STATEMENT}</p>
      </header>

      <section aria-labelledby="stored-data-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
        <h2 id="stored-data-h" className="text-xl font-semibold">
          What we store
        </h2>
        <ul className="flex list-disc flex-col gap-2 pl-5">
          {STORED_DATA.map((entry) => (
            <li key={entry.id}>
              <strong>{entry.label}</strong>: {entry.details}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="controls-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
        <h2 id="controls-h" className="text-xl font-semibold">
          Your controls
        </h2>
        <p>
          <strong>Disconnect YouTube.</strong> {DISCONNECT_YOUTUBE_EXPLANATION}
        </p>
        <p>
          <strong>Delete a saved channel.</strong> {DELETE_SAVED_CHANNELS_EXPLANATION}
        </p>
      </section>

      <section aria-labelledby="youtube-api-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
        <h2 id="youtube-api-h" className="text-xl font-semibold">
          YouTube API Services
        </h2>
        <p>{YOUTUBE_API_SERVICES_STATEMENT}</p>
        <p className="text-sm">
          <a href={YOUTUBE_TERMS_URL} className="text-link underline underline-offset-4" rel="noopener noreferrer">
            YouTube&rsquo;s Terms of Service
          </a>{" "}
          and{" "}
          <a href={GOOGLE_PRIVACY_POLICY_URL} className="text-link underline underline-offset-4" rel="noopener noreferrer">
            Google&rsquo;s Privacy Policy
          </a>
          .
        </p>
      </section>
    </div>
  );
}
