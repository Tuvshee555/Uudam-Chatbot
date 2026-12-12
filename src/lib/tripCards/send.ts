/**
 * "Both" (owner, 2026-12-02): when a reply gives the customer ONE trip's website page, that trip's pictures follow it.
 *
 * Since 2026-12-03 (owner: "send the link and images the first time they ask") an answer about one trip that carries no
 * link is followed by the link and the pictures too, once per customer and trip. The answer's own text never changes:
 * the link is a message of its own after it.
 *
 * The text is already delivered when this runs, and nothing here may fail the turn: a drawing that is late or broken
 * only means no pictures this time. The pictures are recorded ON the reply's own row, never as a row of their own:
 * the next short answer ("2", "за") is read against the bot's last message, which must stay the reply's text.
 */
import { publishedTripWebsiteLink, tripsForWebsiteReference, websiteTripLinksInText } from "../bookingWebsite";
import { getBrand } from "../brand";
import { sendImageMessage, sendImagesMessage, sendTextMessage } from "../messenger";
import { isMetaOutboundDisabled } from "../metaOutboundKillSwitch";
import { queryNeon } from "../neonDb";
import { FOLLOW_UP_TRIP_WEB_LINE } from "../nextQuestionText";
import { classifyError, hashIdentifier, logInfo, logWarn, recordCounter } from "../observability";
import { UpstreamHttpError } from "../resilience";
import { recordReplyMediaDelivery } from "../replyMediaPolicy";
import { isStaffTakeoverSendBlocked } from "../takeoverGuard";
import { tripsNamedIn } from "../tripGrounding";
import type { TravelTrip } from "../travelTypes";
import type { ListCover } from "./listCovers";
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

/** Answers about a trip's own facts (the webhook's failTag). Lists, hand-offs, bookings, payments and notices are never here. */
const FIRST_ASK_TAGS: ReadonlySet<string> = new Set(["answer_plan", "structured_trip_fast_path", "program_fast_path", "date_availability_reply",
  "seats_fast_path", "discount_fast_path", "bare_price_fast_path", "price_lookup_fast_path", "shared_post", "model_reply"]);

/** The one open, published trip an answer without a link is about: the plan's trip, else the only trip it names. */
export function tripAnsweredAbout(reply: string, failTag: string, planTripId: string | null | undefined, trips: TravelTrip[]): TravelTrip | null {
  if (!FIRST_ASK_TAGS.has(failTag) || websiteTripLinksInText(reply).slugs.length) return null;
  const named = tripsNamedIn(reply, trips);
  // The model's free text counts only when it quotes the trip's price.
  if (failTag === "model_reply" && !reply.includes("₮")) return null;
  const trip = planTripId ? trips.find((entry) => entry.id === planTripId) : named.length === 1 ? named[0] : undefined;
  if (!trip || named.some((entry) => entry.id !== trip.id)) return null;
  return trip.status === "active" && publishedTripWebsiteLink(trip) ? trip : null;
}

export function tripCardUrl(tripId: string, version: string, n: number): string {
  return `${getBrand().botUrl}/api/trip-cards?id=${encodeURIComponent(tripId)}&v=${version}&n=${n}`;
}

/**
 * Were this trip's pictures (or its link, as a message of ours) sent to the customer: within a day, or ever.
 * A list's numbered cover (`/api/trip-cards?list=N&id=…`, listCovers.ts) never counts as the trip's pictures.
 */
async function sentBefore(senderId: string, trip: TravelTrip, ever: boolean): Promise<boolean> {
  const result = await queryNeon<{ one: number }>(
    `SELECT 1 AS one FROM travel_conversations WHERE sender_id = $1 AND role = 'assistant'
       ${ever ? "" : `AND created_at > NOW() - INTERVAL '${REPEAT_HOURS} hours'`}
       AND (strpos(attachments::text, $2) > 0 OR ($3::text IS NOT NULL AND strpos(attachments::text, $3) > 0)) LIMIT 1`,
    [senderId, `/api/trip-cards?id=${encodeURIComponent(trip.id)}&`, ever ? `"${publishedTripWebsiteLink(trip)}"` : null]);
  // An unreadable history is not proof that nothing was sent.
  return ever && !result ? true : Boolean(result?.rows.length);
}

const preparing = new Map<string, { at: number; set: Promise<TripCardSet> }>();

