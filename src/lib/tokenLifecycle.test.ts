// @vitest-environment node
import { ObjectId, type Db } from "mongodb";
import { describe, expect, it, vi } from "vitest";
import { memoryQuotaStore } from "@/test/quota";
import { createQuotaLedger } from "./quota";
import { decryptToken, encryptToken, isTokenCiphertext, type TokenCryptoEnv } from "./tokenCrypto";
import {
  accountUserFilter,
  createYoutubeAccount,
  mongoCaptionCache,
  mongoConnectionStore,
  mongoTokenStore,
  type TokenStore,
} from "./youtubeAccount";
import { YT_SCOPES } from "./youtubeScopes";

const SECRET = "lifecycle-test-secret-that-is-at-least-32-characters-long";
const env: TokenCryptoEnv = { BETTER_AUTH_SECRET: SECRET };
const NOW = Date.parse("2026-12-05T20:00:00Z");
const USER_A = new ObjectId("aaaaaaaaaaaaaaaaaaaaaaaa");
const USER_B = new ObjectId("bbbbbbbbbbbbbbbbbbbbbbbb");
const ROW_A = new ObjectId("111111111111111111111111");
const ROW_B = new ObjectId("222222222222222222222222");
const ROW_C = new ObjectId("333333333333333333333333");
const ROW_D = new ObjectId("444444444444444444444444");
const FULL_SCOPE = `openid,${YT_SCOPES.join(",")}`;
const UC = "UCabcdefghijklmnopqrstuv";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";

type Doc = Record<string, unknown>;
type Filter = Record<string, unknown>;
type Update = { $set?: Record<string, unknown> };
type Op = { collection: string; kind: "updateOne" | "updateMany" | "deleteMany"; filter: Filter; update?: Update };

function sameValue(value: unknown, expected: unknown): boolean {
  if (expected instanceof ObjectId) return value instanceof ObjectId && value.equals(expected);
  return value === expected;
}

function matches(doc: Doc, filter: Filter): boolean {
  return Object.entries(filter).every(([key, cond]) => {
    const value = doc[key];
    if (cond && typeof cond === "object" && Array.isArray((cond as { $in?: unknown[] }).$in)) {
      return (cond as { $in: unknown[] }).$in.some((v) => sameValue(value, v));
    }
    return sameValue(value, cond);
  });
}

/** In-memory stand-in for every collection the account services touch; no MongoDB or network is involved. */
function fakeDb(initial: Record<string, Doc[]> = {}) {
  const store = new Map<string, Doc[]>();
  for (const [name, docs] of Object.entries(initial)) store.set(name, docs.map((d) => ({ ...d })));
  const ops: Op[] = [];
  const counts: Record<string, number> = {};

  function collection(name: string) {
    if (!store.has(name)) store.set(name, []);
    const docs = () => store.get(name)!;
    return {
      find(filter: Filter) {
        counts[name] = (counts[name] ?? 0) + 1;
        return {
          async toArray() {
            return docs().filter((d) => matches(d, filter)).map((d) => ({ ...d }));
          },
        };
      },
      async findOne(filter: Filter) {
        counts[name] = (counts[name] ?? 0) + 1;
        const d = docs().find((x) => matches(x, filter));
        return d ? { ...d } : null;
      },
      async updateOne(filter: Filter, update: Update, opts?: { upsert?: boolean }) {
        ops.push({ collection: name, kind: "updateOne", filter, update });
        const set = update.$set ?? {};
        const doc = docs().find((d) => matches(d, filter));
        if (doc) Object.assign(doc, set);
        else if (opts?.upsert) {
          const base: Doc = {};
          for (const [k, v] of Object.entries(filter)) if (!k.startsWith("$")) base[k] = v;
          docs().push({ ...base, ...set });
        }
      },
      async updateMany(filter: Filter, update: Update) {
        ops.push({ collection: name, kind: "updateMany", filter, update });
        for (const doc of docs().filter((d) => matches(d, filter))) Object.assign(doc, update.$set ?? {});
      },
      async deleteMany(filter: Filter) {
        ops.push({ collection: name, kind: "deleteMany", filter });
        store.set(
          name,
          docs().filter((d) => !matches(d, filter)),
        );
      },
    };
  }

  const db = {
    collection(name: string) {
      if (!["account", "youtube_connections", "caption_cache", "analytics_cache"].includes(name)) {
        throw new Error(`unexpected collection ${name}`);
      }
      return collection(name);
    },
  } as unknown as Db;
  const row = (id: ObjectId, name = "account") => store.get(name)!.find((d) => (d._id as ObjectId).equals(id))!;
  return { db, ops, row, docs: (name: string) => store.get(name) ?? [], findCalls: (name: string) => counts[name] ?? 0 };
}

