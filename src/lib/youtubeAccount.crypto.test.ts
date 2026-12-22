// @vitest-environment node
import { ObjectId, type Db } from "mongodb";
import { describe, expect, it, vi } from "vitest";
import { memoryQuotaStore } from "@/test/quota";
import { createQuotaLedger } from "./quota";
import { decryptToken, encryptToken, isTokenCiphertext, TokenDecryptionError, type TokenCryptoEnv } from "./tokenCrypto";
import { accountUserFilter, createYoutubeAccount, mongoTokenStore, type Connection } from "./youtubeAccount";
import { YT_SCOPES } from "./youtubeScopes";

const SECRET = "unit-test-secret-that-is-at-least-32-characters-long";
const env: TokenCryptoEnv = { BETTER_AUTH_SECRET: SECRET };
const NOW = Date.parse("2026-12-05T20:00:00Z");
const USER_A = new ObjectId("aaaaaaaaaaaaaaaaaaaaaaaa");
const USER_B = new ObjectId("bbbbbbbbbbbbbbbbbbbbbbbb");
const ROW_A = new ObjectId("111111111111111111111111");
const ROW_B = new ObjectId("222222222222222222222222");
const ROW_C = new ObjectId("333333333333333333333333");
const FULL_SCOPE = `openid,${YT_SCOPES.join(",")}`;

type Doc = Record<string, unknown>;
type Filter = Record<string, unknown>;
type Update = { $set?: Record<string, unknown> };
type Op = { kind: "updateOne" | "updateMany"; filter: Filter; update: Update };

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

/** In-memory stand-in for the `account` collection; no network or database is involved. */
function fakeDb(initial: Doc[]) {
  const docs = initial.map((d) => ({ ...d }));
  const ops: Op[] = [];
  let findCalls = 0;
  const collection = {
    find(filter: Filter) {
      findCalls++;
      return {
        async toArray() {
          return docs.filter((d) => matches(d, filter)).map((d) => ({ ...d }));
        },
      };
    },
    async updateOne(filter: Filter, update: Update) {
      ops.push({ kind: "updateOne", filter, update });
      const doc = docs.find((d) => matches(d, filter));
      if (doc) Object.assign(doc, update.$set ?? {});
    },
    async updateMany(filter: Filter, update: Update) {
      ops.push({ kind: "updateMany", filter, update });
      for (const doc of docs.filter((d) => matches(d, filter))) Object.assign(doc, update.$set ?? {});
    },
  };
  const db = {
    collection(name: string) {
      if (name !== "account") throw new Error(`unexpected collection ${name}`);
      return collection;
    },
  } as unknown as Db;
  const row = (id: ObjectId) => docs.find((d) => (d._id as ObjectId).equals(id))!;
  return { db, docs, ops, row, get findCalls() { return findCalls; } };
}

async function encryptedDoc(over: Doc = {}): Promise<Doc> {
  return {
    _id: ROW_A,
    userId: USER_A,
    providerId: "google",
    accessToken: await encryptToken("access-a", env),
    refreshToken: await encryptToken("refresh-a", env),
    accessTokenExpiresAt: new Date(NOW + 3_600_000),
    scope: FULL_SCOPE,
    updatedAt: new Date(NOW),
    ...over,
  };
}

function flipHexByte(hex: string, byteIndex: number): string {
  const chars = [...hex];
  const pos = byteIndex * 2;
  chars[pos] = chars[pos] === "0" ? "1" : "0";
  return chars.join("");
}

const expectUserFilter = (filter: Filter, userId: ObjectId) => {
  expect(filter.userId).toEqual(accountUserFilter(userId.toHexString()).userId);
  expect(filter.providerId).toBe("google");
};

