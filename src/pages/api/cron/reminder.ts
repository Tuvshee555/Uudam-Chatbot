import type { NextApiRequest, NextApiResponse } from "next";
import { getBrand } from "../../../lib/brand";
import { dbClaimReminder, dbGetPendingReminders, listTrips } from "../../../lib/travelOps";
import { sendTextMessage, sendImageMessage } from "../../../lib/messenger";
import { getEnv } from "../../../lib/env";
import { getTravelBotSettings } from "../../../lib/travelOps";
import { safeSecretCompare } from "../../../lib/adminAuth";
import { waitUntil } from "@vercel/functions";
import { logWarn } from "../../../lib/observability";
import { warmTripCards } from "../../../lib/tripCards/warm";
import { dropOldDrawingClaims } from "../../../lib/tripCards/covers";
import { flushWebsiteSync, queueDriftedWebsitePrices } from "../../../lib/websiteTripSync";
import { pruneErrorLogs } from "../../../lib/errorLogStore";
import { runChatRetention } from "../../../lib/chatRetention";
import { runDailyHealthCheck } from "../../../lib/dailyHealthCheck";
import { retryDueCustomerImages } from "../../../lib/customerImageIngest";
import { pruneSeriesLog } from "../../../lib/followUpSeries";
import { pruneUnderstandingShadow } from "../../../lib/understandingShadow";

// Vercel cron secret — must match CRON_SECRET env var.
// FAIL CLOSED in production: a missing secret used to mean "allow everyone",
// so anyone who found the URL could trigger reminder sends to real customers.
// Local dev (no secret, not production) stays open for convenience.
function isCronAuthorized(req: NextApiRequest): boolean {
  const secret = process.env.CRON_SECRET || "";
  const production =
    process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production";
  if (!secret) return !production;
  const header = req.headers.authorization;
  const provided = Array.isArray(header) ? header[0] : header || "";
  return safeSecretCompare(`Bearer ${secret}`, provided);
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).end();
  if (!isCronAuthorized(req)) return res.status(401).json({ error: "unauthorized" });
  // The shared catalogue, website sync, error log, health check and image retries are the primary
  // brand's daily work; a secondary deployment only sends its own customers' reminders (brand.ts).
  // Every brand keeps its own trip pictures (trip_card_images.brand), so each deployment warms its own: any trip whose
  // page changed (a date passed overnight) is redrawn before customers wake up, so a trip list finds every page ready
  // (tripCards/listPages.ts). listTrips() is also where a trip with every departure date now in the
  // past gets archived (and the website/bot stop showing it), once a day regardless of traffic.
  waitUntil(listTrips({ limit: 5000 }).then(async (trips) => {
    const active = trips.filter((trip) => trip.status === "active").map((trip) => trip.id);
    await dropOldDrawingClaims();
    await warmTripCards(active, 30_000, 270_000);
  }).catch(() => {}));
  // The follow-up series' own record of what it sent or would have sent: 45 days are kept.
  waitUntil(pruneSeriesLog());
  waitUntil(pruneUnderstandingShadow());
  if (getBrand().isPrimary) {
    // Website prices that drifted from the trips are queued first, so this flush repairs them too.
    waitUntil(queueDriftedWebsitePrices()
      .catch((error) => logWarn("website_price_check_failed", { message: error instanceof Error ? error.message : String(error) }))
      // One flush stops after 40 seconds, about eight trips: go on until the queue is empty.
      .then(async () => {
        for (let round = 0; round < 6; round++) if (!(await flushWebsiteSync(undefined, 30)).processed) break;
      }));
    // Daily cleanup of the error log (7-day retention). Also prunes hourly as
    // errors arrive, but a quiet week would otherwise never trigger that.
    waitUntil(pruneErrorLogs().then(() => {}).catch(() => {}));
    // Chats older than 3 months, and the files nobody needs again (owner, 2026-12-12).
    waitUntil(runChatRetention().then(() => {}).catch((error) => logWarn("chat_retention.failed", { message: error instanceof Error ? error.message : String(error) })));
    waitUntil(runDailyHealthCheck());
    waitUntil(retryDueCustomerImages(12).then(() => {}).catch(() => {}));
  }

  const env = getEnv();
  // PSIDs are page-scoped: a sender who messaged page B does not exist for
  // page A's token. travel_senders doesn't record which page a sender belongs
  // to, so each reminder tries every configured page token until one succeeds
  // — deterministic, since exactly one page owns any given PSID.
  const pageTokens = env.facebookPages.map((p) => p.token).filter(Boolean);
  if (pageTokens.length === 0 && env.tokenPage) pageTokens.push(env.tokenPage);

  if (pageTokens.length === 0) {
    return res.status(200).json({ ok: false, reason: "no page token" });
  }

  // Load reminder config from bot settings extra field
  const settings = await getTravelBotSettings();
  const extra = (settings?.extra ?? {}) as Record<string, unknown>;

  // Admin-controlled on/off switch (Bot tab). Defaults to enabled only when
  // text/photo were configured before this switch existed, so nothing that
  // was already live silently starts firing again after an unrelated deploy —
  // but once the admin has touched the toggle, their choice always wins.
  if (extra.reminder_enabled === false) {
    return res.status(200).json({ ok: false, reason: "reminder disabled in bot settings" });
  }

  const reminderText = typeof extra.reminder_text === "string" && extra.reminder_text.trim()
    ? extra.reminder_text.trim()
    : null;
  const reminderPhotoUrl = typeof extra.reminder_photo_url === "string" && extra.reminder_photo_url.trim()
    ? extra.reminder_photo_url.trim()
    : null;

  // Must have at least text or photo configured
  if (!reminderText && !reminderPhotoUrl) {
    return res.status(200).json({ ok: false, reason: "no reminder_text or reminder_photo_url in bot settings extra" });
  }

  const candidates = await dbGetPendingReminders();

  let sent = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const candidate of candidates) {
    // Atomic claim — prevents double-send if cron overlaps
    const claimed = await dbClaimReminder(candidate.sender_id);
    if (!claimed) { skipped++; continue; }

    let delivered = false;
    let lastError: unknown = null;
    for (const token of pageTokens) {
      try {
        // Send photo first (if configured), then text
        if (reminderPhotoUrl) {
          await sendImageMessage(candidate.sender_id, reminderPhotoUrl, token);
        }
        if (reminderText) {
          await sendTextMessage(candidate.sender_id, reminderText, token);
        }
        delivered = true;
        break;
      } catch (e) {
        // Wrong page for this PSID (or transient failure) — try the next page.
        lastError = e;
      }
    }
    if (delivered) {
      sent++;
    } else {
      errors.push(
        `${candidate.sender_id.slice(-6)}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
      );
    }
  }

  return res.status(200).json({
    ok: true,
    candidates: candidates.length,
    sent,
    skipped,
    errors: errors.slice(0, 10),
  });
}
