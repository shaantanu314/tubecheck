import { aiDailyCapFromEnv } from "@/lib/aiAnalysis";
import { handleAnalyzeRequest } from "@/lib/aiHandler";
import { getDb } from "@/lib/db";
import { createLookupLimiter, mongoCounterStore } from "@/lib/rateLimit";

export const maxDuration = 60;

/** AI analyses per visitor per hour. Small: each call costs money. */
const AI_PER_IP_LIMIT = 5;

export async function POST(request: Request) {
  return handleAnalyzeRequest(request, {
    async open() {
      const db = await getDb();
      return {
        limiter: createLookupLimiter({
          store: mongoCounterStore(db),
          scope: "ai",
          noun: "AI analyses",
          perIpLimit: AI_PER_IP_LIMIT,
          dailyCap: aiDailyCapFromEnv(),
        }),
      };
    },
  });
}
