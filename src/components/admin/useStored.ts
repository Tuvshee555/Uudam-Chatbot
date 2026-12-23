import { useCallback, useSyncExternalStore } from "react";

/** Read from the browser once: a second window can choose for itself, and what was put away here does not come back because of it. */
const memory = new Map<string, string | null>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function read(key: string): string | null {
  if (!memory.has(key)) {
    let saved: string | null = null;
    try { saved = window.localStorage.getItem(key); } catch { /* a private window: kept until the page is closed */ }
    memory.set(key, saved);
  }
  return memory.get(key) ?? null;
}

/** How somebody likes their screen (the menu folded, the zoom), kept in this browser. The first paint matches the server's, which cannot see it. */
export function useStored(key: string, fallback: string): [string, (value: string) => void] {
  const value = useSyncExternalStore(subscribe, () => read(key) ?? fallback, () => fallback);
  const set = useCallback((next: string) => {
    memory.set(key, next);
    try { window.localStorage.setItem(key, next); } catch { /* kept in memory only */ }
    for (const listener of listeners) listener();
  }, [key]);
  return [value, set];
}
