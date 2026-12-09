import { describe, expect, it, vi } from "vitest";
import * as youtubeModule from "./youtube";
import * as quotaModule from "./quota";
import {
  YouTubeError,
  fetchPlaylistUploads,
  fetchUploads,
  parseChannelInput,
  parseIsoDuration,
  resolveChannel,
} from "./youtube";

const UC = "UCabcdefghijklmnopqrstuv"; // "UC" + 22 chars
const KEY = "test-key-should-never-leak";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("parseChannelInput", () => {
  it.each([
    [UC, { kind: "id", value: UC }],
    [`  ${UC}  `, { kind: "id", value: UC }],
    ["@MrBeast", { kind: "handle", value: "@MrBeast" }],
    ["https://www.youtube.com/@MrBeast", { kind: "handle", value: "@MrBeast" }],
    ["youtube.com/@some.handle_1/videos", { kind: "handle", value: "@some.handle_1" }],
    ["https://m.youtube.com/%40MrBeast", { kind: "handle", value: "@MrBeast" }],
    [`https://www.youtube.com/channel/${UC}`, { kind: "id", value: UC }],
    [`youtube.com/channel/${UC}/about`, { kind: "id", value: UC }],
  ])("accepts %s", (input, expected) => {
    expect(parseChannelInput(input)).toEqual(expected);
  });

  it.each([
    "",
    "   ",
    "MrBeast",
    "@a",
    "@has space",
    "UCshort",
    "https://example.com/@MrBeast",
    "https://youtube.com.evil.com/@MrBeast",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/user/someone",
    "https://www.youtube.com/channel/notAnId",
    "not a url at all",
  ])("rejects %j with a clear error", (input) => {
    try {
      parseChannelInput(input);
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(YouTubeError);
      expect((e as YouTubeError).code).toBe("invalid_input");
      expect((e as YouTubeError).message).toMatch(/channel/i);
    }
  });
});

describe("parseIsoDuration", () => {
  it.each([
    ["PT0S", 0],
    ["PT45S", 45],
    ["PT3M", 180],
    ["PT3M1S", 181],
    ["PT1H", 3600],
    ["PT1H2M3S", 3723],
    ["P1DT1H", 90000],
    ["PT10M30.5S", 631],
    ["", 0],
    ["garbage", 0],
    [undefined, 0],
  ])("%s -> %s", (iso, seconds) => {
    expect(parseIsoDuration(iso)).toBe(seconds);
  });
});

describe("resolveChannel", () => {
  const channelBody = {
    items: [
      { id: UC, snippet: { title: "My Channel", description: "About my channel" }, contentDetails: { relatedPlaylists: { uploads: "UUabcdefghijklmnopqrstuv" } } },
    ],
  };

  it("uses forHandle for handles and id for channel IDs", async () => {
    const f = vi.fn<typeof fetch>(async () => json(channelBody));
    const a = await resolveChannel("https://youtube.com/@MrBeast", { apiKey: KEY, fetch: f });
    expect(a).toEqual({
      channelId: UC,
      title: "My Channel",
      uploadsPlaylistId: "UUabcdefghijklmnopqrstuv",
      description: "About my channel",
    });
    // Still the same single `channels.list` call with `snippet`: the About text costs no extra part or quota.
    expect(f).toHaveBeenCalledTimes(1);
    expect(new URL(String(f.mock.calls[0][0])).searchParams.get("part")).toBe("snippet,contentDetails");
    expect(new URL(String(f.mock.calls[0][0])).searchParams.get("forHandle")).toBe("@MrBeast");

    await resolveChannel(UC, { apiKey: KEY, fetch: f });
    const u = new URL(String(f.mock.calls[1][0]));
    expect(u.searchParams.get("id")).toBe(UC);
    expect(u.searchParams.get("forHandle")).toBeNull();
  });

  it("rejects bad input before calling the API", async () => {
    const f = vi.fn();
    await expect(resolveChannel("nope", { apiKey: KEY, fetch: f })).rejects.toMatchObject({ code: "invalid_input" });
    expect(f).not.toHaveBeenCalled();
  });

  it("maps empty results to not_found (404)", async () => {
    const f = vi.fn(async () => json({ items: [] }));
    await expect(resolveChannel("@ghost", { apiKey: KEY, fetch: f })).rejects.toMatchObject({ code: "not_found", status: 404 });
  });

  it("maps quota errors to 429", async () => {
    const f = vi.fn(async () => json({ error: { errors: [{ reason: "quotaExceeded" }] } }, 403));
    await expect(resolveChannel("@ghost", { apiKey: KEY, fetch: f })).rejects.toMatchObject({ code: "quota_exceeded", status: 429 });
  });

  it("maps upstream failures (5xx, bad key, network, bad JSON) to 502 without leaking the key", async () => {
    const cases: (typeof fetch)[] = [
      async () => json({}, 500),
      async () => json({ error: { errors: [{ reason: "keyInvalid" }] } }, 400),
      async () => {
        throw new TypeError(`fetch failed for https://x/?key=${KEY}`);
      },
      async () => new Response("<html>", { status: 200 }),
    ];
    for (const f of cases) {
      const err = await resolveChannel("@ghost", { apiKey: KEY, fetch: f }).catch((e) => e);
      expect(err).toBeInstanceOf(YouTubeError);
      expect(err.code).toBe("upstream");
      expect(err.status).toBe(502);
      expect(String(err.message)).not.toContain(KEY);
    }
  });
});

