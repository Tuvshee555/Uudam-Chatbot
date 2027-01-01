/**
 * «Чөлөөт аялал» as the kind of trip wanted: «Өөр чөлөөт аялал байна уу», «<улс> чөлөөт аялал хэд вэ». The trips sold as
 * free ones answer it; a place that sells none is answered about its own trip (programmeFacts.ts freeTripAnswer).
 */
import { tripsInNamedCountry } from "./countryAsk";
import { isFreeName, withoutFreeWord } from "./programmeFacts";
import { normalizeTripOffers } from "./tripOffers";
import { unknownPlaceTokens } from "./placeLikeTokens";
import { requestedDepartureScope } from "./travelDates";
import { resolveTripFromUserMessage } from "./travelFastPathsSearch";
import type { TravelTrip } from "./travelTypes";
import { dateIsOnSale, upcomingDepartures } from "./tripFareBlock";

const TRIP_WORD = /(?<!\p{L})(?:аял|a[iy]a?l)/iu;
/** Trips beside the one named or in hand. */
const OTHERS = /(?<!\p{L})(?:өөр|бусад|[uo]{2}r|ondoo|busad)(?!\p{L})|(?<!\p{L})(?:биш|bish)(?!\p{L})/iu;
/** What there is, not one trip: «ямар чөлөөт аялал», «чөлөөт аялалууд», «чөлөөт аялал хайж байна». */
const WHICH = /(?<!\p{L})(?:ямар|yamar|ymar|бүх|buh|хай(?:ж|х)|hai(?:j|h))(?!\p{L})|(?<!\p{L})(?:аял\p{L}*ууд|a[iy]a?l\p{L}*uud)/iu;

/** The message asks which free trips there are, beside the trip in hand. */
export const asksWhichFreeTrips = (text: string): boolean => OTHERS.test(text) || WHICH.test(text);

/** A free trip can be booked now: the trip is sold as one, or its free package has a day on sale. */
export function freeOnSale(trip: TravelTrip, now = new Date()): boolean {
  if (trip.status !== "active") return false;
  const days = upcomingDepartures(trip, now).filter((date) => dateIsOnSale(trip, date, now));
  if (isFreeName(trip.route_name)) return days.length > 0;
  const free = normalizeTripOffers(trip, now).filter((offer) => offer.packageId && isFreeName(offer.packageId));
  return free.some((offer) => offer.dates.length ? offer.dates.some((date) => days.includes(date)) : days.length > 0);
}

/** A country its open trips go to, none of them a free one: «<улс> чөлөөт аялал» is not answered with another country's. */
export function countryWithoutFree(text: string, trips: TravelTrip[], now = new Date()): boolean {
  const there = withoutFreeWord(text) === null || OTHERS.test(text) ? [] : tripsInNamedCountry(text, trips, now);
  return there.length > 0 && !there.some((trip) => freeOnSale(trip, now));
}

/** Does the place alone settle «<place> чөлөөт аялал»? Not when it is ruled out, sells a free trip, or is a country that has one. */
export function placeSettlesFree(text: string, atPlace: TravelTrip[], trips: TravelTrip[]): boolean {
  return atPlace.length > 0 && !OTHERS.test(text) && !atPlace.some((trip) => freeOnSale(trip)) && !tripsInNamedCountry(text, trips).some((trip) => freeOnSale(trip));
}

/** The free trips the message asks for, or [] when it asks about one place's trip, a day, or there are none. */
export function freeTripsAsked(text: string, trips: TravelTrip[], now = new Date()): TravelTrip[] {
  const rest = withoutFreeWord(text);
  if (rest === null || !TRIP_WORD.test(rest) || requestedDepartureScope(text, now)) return [];
  const free = trips.filter((trip) => trip.extra.customer_visible !== false && freeOnSale(trip, now));
  const there = tripsInNamedCountry(rest, trips, now);
  if (there.length && !OTHERS.test(text)) return free.filter((trip) => there.includes(trip));
  if (!asksWhichFreeTrips(text)) return [];
  const named = resolveTripFromUserMessage(rest, trips, { allowLooseFallback: false });
  const places = [named.trip, ...named.candidates].filter((trip): trip is TravelTrip => Boolean(trip));
  // «<place>оос өөр …»: the others. «<place> ямар чөлөөт аялал»: that place's own.
  if (places.length || there.length) return OTHERS.test(text) ? free.filter((trip) => !places.includes(trip) && !there.includes(trip)) : free.filter((trip) => places.includes(trip));
  return unknownPlaceTokens(rest.replace(new RegExp(`${OTHERS.source}|${WHICH.source}`, "giu"), " "), trips).length ? [] : free;
}
