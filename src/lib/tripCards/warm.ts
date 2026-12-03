/**
 * Draws trips' pictures before a customer asks: a first drawing takes about ten seconds (owner, 2026-12-03: "slow").
 * The endpoint draws only what changed, and keeps drawing after this caller stops waiting. Production only; never throws.
 * One trip at a time: three at once were drawn on one shared server, whose browser then died (2026-12-03).
 */
import { waitUntil } from "@vercel/functions";
import { getBrand } from "../brand";
import { tripCardsEnabled } from "./send";

/** After the response: an admin saving a trip never waits for its pictures. */
export function warmTripCardsSoon(tripIds: string[]): void {
  const work = warmTripCards(tripIds).catch(() => {});
  try { waitUntil(work); } catch { void work; }
}

export async function warmTripCards(tripIds: string[], waitMs = 30_000, budgetMs = 20_000): Promise<void> {
  if (process.env.VERCEL_ENV !== "production" || !tripCardsEnabled()) return;
  const deadline = Date.now() + budgetMs;
  for (const id of new Set(tripIds)) {
    if (Date.now() >= deadline) return;
    const response = await fetch(`${getBrand().botUrl}/api/trip-cards?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(waitMs) }).catch(() => null);
    // A server that cannot draw is left alone: more work would only keep it from recovering.
    if (!response || response.status >= 500) return;
  }
}
