import { NextResponse } from "next/server";
import { QuotaExhaustedError } from "./quota";
import type { SessionUser } from "./session";
import { UnauthorizedError } from "./session";
import { YtConnectError, type Connection, type YoutubeAccount } from "./youtubeAccount";

/**
 * Server only. The logic behind /api/youtube/connection, with its dependencies injectable for tests.
 *
 *   GET     → { connected, channels }   what the dashboard shows
 *   POST    → after Google linking: check scopes, store the owned channels
 *   DELETE  → disconnect: revoke the token, delete tokens, channels and cached captions
 *
 * Only channel ids and titles are ever returned; tokens never leave the server.
 */

export type ConnectHandlerDeps = {
  requireUser(headers: Headers): Promise<SessionUser>;
  account(): Promise<YoutubeAccount>;
};

const view = (c: Connection | null) => ({ connected: !!c, channels: c?.channels ?? [], connectedAt: c?.connectedAt ?? null });

/** A browser request from another site must not be able to connect or disconnect someone's account. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // not a browser cross-site request
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

/** The JSON response for a YouTube account or quota error, or null for any other error. */
export function ytErrorResponse(err: unknown): Response | null {
  if (!(err instanceof YtConnectError || err instanceof QuotaExhaustedError)) return null;
  const retryAt = err.retryAt;
  return NextResponse.json(
    { error: err.message, code: err instanceof YtConnectError ? err.code : "quota_exhausted", ...(retryAt ? { retryAt: retryAt.toISOString() } : {}) },
    { status: err.status },
  );
}

export async function handleConnectionRequest(request: Request, deps: ConnectHandlerDeps): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && !sameOrigin(request)) return NextResponse.json({ error: "Request not allowed." }, { status: 403 });
  try {
    const user = await deps.requireUser(request.headers);
    const account = await deps.account();
    if (method === "GET") return NextResponse.json(view(await account.status(user.id)));
    if (method === "POST") return NextResponse.json(view(await account.complete(user.id)));
    if (method === "DELETE") {
      await account.disconnect(user.id);
      return NextResponse.json(view(null));
    }
    return NextResponse.json({ error: "Method not allowed." }, { status: 405 });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    const mapped = ytErrorResponse(err);
    if (mapped) return mapped;
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
