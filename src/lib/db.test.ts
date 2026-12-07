import { describe, expect, it } from "vitest";
import { useTestDb } from "@/test/db";
import { createIndexes, ensureIndexes } from "./db";

describe.skipIf(!process.env.MONGODB_URI_TEST)("db indexes", () => {
  const testDb = useTestDb();

  it("createIndexes / ensureIndexes are idempotent and create the expected indexes", async () => {
    const db = testDb();
    await createIndexes(db);
    await createIndexes(db); // second run must not throw
    await ensureIndexes(db);
    await ensureIndexes(db);

    const cache = await db.collection("channel_cache").indexes();
    const unique = cache.find((i) => i.name === "channelId_unique");
    expect(unique?.unique).toBe(true);
    expect(unique?.key).toEqual({ channelId: 1 });
    expect(cache.find((i) => i.name === "fetchedAt_ttl")?.expireAfterSeconds).toBe(86400);

    const limits = await db.collection("rate_limits").indexes();
    expect(limits.find((i) => i.name === "expiresAt_ttl")?.expireAfterSeconds).toBe(0);

    const users = await db.collection("user").indexes();
    expect(users.find((i) => i.name === "email_unique")?.unique).toBe(true);
    const sessions = await db.collection("session").indexes();
    expect(sessions.find((i) => i.name === "token_unique")?.unique).toBe(true);
    expect(sessions.find((i) => i.name === "expiresAt_ttl")?.expireAfterSeconds).toBe(0);
    const accounts = await db.collection("account").indexes();
    expect(accounts.find((i) => i.name === "provider_account_unique")?.unique).toBe(true);
    const ledger = await db.collection("quota_ledger").indexes();
    expect(ledger.find((i) => i.name === "updatedAt_ttl")?.expireAfterSeconds).toBe(3 * 86400);
    const connections = await db.collection("youtube_connections").indexes();
    expect(connections.find((i) => i.name === "userId_unique")?.unique).toBe(true);
    const slots = await db.collection("deep_audit_slots").indexes();
    expect(slots.find((i) => i.name === "user_channel_video_unique")?.unique).toBe(true);
    expect(slots.find((i) => i.name === "claimedAt_ttl")?.expireAfterSeconds).toBe(30 * 86400);
    const waitlist = await db.collection("waitlist").indexes();
    expect(waitlist.find((i) => i.name === "userId_unique")?.unique).toBe(true);
    const analytics = await db.collection("analytics_cache").indexes();
    expect(analytics.find((i) => i.name === "user_channel_unique")?.unique).toBe(true);
    expect(analytics.find((i) => i.name === "fetchedAt_ttl")?.expireAfterSeconds).toBe(86400);
  });
});
