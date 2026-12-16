/**
 * Draws trips' pictures before a customer asks: a first drawing takes about ten seconds (owner, 2026-12-03: "slow").
 * The endpoint draws only what changed, and keeps drawing after this caller stops waiting. Production only; never throws.
 * One trip at a time: three at once were drawn on one shared server, whose browser then died (2026-12-03).
 */
import { waitUntil } from "@vercel/functions";
import { getBrand, MAGNAI_BOT_DEFAULT } from "../brand";
import { tripCardsEnabled } from "./send";

/** A trip whose drawing failed is not tried again for this long (on this instance): it was retried on every list turn. */
const FAILED_SKIP_MS = 6 * 60 * 60 * 1000;
/** A trip list asks for the same missing trips at most this often (per instance). */
const SOON_DEBOUNCE_MS = 5 * 60 * 1000;
/** Two failures in a row: the server cannot draw now, and more work would only keep it from recovering. */
const STOP_AFTER_FAILURES = 2;
const MAP_LIMIT = 500;

const failedUntil = new Map<string, number>();
const askedAt = new Map<string, number>();

function remember(map: Map<string, number>, key: string, value: number): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAP_LIMIT) map.delete(map.keys().next().value!);
}

const keyOf = (tripId: string, botUrl = getBrand().botUrl) => `${botUrl}:${tripId}`;

/** Tests only. */
export function resetWarmStateForTests(): void {
  failedUntil.clear();
  askedAt.clear();
}

/**
 * After the response: an admin saving a trip never waits for its pictures. A trip list's missing covers ask at most
 * once per {@link SOON_DEBOUNCE_MS} per trip, so several customers asking for one destination do not queue the same
 * drawings (`debounce`). `bothBrands`: a changed trip is stale on both bots, and only the primary saves trips, so it
 * asks the second brand's bot to draw too.
 */
export function warmTripCardsSoon(tripIds: string[], options: { debounce?: boolean; bothBrands?: boolean } = {}): void {
  const now = Date.now();
  const due = !options.debounce ? tripIds : tripIds.filter((id) => (askedAt.get(keyOf(id)) ?? 0) <= now - SOON_DEBOUNCE_MS);
  if (!due.length) return;
  for (const id of due) remember(askedAt, keyOf(id), now);
  const bots = options.bothBrands && getBrand().isPrimary ? [getBrand().botUrl, MAGNAI_BOT_DEFAULT] : [getBrand().botUrl];
  const work = Promise.all(bots.map((botUrl) => warmTripCards(due, 30_000, 20_000, botUrl).catch(() => {})));
  try { waitUntil(work); } catch { void work; }
}

export async function warmTripCards(tripIds: string[], waitMs = 30_000, budgetMs = 20_000, botUrl = getBrand().botUrl): Promise<void> {
  if (process.env.VERCEL_ENV !== "production" || !tripCardsEnabled()) return;
  const deadline = Date.now() + budgetMs;
  let failures = 0;
  for (const id of new Set(tripIds)) {
    if (Date.now() >= deadline) return;
    // A trip that keeps failing (a render error, too big to draw in time) is skipped for a while: it used to be first in
    // line on every list turn and every sweep, and every trip after it was never drawn (review 12-11).
    if ((failedUntil.get(keyOf(id, botUrl)) ?? 0) > Date.now()) continue;
    const response = await fetch(`${botUrl}/api/trip-cards?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(waitMs) }).catch(() => null);
    if (!response || response.status >= 500) {
      remember(failedUntil, keyOf(id, botUrl), Date.now() + FAILED_SKIP_MS);
      if (++failures >= STOP_AFTER_FAILURES) return;
      continue;
    }
    failures = 0;
  }
}
