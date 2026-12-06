import { describe, expect, it, vi } from "vitest";
import { createWatchTime, MAX_PAGES, PAGE_SIZE, REFRESH_COOLDOWN_MS, toStudioMetrics, type WatchDoc, type WatchStore } from "./watchTime";
import { joinStudioToUploads, type StudioRow } from "./studioCsv";
import { YtConnectError, type YoutubeAccount } from "./youtubeAccount";

const NOW = Date.parse("2026-12-05T20:00:00Z");
const UC = "UCabcdefghijklmnopqrstuv";
const vid = (n: number) => `vid${String(n).padStart(8, "0")}`;

const report = (rows: [string, number, number][]) => ({
  columnHeaders: [{ name: "video" }, { name: "estimatedMinutesWatched" }, { name: "views" }],
  rows,
});

function memoryStore(initial?: WatchDoc) {
  const rows = new Map<string, WatchDoc>(initial ? [[`${initial.userId}|${initial.channelId}`, initial]] : []);
  const store: WatchStore = {
    async get(u, c) {
      return rows.get(`${u}|${c}`) ?? null;
    },
    async put(d) {
      rows.set(`${d.userId}|${d.channelId}`, d);
    },
  };
  return { rows, store };
}

function setup(pages: (url: URL) => Response | Promise<Response>, opts: { owns?: boolean; initial?: WatchDoc; now?: () => number } = {}) {
  const f = vi.fn(async (input: RequestInfo | URL) => pages(new URL(String(input))));
  const mem = memoryStore(opts.initial);
  const account = {
    assertOwns: vi.fn(async (_u: string, c: string) => {
      if (opts.owns === false || c !== UC) throw new YtConnectError("not_owner");
    }),
    accessToken: vi.fn(async () => "tok"),
  } as unknown as YoutubeAccount;
  const svc = createWatchTime({ account, store: mem.store, fetch: f as unknown as typeof fetch, now: opts.now ?? (() => NOW) });
  return { f, svc, account, ...mem };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("toStudioMetrics", () => {
  it("turns minutes into each video's share of the total, dropping zero-watch videos", () => {
    const { metrics, totalHours } = toStudioMetrics([
      { videoId: "a", minutes: 300, views: 10 },
      { videoId: "b", minutes: 100, views: 5 },
      { videoId: "c", minutes: 0, views: 1 },
    ]);
    expect(metrics).toEqual([
      { videoId: "a", watchShare: 75 },
      { videoId: "b", watchShare: 25 },
    ]);
    expect(totalHours).toBeCloseTo(400 / 60);
    expect(toStudioMetrics([])).toEqual({ metrics: [], totalHours: 0 });
  });

  it("matches what the Studio CSV import produces for the same numbers", () => {
    const rows = [
      { videoId: "a", minutes: 600, views: 10 },
      { videoId: "b", minutes: 1800, views: 5 },
    ];
    const csv: StudioRow[] = rows.map((r) => ({ videoId: r.videoId, title: "", watchHours: r.minutes / 60, views: r.views }));
    const fromCsv = joinStudioToUploads(csv, [{ videoId: "a", title: "A" }, { videoId: "b", title: "B" }]).metrics;
    const fromApi = toStudioMetrics(rows).metrics;
    for (const m of fromApi) expect(fromCsv.find((c) => c.videoId === m.videoId)?.watchShare).toBeCloseTo(m.watchShare, 6);
  });
});

describe("createWatchTime", () => {
  it("queries the last 365 days for the owned channel, sorted by watch time, with the owner's token in a header", async () => {
    const t = setup(() => json(report([["a", 900, 40], ["b", 300, 10]])));
    const r = await t.svc.get("u1", { channelId: UC });
    expect(r).toMatchObject({ videos: 2, windowDays: 365, cached: false, truncated: false, fetchedAt: new Date(NOW).toISOString() });
    expect(r.totalHours).toBe(20);
    expect(r.metrics).toEqual([{ videoId: "a", watchShare: 75 }, { videoId: "b", watchShare: 25 }]);
    const [url, init] = t.f.mock.calls[0] as unknown as [string, RequestInit];
    const q = new URL(url).searchParams;
    expect(new URL(url).origin + new URL(url).pathname).toBe("https://youtubeanalytics.googleapis.com/v2/reports");
    expect(q.get("ids")).toBe(`channel==${UC}`);
    expect(q.get("dimensions")).toBe("video");
    expect(q.get("metrics")).toBe("estimatedMinutesWatched,views");
    expect(q.get("sort")).toBe("-estimatedMinutesWatched");
    expect(q.get("maxResults")).toBe("200");
    expect(q.get("startIndex")).toBe("1");
    expect(q.get("endDate")).toBe("2026-12-04"); // yesterday: always a valid end date
    expect(q.get("startDate")).toBe("2025-12-04"); // 365 days before that
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(url).not.toContain("tok");
  });

  it("pages through results 200 at a time until a short page", async () => {
    const page = (start: number, n: number) => report(Array.from({ length: n }, (_, i) => [vid(start + i), 1000 - (start + i), 1] as [string, number, number]));
    const t = setup((u) => {
      const start = Number(u.searchParams.get("startIndex")) - 1;
      return json(start === 0 ? page(0, PAGE_SIZE) : start === PAGE_SIZE ? page(PAGE_SIZE, PAGE_SIZE) : page(2 * PAGE_SIZE, 7));
    });
    const r = await t.svc.get("u1", { channelId: UC });
    expect(r.videos).toBe(2 * PAGE_SIZE + 7);
    expect(t.f).toHaveBeenCalledTimes(3);
    expect(r.truncated).toBe(false);
  });

  it("stops at the page cap and says the list is truncated", async () => {
    const full = report(Array.from({ length: PAGE_SIZE }, (_, i) => [vid(i), 5, 1] as [string, number, number]));
    const t = setup(() => json(full));
    const r = await t.svc.get("u1", { channelId: UC });
    expect(t.f).toHaveBeenCalledTimes(MAX_PAGES);
    expect(r.truncated).toBe(true);
  });

  it("serves the cache for 24 hours without calling YouTube, then fetches again", async () => {
    let now = NOW;
    const t = setup(() => json(report([["a", 60, 1]])), { now: () => now });
    await t.svc.get("u1", { channelId: UC });
    now = NOW + 23 * 3_600_000;
    const hit = await t.svc.get("u1", { channelId: UC });
    expect(hit.cached).toBe(true);
    expect(t.f).toHaveBeenCalledTimes(1);
    now = NOW + 25 * 3_600_000;
    const again = await t.svc.get("u1", { channelId: UC });
    expect(again.cached).toBe(false);
    expect(t.f).toHaveBeenCalledTimes(2);
    expect(t.rows.size).toBe(1);
  });

  it("refresh bypasses the cache, but not more than once every 5 minutes", async () => {
    let now = NOW;
    const t = setup(() => json(report([["a", 60, 1]])), { now: () => now });
    await t.svc.get("u1", { channelId: UC });
    now = NOW + 60_000;
    expect((await t.svc.get("u1", { channelId: UC, refresh: true })).cached).toBe(true);
    expect(t.f).toHaveBeenCalledTimes(1);
    now = NOW + REFRESH_COOLDOWN_MS + 1;
    expect((await t.svc.get("u1", { channelId: UC, refresh: true })).cached).toBe(false);
    expect(t.f).toHaveBeenCalledTimes(2);
  });

  it("keeps each user's cache separate", async () => {
    const t = setup(() => json(report([["a", 60, 1]])));
    await t.svc.get("u1", { channelId: UC });
    await t.svc.get("u2", { channelId: UC });
    expect(t.f).toHaveBeenCalledTimes(2);
    expect([...t.rows.keys()].sort()).toEqual([`u1|${UC}`, `u2|${UC}`]);
  });

  it("only works for an owned channel, before any call", async () => {
    const t = setup(() => json(report([])), { owns: false });
    await expect(t.svc.get("u1", { channelId: UC })).rejects.toMatchObject({ code: "not_owner" });
    expect(t.f).not.toHaveBeenCalled();
    expect(t.account.accessToken).not.toHaveBeenCalled();
  });

  it("maps API errors: scope missing, not the owner, revoked token, upstream failure, bad payload", async () => {
    const run = (res: () => Response) => setup(res).svc.get("u1", { channelId: UC });
    await expect(run(() => json({ error: { errors: [{ reason: "insufficientPermissions" }] } }, 403))).rejects.toMatchObject({ code: "scope_missing" });
    await expect(run(() => json({ error: { errors: [{ reason: "forbidden" }] } }, 403))).rejects.toMatchObject({ code: "not_owner" });
    await expect(run(() => json({}, 401))).rejects.toMatchObject({ code: "token_revoked" });
    await expect(run(() => json({}, 500))).rejects.toMatchObject({ code: "upstream" });
    await expect(run(() => json({ unexpected: true }))).rejects.toMatchObject({ code: "upstream" });
    const down = setup(() => {
      throw new TypeError("offline");
    });
    await expect(down.svc.get("u1", { channelId: UC })).rejects.toMatchObject({ code: "upstream" });
    expect(down.rows.size).toBe(0);
  });

  it("handles a channel with no watch time yet", async () => {
    const t = setup(() => json({ columnHeaders: [{ name: "video" }, { name: "estimatedMinutesWatched" }, { name: "views" }] }));
    const r = await t.svc.get("u1", { channelId: UC });
    expect(r).toMatchObject({ videos: 0, metrics: [], totalHours: 0 });
  });
});