/** The trip's picture set, drawn if needed. Asked for while the text is still on its way, the same request is reused. */
function prepareTripCards(tripId: string): Promise<TripCardSet> {
  const running = preparing.get(tripId);
  if (running && Date.now() - running.at < PREPARE_TIMEOUT_MS) return running.set;
  const set = (async () => {
    const response = await fetch(`${getBrand().botUrl}/api/trip-cards?id=${encodeURIComponent(tripId)}`, { signal: AbortSignal.timeout(PREPARE_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`trip_cards_status_${response.status}`);
    return await response.json() as TripCardSet;
  })().finally(() => preparing.delete(tripId));
  preparing.set(tripId, { at: Date.now(), set });
  return set;
}

/** Draws the pictures of the trip an answer is about while its text is being sent, so they follow sooner. Never throws. */
export function startTripCards(input: { platform: string; tripId: string | null | undefined; failTag: string }): void {
  if (input.platform !== "facebook" || !input.tripId || !FIRST_ASK_TAGS.has(input.failTag) || !tripCardsEnabled() || isMetaOutboundDisabled()) return;
  prepareTripCards(input.tripId).catch(() => {});
}

/**
 * All pictures as one message (owner, 2026-12-03: "one full package"). Meta documents several images in a message but not
 * quick replies beside them, so a refusal is retried without the buttons, then picture by picture. Only a refusal (4xx)
 * is retried: after a timeout or a 5xx the pictures may have arrived, and a second set is worse than none.
 */
async function sendPackage(senderId: string, urls: string[], token: string, trace: Record<string, string | undefined>, buttons: string[] | undefined, sent: string[]): Promise<string> {
  const upstream = { ...trace, source: "api.webhook.trip_cards" };
  if (urls.length > 1) {
    for (const withButtons of buttons?.length ? [true, false] : [false]) {
      try {
        await sendImagesMessage(senderId, urls, token, upstream, withButtons ? buttons : undefined);
        sent.push(...urls);
        return withButtons ? "package_buttons" : "package";
      } catch (error) {
        if (!(error instanceof UpstreamHttpError) || error.status >= 500 || error.status === 429) throw error;
        logWarn("webhook.trip_cards_package_refused", { ...trace, withButtons, status: error.status, message: error.message });
      }
    }
  }
  for (const [index, url] of urls.entries()) {
    await sendImageMessage(senderId, url, token, upstream, index === urls.length - 1 ? buttons : undefined);
    sent.push(url);
  }
  return "one_by_one";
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
  /** Lets an answer without a link bring the link and the pictures, the first time (see the top of this file). */
  firstAsk?: { failTag: string; planTripId?: string | null; staffOwned?: boolean };
  buttons?: string[];
  trace?: { requestId: string; correlationId: string };
  /**
   * Epoch ms after which no picture send starts and no drawing is waited for (several picks answered in one turn: a
   * send must end inside the invocation). The trip's link, a short text, still goes.
   */
  notAfter?: number;
}): Promise<number> {
  const { senderId, token } = input;
  if (input.platform !== "facebook" || !token || !tripCardsEnabled() || isMetaOutboundDisabled()) return 0;
  const late = () => input.notAfter !== undefined && Date.now() >= input.notAfter;
  const links = websiteTripLinksInText(input.reply).slugs.length;
  const first = links === 0 && input.firstAsk && !input.firstAsk.staffOwned && FIRST_ASK_TAGS.has(input.firstAsk.failTag) ? input.firstAsk : null;
  if (links !== 1 && !first) return 0;
  const trace = { requestId: input.trace?.requestId, correlationId: input.trace?.correlationId };
  const sent: string[] = [];
  let linkSent: string | null = null;
  let planned = 0;
  try {
    const trips = await input.trips();
    const trip = first ? tripAnsweredAbout(input.reply, first.failTag, first.planTripId, trips) : tripLinkedInReply(input.reply, trips);
    if (!trip) return 0;
    if (first) {
      // Not held back by an old consultant message (owner's own test, 2026-12-03: the Page's automatic greeting counted as
      // one). While a consultant really has the conversation the bot is paused, and every send passes the takeover guard.
      if (await sentBefore(senderId, trip, true)) return 0;
      const link = publishedTripWebsiteLink(trip)!;
      await sendTextMessage(senderId, `${FOLLOW_UP_TRIP_WEB_LINE} ${link}`, token, { ...trace, source: "api.webhook.trip_first_link" });
      linkSent = link;
      recordCounter("webhook.trip_first_link_sent_total", 1, { path: first.failTag });
    } else if (!input.asked && await sentBefore(senderId, trip, false)) return 0;
    if (late()) {
      logInfo("webhook.trip_cards_skipped_deadline", { ...trace, senderHash: hashIdentifier(senderId), tripId: trip.id });
      recordCounter("webhook.trip_cards_skipped_deadline_total", 1, {});
    } else await sendPrepared(trip);
  } catch (error) {
    // A consultant took over between two pictures: stop quietly, as every other send does.
    if (!isStaffTakeoverSendBlocked(error)) {
      recordCounter("webhook.trip_cards_failed_total", 1, {});
      logWarn("webhook.trip_cards_failed", { ...trace, senderHash: hashIdentifier(senderId), sent: sent.length, planned,
        classification: classifyError(error), message: error instanceof Error ? error.message : String(error) });
    }
  }
  async function sendPrepared(trip: TravelTrip): Promise<void> {
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const set = input.notAfter === undefined ? await prepareTripCards(trip.id) : await Promise.race([
      prepareTripCards(trip.id),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("trip_cards_deadline")), Math.max(0, input.notAfter! - Date.now())); }),
    ]).finally(() => clearTimeout(timer));
    const preparedMs = Date.now() - startedAt;
    // Drawn, but too late to start a send that may take Meta's 30 s: nothing (the set is stored for next time).
    if (late()) throw new Error("trip_cards_deadline");
    planned = set.count;
    recordReplyMediaDelivery("photo", "attempted", planned);
    const urls = Array.from({ length: set.count }, (_, index) => tripCardUrl(trip.id, set.version, index + 1));
    const how = await sendPackage(senderId, urls, token!, trace, input.buttons, sent);
    logInfo("webhook.trip_cards_sent", { ...trace, senderHash: hashIdentifier(senderId), tripId: trip.id, count: sent.length, how, preparedMs,
      totalMs: Date.now() - startedAt });
  }
  recordReplyMediaDelivery("photo", "sent", sent.length);
  recordReplyMediaDelivery("photo", "failed", planned - sent.length);
  if ((sent.length || linkSent) && input.replyRowId !== null) {
    await queryNeon(`UPDATE travel_conversations SET attachments = COALESCE(attachments, '[]'::jsonb) || $2::jsonb WHERE id = $1`,
      [input.replyRowId, JSON.stringify([...(linkSent ? [{ type: "file", url: linkSent }] : []), ...sent.map((url) => ({ type: "image", url }))])]).catch(() => null);
  }
  return sent.length;
}

