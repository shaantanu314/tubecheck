import type { SlotStore } from "@/lib/deepAuditSlots";

/** An in-memory store with the same semantics as the Mongo one: every key starts with the user id. */
export function memoryStore(): SlotStore & { rows: Map<string, number> } {
  const rows = new Map<string, number>(); // "user|channel|video" → claimedAt
  const key = (u: string, c: string, v: string) => `${u}|${c}|${v}`;
  return {
    rows,
    async active(u, c, since) {
      return [...rows].filter(([k, at]) => k.startsWith(`${u}|${c}|`) && at >= since.getTime()).map(([k]) => k.split("|")[2]);
    },
    async activeChannels(u, since) {
      return [...new Set([...rows].filter(([k, at]) => k.startsWith(`${u}|`) && at >= since.getTime()).map(([k]) => k.split("|")[1]))];
    },
    async take(u, c, v, at, since) {
      const k = key(u, c, v);
      const existing = rows.get(k);
      if (existing !== undefined && existing < since.getTime()) rows.delete(k);
      if (rows.has(k)) return false;
      rows.set(k, at.getTime());
      return true;
    },
    async release(u, c, ids) {
      for (const v of ids) rows.delete(key(u, c, v));
    },
  };
}
