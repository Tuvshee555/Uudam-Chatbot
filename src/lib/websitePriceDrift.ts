/**
 * The website keeps its own copy of every price, and a sync writes that copy only when a trip is edited. A price put
 * there by something else (the website's own date editor wrote whichever hotel option was edited into the date's one
 * price box), or a «from» price whose date has passed, therefore stayed. A weekly trip also gains a new date as time
 * passes, with no edit at all. This says whether a copy differs from what a sync would write today.
 */
import { websiteDepartureSchedule } from "./connectedTripMapping";
import { websiteDepartureDateKey } from "./websiteDepartureDate";
import { websiteTripPayload } from "./websiteTripPayload";
import type { TravelTrip } from "./travelTypes";

export type WebsitePrices = { price: number | null; childPrice: number | null; infantPrice: number | null };
export type WebsiteDatePrices = WebsitePrices & { startDate: string; status?: string };

const same = (left: number | null | undefined, right: number | null | undefined) => (left ?? null) === (right ?? null);

export function websitePricesDiffer(trip: TravelTrip, site: WebsitePrices, dates: WebsiteDatePrices[], now = new Date()): boolean {
  const today = websiteTripPayload(trip, websiteDepartureSchedule(trip, now), now);
  if (!same(site.price, today.price ?? 0)) return true;
  // The schedule keeps past departures; the website has no need of them.
  const ulaanbaatarDay = new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
  return today.departures.filter((departure) => departure.start.slice(0, 10) >= ulaanbaatarDay).some((departure) => {
    const row = dates.find((entry) => websiteDepartureDateKey(entry.startDate) === departure.start.slice(0, 10));
    if (!row) return true;
    // A date cancelled on the website keeps whatever it held.
    return row.status !== "CANCELLED" && (!same(row.price, departure.price) || !same(row.childPrice, departure.childPrice)
      || !same(row.infantPrice, departure.infantPrice));
  });
}
