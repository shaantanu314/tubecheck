import { describe, expect, it } from "vitest";
import { useTestDb } from "@/test/db";
import {
  clientIp,
  createLookupLimiter,
  createUserLimiter,
  dailyCapFromEnv,
  hashIp,
  HOUR_MS,
  mongoCounterStore,
  RateLimitError,
  type CounterStore,
} from "./rateLimit";

function memoryStore() {
  const counts = new Map<string, number>();
  const store: CounterStore = {
    async increment(key) {
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return n;
    },
  };
  return { store, counts };
}

const T0 = Date.parse("2026-06-01T10:20:00Z"); // 40 minutes before the next hour

describe("createLookupLimiter", () => {
  it("allows 20 lookups per IP per hour and refuses the 21st with a Retry-After", async () => {
    const { store } = memoryStore();
    const limiter = createLookupLimiter({ store, now: () => T0 });
    for (let i = 0; i < 20; i++) await limiter.check("1.2.3.4");
    const err = await limiter.check("1.2.3.4").catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.status).toBe(429);
    expect(err.retryAfterSec).toBe(40 * 60);
    expect(err.message).toMatch(/40 minutes/);
  });

  it("counts each IP separately", async () => {
    const { store } = memoryStore();
    const limiter = createLookupLimiter({ store, now: () => T0, perIpLimit: 1 });
    await limiter.check("1.1.1.1");
    await expect(limiter.check("1.1.1.1")).rejects.toBeInstanceOf(RateLimitError);
    await expect(limiter.check("2.2.2.2")).resolves.toBeUndefined();
  });

  it("starts a fresh window when the clock moves to the next hour", async () => {
    const { store } = memoryStore();
    let now = T0;
    const limiter = createLookupLimiter({ store, now: () => now, perIpLimit: 2 });
    await limiter.check("1.1.1.1");
    await limiter.check("1.1.1.1");
    await expect(limiter.check("1.1.1.1")).rejects.toBeInstanceOf(RateLimitError);
    now += HOUR_MS;
    await expect(limiter.check("1.1.1.1")).resolves.toBeUndefined();
  });

  it("enforces the global daily cap across IPs with a 'try again tomorrow' message", async () => {
    const { store } = memoryStore();
    const limiter = createLookupLimiter({ store, now: () => T0, dailyCap: 3 });
    await limiter.check("a");
    await limiter.check("b");
    await limiter.check("c");
    const err = await limiter.check("d").catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.message).toBe("Daily limit reached, try again tomorrow");
    expect(err.retryAfterSec).toBe(Math.ceil((Date.parse("2026-06-02T00:00:00Z") - T0) / 1000));
  });

  it("does not spend the daily budget on an IP that is already blocked", async () => {
    const { store, counts } = memoryStore();
    const limiter = createLookupLimiter({ store, now: () => T0, perIpLimit: 1, dailyCap: 100 });
    await limiter.check("1.1.1.1");
    for (let i = 0; i < 5; i++) await limiter.check("1.1.1.1").catch(() => {});
    const daily = [...counts.entries()].find(([k]) => k.startsWith("day:"))!;
    expect(daily[1]).toBe(1);
  });

  it("stores only a hash of the IP, never the raw address", async () => {
    const { store, counts } = memoryStore();
    await createLookupLimiter({ store, now: () => T0 }).check("203.0.113.9");
    const keys = [...counts.keys()].join(" ");
    expect(keys).not.toContain("203.0.113.9");
    expect(keys).toContain(hashIp("203.0.113.9"));
    expect(hashIp("203.0.113.9")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("clientIp", () => {
  it("uses the first x-forwarded-for entry", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": " 9.9.9.9 , 10.0.0.1" }))).toBe("9.9.9.9");
  });
  it("falls back to x-real-ip, then 'unknown'", () => {
    expect(clientIp(new Headers({ "x-real-ip": "8.8.8.8" }))).toBe("8.8.8.8");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("dailyCapFromEnv", () => {
  it("defaults to 3000 and accepts a positive integer", () => {
    expect(dailyCapFromEnv({})).toBe(3000);
    expect(dailyCapFromEnv({ LOOKUP_DAILY_CAP: "50" })).toBe(50);
    for (const bad of ["", "0", "-5", "abc", "1.5"]) expect(dailyCapFromEnv({ LOOKUP_DAILY_CAP: bad })).toBe(3000);
  });
});

describe.skipIf(!process.env.MONGODB_URI_TEST)("mongoCounterStore (database)", () => {
  const getDb = useTestDb();

  it("increments atomically under concurrency", async () => {
    const store = mongoCounterStore(getDb());
    const expiresAt = new Date(Date.now() + HOUR_MS);
    const results = await Promise.all(Array.from({ length: 25 }, () => store.increment("k1", expiresAt)));
    expect([...results].sort((a, b) => a - b)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(await store.increment("k1", expiresAt)).toBe(26);
    expect(await store.increment("k2", expiresAt)).toBe(1);
    const doc = await getDb().collection("rate_limits").findOne({ _id: "k1" as never });
    expect(doc?.expiresAt).toEqual(expiresAt);
  }, 30_000); // first connection to Atlas can take several seconds
});

describe("createUserLimiter", () => {
  function counters() {
    const counts = new Map<string, number>();
    const keys: string[] = [];
    return {
      keys,
      store: {
        async increment(key: string) {
          keys.push(key);
          counts.set(key, (counts.get(key) ?? 0) + 1);
          return counts.get(key)!;
        },
      },
    };
  }

  it("allows `limit` per user per hour, then throws RateLimitError with Retry-After", async () => {
    const c = counters();
    const now = Date.UTC(2026, 0, 1, 10, 30);
    const limiter = createUserLimiter({ store: c.store, scope: "save-scan", limit: 2, noun: "saved scans", now: () => now });
    await limiter.check("u1");
    await limiter.check("u1");
    const err = await limiter.check("u1").catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.retryAfterSec).toBe(30 * 60);
    expect(err.message).toMatch(/2 saved scans per hour/);
  });

  it("counts users and scopes separately, and starts fresh the next hour", async () => {
    const c = counters();
    let now = Date.UTC(2026, 0, 1, 10, 30);
    const a = createUserLimiter({ store: c.store, scope: "a", limit: 1, noun: "x", now: () => now });
    const b = createUserLimiter({ store: c.store, scope: "b", limit: 1, noun: "x", now: () => now });
    await a.check("u1");
    await a.check("u2");
    await b.check("u1");
    await expect(a.check("u1")).rejects.toBeInstanceOf(RateLimitError);
    now += 60 * 60 * 1000;
    await a.check("u1");
  });
});
