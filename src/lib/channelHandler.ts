import { NextResponse } from "next/server";
import { z } from "zod";
import { getChannelWithUploads, type ChannelCache } from "./channel";
import { lookupUnitsFor, type QuotaLedger } from "./quota";
import { clientIp, RateLimitError, type LookupLimiter } from "./rateLimit";
import type { ThumbnailHasher } from "./thumbFetch";
import { YouTubeError } from "./youtube";

/** Server only. The logic behind GET /api/channel, with its dependencies injectable for tests. */

const querySchema = z.object({ input: z.string().trim().min(1).max(200) });

export type ChannelHandlerDeps = {
  /** Resolves the cache and limiter (both optional: without a database we work without them). */
  open(): Promise<{ cache?: ChannelCache; limiter?: LookupLimiter; quota?: QuotaLedger }>;
  /** Hashes thumbnails on an uncached lookup (the route passes the real one; tests leave it out). */
  hashThumbnails?: ThumbnailHasher;
};

export async function handleChannelRequest(request: Request, deps: ChannelHandlerDeps): Promise<Response> {
  const parsed = querySchema.safeParse({
    input: new URL(request.url).searchParams.get("input") ?? "",
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a channel URL, @handle or channel ID (up to 200 characters)." },
      { status: 400 },
    );
  }

  // Fail before touching the DB or the network if lookups aren't set up yet.
  if (!process.env.YOUTUBE_API_KEY) {
    return NextResponse.json({ error: "YouTube lookups are not configured yet" }, { status: 503 });
  }

  try {
    const { cache, limiter, quota } = await deps.open();
    const ip = clientIp(request.headers);
    const result = await getChannelWithUploads(parsed.data.input, {
      cache,
      hashThumbnails: deps.hashThumbnails,
      // Runs only on a cache miss, right before YouTube is called, so cache hits are never counted.
      beforeFetch: limiter ? () => checkLimit(limiter, ip) : undefined,
    });
    // Count what an uncached lookup spent against the day's YouTube quota (best effort: never fails the lookup).
    if (quota && !result.cached) await quota.record(lookupUnitsFor(result.uploads.length, result.coverage)).catch(() => undefined);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof RateLimitError) {
      return NextResponse.json(
        { error: err.message, retryAfterSec: err.retryAfterSec },
        { status: 429, headers: { "Retry-After": String(err.retryAfterSec) } },
      );
    }
    if (err instanceof YouTubeError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}

/**
 * A limit breach is a RateLimitError; a failing counter store must not take lookups down
 * (the YouTube API's own quota error is still mapped to 429 downstream), so other errors are swallowed.
 */
async function checkLimit(limiter: LookupLimiter, ip: string): Promise<void> {
  try {
    await limiter.check(ip);
  } catch (err) {
    if (err instanceof RateLimitError) throw err;
  }
}