async function encryptedDoc(over: Doc = {}): Promise<Doc> {
  return {
    _id: ROW_A,
    userId: USER_A,
    providerId: "google",
    accessToken: await encryptToken("access-a", env),
    refreshToken: await encryptToken("refresh-a", env),
    idToken: await encryptToken("id-a", env),
    accessTokenExpiresAt: new Date(NOW + 3_600_000),
    refreshTokenExpiresAt: new Date(NOW + 86_400_000),
    scope: FULL_SCOPE,
    updatedAt: new Date(NOW),
    ...over,
  };
}

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const channelsBody = { items: [{ id: UC, snippet: { title: "My Channel" } }] };

function makeAccount(db: Db, fetchImpl: typeof fetch, tokens?: TokenStore) {
  return createYoutubeAccount({
    tokens: tokens ?? mongoTokenStore(db, env),
    connections: mongoConnectionStore(db),
    captions: mongoCaptionCache(db),
    quota: createQuotaLedger({ store: memoryQuotaStore(), budget: 1000, now: () => NOW }),
    fetch: fetchImpl,
    clientId: "cid",
    clientSecret: "csecret",
    now: () => NOW,
  });
}

const expectUserFilter = (filter: Filter, userId: ObjectId) => {
  expect(filter.userId).toEqual(accountUserFilter(userId.toHexString()).userId);
  expect(filter.providerId).toBe("google");
};

