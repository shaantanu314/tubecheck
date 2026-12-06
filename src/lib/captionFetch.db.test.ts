// @vitest-environment node
import { describe, expect, it } from "vitest";
import { useTestDb } from "@/test/db";
import { mongoTranscriptStore, type TranscriptDoc } from "./captionFetch";
import { TranscriptLimitError } from "./captionLimits";
import { mongoCaptionCache } from "./youtubeAccount";

/** Runs in CI only (needs MONGODB_URI_TEST). */
describe.skipIf(!process.env.MONGODB_URI_TEST)("mongoTranscriptStore", () => {
  const getDb = useTestDb();
  const doc = (userId: string, over: Partial<TranscriptDoc> = {}): TranscriptDoc => ({
    userId,
    videoId: "aaaaaaaaaa1",
    trackId: "t1",
    etag: "e1",
    lang: "en",
    kind: "manual",
    text: "hello there",
    words: 2,
    spokenSeconds: 3,
    fetchedAt: new Date("2026-12-05T20:00:00Z"),
    ...over,
  });

  it("stores one row per user and video, replaces it on re-fetch, and never returns another user's row", async () => {
    const store = mongoTranscriptStore(getDb());
    await store.put(doc("u1"));
    await store.put(doc("u1", { etag: "e2", text: "newer text" }));
    await store.put(doc("u2", { text: "other user" }));
    expect(await getDb().collection("caption_cache").countDocuments({ userId: "u1" })).toBe(1);
    expect(await store.get("u1", "aaaaaaaaaa1")).toMatchObject({ etag: "e2", text: "newer text", fetchedAt: new Date("2026-12-05T20:00:00Z") });
    expect(await store.get("u2", "aaaaaaaaaa1")).toMatchObject({ text: "other user" });
    expect(await store.get("u3", "aaaaaaaaaa1")).toBeNull();
    expect(await store.get("u1", "bbbbbbbbbb2")).toBeNull();
  });

  it("is removed by disconnecting (deleteForUser) for that user only", async () => {
    const db = getDb();
    const store = mongoTranscriptStore(db);
    await store.put(doc("u1", { videoId: "cccccccccc3" }));
    await store.put(doc("u2", { videoId: "cccccccccc3" }));
    await mongoCaptionCache(db).deleteForUser("u1");
    expect(await store.get("u1", "cccccccccc3")).toBeNull();
    expect(await store.get("u2", "cccccccccc3")).not.toBeNull();
  });

  it("enforces the per-user cache limits (rows and bytes) in put, and replacing a cached video still works", async () => {
    const store = mongoTranscriptStore(getDb(), { maxVideos: 2, maxBytes: 100 });
    await store.put(doc("lim", { videoId: "dddddddddd1", text: "x".repeat(40) }));
    await store.put(doc("lim", { videoId: "dddddddddd2", text: "x".repeat(40) }));
    expect(await store.hasRoom("lim", "dddddddddd3")).toBe(false);
    await expect(store.put(doc("lim", { videoId: "dddddddddd3", text: "short" }))).rejects.toBeInstanceOf(TranscriptLimitError);
    // An existing video can be replaced while the cache is full, as long as it stays within the byte limit.
    expect(await store.hasRoom("lim", "dddddddddd1")).toBe(true);
    await store.put(doc("lim", { videoId: "dddddddddd1", text: "y".repeat(50) }));
    await expect(store.put(doc("lim", { videoId: "dddddddddd1", text: "z".repeat(70) }))).rejects.toBeInstanceOf(TranscriptLimitError);
    // Bytes, not characters, and per user.
    const other = mongoTranscriptStore(getDb(), { maxVideos: 5, maxBytes: 100 });
    await expect(other.put(doc("lim2", { videoId: "eeeeeeeeee1", text: "é".repeat(60) }))).rejects.toBeInstanceOf(TranscriptLimitError);
    await other.put(doc("lim2", { videoId: "eeeeeeeeee1", text: "é".repeat(40) }));
    expect(await store.hasRoom("someone-else", "dddddddddd3")).toBe(true);
  });
});
