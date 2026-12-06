import { NextResponse } from "next/server";
import { z } from "zod";
import { UnauthorizedError, type SessionUser } from "./session";
import type { WatchTime } from "./watchTime";
import { sameOrigin, ytErrorResponse } from "./youtubeConnectHandler";

/**
 * Server only. The logic behind POST /api/youtube/watch-time, with its dependencies injectable for tests.
 *
 *   { channelId, refresh? } → { metrics, videos, totalHours, windowDays, fetchedAt, cached, truncated }
 *
 * Signed-in users only, same origin only, and only for a channel their connected YouTube account owns.
 */

export type WatchTimeHandlerDeps = {
  requireUser(headers: Headers): Promise<SessionUser>;
  watchTime(): Promise<WatchTime>;
};

const Body = z.object({ channelId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), refresh: z.boolean().optional() });

export async function handleWatchTime(request: Request, deps: WatchTimeHandlerDeps): Promise<Response> {
  if (request.method.toUpperCase() !== "POST") return NextResponse.json({ error: "Method not allowed." }, { status: 405 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Request not allowed." }, { status: 403 });
  try {
    const user = await deps.requireUser(request.headers);
    const raw = await request.text();
    let json: unknown;
    try {
      json = raw.length <= 1_024 ? JSON.parse(raw) : null;
    } catch {
      json = null;
    }
    const parsed = Body.safeParse(json);
    if (!parsed.success) return NextResponse.json({ error: "Send a JSON body with a channelId." }, { status: 400 });
    const service = await deps.watchTime();
    return NextResponse.json(await service.get(user.id, parsed.data));
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    const mapped = ytErrorResponse(err);
    if (mapped) return mapped;
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
