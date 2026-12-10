import { createHash } from "node:crypto";
import type { Db } from "mongodb";

/**
 * Server only. Protects the shared YouTube quota (10,000 units/day) behind `/api/channel`.
 *
 * - Per-IP fixed window: 20 uncached lookups per hour. Only a SHA-256 hash of the IP is stored.
 * - Global daily guard: a configurable cap on uncached lookups per UTC day.
 *
 * Counters live in the `rate_limits` collection (TTL index on `expiresAt`, see db.ts) and are bumped
 * with one atomic `findOneAndUpdate` + `$inc`, so concurrent serverless invocations can't undercount.
 * Cache hits never reach this code: the limiter runs only after a cache miss, just before YouTube is called.
 */

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
export const DEFAULT_PER_IP_LIMIT = 20; // uncached lookups per IP per hour
export const DEFAULT_DAILY_CAP = 3000; // uncached lookups per UTC day, all visitors

export class RateLimitError extends Error {
  readonly status = 429;
  constructor(
    message: string,
    readonly retryAfterSec: number,
  ) {
    super(message);
    this.name = "RateLimitError";
  }
}

/** Atomically adds 1 to the counter `key` (creating it with the given expiry) and returns the new value. */
export type CounterStore = {
  increment(key: string, expiresAt: Date): Promise<number>;
};

type CounterDoc = { _id: string; count: number; expiresAt: Date };

export function mongoCounterStore(db: Db): CounterStore {
  const col = db.collection<CounterDoc>("rate_limits");
  return {
    async increment(key, expiresAt) {
      const doc = await col.findOneAndUpdate(
        { _id: key },
        { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
        { upsert: true, returnDocument: "after" },
      );
      return doc?.count ?? 1;
    },
  };
}

/** SHA-256 hex of the IP. The raw IP is never stored or logged. */
export function hashIp(ip: string): string {
  return createHash("sha256").update(ip).digest("hex");
}

/** First entry of x-forwarded-for (the client, as set by Vercel's proxy), else x-real-ip, else "unknown". */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}

/** Reads the optional LOOKUP_DAILY_CAP env var; anything that isn't a positive integer means the default. */
export function dailyCapFromEnv(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.LOOKUP_DAILY_CAP);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_DAILY_CAP;
}

export type LookupLimiter = {
  /** Counts one uncached lookup for this IP. Throws RateLimitError when a limit is exceeded. */
  check(ip: string): Promise<void>;
};

export function createLookupLimiter(opts: {
  store: CounterStore;
  now?: () => number;
  perIpLimit?: number;
  dailyCap?: number;
  /** Counter key prefix, so another feature (e.g. "ai") gets its own budget. Default: the channel lookups'. */
  scope?: string;
  /** What is being counted, used in the error text. Default "channel lookups". */
  noun?: string;
}): LookupLimiter {
  const { store, now = Date.now, perIpLimit = DEFAULT_PER_IP_LIMIT, dailyCap = DEFAULT_DAILY_CAP } = opts;
  const keyPrefix = opts.scope ? `${opts.scope}:` : "";
  const noun = opts.noun ?? "channel lookups";
  return {
    async check(ip) {
      const t = now();

      // Per IP first, so a blocked visitor never uses up the shared daily budget.
      const hourStart = Math.floor(t / HOUR_MS) * HOUR_MS;
      const ipCount = await store.increment(`${keyPrefix}ip:${hashIp(ip)}:${hourStart}`, new Date(hourStart + 2 * HOUR_MS));
      if (ipCount > perIpLimit) {
        const retryAfterSec = Math.max(1, Math.ceil((hourStart + HOUR_MS - t) / 1000));
        const minutes = Math.ceil(retryAfterSec / 60);
        throw new RateLimitError(
          `You've reached the limit of ${perIpLimit} ${noun} per hour. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
          retryAfterSec,
        );
      }

      const dayStart = Math.floor(t / DAY_MS) * DAY_MS;
      const dayCount = await store.increment(`${keyPrefix}day:${dayStart}`, new Date(dayStart + 2 * DAY_MS));
      if (dayCount > dailyCap) {
        throw new RateLimitError(
          "Daily limit reached, try again tomorrow",
          Math.max(1, Math.ceil((dayStart + DAY_MS - t) / 1000)),
        );
      }
    },
  };
}

/** Per-user fixed hourly window, for signed-in actions (saving scans). Keys never contain anything but the opaque user id. */
export function createUserLimiter(opts: {
  store: CounterStore;
  scope: string;
  limit: number;
  noun: string;
  now?: () => number;
}): { check(userId: string): Promise<void> } {
  const { store, scope, limit, noun, now = Date.now } = opts;
  return {
    async check(userId) {
      const t = now();
      const hourStart = Math.floor(t / HOUR_MS) * HOUR_MS;
      const count = await store.increment(`user:${scope}:${userId}:${hourStart}`, new Date(hourStart + 2 * HOUR_MS));
      if (count > limit) {
        const retryAfterSec = Math.max(1, Math.ceil((hourStart + HOUR_MS - t) / 1000));
        const minutes = Math.ceil(retryAfterSec / 60);
        throw new RateLimitError(
          `You've reached the limit of ${limit} ${noun} per hour. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
          retryAfterSec,
        );
      }
    },
  };
}

/**
 * Daily cap only, counted under `<scope>:day:` so it is the very same counter as the one createLookupLimiter keeps for
 * that scope. Lets a second route (for example /api/realism) share the AI budget without touching the first route's
 * per-IP counters.
 */
export function createDailyLimiter(opts: {
  store: CounterStore;
  scope: string;
  cap: number;
  now?: () => number;
}): { check(): Promise<void> } {
  const { store, scope, cap, now = Date.now } = opts;
  return {
    async check() {
      const t = now();
      const dayStart = Math.floor(t / DAY_MS) * DAY_MS;
      const dayCount = await store.increment(`${scope}:day:${dayStart}`, new Date(dayStart + 2 * DAY_MS));
      if (dayCount > cap) {
        throw new RateLimitError("Daily limit reached, try again tomorrow", Math.max(1, Math.ceil((dayStart + DAY_MS - t) / 1000)));
      }
    },
  };
}
