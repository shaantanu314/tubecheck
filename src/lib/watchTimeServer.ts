import { getDb } from "./db";
import { budgetFromEnv, createQuotaLedger, mongoQuotaStore } from "./quota";
import { createWatchTime, mongoWatchStore, type WatchTime } from "./watchTime";
import { createYoutubeAccount, mongoCaptionCache, mongoConnectionStore, mongoTokenStore } from "./youtubeAccount";

/** Server only. The production wiring of the watch-time service to this product's MongoDB database. */
export async function getWatchTime(): Promise<WatchTime> {
  const db = await getDb();
  const account = createYoutubeAccount({
    tokens: mongoTokenStore(db),
    connections: mongoConnectionStore(db),
    captions: mongoCaptionCache(db),
    quota: createQuotaLedger({ store: mongoQuotaStore(db), budget: budgetFromEnv() }),
  });
  return createWatchTime({ account, store: mongoWatchStore(db) });
}
