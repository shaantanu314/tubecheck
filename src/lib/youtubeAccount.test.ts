import { ObjectId } from "mongodb";
import { describe, expect, it, vi } from "vitest";
import { createQuotaLedger } from "./quota";
import { memoryQuotaStore } from "@/test/quota";
import {
  chooseGoogleRow,
  accountUserFilter,
  createYoutubeAccount,
  hasAllScopes,
  YtConnectError,
  type Connection,
  type ConnectionStore,
  type GoogleTokens,
  type OwnedChannel,
  type TokenStore,
} from "./youtubeAccount";
import { YT_SCOPES } from "./youtubeScopes";

const NOW = Date.parse("2026-12-05T20:00:00Z");
const ALL = `openid,email,profile,${YT_SCOPES.join(",")}`;
const UC = "UCabcdefghijklmnopqrstuv";

type Row = GoogleTokens;
const holdsYt = (scope: string | null) => (scope ?? "").includes("youtube") || (scope ?? "").includes("yt-analytics");

function stores(initial: Record<string, Row | Row[]> = {}) {
  const tokens = new Map<string, Row[]>(Object.entries(initial).map(([u, r]) => [u, Array.isArray(r) ? r : [r]]));
  const conns = new Map<string, Connection>();
  const captions = new Set<string>();
  const tokenStore: TokenStore = {
    async get(u) {
      return chooseGoogleRow(tokens.get(u) ?? []);
    },
    async allWithYoutube(u) {
      return (tokens.get(u) ?? []).filter((r) => holdsYt(r.scope));
    },
    async saveAccess(u, rowId, accessToken, expiresAt) {
      const rows = tokens.get(u) ?? [];
      const i = rows.findIndex((r) => r.rowId === rowId);
      if (i >= 0) rows[i] = { ...rows[i], accessToken, accessTokenExpiresAt: expiresAt, updatedAt: new Date(NOW) };
    },
    async clear(u) {
      const rows = tokens.get(u) ?? [];
      tokens.set(u, rows.map((r) => (holdsYt(r.scope) ? { ...r, accessToken: null, refreshToken: null, accessTokenExpiresAt: null, scope: null } : r)));
    },
  };
  const connectionStore: ConnectionStore = {
    async get(u) {
      return conns.get(u) ?? null;
    },
    async set(u, channels: OwnedChannel[]) {
      conns.set(u, { channels, connectedAt: new Date(NOW).toISOString() });
    },
    async delete(u) {
      conns.delete(u);
    },
  };
  return { tokens, conns, captions, tokenStore, connectionStore };
}

const good = (over: Partial<GoogleTokens> = {}): GoogleTokens => ({
  rowId: "a".repeat(24),
  accessToken: "access-1",
  refreshToken: "refresh-1",
  accessTokenExpiresAt: new Date(NOW + 30 * 60_000),
  scope: ALL,
  ...over,
});

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

function setup(initial: Record<string, Row | Row[]>, fetchImpl: typeof fetch, budget = 1000) {
  const s = stores(initial);
  const store = memoryQuotaStore();
  const quota = createQuotaLedger({ store, budget, now: () => NOW });
  const account = createYoutubeAccount({
    tokens: s.tokenStore,
    connections: s.connectionStore,
    captions: { deleteForUser: async (u) => void s.captions.delete(u) },
    quota,
    fetch: fetchImpl,
    clientId: "cid",
    clientSecret: "csecret",
    now: () => NOW,
  });
  return { ...s, account, quota, quotaStore: store };
}

const channelsFetch = (items: unknown[] = [{ id: UC, snippet: { title: "My Channel" } }]) =>
  vi.fn(async () => ok({ items })) as unknown as typeof fetch;

describe("scopes", () => {
  it("needs both YouTube scopes, comma or space separated", () => {
    expect(hasAllScopes(ALL)).toBe(true);
    expect(hasAllScopes(YT_SCOPES.join(" "))).toBe(true);
    expect(hasAllScopes(`openid,${YT_SCOPES[0]}`)).toBe(false);
    expect(hasAllScopes("")).toBe(false);
    expect(hasAllScopes(null)).toBe(false);
  });
});

