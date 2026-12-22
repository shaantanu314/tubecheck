// @vitest-environment node
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { memoryAdapter } from "better-auth/adapters/memory";
import { ObjectId, type Db } from "mongodb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuth, googleProviderFromEnv, trustedOriginsFromEnv } from "./auth";
import { decryptToken, isTokenCiphertext } from "./tokenCrypto";
import { createYoutubeAccount, mongoTokenStore, type TokenStore } from "./youtubeAccount";
import { YT_SCOPES } from "./youtubeScopes";

const env = {
  BETTER_AUTH_SECRET: "test-secret-that-is-at-least-32-characters-long",
  BETTER_AUTH_URL: "http://localhost:3000",
};

const googleEnv = {
  ...env,
  GOOGLE_CLIENT_ID: "test-google-client-id",
  GOOGLE_CLIENT_SECRET: "test-google-client-secret",
};

function memoryAuth(over: Record<string, string> = {}) {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [] };
  return createAuth(memoryAdapter(db), { ...env, ...over });
}

type AccountRow = Record<string, unknown> & {
  id: string;
  userId: string;
  providerId: string;
  accountId: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  scope?: string | null;
};

type MemoryDb = {
  user: Record<string, unknown>[];
  session: Record<string, unknown>[];
  account: AccountRow[];
  verification: Record<string, unknown>[];
};

function emptyDb(): MemoryDb {
  return { user: [], session: [], account: [], verification: [] };
}

function googleAuth() {
  const db = emptyDb();
  const auth = createAuth(memoryAdapter(db), googleEnv);
  return { auth, db };
}

/** Minimal Mongo-like view over the memory adapter's account rows, so tests can use the production token store. */
function mongoLikeAccountDb(rows: AccountRow[]): Db {
  const oidFor = (id: string) => new ObjectId(createHash("sha256").update(id).digest("hex").slice(0, 24));
  const matches = (row: AccountRow, filter: Record<string, unknown>) => {
    if (filter.providerId !== undefined && row.providerId !== filter.providerId) return false;
    if (filter._id !== undefined && !(filter._id instanceof ObjectId && oidFor(row.id).equals(filter._id))) return false;
    const user = filter.userId;
    if (typeof user === "string") return row.userId === user;
    if (user && typeof user === "object" && "$in" in user) {
      const ids = (user as { $in: unknown[] }).$in;
      return ids.some((v) => (v instanceof ObjectId ? v.toHexString() : String(v)) === row.userId);
    }
    return user === undefined;
  };
  const collection = {
    find: (filter: Record<string, unknown>) => ({
      toArray: async () => rows.filter((r) => matches(r, filter)).map((r) => ({ ...r, _id: oidFor(r.id) })),
    }),
    updateOne: async (filter: Record<string, unknown>, update: { $set: Record<string, unknown> }) => {
      const row = rows.find((r) => matches(r, filter));
      if (row) Object.assign(row, update.$set);
      return { matchedCount: row ? 1 : 0, modifiedCount: row ? 1 : 0 };
    },
    updateMany: async (filter: Record<string, unknown>, update: { $set: Record<string, unknown> }) => {
      const matched = rows.filter((r) => matches(r, filter));
      for (const row of matched) Object.assign(row, update.$set);
      return { matchedCount: matched.length, modifiedCount: matched.length };
    },
  };
  return {
    collection: (name: string) => {
      if (name !== "account") throw new Error(`Unexpected collection in test: ${name}`);
      return collection;
    },
  } as unknown as Db;
}

function youtubeAccountWith(tokens: TokenStore, fetchImpl: typeof fetch) {
  return createYoutubeAccount({
    tokens,
    connections: {
      get: async () => null,
      set: async () => {},
      delete: async () => {},
    },
    captions: { deleteForUser: async () => {} },
    quota: { reserve: async () => {}, record: async () => {}, usedToday: async () => 0 },
    fetch: fetchImpl,
    clientId: googleEnv.GOOGLE_CLIENT_ID,
    clientSecret: googleEnv.GOOGLE_CLIENT_SECRET,
  });
}

