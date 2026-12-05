import { getDb } from "./db";
import { createUserLimiter, mongoCounterStore } from "./rateLimit";
import { mongoScanStore } from "./scans";
import { SCAN_LIMITS } from "./scanTypes";
import type { ScanApiDeps } from "./scansHandler";
import { requireUser } from "./session";

/** Production wiring shared by the scan routes and the dashboard pages. */
export const scanApiDeps: ScanApiDeps = {
  requireUser: (headers) => requireUser(headers),
  store: async () => mongoScanStore(await getDb()),
  limitSaves: async (userId) =>
    createUserLimiter({
      store: mongoCounterStore(await getDb()),
      scope: "save-scan",
      limit: SCAN_LIMITS.savesPerHour,
      noun: "saved scans",
    }).check(userId),
};
