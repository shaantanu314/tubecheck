import { MongoClient, type Db } from "mongodb";

/**
 * The ONLY place that creates the MongoDB client. Server code only — never import
 * this from a "use client" file. Nothing here connects at import or build time.
 */

const DAY_SECONDS = 24 * 60 * 60;

type Cache = {
  client?: Promise<MongoClient>;
  indexes: Map<string, Promise<void>>;
};

// Keep the cache on globalThis so dev hot-reloads don't open a new pool each time.
const g = globalThis as typeof globalThis & { __tubecheckMongo?: Cache };
const cache: Cache = (g.__tubecheckMongo ??= { indexes: new Map() });

export function getClient(): Promise<MongoClient> {
  if (!cache.client) {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
      return Promise.reject(new Error("MONGODB_URI is not set"));
    }
    const pending = new MongoClient(uri).connect();
    cache.client = pending;
    // Don't cache a failed connection attempt.
    pending.catch(() => {
      if (cache.client === pending) cache.client = undefined;
    });
  }
  return cache.client;
}

export async function getDb(): Promise<Db> {
  const name = process.env.MONGODB_DB;
  if (!name) throw new Error("MONGODB_DB is not set");
  const client = await getClient();
  const db = client.db(name);
  await ensureIndexes(db);
  return db;
}

/** Creates every index this product needs. Idempotent: safe to run any number of times. */
export async function createIndexes(db: Db): Promise<void> {
  await Promise.all([
    // One cached row per YouTube channel, discarded 24h after it was fetched.
    db.collection("channel_cache").createIndexes([
      { key: { channelId: 1 }, name: "channelId_unique", unique: true },
      // Lets a repeat lookup by @handle hit the cache without calling YouTube.
      { key: { handles: 1 }, name: "handles_lookup" },
      { key: { fetchedAt: 1 }, name: "fetchedAt_ttl", expireAfterSeconds: DAY_SECONDS },
    ]),
    // The quota ledger keeps one document per Pacific day, plus one per user and day for per-user budgets; they only
    // matter for the current day, so MongoDB drops them 3 days after their last update.
    db.collection("quota_ledger").createIndexes([{ key: { updatedAt: 1 }, name: "updatedAt_ttl", expireAfterSeconds: 3 * DAY_SECONDS }]),
    // Rate-limit counters expire at the time stored in `expiresAt`.
    db.collection("rate_limits").createIndexes([
      { key: { expiresAt: 1 }, name: "expiresAt_ttl", expireAfterSeconds: 0 },
    ]),
    // Saved scans. Every query filters by userId first, so these indexes lead with it.
    db.collection("channels").createIndexes([
      { key: { userId: 1, channelId: 1 }, name: "userId_channelId_unique", unique: true },
      { key: { userId: 1, lastScannedAt: -1 }, name: "userId_lastScannedAt" },
    ]),
    db.collection("scans").createIndexes([
      { key: { userId: 1, scannedAt: -1 }, name: "userId_scannedAt" },
      { key: { userId: 1, channelId: 1, scannedAt: -1 }, name: "userId_channelId_scannedAt" },
    ]),
    // Action items: one per problem (key) per channel per user.
    db.collection("action_items").createIndexes([
      { key: { userId: 1, channelId: 1, key: 1 }, name: "userId_channelId_key_unique", unique: true },
      { key: { userId: 1, channelId: 1, impact: -1 }, name: "userId_channelId_impact" },
    ]),
    // Better Auth's collections (names are its defaults). One account per email, one row per session token,
    // and expired sessions are removed by MongoDB itself.
    db.collection("user").createIndexes([{ key: { email: 1 }, name: "email_unique", unique: true }]),
    db.collection("session").createIndexes([
      { key: { token: 1 }, name: "token_unique", unique: true },
      { key: { userId: 1 }, name: "userId_lookup" },
      { key: { expiresAt: 1 }, name: "expiresAt_ttl", expireAfterSeconds: 0 },
    ]),
    db.collection("account").createIndexes([
      { key: { userId: 1 }, name: "userId_lookup" },
      { key: { providerId: 1, accountId: 1 }, name: "provider_account_unique", unique: true },
    ]),
    // The channels a user's connected YouTube account owns: one row per user.
    db.collection("youtube_connections").createIndexes([{ key: { userId: 1 }, name: "userId_unique", unique: true }]),
    // Transcripts cached per user (filled by the captions feature), so disconnecting can delete them by user.
    db.collection("caption_cache").createIndexes([{ key: { userId: 1, videoId: 1 }, name: "user_video_lookup" }]),
    // Deep-audit slots: one row per user, channel and video, removed 30 days after it was taken.
    db.collection("deep_audit_slots").createIndexes([
      { key: { userId: 1, channelId: 1, videoId: 1 }, name: "user_channel_video_unique", unique: true },
      { key: { claimedAt: 1 }, name: "claimedAt_ttl", expireAfterSeconds: 30 * DAY_SECONDS },
    ]),
    // Pro waitlist: one entry per user.
    db.collection("waitlist").createIndexes([{ key: { userId: 1 }, name: "userId_unique", unique: true }]),
    // Per-video watch time from YouTube Analytics: one row per user and channel, discarded 24h after it was fetched.
    db.collection("analytics_cache").createIndexes([
      { key: { userId: 1, channelId: 1 }, name: "user_channel_unique", unique: true },
      { key: { fetchedAt: 1 }, name: "fetchedAt_ttl", expireAfterSeconds: DAY_SECONDS },
    ]),
  ]);
}

/** Runs createIndexes once per process per database. */
export function ensureIndexes(db: Db): Promise<void> {
  let pending = cache.indexes.get(db.databaseName);
  if (!pending) {
    pending = createIndexes(db);
    cache.indexes.set(db.databaseName, pending);
    pending.catch(() => {
      if (cache.indexes.get(db.databaseName) === pending) {
        cache.indexes.delete(db.databaseName);
      }
    });
  }
  return pending;
}
