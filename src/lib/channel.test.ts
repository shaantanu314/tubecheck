import { describe, expect, it, vi } from "vitest";
import { useTestDb } from "@/test/db";
import {
  CACHE_TTL_MS,
  getChannelWithUploads,
  mongoChannelCache,
  type ChannelCache,
  type ChannelResult,
} from "./channel";

const UC = "UCabcdefghijklmnopqrstuv";
const KEY = "k";

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200 });
}

function youtubeFetch() {
  return vi.fn(async (input: string | URL | Request) => {
    const u = new URL(String(input));
    if (u.pathname.endsWith("/channels")) {
      return json({ items: [{ id: UC, snippet: { title: "Chan", description: "About Chan" }, contentDetails: { relatedPlaylists: { uploads: "UUabcdefghijklmnopqrstuv" } } }] });
    }
    if (u.pathname.endsWith("/playlistItems")) return json({ items: [{ contentDetails: { videoId: "v1" } }] });
    return json({ items: [{ id: "v1", snippet: { title: "T", description: "D", publishedAt: "2026-01-01T00:00:00Z" }, contentDetails: { duration: "PT5M" }, statistics: { viewCount: "7" } }] });
  });
}

function memoryCache(): ChannelCache & { rows: ChannelResult[] } {
  const rows: ChannelResult[] = [];
  return {
    rows,
    async get() {
      return rows[0] ? { ...rows[0], cached: true } : null;
    },
    async set(r) {
      rows[0] = r;
    },
  };
}

describe("getChannelWithUploads", () => {
  it("fetches from YouTube on a miss, then serves the cache without calling the API", async () => {
    const f = youtubeFetch();
    const cache = memoryCache();
    const first = await getChannelWithUploads("@Chan_x", { cache, youtube: { apiKey: KEY, fetch: f } });
    expect(first.cached).toBe(false);
    expect(first.channel.channelId).toBe(UC);
    expect(first.uploads).toHaveLength(1);
    expect(first.channel.description).toBe("About Chan");
    const calls = f.mock.calls.length;
    expect(calls).toBeGreaterThan(0);

    const second = await getChannelWithUploads("@Chan_x", { cache, youtube: { apiKey: KEY, fetch: f } });
    expect(second.cached).toBe(true);
    expect(f.mock.calls.length).toBe(calls);
  });

  it("still works when the cache throws", async () => {
    const broken: ChannelCache = {
      get: async () => {
        throw new Error("db down");
      },
      set: async () => {
        throw new Error("db down");
      },
    };
    const r = await getChannelWithUploads(UC, { cache: broken, youtube: { apiKey: KEY, fetch: youtubeFetch() } });
    expect(r.cached).toBe(false);
  });
});

describe.skipIf(!process.env.MONGODB_URI_TEST)("mongoChannelCache (DB)", () => {
  const testDb = useTestDb();

  it("returns a cache hit by ID and by handle, skipping the API, and ignores stale rows", async () => {
    const db = testDb();
    let now = Date.UTC(2026, 0, 1);
    const cache = mongoChannelCache(db, () => now);
    const f = youtubeFetch();
    const deps = { cache, youtube: { apiKey: KEY, fetch: f }, now: () => now };

    await getChannelWithUploads("@Chan_x", deps);
    const calls = f.mock.calls.length;

    expect((await getChannelWithUploads("@chan_x", deps)).cached).toBe(true); // handle, case-insensitive
    expect((await getChannelWithUploads(UC, deps)).cached).toBe(true); // channel ID
    expect(f.mock.calls.length).toBe(calls);
    expect(await db.collection("channel_cache").countDocuments()).toBe(1);

    now += CACHE_TTL_MS + 1000; // stale: must refetch even if the TTL sweep hasn't run
    expect((await getChannelWithUploads(UC, deps)).cached).toBe(false);
    expect(f.mock.calls.length).toBeGreaterThan(calls);
    expect(await db.collection("channel_cache").countDocuments()).toBe(1);
  });

  it("stores the About text, and still loads cached documents written before it existed", async () => {
    const db = testDb();
    const now = Date.UTC(2026, 0, 1);
    const cache = mongoChannelCache(db, () => now);
    const deps = { cache, youtube: { apiKey: KEY, fetch: youtubeFetch() }, now: () => now };

    await getChannelWithUploads(UC, deps);
    expect((await cache.get({ kind: "id", value: UC }))?.channel.description).toBe("About Chan");

    // An old document has no `description` field at all.
    await db.collection("channel_cache").updateOne({ channelId: UC }, { $unset: { description: "" } });
    const old = await cache.get({ kind: "id", value: UC });
    expect(old?.cached).toBe(true);
    expect(old?.channel.title).toBe("Chan");
    expect(old?.channel.description).toBeUndefined();
  });
});
