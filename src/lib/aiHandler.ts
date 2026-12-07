import { NextResponse } from "next/server";
import { AiError, aiConfigured, runAnalysis, type CallOptions } from "./aiAnalysis";
import { AI_LIMITS, analyzeRequestSchema } from "./aiTypes";
import { lockedMessage } from "./deepAudit";
import type { DeepAuditSlots } from "./deepAuditSlots";
import { clientIp, RateLimitError, type LookupLimiter } from "./rateLimit";
import { UnauthorizedError } from "./session";

/** Server only. The logic behind POST /api/analyze, with its dependencies injectable for tests. */

export type AnalyzeHandlerDeps = {
  /** Resolves the limiter. Throws (or returns none) when the database isn't available. */
  open(): Promise<{ limiter?: LookupLimiter }>;
  /** Overrides for the provider call (tests). */
  call?: CallOptions;
  /**
   * The free deep audit: the AI runs only for a signed-in user, only for videos holding one of the channel's 5 places
   * (per 30 days, counted on the server). Production sets both; tests of the plain request path omit them.
   */
  requireUser?(headers: Headers): Promise<{ id: string }>;
  deepAudit?(): Promise<DeepAuditSlots>;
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

  // The deep audit is for signed-in users: the places are counted per account, not per browser.
  let userId: string | null = null;
  if (deps.deepAudit) {
    try {
      userId = (await deps.requireUser!(request.headers)).id;
    } catch (err) {
      if (err instanceof UnauthorizedError) return json({ error: "Sign in to run the deep audit.", code: "sign_in" }, 401);
      return json({ error: "AI analysis is unavailable right now. Your report is unchanged.", code: "unavailable" }, 503);
    }
    if (!parsed.data.channelId) return json({ error: "That request doesn't look right: it needs a channel id." }, 400);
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

  let taken: { slots: DeepAuditSlots; userId: string; channelId: string; ids: string[] } | null = null;
  let toRun = parsed.data;
  if (deps.deepAudit && userId) {
    const channelId = parsed.data.channelId!;
    try {
      const slots = await deps.deepAudit();
      const claim = await slots.claim(userId, channelId, parsed.data.videos.map((v) => v.videoId));
      if (claim.allowed.length === 0) return json({ error: lockedMessage(claim.reason), code: "locked" }, 403);
      taken = { slots, userId, channelId, ids: claim.newlyClaimed };
      // Videos without a place are left out; the report shows them as locked.
      const allowed = new Set(claim.allowed);
      toRun = { ...parsed.data, videos: parsed.data.videos.filter((v) => allowed.has(v.videoId)) };
    } catch {
      return json({ error: "AI analysis is unavailable right now. Your report is unchanged.", code: "unavailable" }, 503);
    }
  }
  const giveBack = async () => {
    if (taken) await taken.slots.release(taken.userId, taken.channelId, taken.ids).catch(() => undefined);
  };

  try {
    const analysis = await runAnalysis(toRun, {
      ...deps.call,
      logUsage:
        deps.call?.logUsage ??
        ((u) => console.info(`[ai] tokens prompt=${u.promptTokens} completion=${u.completionTokens} total=${u.totalTokens}`)),
    });
    return json({ analysis }, 200);
  } catch (err) {
    await giveBack(); // a failed run doesn't use up a place
    if (err instanceof AiError) return json({ error: err.message, code: err.code }, err.status);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}
