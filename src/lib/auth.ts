import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";
import { getClient, getDb } from "./db";

/**
 * Server only. Better Auth with email + password and Google sign-in, storing users in this product's own
 * MongoDB database through `src/lib/db.ts`. Never import this from a "use client" file.
 *
 * Nothing connects at import or build time: the instance is created on first use (`getAuth()`).
 */

type Env = Record<string, string | undefined>;

/** Origins allowed to call the auth API: the configured URL plus Vercel's deployment URLs (previews). */
export function trustedOriginsFromEnv(env: Env = process.env): string[] {
  const out = new Set<string>();
  for (const v of [env.BETTER_AUTH_URL, env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL]) {
    const host = v?.trim();
    if (!host) continue;
    out.add(/^https?:\/\//.test(host) ? host.replace(/\/+$/, "") : `https://${host}`);
  }
  return [...out];
}

/** Google is switched on only when both values exist, so a missing one never breaks email sign-in. */
export function googleProviderFromEnv(env: Env = process.env) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  // "offline" asks Google for a refresh token, which owner features (YouTube API calls later) need.
  return clientId && clientSecret ? { google: { clientId, clientSecret, accessType: "offline" as const } } : {};
}

/** The Better Auth options, with the database passed in so tests can use an in-memory one. */
export function createAuth(database: Parameters<typeof betterAuth>[0]["database"], env: Env = process.env) {
  return betterAuth({
    database,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: trustedOriginsFromEnv(env),
    // No password-reset or verification email yet: there is no RESEND_API_KEY (see the sign-in page).
    emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128 },
    socialProviders: googleProviderFromEnv(env),
    // "Connect YouTube" links the Google account that owns the channel (with extra scopes) to the signed-in user.
    // It may use a different email than the sign-in one, and it only ever attaches to the signed-in user.
    account: { encryptOAuthTokens: true, accountLinking: { enabled: true, allowDifferentEmails: true, trustedProviders: ["google"] } },
  });
}

export type Auth = ReturnType<typeof createAuth>;

const g = globalThis as typeof globalThis & { __tubecheckAuth?: Promise<Auth> };

export function getAuth(): Promise<Auth> {
  if (!g.__tubecheckAuth) {
    const pending = (async () => {
      const db = await getDb();
      const client = await getClient();
      // Atlas is a replica set, so pass the client: transactions are on.
      return createAuth(mongodbAdapter(db, { client }));
    })();
    g.__tubecheckAuth = pending;
    // Don't cache a failed start (missing env, unreachable database).
    pending.catch(() => {
      if (g.__tubecheckAuth === pending) g.__tubecheckAuth = undefined;
    });
  }
  return g.__tubecheckAuth;
}
