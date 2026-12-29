/**
 * Two questions a plain list of trips answers wrongly (live 2026-12-26), each decided from the trips' own data:
 * - «зөвхөн <place> аялал байна уу» when every trip that holds the place only changes planes there: an island's trip
 *   was sent to two people who asked about the city its flight passes through.
 * - «<place> нислэгтэй аялал бну» when nothing flies there: trips by land were listed as if they were the answer.
 */
import { dateIsOnSale, upcomingDepartures } from "./tripFareBlock";
import { phoneticLatinText, queryNamedPlaces, queryWantsDirectFlight, queryWantsLandFlightCombo, queryWantsLandOnlyEnhanced, tripIsDirectFlight, tripMatchesLandFlightComboIntent } from "./travelFastPathsSearch";
import type { TravelTrip } from "./travelTypes";

export type PlaceOffer = { note: string; trips: TravelTrip[] };

/** «… -ЭЭР ДАМЖИХ»: the trip's own name says it goes by way of somewhere. */
const BY_WAY_OF = /(?<!\p{L})дамж(?:их|ин|даг|сан)(?!\p{L})/iu;
const PLAIN_FLIGHT = /(?<!\p{L})(?:нисл[эе]гт[эе]й|nisl[ei]gt[ei]i)(?!\p{L})/iu;

const words = (text: string) => phoneticLatinText(text).split(/[^\p{L}\d]+/u).filter(Boolean);
const holds = (text: string, place: string) => {
  const wanted = phoneticLatinText(place);
  return words(text).some((word) => word === wanted || (wanted.length >= 5 && word.startsWith(wanted)));
};
const storedPlaces = (trip: TravelTrip): string => {
  const extra = trip.extra as { destinations?: unknown; aliases?: unknown } | null | undefined;
  return [extra?.destinations, extra?.aliases].flatMap((list) => Array.isArray(list) ? list.map(String) : []).join(" ");
};
export const goesTo = (trip: TravelTrip, place: string) => holds(`${trip.route_name} ${storedPlaces(trip)}`, place);
export const isOpen = (trip: TravelTrip, now: Date) => trip.status === "active" && trip.extra?.customer_visible !== false && upcomingDepartures(trip, now).some((date) => dateIsOnSale(trip, date, now));
const spelled = (place: string) => place.charAt(0).toUpperCase() + place.slice(1);

/** The one place the message names, or null. */
function onePlace(text: string, trips: TravelTrip[]): string | null {
  const { places } = queryNamedPlaces(text, trips);
  return places.length === 1 ? places[0] : null;
}

export function passedThroughOnly(text: string, trips: TravelTrip[], now: Date): PlaceOffer | null {
  const place = onePlace(text, trips);
  if (!place) return null;
  const holders = trips.filter((trip) => trip.status === "active" && goesTo(trip, place));
  if (!holders.length || !holders.every((trip) => BY_WAY_OF.test(trip.route_name) && !holds(trip.route_name, place))) return null;
  const open = holders.filter((trip) => isOpen(trip, now));
  return open.length ? { trips: open, note: `${spelled(place)} руу тусдаа аялал одоогоор алга байна. Дамжин өнгөрөх аялал:` } : null;
}

export function noFlightThere(text: string, trips: TravelTrip[], now: Date): PlaceOffer | null {
  if (!PLAIN_FLIGHT.test(text) || queryWantsLandFlightCombo(text) || queryWantsLandOnlyEnhanced(text)) return null;
  // «шууд нислэгтэй» has its own answer, which also names a sold-out trip.
  if (queryWantsDirectFlight(text)) return null;
  const place = onePlace(text, trips);
  if (!place) return null;
  const open = trips.filter((trip) => isOpen(trip, now) && goesTo(trip, place));
  if (!open.length || open.some(tripIsDirectFlight)) return null;
  const partly = open.filter(tripMatchesLandFlightComboIntent);
  return { trips: partly.length ? partly : open,
    note: `${spelled(place)} чиглэлд шууд нислэгтэй аялал одоогоор алга байна. ${partly.length ? "Газар, нислэг хосолсон аяллууд:" : "Одоо байгаа аяллууд:"}` };
}
