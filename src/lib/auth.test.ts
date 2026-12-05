// @vitest-environment node
import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it } from "vitest";
import { createAuth, googleProviderFromEnv, trustedOriginsFromEnv } from "./auth";

const env = {
  BETTER_AUTH_SECRET: "test-secret-that-is-at-least-32-characters-long",
  BETTER_AUTH_URL: "http://localhost:3000",
};

function memoryAuth(over: Record<string, string> = {}) {
  const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [] };
  return createAuth(memoryAdapter(db), { ...env, ...over });
}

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
