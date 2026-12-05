import { describe, expect, it, vi } from "vitest";
import { QuotaExhaustedError } from "./quota";
import { UnauthorizedError } from "./session";
import { YtConnectError, type YoutubeAccount } from "./youtubeAccount";
import { handleConnectionRequest } from "./youtubeConnectHandler";

const conn = { channels: [{ channelId: "UCabcdefghijklmnopqrstuv", title: "Chan" }], connectedAt: "2026-12-05T00:00:00.000Z" };
const user = { id: "u1", email: "a@b.co", name: "A", image: null };

function deps(over: Partial<YoutubeAccount> = {}) {
  const account: YoutubeAccount = {
    status: vi.fn(async () => conn),
    complete: vi.fn(async () => conn),
    accessToken: vi.fn(async () => "SECRET-TOKEN"),
    assertOwns: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
    ...over,
  };
  return { account, d: { requireUser: vi.fn(async () => user), account: async () => account } };
}

const req = (method: string, headers: Record<string, string> = {}) =>
  new Request("https://tubecheck.example/api/youtube/connection", { method, headers });

describe("/api/youtube/connection", () => {
  it("GET returns the connection for the signed-in user, with no tokens", async () => {
    const { account, d } = deps();
    const res = await handleConnectionRequest(req("GET"), d);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ connected: true, channels: conn.channels, connectedAt: conn.connectedAt });
    expect(text).not.toContain("SECRET-TOKEN");
    expect(account.status).toHaveBeenCalledWith("u1");
  });

  it("GET when not connected", async () => {
    const { d } = deps({ status: async () => null });
    expect(await (await handleConnectionRequest(req("GET"), d)).json()).toEqual({ connected: false, channels: [], connectedAt: null });
  });

  it("POST completes the connection for this user", async () => {
    const { account, d } = deps();
    const res = await handleConnectionRequest(req("POST", { origin: "https://tubecheck.example" }), d);
    expect(res.status).toBe(200);
    expect(account.complete).toHaveBeenCalledWith("u1");
  });

  it("DELETE disconnects this user and reports not connected", async () => {
    const { account, d } = deps();
    const res = await handleConnectionRequest(req("DELETE"), d);
    expect(account.disconnect).toHaveBeenCalledWith("u1");
    expect(await res.json()).toEqual({ connected: false, channels: [], connectedAt: null });
  });

  it("answers 401 when signed out, without touching the account", async () => {
    const { account, d } = deps();
    d.requireUser.mockRejectedValueOnce(new UnauthorizedError());
    const res = await handleConnectionRequest(req("POST"), d);
    expect(res.status).toBe(401);
    expect(account.complete).not.toHaveBeenCalled();
  });

  it("refuses a state-changing request from another site", async () => {
    const { account, d } = deps();
    for (const method of ["POST", "DELETE"]) {
      const res = await handleConnectionRequest(req(method, { origin: "https://evil.example" }), d);
      expect(res.status).toBe(403);
    }
    expect(account.complete).not.toHaveBeenCalled();
    expect(account.disconnect).not.toHaveBeenCalled();
  });

  it("maps connection errors to their status and a clear message", async () => {
    for (const [code, status] of [["scope_missing", 403], ["token_revoked", 401], ["not_owner", 403], ["not_connected", 409]] as const) {
      const { d } = deps({ complete: async () => Promise.reject(new YtConnectError(code)) });
      const res = await handleConnectionRequest(req("POST"), d);
      expect(res.status).toBe(status);
      const body = await res.json();
      expect(body.code).toBe(code);
      expect(body.error.length).toBeGreaterThan(10);
    }
  });

  it("quota exhausted: 429 with the retry time", async () => {
    const retryAt = new Date("2026-12-06T08:00:00Z");
    const { d } = deps({ complete: async () => Promise.reject(new QuotaExhaustedError(retryAt)) });
    const res = await handleConnectionRequest(req("POST"), d);
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.code).toBe("quota_exhausted");
    expect(body.retryAt).toBe(retryAt.toISOString());
    expect(body.error).toMatch(/IST/);
  });

  it("unexpected failures give a generic 500 with no details", async () => {
    const { d } = deps({ status: async () => Promise.reject(new Error("database host exploded")) });
    const res = await handleConnectionRequest(req("GET"), d);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("exploded");
  });
});
