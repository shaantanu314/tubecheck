// @vitest-environment node
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { ObjectId, type Db } from "mongodb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTestDb } from "@/test/db";
import { memoryQuotaStore } from "@/test/quota";
import { createAuth } from "./auth";
import { createQuotaLedger } from "./quota";
import { decryptToken, isTokenCiphertext } from "./tokenCrypto";
import { createYoutubeAccount, mongoCaptionCache, mongoConnectionStore, mongoTokenStore } from "./youtubeAccount";
import { YT_SCOPES } from "./youtubeScopes";

const env = {
  BETTER_AUTH_SECRET: "test-secret-that-is-at-least-32-characters-long",
  BETTER_AUTH_URL: "http://localhost:3000",
  GOOGLE_CLIENT_ID: "test-google-client-id",
  GOOGLE_CLIENT_SECRET: "test-google-client-secret",
};
const FULL_SCOPE = `openid,${YT_SCOPES.join(",")}`;

const GOOGLE_KID = "test-google-key";
let googleKeys: { privateKey: KeyObject; publicJwk: Record<string, unknown> } | undefined;
/** Built lazily so skipping this suite (no MONGODB_URI_TEST) never pays for RSA keygen. */
function getGoogleKeys() {
  if (!googleKeys) {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    googleKeys = {
      privateKey,
      publicJwk: {
        ...(publicKey.export({ format: "jwk" }) as Record<string, unknown>),
        kid: GOOGLE_KID,
        alg: "RS256",
        use: "sig",
      },
    };
  }
  return googleKeys;
}

const uniq = () => Math.random().toString(36).slice(2, 10);
const uniqueEmail = () => `u${uniq()}@example.com`;

function googleIdToken(sub: string, email: string) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const input = `${encode({ alg: "RS256", typ: "JWT", kid: GOOGLE_KID })}.${encode({
    iss: "https://accounts.google.com",
    aud: env.GOOGLE_CLIENT_ID,
    sub,
    email,
    email_verified: true,
    name: "Ada",
    picture: "https://example.com/ada.png",
    iat: now,
    exp: now + 3600,
  })}`;
  return `${input}.${sign("RSA-SHA256", Buffer.from(input), getGoogleKeys().privateKey).toString("base64url")}`;
}

type FetchCall = { url: string; body: string | null };

