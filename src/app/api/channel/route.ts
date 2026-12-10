import { handleChannelRequest } from "@/lib/channelHandler";
import { mongoChannelCache } from "@/lib/channel";
import { getDb } from "@/lib/db";
import { budgetFromEnv, createQuotaLedger, mongoQuotaStore } from "@/lib/quota";
import { createThumbnailHasher } from "@/lib/thumbFetch";
import { createLookupLimiter, dailyCapFromEnv, mongoCounterStore } from "@/lib/rateLimit";

export async function GET(request: Request) {
  return handleChannelRequest(request, {
    hashThumbnails: createThumbnailHasher(),
    async open() {
      try {
        const db = await getDb();
        return {
          cache: mongoChannelCache(db),
          limiter: createLookupLimiter({ store: mongoCounterStore(db), dailyCap: dailyCapFromEnv() }),
          quota: createQuotaLedger({ store: mongoQuotaStore(db), budget: budgetFromEnv() }),
        };
      } catch {
        return {}; // DB not configured or unreachable: work without the cache and limiter.
      }
    },
  });
}
