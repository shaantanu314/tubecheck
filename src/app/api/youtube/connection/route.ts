import { requireUser } from "@/lib/session";
import { getYoutubeAccount } from "@/lib/youtubeAccountServer";
import { handleConnectionRequest } from "@/lib/youtubeConnectHandler";

const deps = { requireUser, account: getYoutubeAccount };

export const GET = (request: Request) => handleConnectionRequest(request, deps);
export const POST = (request: Request) => handleConnectionRequest(request, deps);
export const DELETE = (request: Request) => handleConnectionRequest(request, deps);
