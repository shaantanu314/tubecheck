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
  });
});
