import { handleChannelRequest } from "@/lib/channelHandler";
import { mongoChannelCache } from "@/lib/channel";
import { getDb } from "@/lib/db";
import { createLookupLimiter, dailyCapFromEnv, mongoCounterStore } from "@/lib/rateLimit";

export async function GET(request: Request) {
  return handleChannelRequest(request, {
    async open() {
      try {
        const db = await getDb();
        return {
          cache: mongoChannelCache(db),
          limiter: createLookupLimiter({ store: mongoCounterStore(db), dailyCap: dailyCapFromEnv() }),
        };
      } catch {
        return {}; // DB not configured or unreachable: work without the cache and limiter.
      }
    },
  });
}
