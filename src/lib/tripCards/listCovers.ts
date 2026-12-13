/**
 * A trip list with numbered pictures (owner, 2026-12-11: "customers look at the pictures, not the text"). When the bot
 * answers with a list of 2–10 trips, each listed trip's cover picture (the first of its trip cards) follows the text in
 * ONE message, stamped with the trip's number in the list; the text itself is then one short line per trip.
 *
 * The numbers are stamped when Meta fetches the picture (/api/trip-cards?list=N, badge.ts), from the list made right
 * now, so nothing is kept by hand. Nothing is drawn on the customer's turn: a trip whose drawn cover is not ready
 * goes with a stand-in showing the same facts ({@link photoVersion}), and its cover is drawn in
 * the background for the next list. (Every edit or passed date makes a drawn cover stale: on 2026-12-12 fewer than
 * half were current, and most lists went out as bare text.) Pictures off, or fewer than two trips
 * with a picture, gives today's richer text; the choice is made BEFORE anything is sent, so text and pictures agree.
 */
import { getBrand } from "../brand";
import { displayedClarificationTrips } from "../clarificationOptions";
import { isMetaOutboundDisabled } from "../metaOutboundKillSwitch";
import { AMBIGUOUS_REPLY_MARKER, isPassengerCountOnly, PICTURE_LIST_MAX } from "../travelFastPathsPricing";
import { normText } from "../travelTextNorm";
import type { TravelTrip } from "../travelTypes";
import { upcomingDepartures } from "../tripFareBlock";
import { photoVersion, storedCoverVersionsInTime } from "./covers";
import { tripCardsEnabled } from "./send";
import { warmTripCardsSoon } from "./warm";

export { PICTURE_LIST_MAX };

/** One numbered cover: `number` is the trip's row in the list text. */
export type ListCover = { tripId: string; name: string; number: number; url: string };

/** A one-line row of the short list (travelFastPathsPricing formatCompactTripRow). */
const COMPACT_ROW = /^\d{1,2}\.\s.+ · /mu;

/** The last line of {@link SHORT_LIST_REASK}: the short list is still the question on screen. */
const REASK_LINE = "Дээрх жагсаалтаас аяллын дугаарыг бичээрэй 😊";
/**
 * Under the short list, a message that only gives the party or a phone number («2 том хүн 1 хүүхэд», «2 хүн
 * 99112233») gets this, not the same rows again (review 12-11: about 1,000 characters repeating what was on screen).
 * The list stays open with its numbers. Never «дугаараа» (that word reads as the phone ask).
 */
export const SHORT_LIST_REASK = `Ойлголоо 👍\n${AMBIGUOUS_REPLY_MARKER}\n${REASK_LINE}`;

/** The bot's last message was the short numbered list (or the re-ask under it): its numbers are on screen. */
export function shortListOnScreen(previousReply: string | undefined): boolean {
  return COMPACT_ROW.test(previousReply || "") || (previousReply || "").includes(REASK_LINE);
}

/**
 * A listed trip's departures by the name on its row: a short row carries no dates (its picture does), and «28нд»
 * under the list still means the one trip leaving that day (selectionAnswer.ts). Two trips of one name give none.
 */
export function departuresByTripName(trips: TravelTrip[], now = new Date()): (name: string) => string[] {
  return (name) => {
    const named = trips.filter((trip) => trip.status === "active" && normText(trip.route_name) === normText(name));
    return named.length === 1 ? upcomingDepartures(named[0], now) : [];
  };
}

/** Only the party, a phone number, or both: nothing that asks about another trip or list. */
function partyOrPhoneOnly(text: string): boolean {
  const rest = text.replace(/(?<!\d)[689]\d{3}[\s-]?\d{4}(?!\d)/gu, " ").replace(/\s+/gu, " ").trim();
  return rest !== text.trim() ? !rest.replace(/[^\p{L}\p{N}]+/gu, "") || isPassengerCountOnly(rest) : isPassengerCountOnly(rest);
}

/**
 * «list» comes first on purpose: send.ts sentBefore() counts any attachment holding `/api/trip-cards?id=<trip>&` as
 * that trip's pictures, and a list cover must never stop the trip's own link and pictures after the customer picks it.
 */
