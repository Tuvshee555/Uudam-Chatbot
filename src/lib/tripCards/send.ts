/**
 * "Both" (owner, 2026-12-02): when a reply gives the customer ONE trip's website page, that trip's picture follows it:
 * one page with everything on it since 2026-12-13 (content.ts), a set of five to eight pictures before.
 *
 * Since 2026-12-03 (owner: "send the link and images the first time they ask") an answer about one trip that carries no
 * link is followed by the link and the picture too, once per customer and trip. The answer's own text never changes:
 * the link is a message of its own after it.
 *
 * The text is already delivered when this runs, and nothing here may fail the turn: a drawing that is late or broken
 * only means no picture this time. The picture is recorded ON the reply's own row, never as a row of its own:
 * the next short answer ("2", "за") is read against the bot's last message, which must stay the reply's text.
 */
import { publishedTripWebsiteLink, tripsForWebsiteReference, websiteTripLinksInText } from "../bookingWebsite";
import { getBrand } from "../brand";
import { metaRefusalReason, sendImageCarousel, sendImageMessage, sendImagesMessage, sendTextMessage, uploadImageAttachment, type CarouselCard, type Chip } from "../messenger";
import { sendImageMessage as sendIgImageMessage, sendPictureCard, sendTextMessage as sendIgTextMessage } from "../instagram";
import { isMetaOutboundDisabled } from "../metaOutboundKillSwitch";
import { queryNeon } from "../neonDb";
import { TRIP_WEB_LINE } from "../nextQuestionText";
import { classifyError, hashIdentifier, logInfo, logWarn, recordCounter } from "../observability";
import { UpstreamHttpError } from "../resilience";
import { recordReplyMediaDelivery } from "../replyMediaPolicy";
import { isStaffTakeoverSendBlocked } from "../takeoverGuard";
import { tripsNamedIn } from "../tripGrounding";
import { readableTripName } from "../tripNameText";
import type { TravelTrip } from "../travelTypes";
import { listPhotoOf, photoVersion } from "./listPhoto";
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

export function tripCardUrl(tripId: string, version: string): string {
  return `${getBrand().botUrl}/api/trip-cards?id=${encodeURIComponent(tripId)}&v=${version}&n=1`;
}

/**
 * «list» comes first on purpose: sentBefore() counts any attachment holding `/api/trip-cards?id=<trip>&` as that trip's
 * pictures, and a list cover must never stop the trip's own link and pictures after the customer picks it.
 */
export function tripListCoverUrl(tripId: string, version: string, number: number): string {
  return `${getBrand().botUrl}/api/trip-cards?list=${number}&id=${encodeURIComponent(tripId)}&v=${version}`;
}

