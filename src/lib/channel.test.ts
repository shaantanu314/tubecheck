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

describe("getChannelWithUploads thumbnail hashing", () => {
  const hasher = async (uploads: readonly import("./youtube").Upload[]) => uploads.map((u) => ({ ...u, thumbHash: "0123456789abcdef" }));

  it("adds the hash from the injected hasher before caching, so cache hits carry it", async () => {
    const cache = memoryCache();
    const first = await getChannelWithUploads(UC, { cache, hashThumbnails: hasher, youtube: { apiKey: KEY, fetch: youtubeFetch() } });
    expect(first.uploads[0].thumbHash).toBe("0123456789abcdef");
    const second = await getChannelWithUploads(UC, { cache, hashThumbnails: hasher, youtube: { apiKey: KEY, fetch: youtubeFetch() } });
    expect(second.cached).toBe(true);
    expect(second.uploads[0].thumbHash).toBe("0123456789abcdef");
  });

  it("still returns the uploads when hashing fails, and makes no YouTube call for it", async () => {
    const f = youtubeFetch();
    const r = await getChannelWithUploads(UC, {
      hashThumbnails: async () => {
        throw new Error("boom");
      },
      youtube: { apiKey: KEY, fetch: f },
    });
    expect(r.uploads).toHaveLength(1);
    expect(r.uploads[0].thumbHash).toBeUndefined();
  });

  it("hashes the older most viewed videos too, not only the newest 200", async () => {
    const N = 450;
    const id = (i: number) => `v${String(i).padStart(5, "0")}`;
    const f = vi.fn(async (input: string | URL | Request) => {
      const u = new URL(String(input));
      if (u.pathname.endsWith("/channels")) {
        return json({ items: [{ id: UC, snippet: { title: "Big" }, contentDetails: { relatedPlaylists: { uploads: "UUabcdefghijklmnopqrstuv" } } }] });
      }
      if (u.pathname.endsWith("/playlistItems")) {
        const start = u.searchParams.get("pageToken") ? Number(u.searchParams.get("pageToken")) : 0;
        const items = Array.from({ length: Math.min(50, N - start) }, (_, k) => ({ contentDetails: { videoId: id(start + k) } }));
        return json({ items, nextPageToken: start + 50 < N ? String(start + 50) : undefined, pageInfo: { totalResults: N } });
      }
      const views = (v: string) => (Number(v.slice(1)) === 400 ? 9_000_000 : 100);
      const stats = u.searchParams.get("part") === "statistics";
      return json({
        items: u.searchParams.get("id")!.split(",").map((v) =>
          stats
            ? { id: v, statistics: { viewCount: String(views(v)) } }
            : { id: v, snippet: { title: v, description: "", publishedAt: "2026-01-01T00:00:00Z" }, contentDetails: { duration: "PT5M" }, statistics: { viewCount: String(views(v)) } },
        ),
      });
    });
    let seen: import("./youtube").Upload[] = [];
    const r = await getChannelWithUploads(UC, {
      youtube: { apiKey: KEY, fetch: f },
      hashThumbnails: async (uploads) => {
        seen = [...uploads];
        return uploads.map((u) => ({ ...u, thumbHash: "0123456789abcdef" }));
      },
    });
    expect(seen.some((u) => u.older && u.videoId === id(400))).toBe(true);
    expect(r.uploads.length).toBeGreaterThan(200);
    expect(r.uploads.every((u) => u.thumbHash === "0123456789abcdef")).toBe(true);
    expect(r.coverage?.extra).toBeGreaterThan(0);
  });

  it("does not hash when no hasher is given (tests, old callers) and old cached uploads load without a hash", async () => {
    const r = await getChannelWithUploads(UC, { youtube: { apiKey: KEY, fetch: youtubeFetch() } });
    expect(r.uploads[0].thumbHash).toBeUndefined();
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