export function tripListCoverUrl(tripId: string, version: string, number: number): string {
  return `${getBrand().botUrl}/api/trip-cards?list=${number}&id=${encodeURIComponent(tripId)}&v=${version}`;
}

/** TRIP_LIST_PICTURES=off stops the list pictures alone (the trip's own pictures stay on). */
export function tripListPicturesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return tripCardsEnabled(env) && !isMetaOutboundDisabled() && (env.TRIP_LIST_PICTURES || "").trim().toLowerCase() !== "off";
}

/** `kept`: the short list already on screen stays the open question (its rows and numbers unchanged). */
export type TripListLayout = { body: string; displayed: TravelTrip[]; covers: ListCover[] | null; kept?: boolean };

/**
 * Which list text goes out, with its pictures. `build` makes the list text in either layout; `trips` are the
 * candidates its rows are read back against. `displayed` is the ONE ordered array the caller keeps as the list
 * (clarification state, buttons) and the pictures are numbered by.
 */
export async function chooseTripListLayout(input: {
  trips: TravelTrip[];
  build: (layout: "cards" | "compact") => string;
  platform: string;
  token?: string | null;
  /** A consultant owns the conversation: no pictures. */
  staffOwned: boolean;
  /** The list already on screen and the bot's last message: the same list asked again gets no second set of pictures. */
  pendingIds?: string[];
  previousReply?: string;
  /** The customer's message: the party alone under the short list gets {@link SHORT_LIST_REASK}. */
  customerText?: string;
  now?: Date;
}): Promise<TripListLayout> {
  const cards = (): TripListLayout => {
    const body = input.build("cards");
    return { body, displayed: displayedClarificationTrips(body, input.trips), covers: null };
  };
  const compact = (): { body: string; displayed: TravelTrip[] } | null => {
    const body = input.build("compact");
    if (body === "REFER" || !body.includes(AMBIGUOUS_REPLY_MARKER)) return null;
    const displayed = displayedClarificationTrips(body, input.trips);
    // Two trips with one name, or a row the list could not read back: the pictures could be numbered wrong.
    return displayed.length < 2 || displayed.length !== (body.match(/^\d{1,2}\.\s/gmu) || []).length ? null : { body, displayed };
  };
  const samePending = (ids: string[]) => Boolean(input.pendingIds && input.pendingIds.length === ids.length && input.pendingIds.every((id, i) => id === ids[i]));
  // The same list again under the short one («2 том хүн 1 хүүхэд», «2 хүн 99112233»): its numbered pictures are on
  // screen, so its rows keep their numbers, whoever owns the chat now. A phone number used to switch it to the long
  // three-row list: the stored list shrank to three, and «6» from a picture still on screen got the list again (12-11).
  // No new pictures; the party alone gets one short line, not the same rows again.
  if (input.platform === "facebook" && shortListOnScreen(input.previousReply)) {
    const open = compact();
    if (open && samePending(open.displayed.map((trip) => trip.id))) {
      return { body: input.customerText && partyOrPhoneOnly(input.customerText) ? SHORT_LIST_REASK : open.body, displayed: open.displayed, covers: null, kept: true };
    }
  }
  if (input.platform !== "facebook" || !input.token || input.staffOwned || !tripListPicturesEnabled()) return cards();
  const open = compact();
  if (!open) return cards();
  const { body, displayed } = open;
  const ids = displayed.map((trip) => trip.id);
  // The same list again right under the long list: the long list stays. Once something else was said, it is a new
  // question and gets its pictures: the open list is remembered for six hours, and a customer asking again in that
  // time got bare text (2026-12-12).
  if (samePending(ids) && (input.previousReply ?? "").includes(AMBIGUOUS_REPLY_MARKER)) return cards();
  const versions = await storedCoverVersionsInTime(ids, input.now);
  const covers = displayed.flatMap((trip, index): ListCover[] => {
    const version = versions.get(trip.id) ?? photoVersion(trip, input.now);
    return version ? [{ tripId: trip.id, name: trip.route_name, number: index + 1, url: tripListCoverUrl(trip.id, version, index + 1) }] : [];
  });
  const missing = ids.filter((id) => !versions.has(id));
  // Drawn after the response, for the next list (production only; never delays this text).
  if (missing.length) warmTripCardsSoon(missing, { debounce: true });
  return covers.length < 2 ? cards() : { body, displayed, covers };
}
