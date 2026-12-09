import type { Db } from "mongodb";
import { describe, expect, it } from "vitest";
import { useTestDb } from "@/test/db";
import { memoryQuotaStore } from "@/test/quota";
import {
  budgetFromEnv,
  createQuotaLedger,
  formatIst,
  lookupUnits,
  lookupUnitsFor,
  mongoQuotaStore,
  nextQuotaReset,
  pacificDay,
  QuotaExhaustedError,
} from "./quota";

// 2026-12-05 20:00 UTC = 12:00 Pacific (PST, UTC-8) = 01:30 IST on 6 Dec.
const NOON_PT = Date.parse("2026-12-05T20:00:00Z");

describe("Pacific day", () => {
  it("uses the Pacific calendar day, not UTC", () => {
    expect(pacificDay(Date.parse("2026-12-05T07:59:00Z"))).toBe("2026-12-04"); // 23:59 PST
    expect(pacificDay(Date.parse("2026-12-05T08:00:00Z"))).toBe("2026-12-05"); // midnight PST
    expect(pacificDay(Date.parse("2026-07-05T06:59:00Z"))).toBe("2026-07-04"); // PDT is UTC-7
    expect(pacificDay(Date.parse("2026-07-05T07:00:00Z"))).toBe("2026-07-05");
  });

  it("finds the next reset, across daylight-saving changes", () => {
    expect(nextQuotaReset(NOON_PT).toISOString()).toBe("2026-12-06T08:00:00.000Z");
    expect(nextQuotaReset(Date.parse("2026-07-05T20:00:00Z")).toISOString()).toBe("2026-07-06T07:00:00.000Z");
    // 8 Nov 2026: clocks go back, the day is 25 hours long.
    expect(nextQuotaReset(Date.parse("2026-11-08T12:00:00Z")).toISOString()).toBe("2026-11-09T08:00:00.000Z");
    // 8 Mar 2026: clocks go forward, the day is 23 hours long.
    expect(nextQuotaReset(Date.parse("2026-03-08T12:00:00Z")).toISOString()).toBe("2026-03-09T07:00:00.000Z");
  });

  it("formats the reset time in IST", () => {
    expect(formatIst(new Date("2026-12-06T08:00:00Z"))).toBe("6 Dec, 1:30 pm IST");
  });
});

describe("createQuotaLedger", () => {
  it("reserves units up to the budget, then refuses with the reset time in IST", async () => {
    const store = memoryQuotaStore();
    const ledger = createQuotaLedger({ store, budget: 1000, now: () => NOON_PT });
    await ledger.reserve(600);
    await ledger.reserve(400);
    await expect(ledger.reserve(1)).rejects.toBeInstanceOf(QuotaExhaustedError);
    await expect(ledger.reserve(1)).rejects.toThrow(/Try again after 6 Dec, 1:30 pm IST/);
    expect(await ledger.usedToday()).toBe(1000);
  });

  it("refuses a reservation that doesn't fit without spending anything", async () => {
    const store = memoryQuotaStore();
    const ledger = createQuotaLedger({ store, budget: 300, now: () => NOON_PT });
    await ledger.reserve(250);
    await expect(ledger.reserve(100)).rejects.toBeInstanceOf(QuotaExhaustedError);
    expect(await ledger.usedToday()).toBe(250);
    await ledger.reserve(50);
  });

  it("starts a fresh budget at midnight Pacific", async () => {
    const store = memoryQuotaStore();
    let t = Date.parse("2026-12-05T07:59:00Z"); // 23:59 PST on 4 Dec
    const ledger = createQuotaLedger({ store, budget: 100, now: () => t });
    await ledger.reserve(100);
    await expect(ledger.reserve(1)).rejects.toBeInstanceOf(QuotaExhaustedError);
    t = Date.parse("2026-12-05T08:00:00Z"); // midnight PST on 5 Dec
    await ledger.reserve(100);
    expect([...store.days.keys()].sort()).toEqual(["2026-12-04", "2026-12-05"]);
  });

  it("records units from existing lookups without refusing, and they count against reservations", async () => {
    const store = memoryQuotaStore();
    const ledger = createQuotaLedger({ store, budget: 100, now: () => NOON_PT });
    await ledger.record(95);
    await ledger.record(50); // over budget: recorded anyway, never throws
    expect(await ledger.usedToday()).toBe(145);
    await expect(ledger.reserve(1)).rejects.toBeInstanceOf(QuotaExhaustedError);
    await ledger.record(0);
    await ledger.record(-3);
    expect(await ledger.usedToday()).toBe(145);
  });

  it("rejects non-positive reservations", async () => {
    const ledger = createQuotaLedger({ store: memoryQuotaStore(), now: () => NOON_PT });
    await expect(ledger.reserve(0)).rejects.toThrow();
    await expect(ledger.reserve(1.5)).rejects.toThrow();
  });
});

