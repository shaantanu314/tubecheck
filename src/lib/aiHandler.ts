import { NextResponse } from "next/server";
import { AiError, aiConfigured, runAnalysis, type CallOptions } from "./aiAnalysis";
import { AI_LIMITS, analyzeRequestSchema } from "./aiTypes";
import { clientIp, RateLimitError, type LookupLimiter } from "./rateLimit";

/** Server only. The logic behind POST /api/analyze, with its dependencies injectable for tests. */

export type AnalyzeHandlerDeps = {
  /** Resolves the limiter. Throws (or returns none) when the database isn't available. */
  open(): Promise<{ limiter?: LookupLimiter }>;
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

export async function handleAnalyzeRequest(request: Request, deps: AnalyzeHandlerDeps): Promise<Response> {
  // Cheapest checks first: no key means no work, no counters touched.
  if (!aiConfigured(deps.call?.env)) {
    return json({ error: new AiError("not_configured").message, code: "not_configured" }, 503);
  }

  let text: string | null;
  try {
    text = await readLimited(request, AI_LIMITS.maxBodyBytes);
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
  const parsed = analyzeRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return json({ error: "That request doesn't look right: it needs a channel name and 1 to 30 videos." }, 400);
  }

  // Rate limit before any provider call. This route spends money, so if the counters can't be reached we stop.
  try {
    const { limiter } = await deps.open();
    if (!limiter) throw new Error("no limiter");
    await limiter.check(clientIp(request.headers));
  } catch (err) {
    if (err instanceof RateLimitError) {
      return json({ error: err.message, retryAfterSec: err.retryAfterSec }, 429, {
        "Retry-After": String(err.retryAfterSec),
      });
    }
    return json({ error: "AI analysis is unavailable right now. Your report is unchanged.", code: "unavailable" }, 503);
  }

  try {
    const analysis = await runAnalysis(parsed.data, {
      ...deps.call,
      logUsage:
        deps.call?.logUsage ??
        ((u) => console.info(`[ai] tokens prompt=${u.promptTokens} completion=${u.completionTokens} total=${u.totalTokens}`)),
    });
    return json({ analysis }, 200);
  } catch (err) {
    if (err instanceof AiError) return json({ error: err.message, code: err.code }, err.status);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}
