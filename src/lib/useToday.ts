"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const clientToday = () => new Date().toISOString().slice(0, 10);
const serverToday = () => null;

/**
 * Today's date in UTC as "YYYY-MM-DD", read in the browser only. It is `null` on the server and during hydration, so
 * nothing date-driven is prerendered with the build date and the server and browser never disagree.
 */
export function useToday(): string | null {
  return useSyncExternalStore(subscribe, clientToday, serverToday);
}
