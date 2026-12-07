import { createCaptionFetcher, mongoTranscriptStore, type CaptionFetcher } from "./captionFetch";
import { CAPTION_LIMITS, createUserBudget } from "./captionLimits";
import { getDb } from "./db";
import { mongoDeepAuditSlots } from "./deepAuditSlots";
import { budgetFromEnv, createQuotaLedger, mongoQuotaStore } from "./quota";
import { createUserLimiter, mongoCounterStore } from "./rateLimit";
import { createYoutubeAccount, mongoCaptionCache, mongoConnectionStore, mongoTokenStore } from "./youtubeAccount";

/** Server only. The production wiring of the caption fetcher to this product's MongoDB database. */
export async function getCaptionFetcher(): Promise<CaptionFetcher> {
  const db = await getDb();
  const quota = createQuotaLedger({ store: mongoQuotaStore(db), budget: budgetFromEnv() });
  const account = createYoutubeAccount({
    tokens: mongoTokenStore(db),
    connections: mongoConnectionStore(db),
    captions: mongoCaptionCache(db),
    quota,
  });
  return createCaptionFetcher({
    account,
    quota,
    userBudget: createUserBudget({ store: mongoQuotaStore(db) }),
    store: mongoTranscriptStore(db),
  });
}

/** Counts one caption request for this user this hour; throws RateLimitError over the limit (and any error if the limiter is down). */
export async function limitCaptionRequests(userId: string): Promise<void> {
  await createUserLimiter({
    store: mongoCounterStore(await getDb()),
    scope: "captions-fetch",
    limit: CAPTION_LIMITS.requestsPerHour,
    noun: "transcript requests",
  }).check(userId);
}

/** The deep-audit slots (5 videos per channel per 30 days) in this product's database. */
export async function getDeepAuditSlots() {
  return mongoDeepAuditSlots(await getDb());
}
