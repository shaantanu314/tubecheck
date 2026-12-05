import { getDb } from "./db";
import { budgetFromEnv, createQuotaLedger, mongoQuotaStore } from "./quota";
import { createYoutubeAccount, mongoCaptionCache, mongoConnectionStore, mongoTokenStore, type YoutubeAccount } from "./youtubeAccount";

/** Server only. The production wiring of the YouTube account service to this product's MongoDB database. */
export async function getYoutubeAccount(): Promise<YoutubeAccount> {
  const db = await getDb();
  return createYoutubeAccount({
    tokens: mongoTokenStore(db),
    connections: mongoConnectionStore(db),
    captions: mongoCaptionCache(db),
    quota: createQuotaLedger({ store: mongoQuotaStore(db), budget: budgetFromEnv() }),
  });
}
