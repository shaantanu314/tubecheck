// @vitest-environment node
import { describe, expect, it } from "vitest";
import { useTestDb } from "@/test/db";
import { mongoWatchStore, type WatchDoc } from "./watchTime";
import { mongoCaptionCache } from "./youtubeAccount";

/** Runs in CI only (needs MONGODB_URI_TEST). */
describe.skipIf(!process.env.MONGODB_URI_TEST)("mongoWatchStore", () => {
  const getDb = useTestDb();
  const doc = (userId: string, over: Partial<WatchDoc> = {}): WatchDoc => ({
    userId,
    channelId: "UCabcdefghijklmnopqrstuv",
    windowDays: 365,
    rows: [{ videoId: "a", minutes: 60, views: 3 }],
    truncated: false,
    fetchedAt: new Date("2026-12-05T20:00:00Z"),
    ...over,
  });

  it("keeps one row per user and channel, replaces it, and never returns another user's row", async () => {
    const db = getDb();
    const store = mongoWatchStore(db);
    await store.put(doc("u1"));
    await store.put(doc("u1", { rows: [{ videoId: "b", minutes: 120, views: 1 }] }));
    await store.put(doc("u2"));
    expect(await db.collection("analytics_cache").countDocuments({ userId: "u1" })).toBe(1);
    expect((await store.get("u1", "UCabcdefghijklmnopqrstuv"))?.rows).toEqual([{ videoId: "b", minutes: 120, views: 1 }]);
    expect(await store.get("u3", "UCabcdefghijklmnopqrstuv")).toBeNull();
    expect(await store.get("u1", "UCother")).toBeNull();
  });

  it("disconnecting removes the user's cached watch time (and only theirs)", async () => {
    const db = getDb();
    const store = mongoWatchStore(db);
    await store.put(doc("d1", { channelId: "UCdisconnectdisconnect01" }));
    await store.put(doc("d2", { channelId: "UCdisconnectdisconnect01" }));
    await mongoCaptionCache(db).deleteForUser("d1");
    expect(await store.get("d1", "UCdisconnectdisconnect01")).toBeNull();
    expect(await store.get("d2", "UCdisconnectdisconnect01")).not.toBeNull();
  });
});
