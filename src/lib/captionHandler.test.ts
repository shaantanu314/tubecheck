import { describe, expect, it, vi } from "vitest";
import { memoryStore } from "@/test/slots";
import { handleCaptionFetch } from "./captionHandler";
import { createDeepAuditSlots } from "./deepAuditSlots";
import type { CaptionFetcher, FetchResult } from "./captionFetch";
import { UserBudgetError } from "./captionLimits";
import { RateLimitError } from "./rateLimit";
import { QuotaExhaustedError } from "./quota";
import { UnauthorizedError } from "./session";
import { YtConnectError } from "./youtubeAccount";

const user = { id: "u1", email: "a@b.co", name: "A", image: null };
const UC = "UCabcdefghijklmnopqrstuv";
const result: FetchResult = { videos: [{ videoId: "aaaaaaaaaa1", status: "no_captions", message: "x" }], unitsSpent: 51 };

function deps(fetchImpl: CaptionFetcher["fetch"] = vi.fn(async () => result)) {
  const fetcher: CaptionFetcher = { fetch: fetchImpl };
  return { fetchImpl, d: { requireUser: vi.fn(async () => user), fetcher: async () => fetcher } };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://tubecheck.example/api/captions/fetch", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("POST /api/captions/fetch", () => {
  it("fetches for the signed-in user's id (never one from the body)", async () => {
    const { fetchImpl, d } = deps();
    const res = await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"], userId: "someone-else" }), d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(result);
    expect(fetchImpl).toHaveBeenCalledWith("u1", { channelId: UC, videoIds: ["aaaaaaaaaa1"] });
  });

  it("passes cachedOnly through", async () => {
    const { fetchImpl, d } = deps();
    await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"], cachedOnly: true }), d);
    expect(fetchImpl).toHaveBeenCalledWith("u1", { channelId: UC, videoIds: ["aaaaaaaaaa1"], cachedOnly: true });
  });

  it("answers 401 when signed out", async () => {
    const { d } = deps();
    d.requireUser.mockRejectedValue(new UnauthorizedError());
    expect((await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] }), d)).status).toBe(401);
  });

  it("validates the body: ids, count, channel id, JSON, size", async () => {
    const { fetchImpl, d } = deps();
    const bad = [
      { channelId: UC, videoIds: [] },
      { channelId: UC, videoIds: Array.from({ length: 11 }, (_, i) => `aaaaaaaaa${String(i).padStart(2, "0")}`) },
      { channelId: UC, videoIds: ["short"] },
      { channelId: "bad id", videoIds: ["aaaaaaaaaa1"] },
      { channelId: UC, videoIds: ["aaaaaaaaaa1"], cachedOnly: "yes" },
      { videoIds: ["aaaaaaaaaa1"] },
      "not json",
    ];
    for (const b of bad) expect((await handleCaptionFetch(post(b), d)).status).toBe(400);
    expect((await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"], pad: "x".repeat(5000) }), d)).status).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("only accepts POST from the same origin", async () => {
    const { fetchImpl, d } = deps();
    const cross = post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] }, { origin: "https://evil.example" });
    expect((await handleCaptionFetch(cross, d)).status).toBe(403);
    const get = new Request("https://tubecheck.example/api/captions/fetch");
    expect((await handleCaptionFetch(get, d)).status).toBe(405);
    expect(fetchImpl).not.toHaveBeenCalled();
    const same = post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] }, { origin: "https://tubecheck.example" });
    expect((await handleCaptionFetch(same, d)).status).toBe(200);
  });

  it("maps YouTube account and quota errors to their status and code", async () => {
    const notOwner = deps(async () => {
      throw new YtConnectError("not_owner");
    });
    const res = await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] }), notOwner.d);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "not_owner" });

    const revoked = deps(async () => {
      throw new YtConnectError("token_revoked");
    });
    expect((await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] }), revoked.d)).status).toBe(401);

    const quota = deps(async () => {
      throw new QuotaExhaustedError(new Date("2026-12-06T08:00:00Z"));
    });
    const q = await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] }), quota.d);
    expect(q.status).toBe(429);
    expect(await q.json()).toMatchObject({ code: "quota_exhausted", retryAt: "2026-12-06T08:00:00.000Z" });
  });

  it("hides unexpected errors", async () => {
    const boom = deps(async () => {
      throw new Error("internal detail: db host unreachable");
    });
    const res = await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] }), boom.d);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("internal detail");
  });

  it("limits requests per user before reading the body or calling YouTube: 429 with Retry-After", async () => {
    const { fetchImpl, d } = deps();
    const limitRequests = vi.fn(async () => {
      throw new RateLimitError("You've reached the limit of 30 transcript requests per hour. Try again in 12 minutes.", 720);
    });
    const req = post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] });
    const text = vi.spyOn(req, "text");
    const res = await handleCaptionFetch(req, { ...d, limitRequests });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("720");
    expect((await res.json()).error).toMatch(/limit of 30 transcript requests per hour/);
    expect(limitRequests).toHaveBeenCalledWith("u1");
    expect(text).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("counts a request only for a signed-in user, and one user's limit doesn't affect another's", async () => {
    const { fetchImpl, d } = deps();
    const limitRequests = vi.fn(async (id: string) => {
      if (id === "u1") throw new RateLimitError("Slow down.", 60);
    });
    expect((await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] }), { ...d, limitRequests })).status).toBe(429);
    d.requireUser.mockResolvedValue({ ...user, id: "u2" });
    expect((await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] }), { ...d, limitRequests })).status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledWith("u2", { channelId: UC, videoIds: ["aaaaaaaaaa1"] });

    const signedOut = deps();
    signedOut.d.requireUser.mockRejectedValue(new UnauthorizedError());
    const lr = vi.fn(async () => undefined);
    expect((await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] }), { ...signedOut.d, limitRequests: lr })).status).toBe(401);
    expect(lr).not.toHaveBeenCalled();
  });

  it("fails closed when the limiter is down: 503, nothing fetched", async () => {
    const { fetchImpl, d } = deps();
    const limitRequests = vi.fn(async () => {
      throw new Error("mongo down: internal detail");
    });
    const res = await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] }), { ...d, limitRequests });
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("internal detail");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("answers 429 with a clear message when the user's daily share of the YouTube budget is used up", async () => {
    const { d } = deps(async () => {
      throw new UserBudgetError(new Date(Date.now() + 3_600_000), 3000);
    });
    const res = await handleCaptionFetch(post({ channelId: UC, videoIds: ["aaaaaaaaaa1"] }), d);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(3000);
    expect((await res.json()).error).toMatch(/your share of today's YouTube budget \(3,000 units a day\)/);
  });
});

