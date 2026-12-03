/**
 * Draws trips' pictures before a customer asks: a first drawing takes about ten seconds (owner, 2026-12-03: "slow").
 * The endpoint draws only what changed, and keeps drawing after this caller stops waiting. Production only; never throws.
 */
import { getBrand } from "../brand";
import { tripCardsEnabled } from "./send";

const AT_ONCE = 3;

export async function warmTripCards(tripIds: string[], waitMs = 2_000): Promise<void> {
  if (process.env.VERCEL_ENV !== "production" || !tripCardsEnabled()) return;
  const queue = [...new Set(tripIds)];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      await fetch(`${getBrand().botUrl}/api/trip-cards?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(waitMs) }).catch(() => null);
    }
  }));
}
