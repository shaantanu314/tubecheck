import { describe, expect, it, vi } from "vitest";
import { UnauthorizedError } from "./session";
import { YtConnectError } from "./youtubeAccount";
import { handleWatchTime } from "./watchTimeHandler";
import type { WatchTime, WatchTimeResult } from "./watchTime";

const user = { id: "u1", email: "a@b.co", name: "A", image: null };
const UC = "UCabcdefghijklmnopqrstuv";
const result: WatchTimeResult = { metrics: [{ videoId: "a", watchShare: 100 }], videos: 1, totalHours: 2, windowDays: 365, fetchedAt: "2026-12-05T20:00:00.000Z", cached: false, truncated: false };

function deps(get: WatchTime["get"] = vi.fn(async () => result)) {
  return { get, d: { requireUser: vi.fn(async () => user), watchTime: async () => ({ get }) as WatchTime } };
}
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://tubecheck.example/api/youtube/watch-time", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

describe("POST /api/youtube/watch-time", () => {
  it("returns the watch time for the signed-in user's id, never one from the body", async () => {
    const { get, d } = deps();
    const res = await handleWatchTime(post({ channelId: UC, refresh: true, userId: "someone-else" }), d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(result);
    expect(get).toHaveBeenCalledWith("u1", { channelId: UC, refresh: true });
  });

  it("401 when signed out; 400 on a bad body; 403 cross-origin; 405 other methods", async () => {
    const out = deps();
    out.d.requireUser.mockRejectedValue(new UnauthorizedError());
    expect((await handleWatchTime(post({ channelId: UC }), out.d)).status).toBe(401);
    const { get, d } = deps();
    for (const b of [{}, { channelId: "bad id" }, { channelId: UC, refresh: "yes" }, "nope", { channelId: UC, pad: "x".repeat(2000) }]) {
      expect((await handleWatchTime(post(b), d)).status).toBe(400);
    }
    expect((await handleWatchTime(post({ channelId: UC }, { origin: "https://evil.example" }), d)).status).toBe(403);
    expect((await handleWatchTime(new Request("https://tubecheck.example/api/youtube/watch-time"), d)).status).toBe(405);
    expect(get).not.toHaveBeenCalled();
  });

  it("maps YouTube errors to their status and code, and hides unexpected ones", async () => {
    const notOwner = deps(async () => {
      throw new YtConnectError("not_owner");
    });
    const r = await handleWatchTime(post({ channelId: UC }), notOwner.d);
    expect(r.status).toBe(403);
    expect(await r.json()).toMatchObject({ code: "not_owner" });
    const scope = deps(async () => {
      throw new YtConnectError("scope_missing");
    });
    expect((await handleWatchTime(post({ channelId: UC }), scope.d)).status).toBe(403);
    const boom = deps(async () => {
      throw new Error("internal detail: db host unreachable");
    });
    const b = await handleWatchTime(post({ channelId: UC }), boom.d);
    expect(b.status).toBe(500);
    expect(await b.text()).not.toContain("internal detail");
  });
});
