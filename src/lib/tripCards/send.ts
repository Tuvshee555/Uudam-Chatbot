/**
 * "Both" (owner, 2026-12-02): when a reply gives the customer ONE trip's website page, that trip's pictures follow it.
 *
 * The text is already delivered when this runs, and nothing here may fail the turn: a drawing that is late or broken
 * only means no pictures this time. The pictures are recorded ON the reply's own row, never as a row of their own:
 * the next short answer ("2", "за") is read against the bot's last message, which must stay the reply's text.
 */
import { tripsForWebsiteReference, websiteTripLinksInText } from "../bookingWebsite";
import { getBrand } from "../brand";
import { sendImageMessage } from "../messenger";
import { isMetaOutboundDisabled } from "../metaOutboundKillSwitch";
import { queryNeon } from "../neonDb";
import { classifyError, hashIdentifier, logInfo, logWarn, recordCounter } from "../observability";
import { recordReplyMediaDelivery } from "../replyMediaPolicy";
import { isStaffTakeoverSendBlocked } from "../takeoverGuard";
import type { TravelTrip } from "../travelTypes";
import type { TripCardSet } from "./store";

const PREPARE_TIMEOUT_MS = 25_000;
/** The same trip's pictures are not repeated within a day, unless the customer asks for them. */
const REPEAT_HOURS = 24;

/** On in production. TRIP_CARDS=off switches the pictures off without a code change; =on is for tests. */
export function tripCardsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.TRIP_CARDS || "").trim().toLowerCase();
  return flag === "off" ? false : flag === "on" || env.VERCEL_ENV === "production";
}

/** The one open trip whose page the reply links to. Several links are a list: no pictures. */
export function tripLinkedInReply(reply: string, trips: TravelTrip[]): TravelTrip | null {
  const { slugs } = websiteTripLinksInText(reply);
  if (slugs.length !== 1) return null;
  const found = tripsForWebsiteReference(slugs[0], trips).filter((trip) => trip.status === "active");
  return found.length === 1 ? found[0] : null;
}

export function tripCardUrl(tripId: string, version: string, n: number): string {
  return `${getBrand().botUrl}/api/trip-cards?id=${encodeURIComponent(tripId)}&v=${version}&n=${n}`;
}

async function sentRecently(senderId: string, tripId: string): Promise<boolean> {
  const result = await queryNeon<{ one: number }>(
    `SELECT 1 AS one FROM travel_conversations WHERE sender_id = $1 AND role = 'assistant'
       AND created_at > NOW() - INTERVAL '${REPEAT_HOURS} hours' AND strpos(attachments::text, $2) > 0 LIMIT 1`,
    [senderId, `/api/trip-cards?id=${encodeURIComponent(tripId)}&`]);
  return Boolean(result?.rows.length);
}

export async function sendTripCardsForReply(input: {
  platform: string;
  senderId: string;
  reply: string;
  token: string | null | undefined;
  trips: () => Promise<TravelTrip[]>;
  /** The stored row of the reply the pictures belong to. */
  replyRowId: number | null;
  /** The customer asked for pictures or the programme in so many words. */
  asked: boolean;
  buttons?: string[];
  trace?: { requestId: string; correlationId: string };
}): Promise<number> {
  const { senderId, token } = input;
  if (input.platform !== "facebook" || !token || !tripCardsEnabled() || isMetaOutboundDisabled()) return 0;
  if (websiteTripLinksInText(input.reply).slugs.length !== 1) return 0;
  const trace = { requestId: input.trace?.requestId, correlationId: input.trace?.correlationId };
  const sent: string[] = [];
  let planned = 0;
  try {
    const trip = tripLinkedInReply(input.reply, await input.trips());
    if (!trip || (!input.asked && await sentRecently(senderId, trip.id))) return 0;
    const response = await fetch(`${getBrand().botUrl}/api/trip-cards?id=${encodeURIComponent(trip.id)}`,
      { signal: AbortSignal.timeout(PREPARE_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`trip_cards_status_${response.status}`);
    const set = await response.json() as TripCardSet;
    planned = set.count;
    recordReplyMediaDelivery("photo", "attempted", planned);
    for (let n = 1; n <= set.count; n++) {
      const url = tripCardUrl(trip.id, set.version, n);
      await sendImageMessage(senderId, url, token, { ...trace, source: "api.webhook.trip_cards" }, n === set.count ? input.buttons : undefined);
      sent.push(url);
    }
    logInfo("webhook.trip_cards_sent", { ...trace, senderHash: hashIdentifier(senderId), tripId: trip.id, count: sent.length });
  } catch (error) {
    // A consultant took over between two pictures: stop quietly, as every other send does.
    if (!isStaffTakeoverSendBlocked(error)) {
      recordCounter("webhook.trip_cards_failed_total", 1, {});
      logWarn("webhook.trip_cards_failed", { ...trace, senderHash: hashIdentifier(senderId), sent: sent.length, planned,
        classification: classifyError(error), message: error instanceof Error ? error.message : String(error) });
    }
  }
  recordReplyMediaDelivery("photo", "sent", sent.length);
  recordReplyMediaDelivery("photo", "failed", planned - sent.length);
  if (sent.length && input.replyRowId !== null) {
    await queryNeon(`UPDATE travel_conversations SET attachments = COALESCE(attachments, '[]'::jsonb) || $2::jsonb WHERE id = $1`,
      [input.replyRowId, JSON.stringify(sent.map((url) => ({ type: "image", url })))]).catch(() => null);
  }
  return sent.length;
}
