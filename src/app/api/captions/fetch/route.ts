import { getCaptionFetcher, getDeepAuditSlots, limitCaptionRequests } from "@/lib/captionServer";
import { handleCaptionFetch } from "@/lib/captionHandler";
import { requireUser } from "@/lib/session";

// Up to 10 videos per request, two YouTube calls each.
export const maxDuration = 60;

export const POST = (request: Request) => handleCaptionFetch(request, { requireUser, fetcher: getCaptionFetcher, limitRequests: limitCaptionRequests, deepAudit: getDeepAuditSlots });
