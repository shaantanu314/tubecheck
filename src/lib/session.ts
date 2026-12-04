import { headers as nextHeaders } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "./auth";
import { safeNextPath } from "./nextPath";

/**
 * Server only. The signed-in user for route handlers and server components (wraps `auth.api.getSession`).
 *
 * - Route handlers: `const user = await requireUser(request.headers)`; catch `UnauthorizedError` and answer 401
 *   (`unauthorizedResponse()`), then filter every query on user data by `user.id`.
 * - Server components / pages: `const user = await requirePageUser("/dashboard")` redirects to /sign-in.
 */

export type SessionUser = { id: string; email: string; name: string; image: string | null };

export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor() {
    super("Sign in to continue.");
    this.name = "UnauthorizedError";
  }
}

export function unauthorizedResponse(): Response {
  return Response.json({ error: "Sign in to continue." }, { status: 401 });
}

/** The user for these request headers (the current request's headers when omitted), or null when signed out. */
export async function getSessionUser(requestHeaders?: Headers): Promise<SessionUser | null> {
  // Read the request's headers first: that is what tells Next this render is per-request (not prerendered),
  // so a build with no database configured never tries to start auth.
  const h = requestHeaders ?? (await nextHeaders());
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: h });
  const u = session?.user;
  if (!u?.id) return null;
  return { id: String(u.id), email: u.email, name: u.name, image: u.image ?? null };
}

export async function requireUser(requestHeaders?: Headers): Promise<SessionUser> {
  const user = await getSessionUser(requestHeaders);
  if (!user) throw new UnauthorizedError();
  return user;
}

export async function requirePageUser(returnTo: string): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(safeNextPath(returnTo))}`);
  return user;
}
