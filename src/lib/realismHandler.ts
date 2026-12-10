import { NextResponse } from "next/server";
import { AiError, aiConfigured, type CallOptions } from "./aiAnalysis";
import { runRealism } from "./realismProvider";
import { REALISM_LIMITS, checkImages, realismRequestSchema } from "./realismTypes";
import { clientIp, RateLimitError, type LookupLimiter } from "./rateLimit";

/** Server only. The logic behind POST /api/realism, with its dependencies injectable for tests. */

export type RealismHandlerDeps = {
  /** Resolves the limiters. Throws when the database isn't available. */
  open(): Promise<{ ipLimiter: LookupLimiter; dailyLimiter: { check(): Promise<void> } }>;
  /** Overrides for the provider call (tests). */
  call?: CallOptions;
};

const json = (body: unknown, status: number, headers?: Record<string, string>) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** Reads at most `max` bytes of the body; returns null when it is larger. */
async function readLimited(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  const text = await request.text();
  return new TextEncoder().encode(text).length > max ? null : text;
}

export async function handleRealismRequest(request: Request, deps: RealismHandlerDeps): Promise<Response> {
  // Cheapest check first: no key means no work and no counters touched.
  if (!aiConfigured(deps.call?.env)) {
    return json({ error: new AiError("not_configured").message, code: "not_configured" }, 503);
  }

  let text: string | null;
  try {
    text = await readLimited(request, REALISM_LIMITS.maxBodyBytes);
  } catch {
    return json({ error: "We couldn't read that request." }, 400);
  }
  if (text === null) return json({ error: "That request is too large." }, 413);

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return json({ error: "We couldn't read that request." }, 400);
  }
  const parsed = realismRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return json({ error: "That request doesn't look right: it needs 1 to 3 JPEG or WebP pictures, each 300 KB or smaller." }, 400);
  }
  const problem = checkImages(parsed.data.images);
  if (problem) return json({ error: `That request doesn't look right: ${problem}.` }, 400);

  // Rate limit before the provider call. This route spends money, so if the counters can't be reached we stop.
  try {
    const { ipLimiter, dailyLimiter } = await deps.open();
    await ipLimiter.check(clientIp(request.headers)); // per IP first, so a blocked visitor never uses the shared budget
    await dailyLimiter.check();
  } catch (err) {
    if (err instanceof RateLimitError) {
      return json({ error: err.message, retryAfterSec: err.retryAfterSec }, 429, { "Retry-After": String(err.retryAfterSec) });
    }
    return json({ error: "The AI check is unavailable right now. You can answer the question yourself.", code: "unavailable" }, 503);
  }

  try {
    const result = await runRealism(parsed.data, {
      ...deps.call,
      // Token counts only: never the pictures, the answer or the key.
      logUsage:
        deps.call?.logUsage ??
        ((u) => console.info(`[realism] tokens prompt=${u.promptTokens} completion=${u.completionTokens} total=${u.totalTokens}`)),
    });
    return json(result, 200);
  } catch (err) {
    if (err instanceof AiError) return json({ error: err.message, code: err.code }, err.status);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}
