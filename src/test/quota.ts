import type { QuotaStore } from "@/lib/quota";

/** An in-memory QuotaStore for unit tests. */
export function memoryQuotaStore(): QuotaStore & { days: Map<string, number> } {
  const days = new Map<string, number>();
  return {
    days,
    async tryAdd(day, units, budget) {
      const used = days.get(day) ?? 0;
      if (used + units > budget) return { ok: false, used };
      days.set(day, used + units);
      return { ok: true, used: used + units };
    },
    async add(day, units) {
      days.set(day, (days.get(day) ?? 0) + units);
    },
    async used(day) {
      return days.get(day) ?? 0;
    },
  };
}
