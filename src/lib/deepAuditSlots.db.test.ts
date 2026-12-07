import { afterEach, describe, expect, it } from "vitest";
import { useTestDb } from "@/test/db";
import { createIndexes } from "./db";
import { mongoDeepAuditSlots } from "./deepAuditSlots";

describe.skipIf(!process.env.MONGODB_URI_TEST)("deep-audit slots in MongoDB", () => {
  const testDb = useTestDb();
  afterEach(async () => {
    await testDb().collection("deep_audit_slots").deleteMany({});
  });

  const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `video${String(from + i).padStart(6, "0")}`);

  it("allows 5 per user and channel, locks the 6th, and never touches another user's places", async () => {
    const db = testDb();
    await createIndexes(db);
    const slots = mongoDeepAuditSlots(db);
    expect((await slots.claim("u1", "UC1", ids(6))).locked).toEqual(ids(1, 5));
    expect((await slots.claim("u2", "UC1", ids(5))).allowed).toEqual(ids(5));
    await slots.release("u1", "UC1", ids(5));
    expect(await db.collection("deep_audit_slots").countDocuments({ userId: "u2" })).toBe(5);
    expect(await db.collection("deep_audit_slots").countDocuments({ userId: "u1" })).toBe(0);
  });

  it("replaces a stale place (older than 30 days) that TTL has not removed yet", async () => {
    const db = testDb();
    await createIndexes(db);
    await db.collection("deep_audit_slots").insertOne({ userId: "u1", channelId: "UC1", videoId: "video000001", claimedAt: new Date(Date.now() - 40 * 86_400_000) });
    const claim = await mongoDeepAuditSlots(db).claim("u1", "UC1", ["video000001"]);
    expect(claim.newlyClaimed).toEqual(["video000001"]);
  });

  it("counts the account's distinct channels and holds the 10-channel ceiling", async () => {
    const db = testDb();
    await createIndexes(db);
    const slots = mongoDeepAuditSlots(db);
    for (let n = 0; n < 10; n++) await slots.claim("u1", `UC${n}`, ids(1));
    expect((await slots.claim("u1", "UC10", ids(1))).reason).toBe("account_channels");
    expect((await slots.claim("u1", "UC3", ids(3))).allowed).toEqual(ids(3));
    expect((await slots.claim("u2", "UC10", ids(1))).allowed).toEqual(ids(1));
  });
});
