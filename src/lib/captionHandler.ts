import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_VIDEOS_PER_REQUEST, type CaptionFetcher, type FetchResult, type VideoOutcome } from "./captionFetch";
import { UserBudgetError } from "./captionLimits";
import { lockedMessage } from "./deepAudit";
import type { DeepAuditSlots } from "./deepAuditSlots";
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
  /**
   * The deep-audit limit: at most 5 videos per channel every 30 days may have a transcript downloaded. Production always
   * sets it; `cachedOnly` requests never need it (they read what is already stored for 0 units).
   */
  deepAudit?(): Promise<DeepAuditSlots>;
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
    if (parsed.data.cachedOnly || !deps.deepAudit) return NextResponse.json(await fetcher.fetch(user.id, parsed.data));

    // Downloads run only for videos that hold (or can still take) one of the channel's deep-audit places.
    const slots = await deps.deepAudit();
    const { channelId, videoIds } = parsed.data;
    const claim = await slots.claim(user.id, channelId, videoIds);
    let result: FetchResult = { videos: [], unitsSpent: 0 };
    try {
      if (claim.allowed.length > 0) result = await fetcher.fetch(user.id, { channelId, videoIds: claim.allowed });
    } catch (err) {
      await slots.release(user.id, channelId, claim.newlyClaimed);
      throw err;
    }
    // A place is only used by a transcript that was actually obtained: hand back the ones that failed.
    const obtained = new Set(result.videos.filter((v) => v.status === "fetched" || v.status === "cached").map((v) => v.videoId));
    await slots.release(user.id, channelId, claim.newlyClaimed.filter((id) => !obtained.has(id)));

    const lockedSet = new Set(claim.locked);
    const byId = new Map(result.videos.map((v) => [v.videoId, v]));
    const videos = [...new Set(videoIds)].flatMap((id): VideoOutcome[] => {
      if (lockedSet.has(id)) return [{ videoId: id, status: "locked", message: lockedMessage(claim.reason) }];
      const v = byId.get(id);
      return v ? [v] : [];
    });
    return NextResponse.json({ ...result, videos });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof UserBudgetError) return tooMany(err.message, Math.ceil((err.retryAt.getTime() - Date.now()) / 1000));
    const mapped = ytErrorResponse(err);
    if (mapped) return mapped;
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
