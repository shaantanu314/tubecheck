import { describe, expect, it, vi } from "vitest";
import { memoryQuotaStore } from "@/test/quota";
import { createQuotaLedger, QuotaExhaustedError } from "./quota";
import { UnauthorizedError } from "./session";
import { createYoutubeAccount, YtConnectError, type Connection, type GoogleTokens, type YoutubeAccount } from "./youtubeAccount";
import { handleConnectionRequest } from "./youtubeConnectHandler";
import { YT_SCOPES } from "./youtubeScopes";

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

describe("YouTube connection handler token exposure", () => {
  it("responses contain no token values during connect, refresh and disconnect, and nothing is logged", async () => {
    const NOW = Date.parse("2026-12-05T20:00:00Z");
    const FULL_SCOPE = `openid,${YT_SCOPES.join(",")}`;
    const ROW = "1".repeat(24);
    const UC = "UCabcdefghijklmnopqrstuv";
    const TOKEN_URL = "https://oauth2.googleapis.com/token";
    const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
    let row: GoogleTokens = {
      rowId: ROW,
      accessToken: "handler-access-SECRET",
      refreshToken: "handler-refresh-SECRET",
      accessTokenExpiresAt: new Date(NOW + 3_600_000),
      scope: FULL_SCOPE,
      updatedAt: new Date(NOW),
    };
    const tokens = {
      async get() {
        return { ...row };
      },
      async allWithYoutube() {
        return [{ ...row }];
      },
      async allWithYoutubeReadable() {
        return [{ ...row }];
      },
      async saveAccess(_u: string, _rowId: string, accessToken: string, expiresAt: Date) {
        row = { ...row, accessToken, accessTokenExpiresAt: expiresAt };
      },
      async clear() {
        row = { ...row, accessToken: null, refreshToken: null, accessTokenExpiresAt: null, scope: null };
      },
    };
    const connections = new Map<string, Connection>();
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === TOKEN_URL) return ok({ access_token: "handler-new-access-SECRET", expires_in: 3600 });
      if (url.includes("youtube/v3/channels")) return ok({ items: [{ id: UC, snippet: { title: "My Channel" } }] });
      if (url === REVOKE_URL) return ok({});
      throw new Error(`unexpected fetch ${url} ${JSON.stringify(init)}`);
    }) as unknown as typeof fetch;
    const account = createYoutubeAccount({
      tokens,
      connections: {
        async get(u) {
          return connections.get(u) ?? null;
        },
        async set(u, channels) {
          connections.set(u, { channels, connectedAt: new Date(NOW).toISOString() });
        },
        async delete(u) {
          connections.delete(u);
        },
      },
      captions: { async deleteForUser() {} },
      quota: createQuotaLedger({ store: memoryQuotaStore(), budget: 1000, now: () => NOW }),
      fetch: f,
      clientId: "cid",
      clientSecret: "csecret",
      now: () => NOW,
    });
    const d = { requireUser: vi.fn(async () => user), account: async () => account };
    const secrets = ["handler-access-SECRET", "handler-refresh-SECRET", "handler-new-access-SECRET"];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("live network must not be called");
    });
    let logged = "";
    try {
      // Connect.
      const post = await handleConnectionRequest(req("POST", { origin: "https://tubecheck.example" }), d);
      expect(post.status).toBe(200);
      const postText = await post.text();
      expect(JSON.parse(postText)).toEqual({
        connected: true,
        channels: [{ channelId: UC, title: "My Channel" }],
        connectedAt: new Date(NOW).toISOString(),
      });
      for (const s of secrets) expect(postText).not.toContain(s);

      // Refresh through the same handler when the access token is expired.
      row = { ...row, accessTokenExpiresAt: new Date(NOW - 1_000) };
      const refreshed = await handleConnectionRequest(req("POST", { origin: "https://tubecheck.example" }), d);
      expect(refreshed.status).toBe(200);
      const refreshedText = await refreshed.text();
      for (const s of secrets) expect(refreshedText).not.toContain(s);
      expect(refreshedText).not.toMatch(/[0-9a-f]{80,}/i);
      expect(row.accessToken).toBe("handler-new-access-SECRET");
      const channelsCalls = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.filter((c) =>
        String(c[0]).includes("youtube/v3/channels"),
      );
      expect((channelsCalls[1][1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer handler-new-access-SECRET" });

      const get = await handleConnectionRequest(req("GET"), d);
      const getText = await get.text();
      for (const s of secrets) expect(getText).not.toContain(s);

      const del = await handleConnectionRequest(req("DELETE"), d);
      expect(del.status).toBe(200);
      const delText = await del.text();
      for (const s of secrets) expect(delText).not.toContain(s);
      const revokeCalls = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.filter((c) => String(c[0]) === REVOKE_URL);
      expect(new URLSearchParams(String((revokeCalls[0][1] as RequestInit).body)).get("token")).toBe("handler-refresh-SECRET");

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(f).toHaveBeenCalled();
      logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    } finally {
      fetchSpy.mockRestore();
      for (const spy of spies) spy.mockRestore();
    }
    for (const s of secrets) expect(logged).not.toContain(s);
  });
});