describe("mongoTokenStore encryption", () => {
  it("saveAccess stores accessToken in the $set update only as ciphertext that differs from the input, and keeps row _id, user filter and providerId: 'google'", async () => {
    const fake = fakeDb([await encryptedDoc()]);
    const store = mongoTokenStore(fake.db, env);
    const plaintext = "ya29.brand-new-access-token";
    const expiresAt = new Date(NOW + 7_200_000);

    await store.saveAccess(USER_A.toHexString(), ROW_A.toHexString(), plaintext, expiresAt);

    expect(fake.ops).toHaveLength(1);
    const { kind, filter, update } = fake.ops[0];
    expect(kind).toBe("updateOne");
    expect((filter._id as ObjectId).equals(ROW_A)).toBe(true);
    expectUserFilter(filter, USER_A);
    const stored = update.$set!.accessToken as string;
    expect(stored).not.toBe(plaintext);
    expect(isTokenCiphertext(stored)).toBe(true);
    expect(stored).not.toContain(plaintext);
    expect(await decryptToken(stored, env)).toEqual({ value: plaintext, legacy: false });
    expect(update.$set!.accessTokenExpiresAt).toBe(expiresAt);
    expect(JSON.stringify(update.$set)).not.toContain(plaintext);
    expect(fake.row(ROW_A).accessToken).toBe(stored);
  });

  it("get and allWithYoutube decrypt tokens for rows written through the encrypted path and choose rows exactly as before", async () => {
    const signIn = await encryptedDoc({
      _id: ROW_C,
      accessToken: await encryptToken("signin-access", env),
      refreshToken: null,
      scope: "openid,email,profile",
      updatedAt: new Date(NOW + 10_000),
    });
    const partial = await encryptedDoc({
      _id: ROW_B,
      accessToken: await encryptToken("partial-access", env),
      refreshToken: await encryptToken("partial-refresh", env),
      scope: `openid,${YT_SCOPES[0]}`,
      updatedAt: new Date(NOW + 5_000),
    });
    const owner = await encryptedDoc({ _id: ROW_A, updatedAt: new Date(NOW) });
    const fake = fakeDb([signIn, partial, owner]);
    const store = mongoTokenStore(fake.db, env);

    const chosen = await store.get(USER_A.toHexString());
    expect(chosen).toMatchObject({
      rowId: ROW_A.toHexString(),
      accessToken: "access-a",
      refreshToken: "refresh-a",
      accessTokenExpiresAt: owner.accessTokenExpiresAt,
      scope: FULL_SCOPE,
      updatedAt: owner.updatedAt,
    });
    const withYoutube = await store.allWithYoutube(USER_A.toHexString());
    expect(withYoutube.map((r) => [r.rowId, r.accessToken, r.refreshToken])).toEqual([
      [ROW_B.toHexString(), "partial-access", "partial-refresh"],
      [ROW_A.toHexString(), "access-a", "refresh-a"],
    ]);
    // Ciphertext rows are not treated as legacy, so reads perform no rewrites.
    expect(fake.ops).toHaveLength(0);

    await store.saveAccess(USER_A.toHexString(), ROW_A.toHexString(), "fresh-access", new Date(NOW + 3_600_000));
    expect((await store.get(USER_A.toHexString()))?.accessToken).toBe("fresh-access");
  });

  it("reading a legacy plaintext account row returns its usable token and rewrites that row's token fields as ciphertext with a user-filtered update", async () => {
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
    const other = {
      _id: ROW_B,
      userId: USER_B,
      providerId: "google",
      accessToken: "other-access",
      refreshToken: "other-refresh",
      scope: FULL_SCOPE,
      updatedAt: new Date(NOW),
    };
    const fake = fakeDb([legacy, other]);
    const store = mongoTokenStore(fake.db, env);

    const tokens = await store.get(USER_A.toHexString());
    expect(tokens?.accessToken).toBe("legacy-access");
    expect(tokens?.refreshToken).toBe("legacy-refresh");
    expect(tokens?.accessTokenExpiresAt).toEqual(legacy.accessTokenExpiresAt);

    expect(fake.ops).toHaveLength(1);
    const { filter, update } = fake.ops[0];
    expect((filter._id as ObjectId).equals(ROW_A)).toBe(true);
    expectUserFilter(filter, USER_A);
    for (const [field, plain] of [
      ["accessToken", "legacy-access"],
      ["refreshToken", "legacy-refresh"],
      ["idToken", "legacy-id"],
    ] as const) {
      const stored = update.$set![field] as string;
      expect(stored).not.toBe(plain);
      expect(isTokenCiphertext(stored)).toBe(true);
      expect(await decryptToken(stored, env)).toEqual({ value: plain, legacy: false });
    }
    expect(update.$set).not.toHaveProperty("scope");
    expect(update.$set).not.toHaveProperty("updatedAt");
    expect(isTokenCiphertext(fake.row(ROW_A).accessToken as string)).toBe(true);
    expect(fake.row(ROW_B).accessToken).toBe("other-access");

    // Subsequent reads decrypt the rewritten ciphertext with no further update.
    const again = await store.get(USER_A.toHexString());
    expect(again?.accessToken).toBe("legacy-access");
    expect(again?.refreshToken).toBe("legacy-refresh");
    expect(fake.ops).toHaveLength(1);
  });

  it("clear sets every stored token field to null on every YouTube-scoped Google row of the user, even when one row's token cannot be decrypted", async () => {
    const tampered = flipHexByte((await encryptToken("tampered-access", env))!, 0);
    const undecryptable = {
      _id: ROW_A,
      userId: USER_A,
      providerId: "google",
      accessToken: tampered,
      refreshToken: await encryptToken("refresh-a", env),
      idToken: await encryptToken("id-a", env),
      accessTokenExpiresAt: new Date(NOW + 1_000),
      refreshTokenExpiresAt: new Date(NOW + 2_000),
      scope: FULL_SCOPE,
      updatedAt: new Date(NOW),
    };
    const secondYoutube = {
      _id: ROW_C,
      userId: USER_A,
      providerId: "google",
      accessToken: await encryptToken("access-c", env),
      refreshToken: await encryptToken("refresh-c", env),
      idToken: await encryptToken("id-c", env),
      accessTokenExpiresAt: new Date(NOW + 1_000),
      refreshTokenExpiresAt: new Date(NOW + 2_000),
      scope: YT_SCOPES[0],
      updatedAt: new Date(NOW - 1_000),
    };
    const signIn = {
      _id: ROW_B,
      userId: USER_A,
      providerId: "google",
      accessToken: "signin-access",
      refreshToken: "signin-refresh",
      scope: "openid,email,profile",
      updatedAt: new Date(NOW),
    };
    const otherUser = {
      _id: new ObjectId("444444444444444444444444"),
      userId: USER_B,
      providerId: "google",
      accessToken: "other-access",
      refreshToken: "other-refresh",
      scope: FULL_SCOPE,
      updatedAt: new Date(NOW),
    };
    const fake = fakeDb([undecryptable, secondYoutube, signIn, otherUser]);
    const store = mongoTokenStore(fake.db, env);

    await expect(store.clear(USER_A.toHexString())).resolves.toBeUndefined();

    const cleared = {
      accessToken: null,
      refreshToken: null,
      idToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
      scope: null,
    };
    expect(fake.row(ROW_A)).toMatchObject(cleared);
    expect(fake.row(ROW_C)).toMatchObject(cleared);
    expect(fake.row(ROW_B)).toMatchObject({ accessToken: "signin-access", refreshToken: "signin-refresh", scope: "openid,email,profile" });
    expect(fake.row(otherUser._id as ObjectId)).toMatchObject({ accessToken: "other-access", refreshToken: "other-refresh", scope: FULL_SCOPE });

    expect(fake.ops).toHaveLength(1);
    const { kind, filter, update } = fake.ops[0];
    expect(kind).toBe("updateMany");
    expectUserFilter(filter, USER_A);
    const ids = (filter._id as { $in: ObjectId[] }).$in;
    expect(ids.map((id) => id.toHexString()).sort()).toEqual([ROW_A.toHexString(), ROW_C.toHexString()].sort());
    expect(update.$set).toMatchObject(cleared);
  });

  it("disconnect with one tampered row revokes readable tokens from every row, clears both rows and deletes the connection; accessToken maps it to token_revoked", async () => {
    const tampered = flipHexByte((await encryptToken("secret-access", env))!, 0);
    const rows = [
      {
        _id: ROW_A,
        userId: USER_A,
        providerId: "google",
        accessToken: tampered,
        refreshToken: await encryptToken("refresh-a", env),
        scope: FULL_SCOPE,
        updatedAt: new Date(NOW),
      },
      {
        _id: ROW_C,
        userId: USER_A,
        providerId: "google",
        accessToken: await encryptToken("access-c", env),
        refreshToken: await encryptToken("refresh-c", env),
        scope: YT_SCOPES[0],
        updatedAt: new Date(NOW - 1_000),
      },
    ];
    const fake = fakeDb(rows);
    const uid = USER_A.toHexString();
    const connections = new Map<string, Connection>([[uid, { channels: [{ channelId: "UCabcdefghijklmnopqrstuv", title: "A" }], connectedAt: new Date(NOW).toISOString() }]]);
    const f = vi.fn(async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    const account = createYoutubeAccount({
      tokens: mongoTokenStore(fake.db, env),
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

    const store = mongoTokenStore(fake.db, env);
    await expect(store.allWithYoutube(uid)).rejects.toBeInstanceOf(TokenDecryptionError);
    await expect(store.allWithYoutubeReadable!(uid)).resolves.toMatchObject([
      { rowId: ROW_A.toHexString(), accessToken: null, refreshToken: "refresh-a" },
      { rowId: ROW_C.toHexString(), accessToken: "access-c", refreshToken: "refresh-c" },
    ]);
    await expect(account.accessToken(uid)).rejects.toMatchObject({ name: "YtConnectError", code: "token_revoked", status: 401 });
    await expect(account.disconnect(uid)).resolves.toBeUndefined();

    const revokeCalls = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(
      (c) => String(c[0]) === "https://oauth2.googleapis.com/revoke",
    );
    const revoked = revokeCalls.map((c) => new URLSearchParams(String((c[1] as RequestInit).body)).get("token"));
    expect(revoked).toEqual(["refresh-a", "refresh-c"]);
    expect(connections.has(uid)).toBe(false);
    const cleared = {
      accessToken: null,
      refreshToken: null,
      idToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
      scope: null,
    };
    expect(fake.row(ROW_A)).toMatchObject(cleared);
    expect(fake.row(ROW_C)).toMatchObject(cleared);
  });

  it("a malformed or tampered token row causes a named error and never logs the token or treats ciphertext as plaintext", async () => {
    const plaintext = "ya29.secret-token-value";
    const tampered = flipHexByte((await encryptToken(plaintext, env))!, 0);
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    try {
      for (const bad of [tampered, 987654321 as unknown as string]) {
        const row = {
          _id: ROW_A,
          userId: USER_A,
          providerId: "google",
          accessToken: bad,
          refreshToken: null,
          scope: FULL_SCOPE,
          updatedAt: new Date(NOW),
        };
        for (const read of [
          (s: ReturnType<typeof mongoTokenStore>) => s.get(USER_A.toHexString()),
          (s: ReturnType<typeof mongoTokenStore>) => s.allWithYoutube(USER_A.toHexString()),
        ]) {
          const store = mongoTokenStore(fakeDb([row]).db, env);
          const err = await read(store).then(
            () => null,
            (e: unknown) => e,
          );
          expect(err).toBeInstanceOf(TokenDecryptionError);
          expect(err).toMatchObject({ name: "TokenDecryptionError" });
          const message = (err as Error).message;
          expect(message).not.toContain(plaintext);
          expect(message).not.toContain(tampered);
          expect(message).not.toContain("987654321");
        }
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    for (const spy of spies) {
      const logged = JSON.stringify(spy.mock.calls);
      expect(logged).not.toContain(plaintext);
      expect(logged).not.toContain(tampered);
    }
  });

  it("a tampered refreshToken or idToken also raises TokenDecryptionError without rewriting the row", async () => {
    const plain = "ya29.tampered-secret";
    const tampered = flipHexByte((await encryptToken(plain, env))!, 0);
    for (const field of ["refreshToken", "idToken"] as const) {
      const row = {
        _id: ROW_A,
        userId: USER_A,
        providerId: "google",
        accessToken: await encryptToken("ok-access", env),
        [field]: tampered,
        scope: FULL_SCOPE,
        updatedAt: new Date(NOW),
      };
      const fake = fakeDb([row]);
      const store = mongoTokenStore(fake.db, env);
      for (const read of [() => store.get(USER_A.toHexString()), () => store.allWithYoutube(USER_A.toHexString())]) {
        const err = await read().then(
          () => null,
          (e: unknown) => e,
        );
        expect(err).toBeInstanceOf(TokenDecryptionError);
        expect((err as Error).message).not.toContain(plain);
        expect((err as Error).message).not.toContain(tampered);
      }
      expect(fake.ops).toHaveLength(0);
      expect(fake.row(ROW_A)[field]).toBe(tampered);
    }
  });

  it("never reads or writes another user's Google row, and tokens are absent from any returned status or view", async () => {
    const aRow = await encryptedDoc();
    const bRow = await encryptedDoc({
      _id: ROW_B,
      userId: USER_B,
      accessToken: await encryptToken("other-access", env),
      refreshToken: await encryptToken("other-refresh", env),
    });
    const fake = fakeDb([aRow, bRow]);
    const store = mongoTokenStore(fake.db, env);
    const beforeB = { ...fake.row(ROW_B) };

    expect((await store.get(USER_A.toHexString()))?.rowId).toBe(ROW_A.toHexString());
    expect((await store.allWithYoutube(USER_A.toHexString())).map((r) => r.rowId)).toEqual([ROW_A.toHexString()]);

    // Cross-user ids in either position change nothing.
    await store.saveAccess(USER_B.toHexString(), ROW_A.toHexString(), "hijack", new Date(NOW));
    await store.saveAccess(USER_A.toHexString(), ROW_B.toHexString(), "hijack", new Date(NOW));
    expect(fake.row(ROW_A).accessToken).toBe(aRow.accessToken);
    expect(fake.row(ROW_B)).toEqual(beforeB);

    await store.clear(USER_A.toHexString());
    expect(fake.row(ROW_A)).toMatchObject({ accessToken: null, refreshToken: null, scope: null });
    expect(fake.row(ROW_B)).toEqual(beforeB);

    // Returned views (complete's connection and status) carry channels only, never tokens.
    const viewFake = fakeDb([await encryptedDoc()]);
    const connections = new Map<string, Connection>();
    const account = createYoutubeAccount({
      tokens: mongoTokenStore(viewFake.db, env),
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
      fetch: vi.fn(async () =>
        new Response(JSON.stringify({ items: [{ id: "UCabcdefghijklmnopqrstuv", snippet: { title: "My Channel" } }] }), { status: 200 }),
      ) as unknown as typeof fetch,
      clientId: "cid",
      clientSecret: "csecret",
      now: () => NOW,
    });
    const completed = await account.complete(USER_A.toHexString());
    const status = await account.status(USER_A.toHexString());
    for (const view of [completed, status]) {
      const json = JSON.stringify(view);
      expect(json).not.toContain("access-a");
      expect(json).not.toContain("refresh-a");
      expect(json).not.toMatch(/[0-9a-f]{80,}/i);
    }
  });

  it("a corrupt sign-in-only Google row does not block get or allWithYoutube when a valid YouTube row exists", async () => {
    const tampered = flipHexByte((await encryptToken("signin-secret", env))!, 0);
    const corruptSignIn = {
      _id: ROW_B,
      userId: USER_A,
      providerId: "google",
      accessToken: tampered,
      refreshToken: await encryptToken("signin-refresh", env),
      scope: "openid,email,profile",
      updatedAt: new Date(NOW + 10_000),
    };
    const owner = await encryptedDoc({ _id: ROW_A, updatedAt: new Date(NOW) });
    const fake = fakeDb([corruptSignIn, owner]);
    const store = mongoTokenStore(fake.db, env);
    const uid = USER_A.toHexString();

    const chosen = await store.get(uid);
    expect(chosen).toMatchObject({ rowId: ROW_A.toHexString(), accessToken: "access-a", refreshToken: "refresh-a", scope: FULL_SCOPE });
    await expect(store.allWithYoutube(uid)).resolves.toMatchObject([{ rowId: ROW_A.toHexString(), accessToken: "access-a" }]);
    await expect(store.allWithYoutubeReadable!(uid)).resolves.toMatchObject([{ rowId: ROW_A.toHexString() }]);
    // The corrupt sign-in row is untouched and no legacy rewrite happened.
    expect(fake.row(ROW_B).accessToken).toBe(tampered);
    expect(fake.ops).toHaveLength(0);
  });

  it("unit tests for mongoTokenStore use an in-memory fake collection and make no network or database connections", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("network must not be called");
    });
    try {
      const fake = fakeDb([await encryptedDoc()]);
      const store = mongoTokenStore(fake.db, env);
      expect((await store.get(USER_A.toHexString()))?.accessToken).toBe("access-a");
      await store.saveAccess(USER_A.toHexString(), ROW_A.toHexString(), "fresh-token", new Date(NOW + 3_600_000));
      expect(await store.get(USER_A.toHexString())).toMatchObject({ accessToken: "fresh-token" });
      await store.clear(USER_A.toHexString());
      expect(fake.findCalls).toBeGreaterThan(0);
      expect(fake.ops.length).toBeGreaterThan(0);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(fake.row(ROW_A).accessToken).toBeNull();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
