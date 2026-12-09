/** The adult fare a customer quotes names the trip that sells it (live 12-05: an ad's stock infant-fare question). */
import type { TravelTrip } from "./travelTypes";
import { upcomingDepartures } from "./tripFareBlock";
import { normalizeTripOffers } from "./tripOffers";

/**
 * «Том хүний үнэ <amount>₮ байхад нярайны үнэ ямар байна?» (an ad's stock question): the adult fare the customer quotes
 * names the trip. The amount, when the message states the adult («том хүн») fare and exactly one amount.
 */
export function quotedAdultFare(text: string): number | null {
  if (!/том\s*хүн|tom\s*hun|adult/iu.test(text)) return null;
  const amounts = [...text.matchAll(/(?<![\d.,])(\d{1,2}(?:[ ,.]\d{3}){2}|\d{6,8})(?![\d.,]*\d)/gu)]
    .map((match) => Number(match[1].replace(/[ ,.]/g, ""))).filter((amount) => amount >= 100_000);
  return new Set(amounts).size === 1 ? amounts[0] : null;
}

/**
 * The trips that sell an adult fare of exactly `amount` on a departure still ahead (a sale fare counts), or whose listed
 * adult price is that amount (an ad quotes it; the per-date fares may have moved since).
 */
export function tripsSellingAdultFare(amount: number, trips: TravelTrip[], now = new Date()): TravelTrip[] {
  return trips.filter((trip) => trip.status === "active" && upcomingDepartures(trip, now).length > 0
    && (trip.adult_price === amount || normalizeTripOffers(trip, now).some((offer) => offer.fares.some((fare) => fare.kind === "adult"
      && fare.fare.kind === "exact" && fare.fare.amount === amount))));
}
