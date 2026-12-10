import { aiDailyCapFromEnv } from "@/lib/aiAnalysis";
import { getDb } from "@/lib/db";
import { createDailyLimiter, createLookupLimiter, mongoCounterStore } from "@/lib/rateLimit";
import { handleRealismRequest } from "@/lib/realismHandler";

export const maxDuration = 60;

/** Realism checks per visitor per hour. Small: each call costs money (a fraction of a cent). */
const REALISM_PER_IP_LIMIT = 10;
/** No per-IP limit on the shared counter: the per-IP limit above is this route's own. */
const NO_IP_LIMIT = Number.MAX_SAFE_INTEGER;

export async function POST(request: Request) {
  return handleRealismRequest(request, {
    async open() {
      const store = mongoCounterStore(await getDb());
      return {
        ipLimiter: createLookupLimiter({
          store,
          scope: "realism",
          noun: "realism checks",
          perIpLimit: REALISM_PER_IP_LIMIT,
          dailyCap: NO_IP_LIMIT, // the daily budget is the shared AI one, below
        }),
        // The same `ai:day:` counter as /api/analyze, so AI_DAILY_CAP covers both routes together.
        dailyLimiter: createDailyLimiter({ store, scope: "ai", cap: aiDailyCapFromEnv() }),
      };
    },
  });
}
