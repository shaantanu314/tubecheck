"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { YT_SCOPES } from "@/lib/youtubeScopes";

/**
 * Connect / disconnect the YouTube account that owns the channel. Linking happens at Google (Better Auth stores
 * the tokens on the server); on return, `finish` asks the server to check the scopes and list the owned channels.
 */

type Channel = { channelId: string; title: string };
type Props = { initial: { connected: boolean; channels: Channel[] }; finishing?: boolean; googleReady?: boolean };

async function readError(res: Response): Promise<string> {
  const body: unknown = await res.json().catch(() => null);
  const message = (body as { error?: unknown } | null)?.error;
  return typeof message === "string" && message ? message : "Something went wrong. Please try again.";
}

export function ConnectYoutube({ initial, finishing = false, googleReady = true }: Props) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState<"connect" | "finish" | "disconnect" | null>(finishing ? "finish" : null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (!finishing || started.current) return;
    started.current = true;
    void (async () => {
      try {
        const res = await fetch("/api/youtube/connection", { method: "POST" });
        if (!res.ok) {
          setError(await readError(res));
        } else {
          setState((await res.json()) as typeof initial);
        }
      } catch {
        setError("We couldn't reach the server. Check your connection and try again.");
      } finally {
        setBusy(null);
        router.replace("/dashboard"); // drop ?youtube=… so a reload doesn't repeat the check
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finishing]);

  async function connect() {
    setError(null);
    setBusy("connect");
    try {
      const res = await authClient.linkSocial({
        provider: "google",
        scopes: [...YT_SCOPES],
        callbackURL: "/dashboard?youtube=connect",
        errorCallbackURL: "/dashboard?youtube=error",
        additionalParams: { prompt: "consent", include_granted_scopes: "true" },
      });
      if (res?.error) {
        setError(res.error.message || "We couldn't start the connection. Please try again.");
        setBusy(null);
      }
      // On success the browser is redirected to Google.
    } catch {
      setError("We couldn't start the connection. Please try again.");
      setBusy(null);
    }
  }

  async function disconnect() {
    setError(null);
    setBusy("disconnect");
    try {
      const res = await fetch("/api/youtube/connection", { method: "DELETE" });
      if (!res.ok) setError(await readError(res));
      else {
        setState({ connected: false, channels: [] });
        setConfirming(false);
      }
    } catch {
      setError("We couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  const btn =
    "rounded-xl border border-border bg-surface px-4 py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60";

  return (
    <section aria-labelledby="yt-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
      <h2 id="yt-h" className="text-lg font-semibold">
        YouTube connection
      </h2>
      {busy === "finish" ? (
        <p role="status" className="text-sm text-muted">
          Checking your YouTube account…
        </p>
      ) : state.connected ? (
        <>
          <p className="text-sm">
            Connected as{" "}
            <span className="font-medium">{state.channels.map((c) => c.title).join(", ") || "your channel"}</span>. Transcripts and watch
            time can be fetched automatically for these channels.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {confirming ? (
              <>
                <button type="button" onClick={() => void disconnect()} disabled={busy !== null} className={`${btn} border-risk-high text-risk-high`}>
                  {busy === "disconnect" ? "Disconnecting…" : "Yes, disconnect and delete"}
                </button>
                <button type="button" onClick={() => setConfirming(false)} disabled={busy !== null} className={btn}>
                  Keep connected
                </button>
                <p className="w-full text-xs text-muted">
                  This revokes access at Google and deletes the stored tokens, the channel list and any cached transcripts.
                </p>
              </>
            ) : (
              <button type="button" onClick={() => setConfirming(true)} className={btn}>
                Disconnect
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-muted">
            Connect the Google account that owns your channel to fetch your own transcripts and watch time automatically. We ask for
            read access to your channel and its analytics, keep the tokens on the server only, and you can disconnect any time.
          </p>
          <div>
            <button type="button" onClick={() => void connect()} disabled={busy !== null || !googleReady} className={btn}>
              {busy === "connect" ? "Opening Google…" : "Connect YouTube"}
            </button>
          </div>
          {!googleReady ? <p className="text-xs text-muted">Google sign-in isn&apos;t set up on this deployment yet.</p> : null}
        </>
      )}
      {error ? (
        <p role="alert" className="rounded-xl bg-risk-high-soft px-4 py-3 text-sm text-risk-high">
          {error}
        </p>
      ) : null}
    </section>
  );
}
