/**
 * The customer repeats what the ad they came from says: «4 хотын аялал» from an ad titled «… 4 хотын аялалд гараарай!»,
 * «<fare> төгрөгийн аялал» for the fare it prints. That is the ad's trip, not another trip that carries the same words
 * in its name (chats of 2027-01-01..02: five people who came from one ad were sent another trip).
 */
import type { AdContext } from "./adContext";
import { CITY_COUNT } from "./placeLikeTokens";
import { tripsSellingAdultFare } from "./quotedFare";
import type { TravelTrip } from "./travelTypes";

const AMOUNT_TRIP = /(?<![\d.,])(\d{1,2}(?:[ ,.']\d{3}){2}|\d{6,8})(?![\d.,]*\d)\s*(?:₮|төг\p{L}*|tug\p{L}*|tog\p{L}*)?\s*(?:аял|a[iy]a?l|ayl)/iu;

function soleTrip(context: AdContext | null, trips: TravelTrip[]): TravelTrip | null {
  if (context?.tripIds.length !== 1) return null;
  return trips.find((trip) => trip.status === "active" && trip.id === context.tripIds[0]) ?? null;
}

/** The ad's trip when the message counts the cities the way the ad's own title does. */
export function tripOfEchoedTitle(context: AdContext | null, text: string, trips: TravelTrip[]): TravelTrip | null {
  const count = CITY_COUNT.exec(text)?.[1];
  return count && context?.title && CITY_COUNT.exec(context.title)?.[1] === count ? soleTrip(context, trips) : null;
}

/** «<amount> төгрөгийн аялал»: the trip in hand, else the ad's, when it sells at that fare. */
export function tripOfNamedFare(context: AdContext | null, text: string, inHand: TravelTrip | undefined, trips: TravelTrip[], now: Date): TravelTrip | null {
  const amount = Number(AMOUNT_TRIP.exec(text)?.[1]?.replace(/\D/gu, "") ?? 0);
  if (!amount) return null;
  const own = soleTrip(context, trips);
  return [inHand, own].find((trip): trip is TravelTrip => Boolean(trip) && tripsSellingAdultFare(amount, [trip!], now).length > 0) ?? null;
}
