/**
 * Runs the follow-up and get-started sweeps on customer traffic, not only on GitHub's schedule.
 *
 * Production 2026-11-12 → 11-14: the GitHub Actions job is scheduled every 5 minutes but GitHub ran it a few times
 * a day, so every follow-up went out 151–725 minutes after the answer instead of the owner's 30. Customer messages
 * reach the webhook all day, so each webhook call (after its response, via waitUntil) also runs the sweeps, at most
 * once per TRAFFIC_SWEEP_MINUTES across all instances (one-row lock in Neon). The GitHub job stays as the backup for
 * quiet hours with no traffic. Each sweep already claims every send atomically, so an overlap never double-sends.
 *
 * Most webhook calls are "seen" receipts, all day long. Those run the sweeps only when a message is due
 * (nudgeDue.ts), so they no longer keep the database awake for nothing.
 *
 * Off switch: TRAFFIC_SWEEP=off.
 */
import { waitUntil } from "@vercel/functions";
import { FOLLOW_UP_DEFAULT_DELAY_MINUTES, followUpDelayMinutes, isQuietHour, oldestWaitingFollowUp, runFollowUpSweep, type FollowUpSweepResult } from "./followUp";
import { getStartedNudgeDelayMinutes, oldestWaitingTap, runGetStartedNudgeSweep, type GetStartedNudgeResult } from "./getStartedNudge";
import { nextSeriesDue, runFollowUpSeriesSweep, type SeriesSweepResult } from "./followUpSeries";
import { followUpSeriesMode } from "./followUpSeriesMode";
import { queryNeon } from "./neonDb";
import { clearNudgeDue, nudgeIsDue, setNudgeDue } from "./nudgeDue";
import { notesConfigured } from "./sharedNotes";
import { getTravelBotSettings } from "./travelDb";
import { getBrand } from "./brand";
import { keepClaudeCacheWarm } from "./anthropicChat";
import { logWarn } from "./observability";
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
    // One slot per brand (brand.ts): one brand's sweep never holds back the other's customers.
    [String(TRAFFIC_SWEEP_MINUTES), getBrand().sweepLockId],
  );
  return Boolean(result?.rows.length);
}

/** The first moment from `at` on when a message may go out: 09:00 in Ulaanbaatar when `at` is in the quiet hours. */
export function afterQuietHours(at: number): number {
  const HOUR = 3_600_000;
  let time = at;
  while (isQuietHour(new Date(time))) time = (Math.floor(time / HOUR) + 1) * HOUR;
  return time;
}

/** Notes when the next waiting message is due. One that could not go now (a thread that did not load) is tried again in 5 minutes. */
async function noteNextNudge(switchedOff: { followUp: boolean; getStarted: boolean; series: boolean }): Promise<void> {
  const now = new Date();
  const extra = ((await getTravelBotSettings())?.extra ?? {}) as Record<string, unknown>;
  const [answeredAt, tappedAt, seriesAt] = await Promise.all([
    // With the series on, the old follow-up waits for nothing: its question is the series' first message.
    switchedOff.followUp || followUpSeriesMode(extra) === "on" ? null : oldestWaitingFollowUp(now),
    switchedOff.getStarted ? null : oldestWaitingTap(now),
    switchedOff.series ? null : nextSeriesDue(now),
  ]);
  const due = [
    ...(answeredAt === null ? [] : [answeredAt + followUpDelayMinutes(extra) * 60_000]),
    ...(tappedAt === null ? [] : [tappedAt + getStartedNudgeDelayMinutes(extra) * 60_000]),
    ...(seriesAt === null ? [] : [seriesAt]),
    // Switched off (bot paused, photo-only): look again later, staff may switch it back on.
    ...(switchedOff.followUp || switchedOff.getStarted ? [now.getTime() + 2 * FOLLOW_UP_DEFAULT_DELAY_MINUTES * 60_000] : []),
  ];
  if (due.length) await setNudgeDue(afterQuietHours(Math.max(Math.min(...due), now.getTime() + 5 * 60_000)));
}

/** Both sweeps once, then the time of the next one. The scheduled job and customer traffic both come here. */
export async function runNudgeSweeps(): Promise<{ followUp: FollowUpSweepResult | null; getStarted: GetStartedNudgeResult | null; series: SeriesSweepResult | null }> {
  // Cleared first: a customer armed while the sweeps run writes a time of their own.
  if (notesConfigured()) await clearNudgeDue();
  const followUp = await runFollowUpSweep().catch((error) => {
    logWarn("traffic_sweep.follow_up_failed", { message: error instanceof Error ? error.name : "unknown" });
    return null;
  });
  const getStarted = await runGetStartedNudgeSweep().catch((error) => {
    logWarn("traffic_sweep.get_started_failed", { message: error instanceof Error ? error.name : "unknown" });
    return null;
  });
  // The follow-up series (followUpSeries.ts): up to three messages to a customer who stays silent. A dry run sends nothing.
  const series = await runFollowUpSeriesSweep().catch((error) => {
    logWarn("traffic_sweep.series_failed", { message: error instanceof Error ? error.name : "unknown" });
    return null;
  });
  if (notesConfigured()) {
    await noteNextNudge({ followUp: Boolean(followUp?.disabled), getStarted: Boolean(getStarted?.disabled), series: Boolean(series?.disabled) })
      // Not known when the next one is due: the next call looks again.
      .catch(() => setNudgeDue(Date.now()));
  }
  return { followUp, getStarted, series };
}

/** Runs both sweeps when this call holds the slot. Never throws. `quiet`: nobody wrote, so only for a message that is due. */
export async function runSweepsIfDue(options: { quiet?: boolean } = {}): Promise<boolean> {
  try {
    if (trafficSweepDisabledByEnv()) return false;
    if (options.quiet && !await nudgeIsDue()) return false;
    if (!await ensureTravelSchema()) return false;
    if (!await claimSweepSlot()) return false;
    await runNudgeSweeps();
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

/** Called once per webhook request, after its work: keeps the sweeps alive past the response on Vercel. */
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
