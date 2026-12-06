import { requireUser } from "@/lib/session";
import { handleWatchTime } from "@/lib/watchTimeHandler";
import { getWatchTime } from "@/lib/watchTimeServer";

// Up to 10 Analytics pages, sequentially.
export const maxDuration = 30;

export const POST = (request: Request) => handleWatchTime(request, { requireUser, watchTime: getWatchTime });
