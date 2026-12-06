import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_VIDEOS_PER_REQUEST, type CaptionFetcher } from "./captionFetch";
import { UserBudgetError } from "./captionLimits";
import { RateLimitError } from "./rateLimit";
import { UnauthorizedError, type SessionUser } from "./session";
import { sameOrigin, ytErrorResponse } from "./youtubeConnectHandler";

/**
 * Server only. The logic behind POST /api/captions/fetch, with its dependencies injectable for tests.
 *
 *   { channelId, videoIds: [≤10 ids], cachedOnly? } → { videos: [...], unitsSpent, quotaStopped? }
 *
 * Signed-in users only, and only for a channel their connected YouTube account owns. The client loops over
 * batches of at most 10 videos so each request stays well under the serverless time limit.
 */

export type CaptionHandlerDeps = {
  requireUser(headers: Headers): Promise<SessionUser>;
  fetcher(): Promise<CaptionFetcher>;
  /** Counts one request for this user; throws RateLimitError over the limit. Production always sets it. */
  limitRequests?(userId: string): Promise<void>;
};

function tooMany(message: string, retryAfterSec: number): Response {
  return NextResponse.json({ error: message }, { status: 429, headers: { "Retry-After": String(Math.max(1, retryAfterSec)) } });
}

const MAX_BODY_BYTES = 4_096;

const Body = z.object({
  channelId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  videoIds: z.array(z.string().regex(/^[A-Za-z0-9_-]{11}$/)).min(1).max(MAX_VIDEOS_PER_REQUEST),
  cachedOnly: z.boolean().optional(),
});

export async function handleCaptionFetch(request: Request, deps: CaptionHandlerDeps): Promise<Response> {
  if (request.method.toUpperCase() !== "POST") return NextResponse.json({ error: "Method not allowed." }, { status: 405 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Request not allowed." }, { status: 403 });
  try {
    const user = await deps.requireUser(request.headers);
    // Per-user limit before the body is read or any YouTube call is made. A limiter outage fails closed (503).
    try {
      await deps.limitRequests?.(user.id);
    } catch (err) {
      if (err instanceof RateLimitError) return tooMany(err.message, err.retryAfterSec);
      return NextResponse.json({ error: "We couldn't check your usage right now. Please try again in a moment." }, { status: 503 });
    }
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Request too large." }, { status: 413 });
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: "Send a JSON body with a channelId and up to 10 videoIds." }, { status: 400 });
    }
    const parsed = Body.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json({ error: `Send a channelId and 1 to ${MAX_VIDEOS_PER_REQUEST} valid videoIds.` }, { status: 400 });
    }
    const fetcher = await deps.fetcher();
    return NextResponse.json(await fetcher.fetch(user.id, parsed.data));
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof UserBudgetError) return tooMany(err.message, Math.ceil((err.retryAt.getTime() - Date.now()) / 1000));
    const mapped = ytErrorResponse(err);
    if (mapped) return mapped;
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
