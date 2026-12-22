// @vitest-environment node
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { describe, expect, it } from "vitest";
import { useTestDb } from "@/test/db";
import { createAuth } from "./auth";
import { isTokenCiphertext } from "./tokenCrypto";
import { mongoTokenStore } from "./youtubeAccount";
import { YT_SCOPES } from "./youtubeScopes";

/**
 * The token store must find the rows Better Auth's own Mongo adapter writes (where `account.userId` is an ObjectId).
 * The rows here are created THROUGH Better Auth, not by hand, so a mismatch in id type would fail this test.
 * Runs in CI only (needs MONGODB_URI_TEST).
 */
describe.skipIf(!process.env.MONGODB_URI_TEST)("mongoTokenStore with Better Auth's Mongo adapter", () => {
  const getDb = useTestDb();
  const env = { BETTER_AUTH_SECRET: "test-secret-that-is-at-least-32-characters-long", BETTER_AUTH_URL: "http://localhost:3000" };

  async function setup() {
    const db = getDb();
    const auth = createAuth(mongodbAdapter(db), env);
    const ctx = await auth.$context;
    const email = `u${Math.random().toString(36).slice(2)}@example.com`;
    const { user } = await auth.api.signUpEmail({ body: { name: "Ada", email, password: "correct horse" } });
    const link = (accountId: string, scope: string, refreshToken: string | null) =>
      ctx.internalAdapter.linkAccount({
        userId: user.id,
        providerId: "google",
        accountId,
        accessToken: `access-${accountId}`,
        refreshToken: refreshToken ?? undefined,
        accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
        scope,
      });
    return { db, user, link };
  }

  it("finds the YouTube-scoped row among several Google rows, refreshes that row, and clears only YouTube rows", async () => {
    const { db, user, link } = await setup();
    await link("signin-google", "openid,email,profile", null);
    await link("owner-google", `openid,${YT_SCOPES.join(",")}`, "owner-refresh");
    const store = mongoTokenStore(db);

    const t = await store.get(user.id);
    expect(t?.accessToken).toBe("access-owner-google");
    expect(t?.refreshToken).toBe("owner-refresh");
    expect((await store.allWithYoutube(user.id)).map((r) => r.accessToken)).toEqual(["access-owner-google"]);

    await store.saveAccess(user.id, t!.rowId, "fresh", new Date(Date.now() + 1000));
    expect((await store.get(user.id))?.accessToken).toBe("fresh");

    await store.clear(user.id);
    const rows = await db.collection("account").find({ providerId: "google" }).toArray();
    const signIn = rows.find((r) => r.accountId === "signin-google");
    const owner = rows.find((r) => r.accountId === "owner-google");
    expect(isTokenCiphertext(signIn?.accessToken ?? "")).toBe(true);
    expect(owner).toMatchObject({ accessToken: null, refreshToken: null, scope: null });
    expect(await store.allWithYoutube(user.id)).toEqual([]);
  });

  it("never touches another user's rows", async () => {
    const a = await setup();
    const b = await setup();
    await a.link("ga", `openid,${YT_SCOPES.join(",")}`, "ra");
    await b.link("gb", `openid,${YT_SCOPES.join(",")}`, "rb");
    const store = mongoTokenStore(a.db);
    const mine = await store.get(a.user.id);
    expect(mine?.refreshToken).toBe("ra");
    // Another user's id with my row id changes nothing.
    await store.saveAccess(b.user.id, mine!.rowId, "hijack", new Date());
    expect((await store.get(a.user.id))?.accessToken).toBe("access-ga");
    await store.clear(a.user.id);
    expect((await store.get(b.user.id))?.refreshToken).toBe("rb");
  });
});
