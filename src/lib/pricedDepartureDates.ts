/**
 * A trip's price rows can sell dates its plain date list stops short of: a weekly trip was priced and open on the website
 * months past the last date in its list. The card showed those dates, and a question naming one was told there is no such
 * departure (live 12-16). A list of calendar dates takes the on-sale priced dates it is missing; a list with weekly
 * text («Пүрэв гараг бүр») already answers by weekday.
 */
import { parseDepartureDateText } from "./travelDates";
import { dateIsOnSale, upcomingDepartures } from "./tripFareBlock";
import type { TravelTrip } from "./travelTypes";

export function withPricedDepartureDates(trip: TravelTrip, now = new Date()): TravelTrip {
  const listed = trip.departure_dates || [];
  // An empty list too: every listed date may be full while the priced ones after them are open.
  if (trip.status !== "active") return trip;
  const resolved = trip.extra?.departure_dates_resolved;
  const known = new Set<string>();
  for (const text of listed) {
    const frozen = Array.isArray(resolved) ? resolved.find((row) => row?.text === text)?.ymd : null;
    const days = frozen ? [String(frozen)] : parseDepartureDateText(text, now);
    if (!days.length && !/\d/.test(text)) return trip;
    for (const day of days) known.add(day);
  }
  const priced = upcomingDepartures(trip, now).filter((date) => !known.has(date) && dateIsOnSale(trip, date, now));
  return priced.length ? { ...trip, departure_dates: [...listed, ...priced] } : trip;
}