describe("POST /api/captions/fetch: the free deep audit (5 videos per channel per 30 days)", () => {
  const vid = (n: number) => `aaaaaaaaa${String(n).padStart(2, "0")}`;
  const got = (id: string): FetchResult["videos"][number] => ({
    videoId: id,
    status: "fetched",
    kind: "auto",
    lang: "en",
    transcript: { text: "words", words: 1, spokenSeconds: 1 },
  });

  function withSlots(fetchImpl: CaptionFetcher["fetch"], store = memoryStore()) {
    const { d } = deps(fetchImpl);
    const slots = createDeepAuditSlots({ store });
    return { d: { ...d, deepAudit: async () => slots }, store, slots };
  }

  it("downloads only for videos with a place; the 6th video comes back locked and is never sent to YouTube", async () => {
    const fetchImpl = vi.fn(async (_u: string, i: { videoIds: readonly string[] }) => ({ videos: i.videoIds.map(got), unitsSpent: 251 * i.videoIds.length }));
    const { d } = withSlots(fetchImpl);
    const first = await (await handleCaptionFetch(post({ channelId: UC, videoIds: [0, 1, 2, 3].map(vid) }), d)).json();
    expect(first.videos.map((v: { status: string }) => v.status)).toEqual(["fetched", "fetched", "fetched", "fetched"]);

    const second = await (await handleCaptionFetch(post({ channelId: UC, videoIds: [3, 4, 5, 6].map(vid) }), d)).json();
    expect(fetchImpl).toHaveBeenLastCalledWith("u1", { channelId: UC, videoIds: [vid(3), vid(4)] });
    expect(second.videos.map((v: { videoId: string; status: string }) => [v.videoId, v.status])).toEqual([
      [vid(3), "fetched"],
      [vid(4), "fetched"],
      [vid(5), "locked"],
      [vid(6), "locked"],
    ]);
    expect(second.videos[2].message).toMatch(/Deep audit — Pro \(coming soon\)/);
  });

  it("answers locked without calling the fetcher at all when no place is left", async () => {
    const fetchImpl = vi.fn(async (_u: string, i: { videoIds: readonly string[] }) => ({ videos: i.videoIds.map(got), unitsSpent: 0 }));
    const { d } = withSlots(fetchImpl);
    await handleCaptionFetch(post({ channelId: UC, videoIds: [0, 1, 2, 3, 4].map(vid) }), d);
    fetchImpl.mockClear();
    const res = await handleCaptionFetch(post({ channelId: UC, videoIds: [vid(9)] }), d);
    expect(res.status).toBe(200);
    expect((await res.json()).videos).toEqual([expect.objectContaining({ videoId: vid(9), status: "locked" })]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("counts per signed-in user: another account has its own 5 places on the same channel", async () => {
    const fetchImpl = vi.fn(async (_u: string, i: { videoIds: readonly string[] }) => ({ videos: i.videoIds.map(got), unitsSpent: 0 }));
    const { d } = withSlots(fetchImpl);
    await handleCaptionFetch(post({ channelId: UC, videoIds: [0, 1, 2, 3, 4].map(vid) }), d);
    d.requireUser.mockResolvedValue({ ...user, id: "u2" });
    const res = await (await handleCaptionFetch(post({ channelId: UC, videoIds: [vid(7)] }), d)).json();
    expect(res.videos[0].status).toBe("fetched");
  });

  it("gives a place back when the transcript could not be fetched, or the request fails", async () => {
    const failing = vi.fn(async (_u: string, i: { videoIds: readonly string[] }) => ({
      videos: i.videoIds.map((id) => ({ videoId: id, status: "forbidden" as const, message: "no" })),
      unitsSpent: 200,
    }));
    const { d, store } = withSlots(failing);
    await handleCaptionFetch(post({ channelId: UC, videoIds: [0, 1, 2, 3, 4].map(vid) }), d);
    expect(store.rows.size).toBe(0);

    const boom = withSlots(async () => {
      throw new YtConnectError("not_owner");
    });
    expect((await handleCaptionFetch(post({ channelId: UC, videoIds: [vid(0)] }), boom.d)).status).toBe(403);
    expect(boom.store.rows.size).toBe(0);
  });

  it("says why when the account already uses places on 10 channels", async () => {
    const fetchImpl = vi.fn(async (_u: string, i: { videoIds: readonly string[] }) => ({ videos: i.videoIds.map(got), unitsSpent: 0 }));
    const { d } = withSlots(fetchImpl);
    for (let n = 0; n < 10; n++) await handleCaptionFetch(post({ channelId: `UC${String(n).padStart(22, "0")}`, videoIds: [vid(0)] }), d);
    fetchImpl.mockClear();
    const res = await (await handleCaptionFetch(post({ channelId: UC, videoIds: [vid(0)] }), d)).json();
    expect(res.videos[0]).toMatchObject({ status: "locked", message: expect.stringMatching(/up to 10 channels per account/) });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("cachedOnly requests never take a place", async () => {
    const fetchImpl = vi.fn(async () => ({ videos: [], unitsSpent: 0 }));
    const { d, store } = withSlots(fetchImpl);
    await handleCaptionFetch(post({ channelId: UC, videoIds: [0, 1, 2].map(vid), cachedOnly: true }), d);
    expect(store.rows.size).toBe(0);
    expect(fetchImpl).toHaveBeenCalled();
  });
});
