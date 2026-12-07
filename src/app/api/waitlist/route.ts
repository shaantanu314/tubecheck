import { getDb } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { handleWaitlist, mongoWaitlistStore } from "@/lib/waitlist";

const deps = { requireUser, store: async () => mongoWaitlistStore(await getDb()) };

export const GET = (request: Request) => handleWaitlist(request, deps);
export const POST = (request: Request) => handleWaitlist(request, deps);
