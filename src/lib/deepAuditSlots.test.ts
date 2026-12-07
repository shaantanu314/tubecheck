import { describe, expect, it } from "vitest";
import { memoryStore } from "@/test/slots";
import { createDeepAuditSlots } from "./deepAuditSlots";

const DAY = 24 * 60 * 60 * 1000;

const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `video${String(from + i).padStart(6, "0")}`);

describe("deep-audit slots (5 videos per channel per 30 days)", () => {
  it("lets the first 5 videos through and locks the rest", async () => {
    const slots = createDeepAuditSlots({ store: memoryStore() });
    const claim = await slots.claim("u1", "UC1", ids(8));
    expect(claim.allowed).toEqual(ids(5));
    expect(claim.newlyClaimed).toEqual(ids(5));
    expect(claim.locked).toEqual(ids(3, 5));
    expect(claim.freesAt).toBeTruthy();
  });

  it("counts places on the server across requests: a 6th video is locked later too", async () => {
    const slots = createDeepAuditSlots({ store: memoryStore() });
    await slots.claim("u1", "UC1", ids(3));
    const again = await slots.claim("u1", "UC1", [...ids(3), ...ids(3, 3)]);
    expect(again.allowed).toEqual([...ids(3), ...ids(2, 3)]);
    expect(again.newlyClaimed).toEqual(ids(2, 3));
    expect(again.locked).toEqual(ids(1, 5));
  });

  it("re-running a video that already holds a place costs nothing", async () => {
    const slots = createDeepAuditSlots({ store: memoryStore() });
    await slots.claim("u1", "UC1", ids(5));
    const claim = await slots.claim("u1", "UC1", ids(5));
    expect(claim.allowed).toEqual(ids(5));
    expect(claim.newlyClaimed).toEqual([]);
    expect(claim.locked).toEqual([]);
  });

  it("counts per channel and per user", async () => {
    const slots = createDeepAuditSlots({ store: memoryStore() });
    await slots.claim("u1", "UC1", ids(5));
    expect((await slots.claim("u1", "UC2", ids(5, 10))).allowed).toHaveLength(5); // another channel
    expect((await slots.claim("u2", "UC1", ids(5, 20))).allowed).toHaveLength(5); // another user
    expect((await slots.claim("u1", "UC1", ids(1, 30))).locked).toEqual(ids(1, 30));
  });

  it("ignores duplicates in one request", async () => {
    const slots = createDeepAuditSlots({ store: memoryStore() });
    const claim = await slots.claim("u1", "UC1", [...ids(2), ...ids(2)]);
    expect(claim.allowed).toEqual(ids(2));
  });

  it("frees a place when it is released, so a failed run doesn't use it up", async () => {
    const slots = createDeepAuditSlots({ store: memoryStore() });
    const first = await slots.claim("u1", "UC1", ids(5));
    await slots.release("u1", "UC1", first.newlyClaimed.slice(0, 2));
    const next = await slots.claim("u1", "UC1", ids(2, 10));
    expect(next.allowed).toEqual(ids(2, 10));
  });

  it("gives places back after 30 days", async () => {
    let now = Date.UTC(2026, 11, 1);
    const slots = createDeepAuditSlots({ store: memoryStore(), now: () => now });
    await slots.claim("u1", "UC1", ids(5));
    now += 29 * DAY;
    expect((await slots.claim("u1", "UC1", ids(1, 9))).locked).toEqual(ids(1, 9));
    now += 2 * DAY; // 31 days after the first claims
    const later = await slots.claim("u1", "UC1", ids(5, 9));
    expect(later.allowed).toEqual(ids(5, 9));
  });

  it("two requests racing for the last place don't both get it", async () => {
    const store = memoryStore();
    const slots = createDeepAuditSlots({ store });
    await slots.claim("u1", "UC1", ids(4));
    const [a, b] = await Promise.all([slots.claim("u1", "UC1", ids(1, 10)), slots.claim("u1", "UC1", ids(1, 11))]);
    const total = (await store.active("u1", "UC1", new Date(0))).length;
    expect(total).toBeLessThanOrEqual(5);
    expect(a.allowed.length + b.allowed.length).toBeLessThanOrEqual(1);
  });

  describe("per-account channel ceiling", () => {
    const channel = (n: number) => `UC${String(n).padStart(22, "0")}`;

    it("lets one account hold places on 10 channels, and locks videos of an 11th made-up channel", async () => {
      const slots = createDeepAuditSlots({ store: memoryStore() });
      for (let n = 0; n < 10; n++) expect((await slots.claim("u1", channel(n), ids(1))).allowed).toEqual(ids(1));
      const eleventh = await slots.claim("u1", channel(10), ids(5));
      expect(eleventh.allowed).toEqual([]);
      expect(eleventh.locked).toEqual(ids(5));
      expect(eleventh.reason).toBe("account_channels");
      expect(eleventh.newlyClaimed).toEqual([]);
    });

    it("keeps serving the channels the account already uses, up to their 5 videos each", async () => {
      const slots = createDeepAuditSlots({ store: memoryStore() });
      for (let n = 0; n < 10; n++) await slots.claim("u1", channel(n), ids(1));
      const more = await slots.claim("u1", channel(3), ids(5));
      expect(more.allowed).toEqual(ids(5));
      expect(more.locked).toEqual([]);
      const sixth = await slots.claim("u1", channel(3), ids(1, 5));
      expect(sixth.reason).toBe("channel_places");
    });

    it("bounds the total: never more than 10 channels × 5 videos for one account in 30 days, however many channel ids are sent", async () => {
      const store = memoryStore();
      const slots = createDeepAuditSlots({ store });
      for (let n = 0; n < 40; n++) await slots.claim("u1", channel(n), ids(5));
      expect(store.rows.size).toBe(50);
    });

    it("is per account: another user has their own 10 channels", async () => {
      const slots = createDeepAuditSlots({ store: memoryStore() });
      for (let n = 0; n < 10; n++) await slots.claim("u1", channel(n), ids(1));
      expect((await slots.claim("u2", channel(50), ids(1))).allowed).toEqual(ids(1));
    });

    it("frees a channel after 30 days", async () => {
      let now = Date.UTC(2026, 11, 1);
      const slots = createDeepAuditSlots({ store: memoryStore(), now: () => now });
      for (let n = 0; n < 10; n++) await slots.claim("u1", channel(n), ids(1));
      now += 31 * DAY;
      expect((await slots.claim("u1", channel(10), ids(1))).allowed).toEqual(ids(1));
    });

    it("two requests racing for the last channel don't both get it", async () => {
      const store = memoryStore();
      const slots = createDeepAuditSlots({ store });
      for (let n = 0; n < 9; n++) await slots.claim("u1", channel(n), ids(1));
      await Promise.all([slots.claim("u1", channel(20), ids(1)), slots.claim("u1", channel(21), ids(1))]);
      expect((await store.activeChannels("u1", new Date(0))).length).toBeLessThanOrEqual(10);
    });
  });
});
