import { getAuth } from "@/lib/auth";

/** Better Auth's HTTP API (sign-in, sign-up, sign-out, session, Google callback). */
async function handle(request: Request): Promise<Response> {
  try {
    return await (await getAuth()).handler(request);
  } catch {
    return Response.json({ error: "Sign-in isn't available right now. Please try again later." }, { status: 503 });
  }
}

export const GET = handle;
export const POST = handle;