describe("complete (connect callback)", () => {
  it("stores the owned channels and returns them; spends 1 unit; tokens go in a Bearer header only", async () => {
    const f = channelsFetch([
      { id: UC, snippet: { title: "My Channel" } },
      { id: "UCsecondsecondsecond22", snippet: { title: "Second" } },
      { id: "bad id!", snippet: { title: "Dropped" } },
    ]);
    const t = setup({ u1: good() }, f);
    const c = await t.account.complete("u1");
    expect(c.channels).toEqual([
      { channelId: UC, title: "My Channel" },
      { channelId: "UCsecondsecondsecond22", title: "Second" },
    ]);
    expect(t.conns.get("u1")?.channels).toHaveLength(2);
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain("channels?part=snippet&mine=true");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer access-1");
    expect(await t.quota.usedToday()).toBe(1);
    expect(JSON.stringify(c)).not.toContain("access-1");
  });

  it("refuses when the scopes weren't granted, before calling YouTube", async () => {
    const f = channelsFetch();
    const t = setup({ u1: good({ scope: "openid,email,profile" }) }, f);
    await expect(t.account.complete("u1")).rejects.toMatchObject({ code: "scope_missing", status: 403 });
    await expect(t.account.complete("u1")).rejects.toThrow(/allow both YouTube permissions/);
    expect(f).not.toHaveBeenCalled();
    expect(await t.quota.usedToday()).toBe(0);
  });

  it("not connected: no Google account, or no tokens", async () => {
    const t = setup({ u2: good({ accessToken: null, refreshToken: null }) }, channelsFetch());
    await expect(t.account.complete("nobody")).rejects.toMatchObject({ code: "not_connected" });
    await expect(t.account.complete("u2")).rejects.toMatchObject({ code: "not_connected" });
  });

  it("maps a revoked token (401) and an account with no channel", async () => {
    const revoked = setup({ u1: good() }, vi.fn(async () => new Response("{}", { status: 401 })) as unknown as typeof fetch);
    await expect(revoked.account.complete("u1")).rejects.toMatchObject({ code: "token_revoked", status: 401 });
    const none = setup({ u1: good() }, channelsFetch([]));
    await expect(none.account.complete("u1")).rejects.toMatchObject({ code: "no_channel" });
    expect(none.conns.has("u1")).toBe(false);
  });

  it("403 from YouTube means a missing permission; 5xx and network errors are upstream", async () => {
    const forbidden = setup({ u1: good() }, vi.fn(async () => new Response("{}", { status: 403 })) as unknown as typeof fetch);
    await expect(forbidden.account.complete("u1")).rejects.toMatchObject({ code: "scope_missing" });
    const down = setup({ u1: good() }, vi.fn(async () => new Response("{}", { status: 503 })) as unknown as typeof fetch);
    await expect(down.account.complete("u1")).rejects.toMatchObject({ code: "upstream" });
    const offline = setup({ u1: good() }, vi.fn(async () => Promise.reject(new Error("net"))) as unknown as typeof fetch);
    await expect(offline.account.complete("u1")).rejects.toMatchObject({ code: "upstream" });
  });

  it("quota exhausted: says when to try again (IST) and never calls YouTube", async () => {
    const f = channelsFetch();
    const t = setup({ u1: good() }, f, 5);
    await t.quota.record(5);
    const err = await t.account.complete("u1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(YtConnectError);
    expect(err).toMatchObject({ code: "quota_exhausted", status: 429 });
    expect((err as Error).message).toMatch(/Try again after 6 Dec, 1:30 pm IST/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("access tokens", () => {
  it("uses a fresh token as is", async () => {
    const f = vi.fn() as unknown as typeof fetch;
    const t = setup({ u1: good() }, f);
    expect(await t.account.accessToken("u1")).toBe("access-1");
    expect(f).not.toHaveBeenCalled();
  });

  it("refreshes an expired (or nearly expired) token and saves the new one", async () => {
    const f = vi.fn(async () => ok({ access_token: "access-2", expires_in: 3599 })) as unknown as typeof fetch;
    const t = setup({ u1: good({ accessTokenExpiresAt: new Date(NOW + 10_000) }) }, f);
    expect(await t.account.accessToken("u1")).toBe("access-2");
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://oauth2.googleapis.com/token");
    const body = new URLSearchParams(String(init.body));
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("refresh-1");
    expect(body.get("client_id")).toBe("cid");
    expect(t.tokens.get("u1")?.[0].accessToken).toBe("access-2");
    expect(t.tokens.get("u1")?.[0].accessTokenExpiresAt?.getTime()).toBe(NOW + 3599_000);
  });

  it("a rejected refresh (invalid_grant) or no refresh token means the access was revoked", async () => {
    const rejected = setup(
      { u1: good({ accessTokenExpiresAt: new Date(NOW - 1) }) },
      vi.fn(async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })) as unknown as typeof fetch,
    );
    await expect(rejected.account.accessToken("u1")).rejects.toMatchObject({ code: "token_revoked" });
    const none = setup({ u1: good({ accessTokenExpiresAt: new Date(NOW - 1), refreshToken: null }) }, vi.fn() as unknown as typeof fetch);
    await expect(none.account.accessToken("u1")).rejects.toMatchObject({ code: "token_revoked" });
  });
});

describe("ownership", () => {
  it("only channels of the user's own connection pass; other users' channels are not owned", async () => {
    const t = setup({ u1: good(), u2: good() }, channelsFetch());
    await expect(t.account.assertOwns("u1", UC)).rejects.toMatchObject({ code: "not_connected" });
    await t.account.complete("u1");
    await expect(t.account.assertOwns("u1", UC)).resolves.toBeUndefined();
    await expect(t.account.assertOwns("u1", "UCsomeoneelsesomeoneel")).rejects.toMatchObject({ code: "not_owner", status: 403 });
    // u2 never connected: u1's channel doesn't make them an owner.
    await expect(t.account.assertOwns("u2", UC)).rejects.toMatchObject({ code: "not_connected" });
    expect(await t.account.status("u2")).toBeNull();
    expect((await t.account.status("u1"))?.channels[0].channelId).toBe(UC);
  });
});

describe("disconnect", () => {
  it("revokes the token and deletes tokens, channels and cached captions, for this user only", async () => {
    const f = vi.fn(async (url: string) => (String(url).includes("revoke") ? ok({}) : ok({ items: [{ id: UC, snippet: { title: "A" } }] }))) as unknown as typeof fetch;
    const t = setup({ u1: good(), u2: good({ accessToken: "other", refreshToken: "other-r" }) }, f);
    await t.account.complete("u1");
    await t.account.complete("u2");
    t.captions.add("u1");
    t.captions.add("u2");

    await t.account.disconnect("u1");

    const revoke = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.find((c) => String(c[0]).includes("revoke"))!;
    expect(new URLSearchParams(String((revoke[1] as RequestInit).body)).get("token")).toBe("refresh-1");
    expect(t.conns.has("u1")).toBe(false);
    expect(t.captions.has("u1")).toBe(false);
    expect(t.tokens.get("u1")?.[0]).toMatchObject({ accessToken: null, refreshToken: null, accessTokenExpiresAt: null, scope: null });
    await expect(t.account.assertOwns("u1", UC)).rejects.toMatchObject({ code: "not_connected" });
    await expect(t.account.accessToken("u1")).rejects.toMatchObject({ code: "not_connected" });

    // The other user is untouched.
    expect(t.conns.has("u2")).toBe(true);
    expect(t.captions.has("u2")).toBe(true);
    expect(t.tokens.get("u2")?.[0].refreshToken).toBe("other-r");
  });

  it("still deletes everything when Google can't be reached, and is safe to repeat", async () => {
    const t = setup({ u1: good() }, vi.fn(async () => Promise.reject(new Error("net"))) as unknown as typeof fetch);
    t.conns.set("u1", { channels: [{ channelId: UC, title: "A" }], connectedAt: "x" });
    await t.account.disconnect("u1");
    await t.account.disconnect("u1");
    expect(t.conns.has("u1")).toBe(false);
    expect(t.tokens.get("u1")?.[0].accessToken).toBeNull();
    await expect(setup({}, channelsFetch()).account.disconnect("never")).resolves.toBeUndefined();
  });
});

describe("several Google rows for one user", () => {
  const signIn = (over: Partial<GoogleTokens> = {}) =>
    good({ rowId: "1".repeat(24), accessToken: "signin-access", refreshToken: null, scope: "openid,email,profile", ...over });
  const owner = (over: Partial<GoogleTokens> = {}) =>
    good({ rowId: "2".repeat(24), accessToken: "owner-access", refreshToken: "owner-refresh", scope: ALL, updatedAt: new Date(NOW - 1000), ...over });

  it("chooseGoogleRow prefers both YouTube scopes, then any YouTube scope, then the newest", () => {
    const partial = good({ rowId: "3".repeat(24), scope: `openid,${YT_SCOPES[0]}`, updatedAt: new Date(NOW) });
    expect(chooseGoogleRow([signIn({ updatedAt: new Date(NOW) }), owner()])?.rowId).toBe("2".repeat(24));
    expect(chooseGoogleRow([signIn({ updatedAt: new Date(NOW) }), partial])?.rowId).toBe("3".repeat(24));
    expect(chooseGoogleRow([signIn({ updatedAt: new Date(NOW - 5) }), signIn({ rowId: "4".repeat(24), updatedAt: new Date(NOW) })])?.rowId).toBe("4".repeat(24));
    expect(chooseGoogleRow([owner({ updatedAt: new Date(NOW - 10) }), owner({ rowId: "5".repeat(24), updatedAt: new Date(NOW) })])?.rowId).toBe("5".repeat(24));
    expect(chooseGoogleRow([])).toBeNull();
  });

  it("complete uses the YouTube-scoped row even when the sign-in row is listed first and newer", async () => {
    const f = channelsFetch();
    const t = setup({ u1: [signIn({ updatedAt: new Date(NOW) }), owner()] }, f);
    await t.account.complete("u1");
    const [, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer owner-access");
  });

  it("a refresh writes to the row it read, not the sign-in row", async () => {
    const f = vi.fn(async () => ok({ access_token: "new-access", expires_in: 3600 })) as unknown as typeof fetch;
    const t = setup({ u1: [signIn({ updatedAt: new Date(NOW) }), owner({ accessTokenExpiresAt: new Date(NOW - 1) })] }, f);
    expect(await t.account.accessToken("u1")).toBe("new-access");
    const rows = t.tokens.get("u1")!;
    expect(rows.find((r) => r.rowId === "2".repeat(24))?.accessToken).toBe("new-access");
    expect(rows.find((r) => r.rowId === "1".repeat(24))?.accessToken).toBe("signin-access");
  });

  it("only the sign-in row (no YouTube scopes) means scope_missing", async () => {
    const t = setup({ u1: [signIn()] }, channelsFetch());
    await expect(t.account.complete("u1")).rejects.toMatchObject({ code: "scope_missing" });
  });

  it("disconnect revokes and clears every row holding YouTube scopes and leaves the sign-in row alone", async () => {
    const f = vi.fn(async () => ok({})) as unknown as typeof fetch;
    const second = owner({ rowId: "6".repeat(24), refreshToken: "second-refresh", scope: YT_SCOPES[0] });
    const t = setup({ u1: [signIn(), owner(), second] }, f);
    await t.account.disconnect("u1");
    const revoked = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => new URLSearchParams(String((c[1] as RequestInit).body)).get("token"));
    expect(revoked.sort()).toEqual(["owner-refresh", "second-refresh"]);
    const rows = t.tokens.get("u1")!;
    expect(rows.find((r) => r.rowId === "1".repeat(24))).toMatchObject({ accessToken: "signin-access", scope: "openid,email,profile" });
    for (const id of ["2", "6"]) expect(rows.find((r) => r.rowId === id.repeat(24))).toMatchObject({ accessToken: null, refreshToken: null, scope: null });
  });
});

describe("accountUserFilter", () => {
  it("matches the ObjectId Better Auth's Mongo adapter writes as well as the string id", () => {
    const f = accountUserFilter("0123456789abcdef01234567") as { userId: { $in: unknown[] } };
    expect(f.userId.$in).toHaveLength(2);
    expect(f.userId.$in[0]).toBeInstanceOf(ObjectId);
    expect(String(f.userId.$in[0])).toBe("0123456789abcdef01234567");
    expect(f.userId.$in[1]).toBe("0123456789abcdef01234567");
    expect(accountUserFilter("not-an-object-id")).toEqual({ userId: "not-an-object-id" });
  });
});