describe("helpers", () => {
  it("budgetFromEnv defaults to 9000 and accepts a positive integer", () => {
    expect(budgetFromEnv({})).toBe(9000);
    expect(budgetFromEnv({ YT_DAILY_BUDGET: "5000" })).toBe(5000);
    expect(budgetFromEnv({ YT_DAILY_BUDGET: "-1" })).toBe(9000);
    expect(budgetFromEnv({ YT_DAILY_BUDGET: "abc" })).toBe(9000);
  });

  it("lookupUnits matches the documented cost of a lookup", () => {
    expect(lookupUnits(200)).toBe(9);
    expect(lookupUnits(50)).toBe(3);
    expect(lookupUnits(51)).toBe(5);
    expect(lookupUnits(0)).toBe(3);
  });

  it("lookupUnitsFor counts the extra listing, statistics and older-video calls, and falls back to lookupUnits", () => {
    expect(lookupUnitsFor(150)).toBe(lookupUnits(150));
    expect(lookupUnitsFor(200, { total: 200, listed: 200, newest: 200, extra: 0 })).toBe(9);
    expect(lookupUnitsFor(205, { total: 2500, listed: 1000, newest: 200, extra: 5 })).toBe(42);
    expect(lookupUnitsFor(200, { total: 450, listed: 450, newest: 200, extra: 0 })).toBe(1 + 9 + 5 + 4);
  });
});

describe("mongoQuotaStore duplicate-key handling", () => {
  const dup = () => Object.assign(new Error("E11000 duplicate key error"), { code: 11000 });
  /** A minimal fake collection: `updates` is what each findOneAndUpdate call does, in order. */
  function fakeDb(updates: (() => Promise<{ used: number } | null>)[], existing: { used: number } | null) {
    let calls = 0;
    const col = {
      findOneAndUpdate: async () => updates[calls++](),
      findOne: async () => existing,
    };
    return { db: { collection: () => col } as unknown as Db, calls: () => calls };
  }

  it("retries once when two first reservations of a day race to create it (loser gets E11000 but there is room)", async () => {
    const f = fakeDb(
      [
        async () => {
          throw dup();
        },
        async () => ({ used: 10 }),
      ],
      null,
    );
    expect(await mongoQuotaStore(f.db).tryAdd("2026-12-05", 10, 100)).toEqual({ ok: true, used: 10 });
    expect(f.calls()).toBe(2);
  });

  it("refuses when the day is genuinely full: the retry collides again", async () => {
    const full = async () => {
      throw dup();
    };
    const f = fakeDb([full, full], { used: 95 });
    expect(await mongoQuotaStore(f.db).tryAdd("2026-12-05", 10, 100)).toEqual({ ok: false, used: 95 });
    expect(f.calls()).toBe(2);
  });

  it("does not retry other errors", async () => {
    const f = fakeDb([async () => Promise.reject(new Error("network"))], null);
    await expect(mongoQuotaStore(f.db).tryAdd("2026-12-05", 10, 100)).rejects.toThrow("network");
    expect(f.calls()).toBe(1);
  });

  it("refuses a request bigger than the whole budget without touching the day's document", async () => {
    const f = fakeDb([], { used: 3 });
    expect(await mongoQuotaStore(f.db).tryAdd("2026-12-05", 101, 100)).toEqual({ ok: false, used: 3 });
    expect(f.calls()).toBe(0);
  });
});

describe.skipIf(!process.env.MONGODB_URI_TEST)("mongoQuotaStore", () => {
  const getDb = useTestDb();

  it("is atomic: concurrent reservations never exceed the budget", async () => {
    const store = mongoQuotaStore(getDb());
    const results = await Promise.all(Array.from({ length: 20 }, () => store.tryAdd("2026-12-05", 10, 100)));
    expect(results.filter((r) => r.ok)).toHaveLength(10);
    expect(await store.used("2026-12-05")).toBe(100);
    expect((await store.tryAdd("2026-12-05", 1, 100)).ok).toBe(false);
    await store.add("2026-12-05", 5);
    expect(await store.used("2026-12-05")).toBe(105);
    expect(await store.used("2026-12-06")).toBe(0);
  });
});