const okToken = (body: Record<string, unknown>) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;

const GOOGLE_KID = "test-google-key";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const googlePublicJwk = {
  ...(publicKey.export({ format: "jwk" }) as Record<string, unknown>),
  kid: GOOGLE_KID,
  alg: "RS256",
  use: "sig",
};

function googleIdToken(claims: Record<string, unknown>) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = `${encode({ alg: "RS256", typ: "JWT", kid: GOOGLE_KID })}.${encode(claims)}`;
  const signature = sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
  return `${input}.${signature}`;
}

function googleClaims(over: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: "https://accounts.google.com",
    aud: googleEnv.GOOGLE_CLIENT_ID,
    sub: "google-sub-1",
    email: "ada@example.com",
    email_verified: true,
    name: "Ada",
    picture: "https://example.com/ada.png",
    iat: now,
    exp: now + 3600,
    ...over,
  };
}

/** Serves Google's certs and token endpoints from memory; any other request fails the test. */
function mockGoogleFetch(refreshResponse: Record<string, unknown> = {}) {
  const calls: { url: string; body: string | null }[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const body =
      typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : null;
    calls.push({ url, body });
    if (url === "https://www.googleapis.com/oauth2/v3/certs") {
      return new Response(JSON.stringify({ keys: [googlePublicJwk] }), {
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

async function signedInUser(auth: ReturnType<typeof createAuth>, email = "ada@example.com") {
  const up = await auth.api.signUpEmail({ body: { name: "Ada", email, password: "correct horse" } });
  const res = await auth.api.signInEmail({ body: { email, password: "correct horse" }, asResponse: true });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  return { headers: new Headers({ cookie }), userId: up.user.id };
}

async function linkGoogle(
  auth: ReturnType<typeof createAuth>,
  headers: Headers,
  tokens: { accessToken: string; refreshToken: string; sub?: string },
) {
  await auth.api.linkSocialAccount({
    headers,
    body: {
      provider: "google",
      idToken: {
        token: googleIdToken(googleClaims({ sub: tokens.sub ?? "google-sub-1" })),
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      },
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createAuth (in-memory database)", () => {
  it("signs a user up with email + password, signs them in and resolves the session from the cookie", async () => {
    const auth = memoryAuth();
    const up = await auth.api.signUpEmail({ body: { name: "Ada", email: "Ada@Example.com", password: "correct horse" } });
    expect(up.user.email).toBe("ada@example.com");

    const res = await auth.api.signInEmail({ body: { email: "ada@example.com", password: "correct horse" }, asResponse: true });
    expect(res.status).toBe(200);
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
    expect(cookie).toContain("session_token");

    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.id).toBe(up.user.id);
    expect(await auth.api.getSession({ headers: new Headers() })).toBeNull();
  });

  it("rejects a wrong password and a too-short one", async () => {
    const auth = memoryAuth();
    await auth.api.signUpEmail({ body: { name: "Ada", email: "ada@example.com", password: "correct horse" } });
    await expect(auth.api.signInEmail({ body: { email: "ada@example.com", password: "wrong password" } })).rejects.toThrow();
    await expect(auth.api.signUpEmail({ body: { name: "B", email: "b@example.com", password: "short" } })).rejects.toThrow();
  });

  it("does not offer reset or verification emails", () => {
    const opts = memoryAuth().options.emailAndPassword as Record<string, unknown>;
    expect(opts.enabled).toBe(true);
    expect(opts.sendResetPassword).toBeUndefined();
    expect(opts.requireEmailVerification).toBeFalsy();
  });
});

describe("OAuth token encryption", () => {
  it("createAuth enables Better Auth's encryptOAuthTokens option using the server env secret", () => {
    const auth = memoryAuth();
    expect(auth.options.account?.encryptOAuthTokens).toBe(true);
    expect(auth.options.secret).toBe(env.BETTER_AUTH_SECRET);
  });

  it("linking a Google account with the in-memory adapter stores encrypted access and refresh tokens that the shared helper decrypts", async () => {
    const { auth, db } = googleAuth();
    const { headers } = await signedInUser(auth);
    mockGoogleFetch();

    await linkGoogle(auth, headers, { accessToken: "ya29.plain-access", refreshToken: "1//plain-refresh" });

    const row = db.account.find((a) => a.providerId === "google");
    expect(row).toBeDefined();
    const storedAccess = String(row!.accessToken);
    const storedRefresh = String(row!.refreshToken);
    expect(storedAccess).not.toContain("ya29.plain-access");
    expect(storedRefresh).not.toContain("1//plain-refresh");
    expect(isTokenCiphertext(storedAccess)).toBe(true);
    expect(isTokenCiphertext(storedRefresh)).toBe(true);
    expect(await decryptToken(storedAccess, env)).toEqual({ value: "ya29.plain-access", legacy: false });
    expect(await decryptToken(storedRefresh, env)).toEqual({ value: "1//plain-refresh", legacy: false });
  });

  it("updating a linked account's tokens through Better Auth stores fresh ciphertext rather than plaintext", async () => {
    const { auth, db } = googleAuth();
    const { headers } = await signedInUser(auth);
    const { calls } = mockGoogleFetch({
      access_token: "ya29.refreshed-access",
      refresh_token: "1//rotated-refresh",
      expires_in: 3600,
      token_type: "Bearer",
    });

    await linkGoogle(auth, headers, { accessToken: "ya29.plain-access", refreshToken: "1//plain-refresh" });
    const linked = db.account.find((a) => a.providerId === "google")!;
    const beforeAccess = String(linked.accessToken);
    const beforeRefresh = String(linked.refreshToken);

    await auth.api.refreshToken({ headers, body: { accountId: linked.id } });

    // The provider received the decrypted original refresh token, not ciphertext.
    const tokenCall = calls.find((c) => c.url === "https://oauth2.googleapis.com/token");
    expect(tokenCall?.body).toContain("refresh_token=1%2F%2Fplain-refresh");

    const updated = db.account.find((a) => a.id === linked.id)!;
    const afterAccess = String(updated.accessToken);
    const afterRefresh = String(updated.refreshToken);
    expect(afterAccess).not.toBe(beforeAccess);
    expect(afterRefresh).not.toBe(beforeRefresh);
    expect(afterAccess).not.toContain("ya29.refreshed-access");
    expect(afterRefresh).not.toContain("1//rotated-refresh");
    expect(isTokenCiphertext(afterAccess)).toBe(true);
    expect(isTokenCiphertext(afterRefresh)).toBe(true);
    expect(await decryptToken(afterAccess, env)).toEqual({ value: "ya29.refreshed-access", legacy: false });
    expect(await decryptToken(afterRefresh, env)).toEqual({ value: "1//rotated-refresh", legacy: false });
  });

  it("reads a pre-existing plaintext Google account row with YouTube scopes through auth and encrypts its next token update", async () => {
    const { auth, db } = googleAuth();
    const { headers, userId } = await signedInUser(auth);
    const legacyAccess = "ya29.legacy-plain-access";
    const legacyRefresh = "1//legacy-plain-refresh";
    db.account.push({
      id: "legacy-google-account",
      userId,
      providerId: "google",
      accountId: "google-sub-legacy",
      accessToken: legacyAccess,
      refreshToken: legacyRefresh,
      accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      refreshTokenExpiresAt: null,
      scope: ["openid", "email", ...YT_SCOPES].join(","),
      idToken: null,
      password: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const { calls } = mockGoogleFetch({
      access_token: "ya29.updated-access",
      refresh_token: "1//updated-refresh",
      expires_in: 3600,
      token_type: "Bearer",
    });

    const token = await auth.api.getAccessToken({ headers, body: { accountId: "legacy-google-account" } });
    expect(token.accessToken).toBe(legacyAccess);
    expect(token.scopes).toEqual(expect.arrayContaining([...YT_SCOPES]));

    await auth.api.refreshToken({ headers, body: { accountId: "legacy-google-account" } });

    const tokenCall = calls.find((c) => c.url === "https://oauth2.googleapis.com/token");
    expect(tokenCall?.body).toContain("refresh_token=1%2F%2Flegacy-plain-refresh");

    const updated = db.account.find((a) => a.id === "legacy-google-account")!;
    const storedAccess = String(updated.accessToken);
    const storedRefresh = String(updated.refreshToken);
    expect(storedAccess).not.toContain("ya29.updated-access");
    expect(storedRefresh).not.toContain("1//updated-refresh");
    expect(isTokenCiphertext(storedAccess)).toBe(true);
    expect(isTokenCiphertext(storedRefresh)).toBe(true);
    expect(await decryptToken(storedAccess, env)).toEqual({ value: "ya29.updated-access", legacy: false });
    expect(await decryptToken(storedRefresh, env)).toEqual({ value: "1//updated-refresh", legacy: false });
  });

  it("uses only the server env secret, never NEXT_PUBLIC_*, and keeps email/password sign-in and sessions working", async () => {
    const publicSecretName = ["NEXT", "PUBLIC", "BETTER_AUTH_SECRET"].join("_");
    const publicSecret = "public-secret-that-must-never-be-used-for-tokens";
    const db = emptyDb();
    const auth = createAuth(memoryAdapter(db), {
      ...googleEnv,
      [publicSecretName]: publicSecret,
    });
    expect(auth.options.secret).toBe(env.BETTER_AUTH_SECRET);
    expect(auth.options.secret).not.toBe(publicSecret);

    const { headers, userId } = await signedInUser(auth);
    mockGoogleFetch();
    await linkGoogle(auth, headers, { accessToken: "ya29.plain-access", refreshToken: "1//plain-refresh" });

    const row = db.account.find((a) => a.providerId === "google")!;
    const storedAccess = String(row.accessToken);
    expect(isTokenCiphertext(storedAccess)).toBe(true);
    expect(await decryptToken(storedAccess, env)).toEqual({ value: "ya29.plain-access", legacy: false });
    await expect(decryptToken(storedAccess, { BETTER_AUTH_SECRET: publicSecret })).rejects.toMatchObject({
      name: "TokenDecryptionError",
    });

    const session = await auth.api.getSession({ headers });
    expect(session?.user.id).toBe(userId);
  });

  it("createYoutubeAccount reads auth-encrypted rows decrypted, refreshes with the plaintext refresh token, and stores ciphertext auth can read", async () => {
    const { auth, db } = googleAuth();
    const { headers, userId } = await signedInUser(auth);
    mockGoogleFetch();
    await linkGoogle(auth, headers, { accessToken: "ya29.plain-access", refreshToken: "1//plain-refresh" });

    const linked = db.account.find((a) => a.providerId === "google")!;
    expect(isTokenCiphertext(String(linked.accessToken))).toBe(true);
    // linkSocialAccount with an idToken doesn't pass scopes; the OAuth callback stores the YouTube scopes it granted.
    linked.scope = ["openid", "email", ...YT_SCOPES].join(",");
    const ytFetch = okToken({ access_token: "ya29.yt-refreshed", expires_in: 3600 });
    const yt = youtubeAccountWith(mongoTokenStore(mongoLikeAccountDb(db.account), googleEnv), ytFetch);

    // A fresh access token read from the encrypted row is decrypted before use.
    expect(await yt.accessToken(userId)).toBe("ya29.plain-access");
    expect(ytFetch).not.toHaveBeenCalled();

    // Once expired, the refresh call sends the decrypted refresh token and saves new ciphertext.
    linked.accessTokenExpiresAt = new Date(Date.now() - 1000);
    expect(await yt.accessToken(userId)).toBe("ya29.yt-refreshed");
    const [, init] = (ytFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(new URLSearchParams(String(init.body)).get("refresh_token")).toBe("1//plain-refresh");

    const storedAccess = String(linked.accessToken);
    expect(isTokenCiphertext(storedAccess)).toBe(true);
    expect(await decryptToken(storedAccess, env)).toEqual({ value: "ya29.yt-refreshed", legacy: false });

    // Better Auth's own read path decrypts the ciphertext mongoTokenStore wrote.
    const token = await auth.api.getAccessToken({ headers, body: { accountId: linked.id } });
    expect(token.accessToken).toBe("ya29.yt-refreshed");
  });

  it("mongoTokenStore reads a pre-existing plaintext YouTube row and encrypts its next refresh", async () => {
    const { auth, db } = googleAuth();
    const { userId } = await signedInUser(auth);
    const legacyAccess = "ya29.legacy-plain-access";
    const legacyRefresh = "1//legacy-plain-refresh";
    db.account.push({
      id: "legacy-google-account",
      userId,
      providerId: "google",
      accountId: "google-sub-legacy",
      accessToken: legacyAccess,
      refreshToken: legacyRefresh,
      accessTokenExpiresAt: new Date(Date.now() - 1000),
      refreshTokenExpiresAt: null,
      scope: ["openid", "email", ...YT_SCOPES].join(","),
      idToken: null,
      password: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const store = mongoTokenStore(mongoLikeAccountDb(db.account), googleEnv);
    expect(await store.get(userId)).toMatchObject({ accessToken: legacyAccess, refreshToken: legacyRefresh });

    const ytFetch = okToken({ access_token: "ya29.legacy-updated", expires_in: 3600 });
    const yt = youtubeAccountWith(store, ytFetch);
    expect(await yt.accessToken(userId)).toBe("ya29.legacy-updated");
    const [, init] = (ytFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(new URLSearchParams(String(init.body)).get("refresh_token")).toBe(legacyRefresh);

    const raw = db.account.find((a) => a.id === "legacy-google-account")!;
    const storedAccess = String(raw.accessToken);
    expect(storedAccess).not.toContain("ya29.legacy-updated");
    expect(isTokenCiphertext(storedAccess)).toBe(true);
    expect(await decryptToken(storedAccess, env)).toEqual({ value: "ya29.legacy-updated", legacy: false });
  });

  it("runs token encryption tests on the in-memory adapter and makes no network calls", async () => {
    const { auth, db } = googleAuth();
    const { headers } = await signedInUser(auth);
    const { calls } = mockGoogleFetch();
    await linkGoogle(auth, headers, { accessToken: "ya29.plain-access", refreshToken: "1//plain-refresh" });

    // Any request outside the two mocked Google endpoints would have thrown in mockGoogleFetch.
    for (const call of calls) {
      expect(["https://www.googleapis.com/oauth2/v3/certs", "https://oauth2.googleapis.com/token"]).toContain(call.url);
    }
    const row = db.account.find((a) => a.providerId === "google")!;
    expect(isTokenCiphertext(String(row.accessToken))).toBe(true);
  });
});

describe("config helpers", () => {
  it("enables Google only when both values are set", () => {
    expect(googleProviderFromEnv({})).toEqual({});
    expect(googleProviderFromEnv({ GOOGLE_CLIENT_ID: "id" })).toEqual({});
    expect(googleProviderFromEnv({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s" })).toEqual({
      google: { clientId: "id", clientSecret: "s", accessType: "offline" },
    });
  });

  it("trusts the configured URL and Vercel's deployment hosts, as https origins", () => {
    expect(trustedOriginsFromEnv({})).toEqual([]);
    expect(
      trustedOriginsFromEnv({
        BETTER_AUTH_URL: "https://tubecheck.vercel.app/",
        VERCEL_URL: "tubecheck-git-abc.vercel.app",
        VERCEL_BRANCH_URL: "tubecheck-git-abc.vercel.app",
      }),
    ).toEqual(["https://tubecheck.vercel.app", "https://tubecheck-git-abc.vercel.app"]);
  });
});
