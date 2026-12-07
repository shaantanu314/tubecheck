import { NextResponse } from "next/server";
import { updateActionItemSchema } from "./actionItems";
import { RateLimitError } from "./rateLimit";
import { ChannelLimitError, StorageLimitError, type ScanStore } from "./scans";
import { channelIdSchema, deepAuditPatchSchema, SCAN_LIMITS, saveScanSchema, scanIdSchema } from "./scanTypes";
import { UnauthorizedError } from "./session";

/** Server only. The logic behind /api/scans and /api/channels, with its dependencies injectable for tests. */

export type ScanApiDeps = {
  /** The signed-in user for these headers; throws UnauthorizedError when signed out. */
  requireUser(headers: Headers): Promise<{ id: string }>;
  store(): Promise<ScanStore>;
  /** Counts one save for this user; throws RateLimitError over the limit. Omitted in tests that don't exercise it. */
  limitSaves?(userId: string): Promise<void>;
};

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function readLimited(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  const text = await request.text();
  return new TextEncoder().encode(text).length > max ? null : text;
}

function failure(err: unknown): Response {
  if (err instanceof UnauthorizedError) return json({ error: err.message }, 401);
  if (err instanceof ChannelLimitError) return json({ error: err.message }, 409);
  if (err instanceof StorageLimitError) return json({ error: err.message }, 413);
  if (err instanceof RateLimitError) {
    return NextResponse.json(
      { error: err.message },
      { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(err.retryAfterSec) } },
    );
  }
  return json({ error: "We couldn't reach your saved scans right now. Please try again." }, 503);
}

export async function handleSaveScan(request: Request, deps: ScanApiDeps): Promise<Response> {
  try {
    const user = await deps.requireUser(request.headers); // signed-out requests stop here, before anything is read
    await deps.limitSaves?.(user.id); // before the body is read or parsed; a limiter outage fails closed (503)
    const text = await readLimited(request, SCAN_LIMITS.maxBodyBytes);
    if (text === null) return json({ error: "That scan is too large to save." }, 413);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return json({ error: "We couldn't read that request." }, 400);
    }
    const parsed = saveScanSchema.safeParse(raw);
    if (!parsed.success) return json({ error: "That scan doesn't look right, so it wasn't saved." }, 400);
    const saved = await (await deps.store()).save(user.id, parsed.data);
    return json(saved, 201);
  } catch (err) {
    return failure(err);
  }
}

export async function handleDeleteScan(request: Request, scanId: string, deps: ScanApiDeps): Promise<Response> {
  try {
    const user = await deps.requireUser(request.headers);
    if (!scanIdSchema.safeParse(scanId).success) return json({ error: "Scan not found." }, 404);
    const deleted = await (await deps.store()).deleteScan(user.id, scanId);
    return deleted ? json({ ok: true }) : json({ error: "Scan not found." }, 404);
  } catch (err) {
    return failure(err);
  }
}

export async function handleRemoveChannel(request: Request, channelId: string, deps: ScanApiDeps): Promise<Response> {
  try {
    const user = await deps.requireUser(request.headers);
    if (!channelIdSchema.safeParse(channelId).success) return json({ error: "Channel not found." }, 404);
    const removed = await (await deps.store()).removeChannel(user.id, channelId);
    return removed ? json({ ok: true }) : json({ error: "Channel not found." }, 404);
  } catch (err) {
    return failure(err);
  }
}

export async function handleUpdateActionItem(request: Request, itemId: string, deps: ScanApiDeps): Promise<Response> {
  try {
    const user = await deps.requireUser(request.headers);
    if (!scanIdSchema.safeParse(itemId).success) return json({ error: "Action item not found." }, 404);
    const text = await readLimited(request, 5_000);
    if (text === null) return json({ error: "That update is too large." }, 413);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return json({ error: "We couldn't read that request." }, 400);
    }
    const parsed = updateActionItemSchema.safeParse(raw);
    if (!parsed.success) return json({ error: "That update doesn't look right." }, 400);
    const item = await (await deps.store()).updateActionItem(user.id, itemId, parsed.data);
    return item ? json({ item }) : json({ error: "Action item not found." }, 404);
  } catch (err) {
    return failure(err);
  }
}

/** PATCH /api/scans/<id> { deepAudit: [≤5 video ids] }: updates the selection saved with this user's scan. */
export async function handleSetDeepAudit(request: Request, scanId: string, deps: ScanApiDeps): Promise<Response> {
  try {
    const user = await deps.requireUser(request.headers);
    if (!scanIdSchema.safeParse(scanId).success) return json({ error: "Scan not found." }, 404);
    const text = await readLimited(request, 4_096);
    if (text === null) return json({ error: "That request is too large." }, 413);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return json({ error: "We couldn't read that request." }, 400);
    }
    const parsed = deepAuditPatchSchema.safeParse(raw);
    if (!parsed.success) return json({ error: "That selection doesn't look right." }, 400);
    const ok = await (await deps.store()).setDeepAudit(user.id, scanId, parsed.data.deepAudit);
    return ok ? json({ ok: true }) : json({ error: "Scan not found." }, 404);
  } catch (err) {
    return failure(err);
  }
}