describe("encrypted token lifecycle", () => {
  it("complete on a legacy plaintext row sends the decrypted token as the Bearer header and persists the row's tokens as ciphertext", async () => {
    const legacy = {
      _id: ROW_A,
      userId: USER_A,
      providerId: "google",
      accessToken: "legacy-access",
      refreshToken: "legacy-refresh",
      idToken: "legacy-id",
      accessTokenExpiresAt: new Date(NOW + 3_600_000),
      scope: FULL_SCOPE,
      updatedAt: new Date(NOW),
    };
    const fake = fakeDb({ account: [legacy] });
    const f = vi.fn(async () => ok(channelsBody)) as unknown as typeof fetch;
    const account = makeAccount(fake.db, f);
    const uid = USER_A.toHexString();

    const conn = await account.complete(uid);
    expect(conn.channels).toEqual([{ channelId: UC, title: "My Channel" }]);

    const call = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(call[0]).toContain("youtube/v3/channels?part=snippet&mine=true");
    expect((call[1].headers as Record<string, string>).Authorization).toBe("Bearer legacy-access");

    const stored = fake.row(ROW_A);
    for (const [field, plain] of [
      ["accessToken", "legacy-access"],
      ["refreshToken", "legacy-refresh"],
      ["idToken", "legacy-id"],
    ] as const) {
      const value = stored[field] as string;
      expect(value).not.toBe(plain);
      expect(value).not.toContain(plain);
      expect(isTokenCiphertext(value)).toBe(true);
      expect(await decryptToken(value, env)).toEqual({ value: plain, legacy: false });
    }
    const updates = fake.ops.filter((o) => o.collection === "account" && o.kind === "updateOne");
    expect(updates).toHaveLength(1);
    expect((updates[0].filter._id as ObjectId).equals(ROW_A)).toBe(true);
    expectUserFilter(updates[0].filter, USER_A);
  });

  it("refreshing an expired access token writes ciphertext through saveAccess and returns the new plaintext token only to the server caller", async () => {
    const fake = fakeDb({
      account: [
        await encryptedDoc({
          accessToken: await encryptToken("old-access", env),
          refreshToken: await encryptToken("refresh-secret", env),
          accessTokenExpiresAt: new Date(NOW - 1_000),
        }),
      ],
    });
    const raw = mongoTokenStore(fake.db, env);
    const saveCalls: unknown[][] = [];
    const tokens: TokenStore = {
      ...raw,
      async saveAccess(...args) {
        saveCalls.push(args);
        return raw.saveAccess(...args);
      },
    };
    const f = vi.fn(async () => ok({ access_token: "new-access-token", expires_in: 3600 })) as unknown as typeof fetch;
    const account = makeAccount(fake.db, f, tokens);
    const uid = USER_A.toHexString();

    const returned = await account.accessToken(uid);
    expect(returned).toBe("new-access-token");

    const call = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(call[0]).toBe(TOKEN_URL);
    const body = new URLSearchParams(String(call[1].body));
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("refresh-secret");

    expect(saveCalls).toEqual([[uid, ROW_A.toHexString(), "new-access-token", new Date(NOW + 3_600_000)]]);
    const stored = fake.row(ROW_A);
    expect(stored.accessToken).not.toBe("new-access-token");
    expect(stored.accessToken).not.toContain("new-access-token");
    expect(isTokenCiphertext(stored.accessToken as string)).toBe(true);
    expect(await decryptToken(stored.accessToken as string, env)).toEqual({ value: "new-access-token", legacy: false });
    expect(stored.accessTokenExpiresAt).toEqual(new Date(NOW + 3_600_000));

    const update = fake.ops.find((o) => o.collection === "account" && o.kind === "updateOne")!;
    expect((update.filter._id as ObjectId).equals(ROW_A)).toBe(true);
    expectUserFilter(update.filter, USER_A);
    // The server-side plaintext comes back through the encrypted store; no view or raw document carries it.
    expect((await raw.get(uid))?.accessToken).toBe("new-access-token");
    expect(JSON.stringify(await account.status(uid))).not.toContain("new-access-token");
    expect(JSON.stringify(stored)).not.toContain("new-access-token");
  });

  it("disconnect revokes using the decrypted refresh token, clears every stored token field for that user, and leaves a second user's encrypted tokens readable", async () => {
    const aRow = await encryptedDoc({ _id: ROW_A, userId: USER_A });
    const bRow = await encryptedDoc({
      _id: ROW_B,
      userId: USER_B,
      accessToken: await encryptToken("b-access", env),
      refreshToken: await encryptToken("b-refresh", env),
      idToken: await encryptToken("b-id", env),
    });
    const fake = fakeDb({
      account: [aRow, bRow],
      youtube_connections: [
        { userId: USER_A.toHexString(), channels: [{ channelId: UC, title: "A" }], connectedAt: new Date(NOW) },
        { userId: USER_B.toHexString(), channels: [{ channelId: UC, title: "B" }], connectedAt: new Date(NOW) },
      ],
      caption_cache: [{ userId: USER_A.toHexString() }, { userId: USER_B.toHexString() }],
    });
    const f = vi.fn(async () => ok({})) as unknown as typeof fetch;
    const account = makeAccount(fake.db, f);
    const uidA = USER_A.toHexString();
    const uidB = USER_B.toHexString();

    await account.disconnect(uidA);

    const revokeCalls = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.filter((c) => String(c[0]) === REVOKE_URL);
    expect(revokeCalls).toHaveLength(1);
    expect(new URLSearchParams(String((revokeCalls[0][1] as RequestInit).body)).get("token")).toBe("refresh-a");

    const cleared = {
      accessToken: null,
      refreshToken: null,
      idToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
      scope: null,
    };
    expect(fake.row(ROW_A)).toMatchObject(cleared);
    expect(fake.docs("youtube_connections").map((c) => c.userId)).toEqual([uidB]);
    expect(fake.docs("caption_cache").map((c) => c.userId)).toEqual([uidB]);

    const clearOp = fake.ops.find((o) => o.collection === "account" && o.kind === "updateMany")!;
    expectUserFilter(clearOp.filter, USER_A);

    // The second user's ciphertext is untouched and still decrypts through the store.
    expect(isTokenCiphertext(fake.row(ROW_B).accessToken as string)).toBe(true);
    const stillThere = await mongoTokenStore(fake.db, env).get(uidB);
    expect(stillThere).toMatchObject({
      rowId: ROW_B.toHexString(),
      accessToken: "b-access",
      refreshToken: "b-refresh",
      scope: FULL_SCOPE,
    });
    expect(await decryptToken(fake.row(ROW_B).idToken as string, env)).toEqual({ value: "b-id", legacy: false });
  });

  it("no token value appears in console logs during connect, refresh or disconnect", async () => {
    const connectTokens = {
      access: "secret-connect-access",
      refresh: "secret-connect-refresh",
      id: "secret-connect-id",
    };
    const refreshTokens = { oldAccess: "secret-old-access", refresh: "secret-refresh-token", newAccess: "secret-new-access" };
    const revokeTokens = { access: "secret-revoke-access", refresh: "secret-revoke-refresh", id: "secret-revoke-id" };
    const fake = fakeDb({
      account: [
        {
          _id: ROW_A,
          userId: USER_A,
          providerId: "google",
          accessToken: connectTokens.access,
          refreshToken: connectTokens.refresh,
          idToken: connectTokens.id,
          accessTokenExpiresAt: new Date(NOW + 3_600_000),
          scope: FULL_SCOPE,
          updatedAt: new Date(NOW),
        },
        await encryptedDoc({
          _id: ROW_B,
          accessToken: await encryptToken(refreshTokens.oldAccess, env),
          refreshToken: await encryptToken(refreshTokens.refresh, env),
          accessTokenExpiresAt: new Date(NOW - 1_000),
          updatedAt: new Date(NOW),
        }),
        await encryptedDoc({
          _id: ROW_C,
          accessToken: await encryptToken(revokeTokens.access, env),
          refreshToken: await encryptToken(revokeTokens.refresh, env),
          idToken: await encryptToken(revokeTokens.id, env),
          // Same user as connect: connect rewrote ROW_A; use a distinct user for revoke so clear/revoke run cleanly.
          userId: USER_A,
          updatedAt: new Date(NOW - 1_000),
        }),
      ],
    });
    const f = vi.fn(async (url: string) => {
      if (String(url) === TOKEN_URL) return ok({ access_token: refreshTokens.newAccess, expires_in: 3600 });
      if (String(url).includes("channels")) return ok(channelsBody);
      return ok({});
    }) as unknown as typeof fetch;
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    try {
      const account = makeAccount(fake.db, f);
      const uid = USER_A.toHexString();
      await account.complete(uid);
      // ROW_B expires, so refresh it (get chooses the newest row; give ROW_B the newest updatedAt).
      fake.row(ROW_B).updatedAt = new Date(NOW + 1_000);
      expect(await account.accessToken(uid)).toBe(refreshTokens.newAccess);
      await account.disconnect(uid);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    for (const secret of [
      connectTokens.access,
      connectTokens.refresh,
      connectTokens.id,
      refreshTokens.oldAccess,
      refreshTokens.refresh,
      refreshTokens.newAccess,
      revokeTokens.access,
      revokeTokens.refresh,
      revokeTokens.id,
    ]) {
      expect(logged).not.toContain(secret);
    }
  });

  it("the lifecycle tests make no live Google, MongoDB or Atlas calls because fetch and the collection are fakes", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("live network must not be called");
    });
    try {
      const fake = fakeDb({
        account: [
          {
            _id: ROW_D,
            userId: USER_A,
            providerId: "google",
            accessToken: "legacy-access",
            refreshToken: "legacy-refresh",
            accessTokenExpiresAt: new Date(NOW + 3_600_000),
            scope: FULL_SCOPE,
            updatedAt: new Date(NOW),
          },
        ],
      });
      const injected = vi.fn(async (url: string) => {
        if (String(url).includes("channels")) return ok(channelsBody);
        return ok({});
      }) as unknown as typeof fetch;
      const account = makeAccount(fake.db, injected);
      const uid = USER_A.toHexString();

      await account.complete(uid);
      await account.disconnect(uid);

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(injected).toHaveBeenCalled();
      for (const call of (injected as unknown as ReturnType<typeof vi.fn>).mock.calls) {
        expect(String(call[0])).toMatch(/^https:\/\/(www\.googleapis\.com|oauth2\.googleapis\.com)\//);
      }
      expect(fake.findCalls("account")).toBeGreaterThan(0);
      expect(fake.ops.length).toBeGreaterThan(0);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
