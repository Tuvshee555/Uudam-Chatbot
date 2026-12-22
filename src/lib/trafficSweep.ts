/**
 * Upkeep that runs on customer traffic: each webhook call (after its response, via waitUntil) keeps the AI cache warm,
 * and a call that carried a message also draws trip pictures that are out of date and checks once a day that the page
 * still reports button taps, at most once per TRAFFIC_SWEEP_MINUTES across all instances (one-row lock in Neon).
 *
 * It never writes to a customer. The timed messages it used to send (the follow-up question, the follow-up series, the
 * message after a silent «Get Started») were removed (owner, 2026-12-22).
 *
 * Most webhook calls are "seen" receipts, all day long: those only keep the cache warm, so the database stays asleep.
 *
 * Off switch: TRAFFIC_SWEEP=off.
 */
import { waitUntil } from "@vercel/functions";
import { queryNeon } from "./neonDb";
import { getBrand } from "./brand";
import { keepClaudeCacheWarm } from "./anthropicChat";
import { ensureTravelSchema } from "./travelSchema";
import { warmStaleTripCovers } from "./tripCards/covers";
import { ensurePageSubscriptions } from "./messengerSubscription";

export const TRAFFIC_SWEEP_MINUTES = 4;

/** Off with TRAFFIC_SWEEP=off; only on Vercel deployments unless forced with TRAFFIC_SWEEP=on (tests, local runs). */
export function trafficSweepDisabledByEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = String(env.TRAFFIC_SWEEP ?? "").trim();
  if (/^(?:off|false|0|no)$/i.test(flag)) return true;
  return !env.VERCEL && !/^(?:on|true|1|yes)$/i.test(flag);
}

/** Atomic: true for exactly one caller per TRAFFIC_SWEEP_MINUTES. */
async function claimSweepSlot(): Promise<boolean> {
  const result = await queryNeon<{ id: number }>(
    `INSERT INTO travel_sweep_lock (id, last_run_at) VALUES ($2, NOW())
       ON CONFLICT (id) DO UPDATE SET last_run_at = NOW()
       WHERE travel_sweep_lock.last_run_at < NOW() - ($1 || ' minutes')::interval
     RETURNING id`,
    // One slot per brand (brand.ts): one brand's sweep never holds back the other's.
    [String(TRAFFIC_SWEEP_MINUTES), getBrand().sweepLockId],
  );
  return Boolean(result?.rows.length);
}

/** Runs the upkeep when this call holds the slot. Never throws. `quiet`: nobody wrote, so nothing is looked up. */
export async function runSweepsIfDue(options: { quiet?: boolean } = {}): Promise<boolean> {
  try {
    if (options.quiet || trafficSweepDisabledByEnv()) return false;
    if (!await ensureTravelSchema()) return false;
    if (!await claimSweepSlot()) return false;
    // Once a day: the page still reports button taps (messengerSubscription.ts).
    await ensurePageSubscriptions();
    // Trips whose pictures are out of date get drawn (production only, one at a time, at most 20 s), so a customer
    // who asks about one does not wait for them.
    await warmStaleTripCovers().catch(() => {});
    return true;
  } catch {
    return false;
  }
}

/** Called once per webhook request, after its work: keeps the upkeep alive past the response on Vercel. */
export function scheduleSweepsFromTraffic(options: { quiet?: boolean } = {}): void {
  if (trafficSweepDisabledByEnv()) return;
  const work = Promise.all([runSweepsIfDue(options), keepClaudeCacheWarm().catch(() => 0)]);
  try {
    waitUntil(work);
  } catch {
    // Not on Vercel (tests, local node): a detached promise is fine; it never rejects.
    void work;
  }
}
