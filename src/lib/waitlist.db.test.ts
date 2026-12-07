import { afterEach, describe, expect, it } from "vitest";
import { useTestDb } from "@/test/db";
import { createIndexes } from "./db";
import { mongoWaitlistStore } from "./waitlist";

describe.skipIf(!process.env.MONGODB_URI_TEST)("waitlist in MongoDB", () => {
  const testDb = useTestDb();
  afterEach(async () => {
    await testDb().collection("waitlist").deleteMany({});
  });

  it("keeps one row per user, even for two joins at the same moment", async () => {
    const db = testDb();
    await createIndexes(db);
    const store = mongoWaitlistStore(db);
    const entry = { userId: "u1", channelId: "UC1", email: "u1@example.com", consentAt: new Date() };
    const results = await Promise.all([store.add(entry), store.add({ ...entry, channelId: "UC2" })]);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await db.collection("waitlist").countDocuments({ userId: "u1" })).toBe(1);
    expect(await store.has("u1")).toBe(true);
    expect(await store.has("u2")).toBe(false);
  });
});
