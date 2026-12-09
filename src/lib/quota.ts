import type { Db } from "mongodb";
import type { UploadCoverage } from "./youtube";

/**
 * Server only. A ledger of YouTube Data API quota units spent per Pacific-time day (the API's quota resets at
 * midnight Pacific). One app-wide budget (`YT_DAILY_BUDGET`, default 9,000 of the 10,000 free units) is shared by
 * public lookups and owner features, so connected-channel downloads can never starve the public check.
 *
 * `reserve(units)` is one atomic update, so concurrent serverless invocations can't spend the same units twice.
 * Lookups that already existed call `record(units)`: they are never refused here (the API enforces its own cap) but
 * their units count towards the day.
 */

export const DEFAULT_DAILY_BUDGET = 9_000;
export const QUOTA_TIME_ZONE = "America/Los_Angeles";

/** The Pacific calendar day, "YYYY-MM-DD". */
export function pacificDay(at: number | Date): string {
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: QUOTA_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const part = (t: string) => d.find((p) => p.type === t)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** The first instant of the next Pacific day (when the API's quota resets), to the minute. */
export function nextQuotaReset(at: number): Date {
  const today = pacificDay(at);
  let t = Math.floor(at / 60_000) * 60_000;
  // Daylight-saving days are 23 or 25 hours long, so search up to 26 hours ahead, minute by minute.
  for (let i = 0; i < 26 * 60 + 1; i++) {
    t += 60_000;
    if (pacificDay(t) !== today) return new Date(t);
  }
  return new Date(at + 24 * 60 * 60_000);
}

/** "5 Dec, 1:30 pm IST". */
export function formatIst(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(at);
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return `${p("day")} ${p("month")}, ${p("hour")}:${p("minute")} ${p("dayPeriod").toLowerCase()} IST`;
}

export class QuotaExhaustedError extends Error {
  readonly status = 429;
  constructor(readonly retryAt: Date) {
    super(`YouTube's daily quota for this app is used up. Try again after ${formatIst(retryAt)}.`);
    this.name = "QuotaExhaustedError";
  }
}

/** The storage behind the ledger. Tests use a fake; production uses `mongoQuotaStore`. */
export type QuotaStore = {
  /** Adds `units` to the day if the total stays within `budget`. Returns whether it did, and the day's total. */
  tryAdd(day: string, units: number, budget: number): Promise<{ ok: boolean; used: number }>;
  /** Adds `units` whatever the total. */
  add(day: string, units: number): Promise<void>;
  used(day: string): Promise<number>;
};

type DayDoc = { _id: string; used: number; updatedAt: Date };

export function mongoQuotaStore(db: Db): QuotaStore {
  const col = db.collection<DayDoc>("quota_ledger");
  return {
    async tryAdd(day, units, budget) {
      if (units > budget) return { ok: false, used: await this.used(day) };
      // Matches (or creates) the day only while there is room; otherwise nothing matches and the upsert collides
      // with the existing document (duplicate key). That is "refused" only if the day really is full: two first
      // reservations of a day can race to create the document, and the loser gets the same error although there is
      // room. So retry once: if the day is genuinely full the second attempt collides again and we refuse.
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const doc = await col.findOneAndUpdate(
            { _id: day, used: { $lte: budget - units } },
            { $inc: { used: units }, $set: { updatedAt: new Date() } },
            { upsert: true, returnDocument: "after" },
          );
          return { ok: true, used: doc?.used ?? units };
        } catch (err) {
          if ((err as { code?: number }).code !== 11000) throw err;
        }
      }
      return { ok: false, used: await this.used(day) };
    },
    async add(day, units) {
      await col.updateOne({ _id: day }, { $inc: { used: units }, $set: { updatedAt: new Date() } }, { upsert: true });
    },
    async used(day) {
      return (await col.findOne({ _id: day }))?.used ?? 0;
    },
  };
}

export type QuotaLedger = {
  /** Spends `units` or throws QuotaExhaustedError (with the reset time) when the day's budget would be exceeded. */
  reserve(units: number): Promise<void>;
  /** Counts units already spent by a call that was never gated by the ledger. Never throws on a full day. */
  record(units: number): Promise<void>;
  usedToday(): Promise<number>;
};

export function budgetFromEnv(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.YT_DAILY_BUDGET);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_DAILY_BUDGET;
}

export function createQuotaLedger(opts: { store: QuotaStore; budget?: number; now?: () => number }): QuotaLedger {
  const { store, budget = DEFAULT_DAILY_BUDGET, now = Date.now } = opts;
  return {
    async reserve(units) {
      if (!Number.isInteger(units) || units <= 0) throw new Error("units must be a positive integer");
      const t = now();
      const { ok } = await store.tryAdd(pacificDay(t), units, budget);
      if (!ok) throw new QuotaExhaustedError(nextQuotaReset(t));
    },
    async record(units) {
      if (!Number.isInteger(units) || units <= 0) return;
      await store.add(pacificDay(now()), units);
    },
    usedToday: () => store.used(pacificDay(now())),
  };
}

/** Units a public lookup costs: channels.list (1), then one playlistItems and one videos.list call per 50 uploads. */
export function lookupUnits(uploadCount: number): number {
  return 1 + 2 * Math.max(1, Math.ceil(uploadCount / 50));
}

/**
 * Units one uncached lookup spent, given what it covered. Up to 200 uploads this is `lookupUnits`. Beyond that:
 * channels.list (1) + one playlistItems call per 50 IDs listed + one statistics-only videos.list per 50 listed IDs
 * past the newest 200 + one full videos.list per 50 of the newest + one more when older videos were added.
 * At the 1,000-ID cap that is 1 + 20 + 16 + 4 + 1 = 42.
 */
export function lookupUnitsFor(uploadCount: number, coverage?: UploadCoverage): number {
  if (!coverage || coverage.listed <= coverage.newest) return lookupUnits(uploadCount);
  const { listed, newest, extra } = coverage;
  return 1 + Math.ceil(listed / 50) + Math.ceil((listed - newest) / 50) + Math.ceil(newest / 50) + (extra > 0 ? 1 : 0);
}