/** Serves Google's certs and token endpoints from memory; any other request fails the test. */
function fakeGoogleFetch(refreshResponse: Record<string, unknown> = { access_token: "ya29.test-refreshed-access", expires_in: 3600, token_type: "Bearer" }) {
  const calls: FetchCall[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const body =
      typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : null;
    calls.push({ url, body });
    if (url === "https://www.googleapis.com/oauth2/v3/certs") {
      return new Response(JSON.stringify({ keys: [getGoogleKeys().publicJwk] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url === "https://oauth2.googleapis.com/token") {
      return new Response(JSON.stringify(refreshResponse), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    throw new Error(`Unexpected network request in test: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

type RawAccount = {
  _id: ObjectId;
  userId?: ObjectId | string;
  providerId?: string;
  accountId?: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  idToken?: string | null;
  accessTokenExpiresAt?: Date | null;
  refreshTokenExpiresAt?: Date | null;
  scope?: string | null;
  updatedAt?: Date | null;
};

async function signedInUser(auth: ReturnType<typeof createAuth>, email: string) {
  const up = await auth.api.signUpEmail({ body: { name: "Ada", email, password: "correct horse" } });
  const res = await auth.api.signInEmail({ body: { email, password: "correct horse" }, asResponse: true });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  return { headers: new Headers({ cookie }), userId: up.user.id };
}

async function linkGoogleRow(
  db: Db,
  auth: ReturnType<typeof createAuth>,
  headers: Headers,
  row: {
    sub: string;
    email: string;
    accessToken: string;
    refreshToken: string;
    scope: string;
    accessTokenExpiresAt?: Date;
    refreshTokenExpiresAt?: Date | null;
  },
): Promise<RawAccount> {
  await auth.api.linkSocialAccount({
    headers,
    body: {
      provider: "google",
      idToken: {
        token: googleIdToken(row.sub, row.email),
        accessToken: row.accessToken,
        refreshToken: row.refreshToken,
      },
    },
  });
  // Better Auth's id-token link path stores the encrypted access/refresh tokens, but not the granted scopes
  // or expiry fields the OAuth callback would set; add them as the callback would have.
  await db.collection<RawAccount>("account").updateOne(
    { providerId: "google", accountId: row.sub },
    {
      $set: {
        scope: row.scope,
        accessTokenExpiresAt: row.accessTokenExpiresAt ?? new Date(Date.now() + 3_600_000),
        refreshTokenExpiresAt: row.refreshTokenExpiresAt ?? null,
      },
    },
  );
  const saved = await db.collection<RawAccount>("account").findOne({ providerId: "google", accountId: row.sub });
  if (!saved) throw new Error(`linked account ${row.sub} was not stored`);
  return saved;
}

async function expectNoPlaintextTokens(db: Db, plaintexts: readonly string[]) {
  const docs = await db.collection("account").find({}).toArray();
  const raw = JSON.stringify(docs);
  for (const plain of plaintexts) expect(raw).not.toContain(plain);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * The token store must find the rows Better Auth's own Mongo adapter writes (where `account.userId` is an ObjectId)
 * and prove that Better Auth, the store's `$set` path and legacy rows all end up encrypted in MongoDB.
 * Runs in CI only (needs MONGODB_URI_TEST).
 */
describe.skipIf(!process.env.MONGODB_URI_TEST)("mongoTokenStore with Better Auth's Mongo adapter", () => {
  const getDb = useTestDb();

  it("runs against the throwaway tubecheck_ci_ database that useTestDb drops after the suite", () => {
    expect(getDb().databaseName).toMatch(/^tubecheck_ci_[0-9a-f]+$/);
  });

  it("linking accounts through Better Auth stores ciphertext accessToken and refreshToken in raw account documents", async () => {
    fakeGoogleFetch();
    const db = getDb();
    const auth = createAuth(mongodbAdapter(db), env);
    const email = uniqueEmail();
    const { headers } = await signedInUser(auth, email);

    const signIn = await linkGoogleRow(db, auth, headers, {
      sub: `signin-${uniq()}`,
      email,
      accessToken: "ya29.test-signin-access",
      refreshToken: "1//test-signin-refresh",
      scope: "openid,email,profile",
    });
    const owner = await linkGoogleRow(db, auth, headers, {
      sub: `owner-${uniq()}`,
      email,
      accessToken: "ya29.test-owner-access",
      refreshToken: "1//test-owner-refresh",
      scope: FULL_SCOPE,
    });

    for (const [row, access, refresh] of [
      [signIn, "ya29.test-signin-access", "1//test-signin-refresh"],
      [owner, "ya29.test-owner-access", "1//test-owner-refresh"],
    ] as const) {
      expect(row.accessToken).not.toBe(access);
      expect(row.refreshToken).not.toBe(refresh);
      expect(String(row.accessToken)).not.toContain(access);
      expect(String(row.refreshToken)).not.toContain(refresh);
      expect(isTokenCiphertext(String(row.accessToken))).toBe(true);
      expect(isTokenCiphertext(String(row.refreshToken))).toBe(true);
      expect(await decryptToken(String(row.accessToken), env)).toEqual({ value: access, legacy: false });
      expect(await decryptToken(String(row.refreshToken), env)).toEqual({ value: refresh, legacy: false });
    }
  });

  it("mongoTokenStore decrypts Better Auth rows and saveAccess writes ciphertext to the raw document", async () => {
    fakeGoogleFetch();
    const db = getDb();
    const auth = createAuth(mongodbAdapter(db), env);
    const email = uniqueEmail();
    const { headers, userId } = await signedInUser(auth, email);

    await linkGoogleRow(db, auth, headers, {
      sub: `signin-${uniq()}`,
      email,
      accessToken: "ya29.test-signin-access",
      refreshToken: "1//test-signin-refresh",
      scope: "openid,email,profile",
    });
    const owner = await linkGoogleRow(db, auth, headers, {
      sub: `owner-${uniq()}`,
      email,
      accessToken: "ya29.test-owner-access",
      refreshToken: "1//test-owner-refresh",
      scope: FULL_SCOPE,
    });
    const store = mongoTokenStore(db, env);

    const t = await store.get(userId);
    expect(t).toMatchObject({
      rowId: owner._id.toHexString(),
      accessToken: "ya29.test-owner-access",
      refreshToken: "1//test-owner-refresh",
      scope: FULL_SCOPE,
    });
    expect((await store.allWithYoutube(userId)).map((r) => [r.accessToken, r.refreshToken])).toEqual([
      ["ya29.test-owner-access", "1//test-owner-refresh"],
    ]);

    const expiresAt = new Date(Date.now() + 120_000);
    await store.saveAccess(userId, t!.rowId, "ya29.test-save-access", expiresAt);

    const raw = await db.collection<RawAccount>("account").findOne({ _id: owner._id });
    expect(raw?.accessToken).not.toBe("ya29.test-save-access");
    expect(String(raw?.accessToken)).not.toContain("ya29.test-save-access");
    expect(isTokenCiphertext(String(raw?.accessToken))).toBe(true);
    expect(await decryptToken(String(raw?.accessToken), env)).toEqual({ value: "ya29.test-save-access", legacy: false });
    expect(raw?.accessTokenExpiresAt).toEqual(expiresAt);
    expect(isTokenCiphertext(String(raw?.refreshToken))).toBe(true);
    expect(await decryptToken(String(raw?.refreshToken), env)).toEqual({ value: "1//test-owner-refresh", legacy: false });
    expect((await store.get(userId))?.accessToken).toBe("ya29.test-save-access");
  });

  it("saveAccess with another user's row id leaves that user's encrypted row and decrypted tokens unchanged", async () => {
    fakeGoogleFetch();
    const db = getDb();
    const auth = createAuth(mongodbAdapter(db), env);
    const emailA = uniqueEmail();
    const a = await signedInUser(auth, emailA);
    const rowA = await linkGoogleRow(db, auth, a.headers, {
      sub: `owner-a-${uniq()}`,
      email: emailA,
      accessToken: "ya29.test-owner-a",
      refreshToken: "1//test-owner-a",
      scope: FULL_SCOPE,
    });
    const emailB = uniqueEmail();
    const b = await signedInUser(auth, emailB);
    await linkGoogleRow(db, auth, b.headers, {
      sub: `owner-b-${uniq()}`,
      email: emailB,
      accessToken: "ya29.test-owner-b",
      refreshToken: "1//test-owner-b",
      scope: FULL_SCOPE,
    });
    expect(rowA.updatedAt).toBeInstanceOf(Date);

    const store = mongoTokenStore(db, env);
    await store.saveAccess(b.userId, rowA._id.toHexString(), "ya29.test-hijack", new Date());

    const raw = await db.collection<RawAccount>("account").findOne({ _id: rowA._id });
    expect(raw?.accessToken).toBe(rowA.accessToken);
    expect(isTokenCiphertext(String(raw?.accessToken))).toBe(true);
    expect(raw?.updatedAt).toEqual(rowA.updatedAt);
    expect(await store.get(a.userId)).toMatchObject({
      accessToken: "ya29.test-owner-a",
      refreshToken: "1//test-owner-a",
    });
    await expectNoPlaintextTokens(db, ["ya29.test-hijack"]);
  });

  it("rewrites a directly inserted legacy plaintext row to ciphertext and refreshes it through a fake fetch without calling Google", async () => {
    const db = getDb();
    const store = mongoTokenStore(db, env);
    const NOW = Date.parse("2026-12-05T20:00:00Z");
    const userId = new ObjectId().toHexString();
    const legacyId = new ObjectId();
    const legacy = {
      access: "ya29.test-legacy-access",
      refresh: "1//test-legacy-refresh",
      id: "legacy-id-token",
    };

    // Direct insert (as a pre-encryption row would have been stored), bypassing Better Auth and the store.
    await db.collection<RawAccount>("account").insertOne({
      _id: legacyId,
      userId: new ObjectId(userId),
      providerId: "google",
      accountId: `legacy-${uniq()}`,
      accessToken: legacy.access,
      refreshToken: legacy.refresh,
      idToken: legacy.id,
      accessTokenExpiresAt: new Date(NOW - 1000),
      refreshTokenExpiresAt: new Date(NOW + 86_400_000),
      scope: FULL_SCOPE,
      updatedAt: new Date(NOW),
    });

    const tokens = await store.get(userId);
    expect(tokens).toMatchObject({
      rowId: legacyId.toHexString(),
      accessToken: legacy.access,
      refreshToken: legacy.refresh,
      scope: FULL_SCOPE,
    });

    const rewritten = await db.collection<RawAccount>("account").findOne({ _id: legacyId });
    for (const [field, plain] of [
      ["accessToken", legacy.access],
      ["refreshToken", legacy.refresh],
      ["idToken", legacy.id],
    ] as const) {
      const stored = String(rewritten?.[field]);
      expect(stored).not.toBe(plain);
      expect(stored).not.toContain(plain);
      expect(isTokenCiphertext(stored)).toBe(true);
      expect(await decryptToken(stored, env)).toEqual({ value: plain, legacy: false });
    }

    const calls: FetchCall[] = [];
    const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body =
        typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : null;
      calls.push({ url, body });
      if (url !== "https://oauth2.googleapis.com/token") throw new Error(`Unexpected network request in test: ${url}`);
      return new Response(JSON.stringify({ access_token: "ya29.test-refreshed-access", expires_in: 3600, token_type: "Bearer" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const globalFetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("real fetch must not be called");
    });
    const account = createYoutubeAccount({
      tokens: store,
      connections: mongoConnectionStore(db),
      captions: mongoCaptionCache(db),
      quota: createQuotaLedger({ store: memoryQuotaStore(), budget: 1000, now: () => NOW }),
      fetch: fakeFetch as unknown as typeof fetch,
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      now: () => NOW,
    });

    expect(await account.accessToken(userId)).toBe("ya29.test-refreshed-access");
    expect(calls.map((c) => c.url)).toEqual(["https://oauth2.googleapis.com/token"]);
    const body = new URLSearchParams(calls[0].body ?? "");
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe(legacy.refresh);
    expect(globalFetch).not.toHaveBeenCalled();

    const refreshed = await db.collection<RawAccount>("account").findOne({ _id: legacyId });
    expect(isTokenCiphertext(String(refreshed?.accessToken))).toBe(true);
    expect(await decryptToken(String(refreshed?.accessToken), env)).toEqual({ value: "ya29.test-refreshed-access", legacy: false });
    expect(refreshed?.accessTokenExpiresAt).toEqual(new Date(NOW + 3_600_000));
    expect(isTokenCiphertext(String(refreshed?.refreshToken))).toBe(true);
    expect(await decryptToken(String(refreshed?.refreshToken), env)).toEqual({ value: legacy.refresh, legacy: false });
    await expectNoPlaintextTokens(db, [legacy.access, legacy.refresh, legacy.id, "ya29.test-refreshed-access"]);
  });

  it("clear nulls token fields including idToken and refreshTokenExpiresAt on the user's YouTube rows and leaves other users' rows untouched", async () => {
    fakeGoogleFetch();
    const db = getDb();
    const auth = createAuth(mongodbAdapter(db), env);
    const emailA = uniqueEmail();
    const a = await signedInUser(auth, emailA);
    const future = new Date(Date.now() + 86_400_000);
    const signInA = await linkGoogleRow(db, auth, a.headers, {
      sub: `signin-${uniq()}`,
      email: emailA,
      accessToken: "ya29.test-signin-a",
      refreshToken: "1//test-signin-a",
      scope: "openid,email,profile",
      refreshTokenExpiresAt: future,
    });
    const ownerA = await linkGoogleRow(db, auth, a.headers, {
      sub: `owner-${uniq()}`,
      email: emailA,
      accessToken: "ya29.test-owner-a",
      refreshToken: "1//test-owner-a",
      scope: FULL_SCOPE,
      refreshTokenExpiresAt: future,
    });
    const emailB = uniqueEmail();
    const b = await signedInUser(auth, emailB);
    const ownerB = await linkGoogleRow(db, auth, b.headers, {
      sub: `owner-b-${uniq()}`,
      email: emailB,
      accessToken: "ya29.test-owner-b",
      refreshToken: "1//test-owner-b",
      scope: FULL_SCOPE,
      refreshTokenExpiresAt: future,
    });
    expect(ownerA.idToken).toBeTruthy();
    expect(ownerA.refreshTokenExpiresAt).toEqual(future);

    const store = mongoTokenStore(db, env);
    await store.clear(a.userId);

    const cleared = await db.collection<RawAccount>("account").findOne({ _id: ownerA._id });
    expect(cleared).toMatchObject({
      providerId: "google",
      accountId: ownerA.accountId,
      accessToken: null,
      refreshToken: null,
      idToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
      scope: null,
    });
    const signInAfter = await db.collection<RawAccount>("account").findOne({ _id: signInA._id });
    expect(signInAfter).toMatchObject({
      accessToken: signInA.accessToken,
      refreshToken: signInA.refreshToken,
      idToken: signInA.idToken,
      accessTokenExpiresAt: signInA.accessTokenExpiresAt,
      refreshTokenExpiresAt: signInA.refreshTokenExpiresAt,
      scope: "openid,email,profile",
    });
    const bAfter = await db.collection<RawAccount>("account").findOne({ _id: ownerB._id });
    expect(bAfter).toMatchObject({
      accessToken: ownerB.accessToken,
      refreshToken: ownerB.refreshToken,
      idToken: ownerB.idToken,
      accessTokenExpiresAt: ownerB.accessTokenExpiresAt,
      refreshTokenExpiresAt: ownerB.refreshTokenExpiresAt,
      scope: FULL_SCOPE,
    });

    expect(await store.allWithYoutube(a.userId)).toEqual([]);
    expect(await store.get(b.userId)).toMatchObject({
      accessToken: "ya29.test-owner-b",
      refreshToken: "1//test-owner-b",
    });
  });

  it("raw account documents never contain plaintext test tokens after any write path", async () => {
    const { calls, fetchMock } = fakeGoogleFetch();
    const db = getDb();
    const auth = createAuth(mongodbAdapter(db), env);
    const email = uniqueEmail();
    const { headers, userId } = await signedInUser(auth, email);
    const plaintexts = [
      "ya29.test-signin-access",
      "1//test-signin-refresh",
      "ya29.test-owner-access",
      "1//test-owner-refresh",
      "ya29.test-refreshed-access",
      "ya29.test-save-access",
      "ya29.test-legacy-access",
      "1//test-legacy-refresh",
      "legacy-id-token",
    ];

    await linkGoogleRow(db, auth, headers, {
      sub: `signin-${uniq()}`,
      email,
      accessToken: "ya29.test-signin-access",
      refreshToken: "1//test-signin-refresh",
      scope: "openid,email,profile",
    });
    await linkGoogleRow(db, auth, headers, {
      sub: `owner-${uniq()}`,
      email,
      accessToken: "ya29.test-owner-access",
      refreshToken: "1//test-owner-refresh",
      scope: FULL_SCOPE,
      accessTokenExpiresAt: new Date(Date.now() - 1000),
    });
    await expectNoPlaintextTokens(db, plaintexts);

    const store = mongoTokenStore(db, env);
    const t = await store.get(userId);
    expect(t?.accessToken).toBe("ya29.test-owner-access");
    await expectNoPlaintextTokens(db, plaintexts);

    const account = createYoutubeAccount({
      tokens: store,
      connections: mongoConnectionStore(db),
      captions: mongoCaptionCache(db),
      quota: createQuotaLedger({ store: memoryQuotaStore(), budget: 1000 }),
      fetch: fetchMock,
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    });
    expect(await account.accessToken(userId)).toBe("ya29.test-refreshed-access");
    await expectNoPlaintextTokens(db, plaintexts);

    await store.saveAccess(userId, t!.rowId, "ya29.test-save-access", new Date(Date.now() + 60_000));
    await expectNoPlaintextTokens(db, plaintexts);

    const legacyUserId = new ObjectId().toHexString();
    await db.collection<RawAccount>("account").insertOne({
      _id: new ObjectId(),
      userId: new ObjectId(legacyUserId),
      providerId: "google",
      accountId: `legacy-${uniq()}`,
      accessToken: "ya29.test-legacy-access",
      refreshToken: "1//test-legacy-refresh",
      idToken: "legacy-id-token",
      accessTokenExpiresAt: new Date(Date.now() - 1000),
      scope: FULL_SCOPE,
      updatedAt: new Date(),
    });
    expect((await store.get(legacyUserId))?.refreshToken).toBe("1//test-legacy-refresh");
    await expectNoPlaintextTokens(db, plaintexts);

    await store.clear(userId);
    await expectNoPlaintextTokens(db, plaintexts);
    // Every request the fake fetch saw was one of the two mocked Google endpoints.
    for (const call of calls) {
      expect(["https://www.googleapis.com/oauth2/v3/certs", "https://oauth2.googleapis.com/token"]).toContain(call.url);
    }
  });
});