/**
 * A trip list's numbered cover pictures (listCovers.ts), as ONE message after the list's text, with the list's buttons.
 * Recorded on the list's own row, like a trip's pictures. Never throws: the text already went, and is complete alone.
 */
/**
 * The list's covers as ONE album: refused (4xx), once more without the buttons, then nothing. Never picture by picture:
 * up to ten loose pictures are the flood the short list replaced, and a missing cover stopped that halfway, leaving
 * four pictures under eight numbered rows (review 12-11). The list's text is complete alone.
 */
async function sendCoverAlbum(senderId: string, urls: string[], token: string, trace: Record<string, string | undefined>, buttons: string[] | undefined, sent: string[]): Promise<string> {
  const upstream = { ...trace, source: "api.webhook.trip_list_covers" };
  for (const withButtons of buttons?.length ? [true, false] : [false]) {
    try {
      await sendImagesMessage(senderId, urls, token, upstream, withButtons ? buttons : undefined);
      sent.push(...urls);
      return withButtons ? "package_buttons" : "package";
    } catch (error) {
      if (!(error instanceof UpstreamHttpError) || error.status >= 500 || error.status === 429) throw error;
      logWarn("webhook.trip_list_covers_refused", { ...trace, withButtons, status: error.status, message: error.message });
    }
  }
  return "refused";
}

export async function sendTripListCovers(input: {
  platform: string;
  senderId: string;
  token: string | null | undefined;
  covers: ListCover[];
  replyRowId: number | null;
  buttons?: string[];
  trace?: { requestId: string; correlationId: string };
}): Promise<number> {
  const { senderId, token, covers } = input;
  if (input.platform !== "facebook" || !token || covers.length < 2 || !tripCardsEnabled() || isMetaOutboundDisabled()) return 0;
  const trace = { requestId: input.trace?.requestId, correlationId: input.trace?.correlationId };
  const sent: string[] = [];
  recordReplyMediaDelivery("photo", "attempted", covers.length);
  try {
    const how = await sendCoverAlbum(senderId, covers.map((cover) => cover.url), token, trace, input.buttons, sent);
    logInfo("webhook.trip_list_covers_sent", { ...trace, senderHash: hashIdentifier(senderId), count: sent.length, how,
      numbers: covers.map((cover) => cover.number).join(",") });
    recordCounter("webhook.trip_list_covers_sent_total", 1, { how });
  } catch (error) {
    if (!isStaffTakeoverSendBlocked(error)) {
      recordCounter("webhook.trip_list_covers_failed_total", 1, {});
      logWarn("webhook.trip_list_covers_failed", { ...trace, senderHash: hashIdentifier(senderId), sent: sent.length, planned: covers.length,
        classification: classifyError(error), message: error instanceof Error ? error.message : String(error) });
    }
  }
  recordReplyMediaDelivery("photo", "sent", sent.length);
  recordReplyMediaDelivery("photo", "failed", covers.length - sent.length);
  if (sent.length && input.replyRowId !== null) {
    await queryNeon(`UPDATE travel_conversations SET attachments = COALESCE(attachments, '[]'::jsonb) || $2::jsonb WHERE id = $1`,
      [input.replyRowId, JSON.stringify(sent.map((url) => ({ type: "image", url })))]).catch(() => null);
  }
  return sent.length;
}
