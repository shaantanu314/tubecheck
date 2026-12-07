import type { Db } from "mongodb";
import { NextResponse } from "next/server";
import { z } from "zod";
import { channelIdSchema } from "./scanTypes";
import { UnauthorizedError, type SessionUser } from "./session";
import { sameOrigin } from "./youtubeConnectHandler";

/**
 * Server only. The Pro waitlist: a signed-in user joins once, with an explicit consent checkbox. Only the account's
 * email (taken from the session, never from the request body), the channel they were looking at and the time are kept.
 * No payment, no price, no plan: Pro doesn't exist yet (CLAUDE.md §5).
 */

export type WaitlistEntry = { userId: string; channelId: string; email: string; consentAt: Date };

export type WaitlistStore = {
  /** One entry per user. `created` is false when the user was already on the list (nothing is changed then). */
  add(entry: WaitlistEntry): Promise<{ created: boolean }>;
  has(userId: string): Promise<boolean>;
};

export function mongoWaitlistStore(db: Db): WaitlistStore {
  const col = db.collection<WaitlistEntry>("waitlist");
  return {
    async add(entry) {
      try {
        const res = await col.updateOne({ userId: entry.userId }, { $setOnInsert: entry }, { upsert: true });
        return { created: res.upsertedCount === 1 };
      } catch (err) {
        if ((err as { code?: number }).code === 11000) return { created: false }; // two joins at the same moment
        throw err;
      }
    },
    async has(userId) {
      return (await col.countDocuments({ userId }, { limit: 1 })) > 0;
    },
  };
}

export type WaitlistDeps = {
  requireUser(headers: Headers): Promise<SessionUser>;
  store(): Promise<WaitlistStore>;
  now?: () => Date;
};

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** The body has to say yes to the consent box: `false` or a missing field is refused. */
export const joinWaitlistSchema = z.object({ channelId: channelIdSchema, consent: z.literal(true) });

const MAX_BODY_BYTES = 1_024;

/** GET → { joined } for the signed-in user. POST { channelId, consent: true } → joins (once). */
export async function handleWaitlist(request: Request, deps: WaitlistDeps): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (method === "POST" && !sameOrigin(request)) return json({ error: "Request not allowed." }, 403);
  try {
    const user = await deps.requireUser(request.headers);
    const store = await deps.store();
    if (method === "GET") return json({ joined: await store.has(user.id) });

    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json({ error: "Request too large." }, 413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ error: "We couldn't read that request." }, 400);
    }
    const parsed = joinWaitlistSchema.safeParse(body);
    if (!parsed.success) return json({ error: "Tick the box to say you agree, then join the waitlist." }, 400);
    const { created } = await store.add({ userId: user.id, channelId: parsed.data.channelId, email: user.email, consentAt: (deps.now ?? (() => new Date()))() });
    return json({ joined: true, created }, created ? 201 : 200);
  } catch (err) {
    if (err instanceof UnauthorizedError) return json({ error: err.message }, 401);
    return json({ error: "We couldn't reach the waitlist right now. Please try again." }, 503);
  }
}