describe("missing API key", () => {
  it("throws not_configured (503) and makes no request", async () => {
    const saved = process.env.YOUTUBE_API_KEY;
    delete process.env.YOUTUBE_API_KEY;
    try {
      const f = vi.fn();
      await expect(resolveChannel("@MrBeast", { fetch: f })).rejects.toMatchObject({
        code: "not_configured",
        status: 503,
        message: "YouTube lookups are not configured yet",
      });
      expect(f).not.toHaveBeenCalled();
    } finally {
      if (saved !== undefined) process.env.YOUTUBE_API_KEY = saved;
    }
  });
});

describe("fetchUploads pagination and batching", () => {
  const ids = Array.from({ length: 120 }, (_, i) => `vid${String(i).padStart(3, "0")}`);

  function mockApi(opts: { missing?: string[] } = {}) {
    return vi.fn(async (input: string | URL | Request) => {
      const u = new URL(String(input));
      const p = u.searchParams;
      if (u.pathname.endsWith("/playlistItems")) {
        const start = p.get("pageToken") ? Number(p.get("pageToken")) : 0;
        const slice = ids.slice(start, start + 50);
        const next = start + 50 < ids.length ? String(start + 50) : undefined;
        return json({ items: slice.map((videoId) => ({ contentDetails: { videoId } })), nextPageToken: next });
      }
      const wanted = p.get("id")!.split(",").filter((id) => !opts.missing?.includes(id));
      return json({
        items: wanted.map((id, n) => ({
          id,
          snippet: {
            title: `Title ${id}`,
            description: `Desc ${id}`,
            publishedAt: "2026-01-01T00:00:00Z",
            thumbnails: { default: { url: `d-${id}` }, high: { url: `h-${id}` } },
          },
          contentDetails: { duration: n % 2 === 0 ? "PT2M59S" : "PT10M" },
          statistics: { viewCount: "1234" },
        })),
      });
    });
  }

  it("pages playlistItems 50 at a time and batches videos.list in 50s", async () => {
    const f = mockApi();
    const uploads = await fetchPlaylistUploads("UUplaylist", 200, { apiKey: KEY, fetch: f });
    const paths = f.mock.calls.map((c) => new URL(String(c[0])).pathname.split("/").pop());
    expect(paths.filter((p) => p === "playlistItems")).toHaveLength(3); // 50 + 50 + 20
    expect(paths.filter((p) => p === "videos")).toHaveLength(3);
    for (const c of f.mock.calls) {
      const u = new URL(String(c[0]));
      if (u.pathname.endsWith("/videos")) {
        expect(u.searchParams.get("id")!.split(",").length).toBeLessThanOrEqual(50);
        expect(u.searchParams.get("part")).toBe("snippet,contentDetails,statistics");
      }
    }
    expect(uploads).toHaveLength(120);
    expect(uploads.map((u) => u.videoId)).toEqual(ids);
    expect(uploads[0]).toEqual({
      videoId: "vid000",
      title: "Title vid000",
      description: "Desc vid000",
      publishedAt: "2026-01-01T00:00:00Z",
      durationSec: 179,
      viewCount: 1234,
      thumbnailUrl: "h-vid000",
      isShort: true,
    });
  });

  it("flags Shorts at <= 180 seconds only", async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      const u = new URL(String(input));
      if (u.pathname.endsWith("/playlistItems")) {
        return json({ items: ["a", "b", "c"].map((videoId) => ({ contentDetails: { videoId } })) });
      }
      const dur: Record<string, string> = { a: "PT3M", b: "PT3M1S", c: "PT15S" };
      return json({ items: ["a", "b", "c"].map((id) => ({ id, snippet: {}, contentDetails: { duration: dur[id] }, statistics: {} })) });
    });
    const u = await fetchPlaylistUploads("UUx", 200, { apiKey: KEY, fetch: f });
    expect(u.map((x) => x.isShort)).toEqual([true, false, true]);
    expect(u[0].viewCount).toBe(0);
  });

  it("stops at max and never requests more than needed", async () => {
    const f = mockApi();
    const uploads = await fetchPlaylistUploads("UUplaylist", 60, { apiKey: KEY, fetch: f });
    expect(uploads).toHaveLength(60);
    const playlistCalls = f.mock.calls.filter((c) => String(c[0]).includes("/playlistItems"));
    expect(playlistCalls).toHaveLength(2);
  });

  it("drops private or deleted videos that videos.list omits", async () => {
    const f = mockApi({ missing: ["vid001"] });
    const uploads = await fetchPlaylistUploads("UUplaylist", 10, { apiKey: KEY, fetch: f });
    expect(uploads.map((u) => u.videoId)).not.toContain("vid001");
    expect(uploads).toHaveLength(9);
  });

  it("fetchUploads derives the uploads playlist from the channel ID", async () => {
    const f = mockApi();
    await fetchUploads(UC, 5, { apiKey: KEY, fetch: f });
    const first = new URL(String(f.mock.calls[0][0]));
    expect(first.searchParams.get("playlistId")).toBe("UUabcdefghijklmnopqrstuv");
    await expect(fetchUploads("nope", 5, { apiKey: KEY, fetch: f })).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("MAX_UPLOADS cap", () => {
  it("is 200 and clamps larger requests", async () => {
    const { MAX_UPLOADS, fetchPlaylistUploads } = await import("./youtube");
    expect(MAX_UPLOADS).toBe(200);
    const pages: string[] = [];
    const f = vi.fn(async (input: string | URL | Request) => {
      const u = new URL(String(input));
      if (u.pathname.endsWith("/playlistItems")) {
        pages.push(u.search);
        const items = Array.from({ length: 50 }, (_, i) => ({ contentDetails: { videoId: `p${pages.length}_${i}` } }));
        return new Response(JSON.stringify({ items, nextPageToken: "more" }), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    });
    await fetchPlaylistUploads("UUabcdefghijklmnopqrstuv", 5000, { apiKey: "k", fetch: f as unknown as typeof fetch });
    expect(pages).toHaveLength(4); // 4 pages x 50 = 200
  });
});

describe("fetchChannelUploads: newest 200 plus all-time most viewed", () => {
  const { MAX_UPLOADS, LIST_CAP, PARALLEL_CALLS, fetchChannelUploads } = youtubeModule;
  const { lookupUnitsFor } = quotaModule;

  /** A channel of `n` uploads, newest first (`v0000` is the newest). `views(i)` is the view count of upload i. */
  function channelApi(n: number, views: (i: number) => number = () => 100) {
    const id = (i: number) => `v${String(i).padStart(5, "0")}`;
    const counts = { playlist: 0, statistics: 0, details: 0 };
    let inFlight = 0;
    let maxInFlight = 0;
    const f = vi.fn(async (input: string | URL | Request) => {
      const u = new URL(String(input));
      const p = u.searchParams;
      if (u.pathname.endsWith("/playlistItems")) {
        counts.playlist++;
        const start = p.get("pageToken") ? Number(p.get("pageToken")) : 0;
        const next = start + 50 < n ? String(start + 50) : undefined;
        const items = Array.from({ length: Math.min(50, n - start) }, (_, k) => ({ contentDetails: { videoId: id(start + k) } }));
        return json({ items, nextPageToken: next, pageInfo: { totalResults: n } });
      }
      const statsOnly = p.get("part") === "statistics";
      if (statsOnly) counts.statistics++;
      else counts.details++;
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 2));
      inFlight--;
      const wanted = p.get("id")!.split(",");
      return json({
        items: wanted.map((v) => {
          const i = Number(v.slice(1));
          return statsOnly
            ? { id: v, statistics: { viewCount: String(views(i)) } }
            : {
                id: v,
                snippet: { title: `T ${v}`, description: "", publishedAt: "2026-01-01T00:00:00Z", thumbnails: {} },
                contentDetails: { duration: "PT10M" },
                statistics: { viewCount: String(views(i)) },
              };
        }),
      });
    });
    return { f, counts, id, maxInFlight: () => maxInFlight };
  }

  const opts = (f: typeof fetch) => ({ apiKey: KEY, fetch: f });

  it("leaves channels with up to 200 uploads unchanged: the same calls as fetchPlaylistUploads, nothing older", async () => {
    const api = channelApi(150, (i) => (i === 140 ? 9_000_000 : 100));
    const r = await fetchChannelUploads("UUx", { topViewed: 5 }, opts(api.f));
    expect(r.uploads).toHaveLength(150);
    expect(r.uploads.some((u) => u.older)).toBe(false);
    expect(r.coverage).toEqual({ total: 150, listed: 150, newest: 150, extra: 0 });
    expect(api.counts).toEqual({ playlist: 3, statistics: 0, details: 3 });
    expect(api.f).toHaveBeenCalledTimes(6);
    expect(lookupUnitsFor(r.uploads.length, r.coverage)).toBe(1 + api.f.mock.calls.length);
  });

  it("adds the all-time top viewed videos to the newest 200 (top video at position 900 of 1,234)", async () => {
    const api = channelApi(1234, (i) => (i === 900 ? 5_000_000 : i === 610 ? 400_000 : i === 20 ? 300_000 : 100 + (i % 7)));
    const r = await fetchChannelUploads("UUx", { topViewed: 5 }, opts(api.f));
    const ids = r.uploads.map((u) => u.videoId);
    expect(ids.slice(0, MAX_UPLOADS)).toEqual(Array.from({ length: MAX_UPLOADS }, (_, i) => api.id(i)));
    expect(ids).toContain(api.id(900));
    expect(ids).toContain(api.id(610));
    const older = r.uploads.filter((u) => u.older);
    expect(older.map((u) => u.videoId)).toContain(api.id(900));
    expect(older.every((u) => Number(u.videoId.slice(1)) >= MAX_UPLOADS)).toBe(true);
    // v20 is among the all-time top 5 but already in the newest 200, so it is not added twice.
    expect(new Set(ids).size).toBe(ids.length);
    expect(r.uploads.length).toBe(MAX_UPLOADS + older.length);
    expect(older.length).toBeLessThanOrEqual(5);
    // The 1,000-ID listing is capped: only 20 playlist pages are read.
    expect(r.coverage.total).toBe(1234);
    expect(r.coverage.listed).toBe(LIST_CAP);
    expect(r.coverage.extra).toBe(older.length);
    expect(api.counts.playlist).toBe(20);
  });

  it("cuts the ID listing off at 1,000 and never ranks videos beyond it", async () => {
    const api = channelApi(2500, (i) => (i === 1800 ? 99_000_000 : i >= 700 && i < 705 ? 1_000_000 : 100 + (i % 11)));
    const r = await fetchChannelUploads("UUx", { topViewed: 5 }, opts(api.f));
    expect(r.coverage).toMatchObject({ total: 2500, listed: LIST_CAP, newest: MAX_UPLOADS, extra: 5 });
    expect(r.uploads.map((u) => u.videoId)).not.toContain(api.id(1800));
    expect(Math.max(...r.uploads.map((u) => Number(u.videoId.slice(1))))).toBeLessThan(LIST_CAP);
  });

  it.each([
    [150, 7],
    [450, 1 + 9 + 5 + 4 + 1],
    [2500, 42],
  ])("spends the quota lookupUnitsFor says for %i uploads (%i units, at most 45)", async (n, units) => {
    // The five most viewed sit at the end of the listed IDs, so they are older videos that must be added.
    const lastListed = Math.min(n, LIST_CAP);
    const api = channelApi(n, (i) => (i >= lastListed - 5 && i < lastListed ? 1_000_000 : 100 + (i % 13)));
    const r = await fetchChannelUploads("UUx", { topViewed: 5 }, opts(api.f));
    // Every request here is one unit; resolveChannel's channels.list adds the first one.
    expect(1 + api.f.mock.calls.length).toBe(units);
    expect(lookupUnitsFor(r.uploads.length, r.coverage)).toBe(units);
    expect(units).toBeLessThanOrEqual(45);
  });

  it("runs the videos.list calls with limited parallelism", async () => {
    const api = channelApi(1000, (i) => 100 + (i % 5));
    await fetchChannelUploads("UUx", { topViewed: 5 }, opts(api.f));
    expect(api.maxInFlight()).toBeGreaterThan(1);
    expect(api.maxInFlight()).toBeLessThanOrEqual(PARALLEL_CALLS);
  });

  it("does not look for older videos when asked for fewer than the newest 200 or no top viewed", async () => {
    const small = channelApi(450);
    const a = await fetchChannelUploads("UUx", { max: 60, topViewed: 5 }, opts(small.f));
    expect(a.uploads).toHaveLength(60);
    expect(a.coverage.extra).toBe(0);
    expect(small.counts.statistics).toBe(0);
    const none = channelApi(450);
    const b = await fetchChannelUploads("UUx", { topViewed: 0 }, opts(none.f));
    expect(b.uploads).toHaveLength(200);
    expect(none.counts.statistics).toBe(0);
  });
});
