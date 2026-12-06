import { nextQuotaReset, pacificDay, type QuotaStore } from "./quota";

/**
 * Per-user limits for the transcript feature. The YouTube budget and the database are shared by everyone, so one
 * signed-in account must not be able to use them up (CLAUDE.md §3: no row-level security, so limits live here).
 */
export const CAPTION_LIMITS = {
  /** POST /api/captions/fetch calls per user per hour (counted before the body is read). */
  requestsPerHour: 30,
  /** YouTube API units one user may reserve per Pacific day: a third of the default 9,000-unit app budget. */
  unitsPerUserPerDay: 3_000,
  /** Cached transcripts per user. */
  maxCachedVideos: 300,
  /** Cached transcript text per user (bytes), whatever the number of videos. */
  maxCachedBytes: 20_000_000,
} as const;

/** The user has used their own share of today's YouTube budget. */
export class UserBudgetError extends Error {
  readonly status = 429;
  constructor(
    readonly retryAt: Date,
    unitsPerDay: number,
  ) {
    super(
      `You've used your share of today's YouTube budget (${unitsPerDay.toLocaleString("en-GB")} units a day). It resets at ${retryAt.toISOString().slice(11, 16)} UTC; transcripts already fetched are still available.`,
    );
    this.name = "UserBudgetError";
  }
}

/** The user's transcript cache is full (too many videos or too much text). */
export class TranscriptLimitError extends Error {
  constructor() {
    super(
      `Your transcript cache is full (${CAPTION_LIMITS.maxCachedVideos} videos or ${CAPTION_LIMITS.maxCachedBytes / 1_000_000} MB). Disconnect YouTube on your dashboard to clear it, then fetch again.`,
    );
    this.name = "TranscriptLimitError";
  }
}

export type UserBudget = {
  /** Spends `units` of this user's daily share or throws UserBudgetError. */
  reserve(userId: string, units: number): Promise<void>;
};

/** One counter per user and Pacific day, in the same store as the app-wide ledger (keys can't collide: they start with "user:"). */
export function createUserBudget(opts: { store: QuotaStore; unitsPerDay?: number; now?: () => number }): UserBudget {
  const { store, unitsPerDay = CAPTION_LIMITS.unitsPerUserPerDay, now = Date.now } = opts;
  return {
    async reserve(userId, units) {
      const t = now();
      const { ok } = await store.tryAdd(`user:${userId}:${pacificDay(t)}`, units, unitsPerDay);
      if (!ok) throw new UserBudgetError(nextQuotaReset(t), unitsPerDay);
    },
  };
}