/**
 * Were this trip's pictures (or its link, as a message of ours) sent to the customer: within a day, or ever.
 * A trip's page in a list (`/api/trip-cards?list=N&id=…`, listPages.ts) does not count: small among nine others, it
 * still comes whole, with its link, when the customer picks the trip.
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

/** The trip's page, drawn if needed. Asked for while the text is still on its way, the same request is reused. */
export function prepareTripCards(tripId: string): Promise<TripCardSet> {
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

/** Draws the page of the trip an answer is about while its text is being sent, so it follows sooner. Never throws. */
export function startTripCards(input: { platform: string; tripId: string | null | undefined; failTag: string }): void {
  if (!input.tripId || !FIRST_ASK_TAGS.has(input.failTag) || !tripCardsEnabled() || isMetaOutboundDisabled()) return;
  prepareTripCards(input.tripId).catch(() => {});
}

/**
 * Several pictures as one message (owner, 2026-12-03: "one full package"). Meta documents several images in a message but
 * not quick replies beside them, so a refusal is retried without the chips. Null when Meta refuses both. Only a refusal
 * (4xx) is retried: after a timeout or a 5xx (thrown) the pictures may have arrived, and a second set is worse than none.
 */
async function sendAlbum(senderId: string, urls: string[], token: string, trace: Record<string, string | undefined>, chips: Chip[] = []): Promise<"package_buttons" | "package" | null> {
  for (const withChips of chips.length ? [true, false] : [false]) {
    try {
      await sendImagesMessage(senderId, urls, token, trace, withChips ? chips : undefined);
      return withChips ? "package_buttons" : "package";
    } catch (error) {
      if (!refused(error)) throw error;
      logWarn("webhook.trip_cards_package_refused", { ...trace, withButtons: withChips, message: error instanceof Error ? error.message : String(error), ...metaRefusalReason(error) });
    }
  }
  return null;
}

/** Meta said no (4xx): nothing arrived, so another way may be tried. After a timeout or a 5xx it may have arrived. */
const refused = (error: unknown): boolean => error instanceof UpstreamHttpError && error.status < 500 && error.status !== 429;
const PICTURE_FILE_TIMEOUT_MS = 8_000;

/**
 * One trip's page, until something arrives: by its address (Meta downloads it), then as a file we hand to Meta, then the
 * trip's photo as a card, whose picture the customer's own Messenger loads. Live 2026-12-14 04:10–06:06 UTC Meta refused
 * pages it could download a minute later and two customers got the link alone, while cards sent in the same minutes went.
 * Returns the address of the picture that went; throws when none did.
 */
async function sendTripPage(input: { senderId: string; trip: TravelTrip; url: string; token: string; buttons?: string[];
  trace: Record<string, string | undefined>; late: () => boolean; igUserId?: string | null }): Promise<{ url: string; how: "address" | "file" | "card" }> {
  const { senderId, trip, url, token, buttons, trace, late } = input;
  // Instagram: the page itself, and when Meta refuses it, the same page on a card.
  if (input.igUserId) {
    try {
      await sendIgImageMessage(input.igUserId, senderId, url, token, trace);
      return { url, how: "address" };
    } catch (error) {
      if (!refused(error)) throw error;
      logWarn("webhook.trip_page_refused", { ...trace, tripId: trip.id, how: "address", message: error instanceof Error ? error.message : String(error), ...metaRefusalReason(error) });
      await sendPictureCard(input.igUserId, senderId, { imageUrl: url, title: readableTripName(trip.route_name), link: publishedTripWebsiteLink(trip) || undefined }, token, trace);
      return { url, how: "card" };
    }
  }
  const photo = listPhotoOf(trip);
  const ways: Array<{ how: "address" | "file" | "card"; url: string; send: () => Promise<void> }> = [
    { how: "address", url, send: () => sendImageMessage(senderId, url, token, trace, buttons) },
    { how: "file", url, send: async () => {
      const page = await fetch(url, { signal: AbortSignal.timeout(PICTURE_FILE_TIMEOUT_MS) });
      if (!page.ok) throw new Error(`trip_page_status_${page.status}`);
      const attachmentId = await uploadImageAttachment(await page.arrayBuffer(), token, trace);
      sending = true;
      await sendImageMessage(senderId, { attachmentId }, token, trace, buttons);
    } },
  ];
  if (photo) {
    const cover = tripListCoverUrl(trip.id, photoVersion(photo), 1);
    ways.push({ how: "card", url: cover, send: () => sendImageCarousel(senderId,
      [{ imageUrl: cover, title: readableTripName(trip.route_name), link: publishedTripWebsiteLink(trip) || undefined }], token, trace, buttons) });
  }
  // Getting the file to Meta reaches no customer, so whatever goes wrong there the next way may be tried.
  let sending = true;
  let last: unknown;
  for (const way of ways) {
    if (last && late()) break;
    sending = way.how !== "file";
    try {
      await way.send();
      return { url: way.url, how: way.how };
    } catch (error) {
      if (isStaffTakeoverSendBlocked(error) || (sending && !refused(error))) throw error;
      last = error;
      recordCounter("webhook.trip_page_refused_total", 1, { how: way.how });
      logWarn("webhook.trip_page_refused", { ...trace, tripId: trip.id, how: way.how, message: error instanceof Error ? error.message : String(error), ...metaRefusalReason(error) });
    }
  }
  throw last;
}

/** Follows a delivered reply with its trip's link (the first time) and page. True when the page went. Never throws. */
export async function sendTripCardsForReply(input: {
  platform: string;
  /** The Instagram account that answers; nothing is sent on Instagram without it. */
  igUserId?: string | null;
  senderId: string;
  reply: string;
  token: string | null | undefined;
  trips: () => Promise<TravelTrip[]>;
  /** The stored row of the reply the picture belongs to. */
  replyRowId: number | null;
  /** The customer asked for pictures or the programme in so many words. */
  asked: boolean;
  /** The customer chose this trip from a list: they want to see it, also when its page came earlier today (owner's test, 2026-12-13). */
  picked?: boolean;
  /** Lets an answer without a link bring the link and the picture, the first time (see the top of this file). */
  firstAsk?: { failTag: string; planTripId?: string | null; staffOwned?: boolean };
  buttons?: string[];
  trace?: { requestId: string; correlationId: string };
  /**
   * Epoch ms after which no picture send starts and no drawing is waited for (several picks answered in one turn: a
   * send must end inside the invocation). The trip's link, a short text, still goes.
   */
  notAfter?: number;
}): Promise<boolean> {
  const { senderId, token } = input;
  const igUserId = input.platform === "instagram" ? input.igUserId || null : null;
  if ((input.platform !== "facebook" && !igUserId) || !token || !tripCardsEnabled() || isMetaOutboundDisabled()) return false;
  const late = () => input.notAfter !== undefined && Date.now() >= input.notAfter;
  const links = websiteTripLinksInText(input.reply).slugs.length;
  const first = links === 0 && input.firstAsk && !input.firstAsk.staffOwned && FIRST_ASK_TAGS.has(input.firstAsk.failTag) ? input.firstAsk : null;
  if (links !== 1 && !first) return false;
  const trace = { requestId: input.trace?.requestId, correlationId: input.trace?.correlationId };
  let pageSent: string | null = null;
  let linkSent: string | null = null;
  let attempted = false;
  try {
    const trips = await input.trips();
    const trip = first ? tripAnsweredAbout(input.reply, first.failTag, first.planTripId, trips) : tripLinkedInReply(input.reply, trips);
    if (!trip) return false;
    if (first) {
      // Not held back by an old consultant message (owner's own test, 2026-12-03: the Page's automatic greeting counted as
      // one). While a consultant really has the conversation the bot is paused, and every send passes the takeover guard.
      const before = await sentBefore(senderId, trip, true);
      if (before && !input.picked) return false;
      const link = publishedTripWebsiteLink(trip)!;
      if (!before) {
        const linkTrace = { ...trace, source: "api.webhook.trip_first_link" };
        if (igUserId) await sendIgTextMessage(igUserId, senderId, `${TRIP_WEB_LINE} ${link}`, token, linkTrace);
        else await sendTextMessage(senderId, `${TRIP_WEB_LINE} ${link}`, token, linkTrace);
        linkSent = link;
        recordCounter("webhook.trip_first_link_sent_total", 1, { path: first.failTag });
      }
    } else if (!input.asked && !input.picked && await sentBefore(senderId, trip, false)) return false;
    if (late()) {
      logInfo("webhook.trip_cards_skipped_deadline", { ...trace, senderHash: hashIdentifier(senderId), tripId: trip.id });
      recordCounter("webhook.trip_cards_skipped_deadline_total", 1, {});
    } else await sendPrepared(trip);
  } catch (error) {
    // A consultant took over between the text and the picture: stop quietly, as every other send does.
    if (!isStaffTakeoverSendBlocked(error)) {
      recordCounter("webhook.trip_cards_failed_total", 1, {});
      logWarn("webhook.trip_cards_failed", { ...trace, senderHash: hashIdentifier(senderId),
        classification: classifyError(error), message: error instanceof Error ? error.message : String(error), ...metaRefusalReason(error) });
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
    attempted = true;
    const url = tripCardUrl(trip.id, set.version);
    const went = await sendTripPage({ senderId, trip, url, token: token!, buttons: input.buttons, trace: { ...trace, source: "api.webhook.trip_cards" }, late, igUserId });
    pageSent = went.url;
    logInfo("webhook.trip_cards_sent", { ...trace, senderHash: hashIdentifier(senderId), tripId: trip.id, how: went.how, preparedMs, totalMs: Date.now() - startedAt });
  }
  recordReplyMediaDelivery("photo", "attempted", attempted ? 1 : 0);
  recordReplyMediaDelivery("photo", "sent", pageSent ? 1 : 0);
  recordReplyMediaDelivery("photo", "failed", attempted && !pageSent ? 1 : 0);
  if ((pageSent || linkSent) && input.replyRowId !== null) {
    await queryNeon(`UPDATE travel_conversations SET attachments = COALESCE(attachments, '[]'::jsonb) || $2::jsonb WHERE id = $1`,
      [input.replyRowId, JSON.stringify([...(linkSent ? [{ type: "file", url: linkSent }] : []), ...(pageSent ? [{ type: "image", url: pageSent }] : [])])]).catch(() => null);
  }
  return pageSent !== null;
}

/**
 * A trip list as ONE message, after its short line: the trips' numbered pages as an album (`pages`, listPages.ts), else
 * swipeable cards (listCovers.ts). What Meta refuses (4xx) with the number chips goes once more without them, and a
 * refused album becomes the cards. Returns the pictures that went; none when nothing went or nobody can tell: the caller
 * then sends the list as text, so the customer always has the list. Never throws.
 */
export async function sendTripListCards(input: {
  senderId: string;
  token: string;
  cards: CarouselCard[];
  pages?: string[] | null;
  trace?: { requestId: string; correlationId: string };
}): Promise<string[]> {
  const { senderId, token, cards, pages } = input;
  const trace = { requestId: input.trace?.requestId, correlationId: input.trace?.correlationId };
  const chips = cards.flatMap((card, index) => card.button ? [{ title: String(index + 1), payload: card.button.payload }] : []);
  recordReplyMediaDelivery("photo", "attempted", cards.length);
  if (pages) {
    const startedAt = Date.now();
    try {
      const how = await sendAlbum(senderId, pages, token, { ...trace, source: "api.webhook.trip_list_pages" }, chips);
      if (how) {
        recordReplyMediaDelivery("photo", "sent", pages.length);
        logInfo("webhook.trip_list_pages_sent", { ...trace, senderHash: hashIdentifier(senderId), count: pages.length, how, ms: Date.now() - startedAt });
        recordCounter("webhook.trip_list_pages_sent_total", 1, { how });
        return pages;
      }
    } catch (error) {
      if (!isStaffTakeoverSendBlocked(error)) {
        logWarn("webhook.trip_list_pages_failed", { ...trace, senderHash: hashIdentifier(senderId), count: pages.length, ms: Date.now() - startedAt,
          classification: classifyError(error), message: error instanceof Error ? error.message : String(error), ...metaRefusalReason(error) });
        recordCounter("webhook.trip_list_pages_failed_total", 1, {});
      }
      recordReplyMediaDelivery("photo", "failed", cards.length);
      return [];
    }
  }
  for (const withChips of [true, false]) {
    try {
      await sendImageCarousel(senderId, cards, token, { ...trace, source: "api.webhook.trip_list_cards" }, withChips ? chips : []);
      recordReplyMediaDelivery("photo", "sent", cards.length);
      logInfo("webhook.trip_list_cards_sent", { ...trace, senderHash: hashIdentifier(senderId), count: cards.length, withChips });
      recordCounter("webhook.trip_list_cards_sent_total", 1, {});
      return cards.map((card) => card.imageUrl);
    } catch (error) {
      if (isStaffTakeoverSendBlocked(error)) break;
      logWarn("webhook.trip_list_cards_failed", { ...trace, senderHash: hashIdentifier(senderId), withChips, count: cards.length,
        classification: classifyError(error), message: error instanceof Error ? error.message : String(error), ...metaRefusalReason(error) });
      if (!refused(error)) break;
    }
  }
  recordCounter("webhook.trip_list_cards_failed_total", 1, {});
  recordReplyMediaDelivery("photo", "failed", cards.length);
  return [];
}

/** The pictures a message carried, on its own row of the conversation (staff see them in the admin inbox). */
export async function recordRowPictures(replyRowId: number | null, urls: string[]): Promise<void> {
  if (replyRowId === null || !urls.length) return;
  await queryNeon(`UPDATE travel_conversations SET attachments = COALESCE(attachments, '[]'::jsonb) || $2::jsonb WHERE id = $1`,
    [replyRowId, JSON.stringify(urls.map((url) => ({ type: "image", url })))]).catch(() => null);
}
