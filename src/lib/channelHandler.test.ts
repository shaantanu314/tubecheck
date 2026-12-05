import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelCache, ChannelResult } from "./channel";
import { handleChannelRequest } from "./channelHandler";
import { createQuotaLedger } from "./quota";
import { memoryQuotaStore } from "@/test/quota";
import { createLookupLimiter, type CounterStore } from "./rateLimit";

const UC = "UCabcdefghijklmnopqrstuv";
const saved = process.env.YOUTUBE_API_KEY;
beforeEach(() => {
  process.env.YOUTUBE_API_KEY = "secret-key";
});
afterEach(() => {
  vi.unstubAllGlobals();
  if (saved === undefined) delete process.env.YOUTUBE_API_KEY;
  else process.env.YOUTUBE_API_KEY = saved;
});

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200 });
}

function youtubeFetch() {
  return vi.fn(async (input: string | URL | Request) => {
    const u = new URL(String(input));
    if (u.pathname.endsWith("/channels")) {
      return json({ items: [{ id: UC, snippet: { title: "Chan" }, contentDetails: { relatedPlaylists: { uploads: "UUabcdefghijklmnopqrstuv" } } }] });
    }
    if (u.pathname.endsWith("/playlistItems")) return json({ items: [{ contentDetails: { videoId: "v1" } }] });
    return json({ items: [{ id: "v1", snippet: { title: "T", description: "D", publishedAt: "2026-01-01T00:00:00Z" }, contentDetails: { duration: "PT5M" }, statistics: { viewCount: "7" } }] });
  });
}

function counters(): CounterStore {
  const counts = new Map<string, number>();
  return {
    async increment(key) {
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return n;
    },
  };
}

const req = (ip = "5.5.5.5") =>
  new Request("http://localhost/api/channel?input=@SomeChannel", { headers: { "x-forwarded-for": ip } });

describe("handleChannelRequest rate limiting", () => {
  it("returns 429 with Retry-After and a friendly message once the IP limit is exceeded", async () => {
    vi.stubGlobal("fetch", youtubeFetch());
    const limiter = createLookupLimiter({ store: counters(), perIpLimit: 2 });
    const deps = { open: async () => ({ limiter }) };

    expect((await handleChannelRequest(req(), deps)).status).toBe(200);
    expect((await handleChannelRequest(req(), deps)).status).toBe(200);
    const res = await handleChannelRequest(req(), deps);
    expect(res.status).toBe(429);
    const retry = Number(res.headers.get("Retry-After"));
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(3600);
    const body = await res.json();
    expect(body.error).toMatch(/limit/i);
    expect(body.retryAfterSec).toBe(retry);
    expect(JSON.stringify(body)).not.toContain("secret-key");

    // Another visitor is unaffected.
    expect((await handleChannelRequest(req("6.6.6.6"), deps)).status).toBe(200);
  });

  it("returns the daily-limit message with Retry-After when the global cap is hit", async () => {
    vi.stubGlobal("fetch", youtubeFetch());
    const limiter = createLookupLimiter({ store: counters(), dailyCap: 1 });
    const deps = { open: async () => ({ limiter }) };
    expect((await handleChannelRequest(req("1.1.1.1"), deps)).status).toBe(200);
    const res = await handleChannelRequest(req("2.2.2.2"), deps);
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("Daily limit reached, try again tomorrow");
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("does not count cache hits or call YouTube for them", async () => {
    const f = youtubeFetch();
    vi.stubGlobal("fetch", f);
    const hit: ChannelResult = {
      channel: { channelId: UC, title: "Chan", uploadsPlaylistId: "UUabcdefghijklmnopqrstuv" },
      uploads: [],
      fetchedAt: "2026-01-01T00:00:00.000Z",
      cached: true,
    };
    const cache: ChannelCache = { get: async () => hit, set: async () => {} };
    const store = counters();
    const spy = vi.spyOn(store, "increment");
    const limiter = createLookupLimiter({ store, perIpLimit: 1 });
    const deps = { open: async () => ({ cache, limiter }) };
    for (let i = 0; i < 5; i++) expect((await handleChannelRequest(req(), deps)).status).toBe(200);
    expect(spy).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });

  it("keeps serving lookups when the counter store fails", async () => {
    vi.stubGlobal("fetch", youtubeFetch());
    const limiter = createLookupLimiter({
      store: { increment: async () => { throw new Error("db down"); } },
    });
    const res = await handleChannelRequest(req(), { open: async () => ({ limiter }) });
    expect(res.status).toBe(200);
  });

  it("does not call YouTube when a lookup is refused", async () => {
    const f = youtubeFetch();
    vi.stubGlobal("fetch", f);
    const limiter = createLookupLimiter({ store: counters(), perIpLimit: 1 });
    const deps = { open: async () => ({ limiter }) };
    await handleChannelRequest(req(), deps);
    const calls = f.mock.calls.length;
    expect((await handleChannelRequest(req(), deps)).status).toBe(429);
    expect(f.mock.calls.length).toBe(calls);
  });
});

describe("handleChannelRequest quota ledger", () => {
  it("records the units of an uncached lookup, and nothing for a cache hit", async () => {
    vi.stubGlobal("fetch", youtubeFetch());
    const store = memoryQuotaStore();
    const quota = createQuotaLedger({ store, now: () => Date.parse("2026-12-05T20:00:00Z") });
    const deps = { open: async () => ({ quota }) };
    expect((await handleChannelRequest(req(), deps)).status).toBe(200);
    expect(await quota.usedToday()).toBe(3); // 1 upload: channels.list + playlistItems + videos.list

    const hit: ChannelResult = {
      channel: { channelId: UC, title: "Chan", uploadsPlaylistId: "UUabcdefghijklmnopqrstuv" },
      uploads: [],
      fetchedAt: "2026-01-01T00:00:00.000Z",
      cached: true,
    };
    const cache: ChannelCache = { get: async () => hit, set: async () => {} };
    expect((await handleChannelRequest(req(), { open: async () => ({ cache, quota }) })).status).toBe(200);
    expect(await quota.usedToday()).toBe(3);
  });

  it("keeps serving the lookup when the ledger fails", async () => {
    vi.stubGlobal("fetch", youtubeFetch());
    const quota = { reserve: async () => {}, usedToday: async () => 0, record: async () => Promise.reject(new Error("db down")) };
    expect((await handleChannelRequest(req(), { open: async () => ({ quota }) })).status).toBe(200);
  });
});
