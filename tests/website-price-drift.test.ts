/** The website's copy of a price is checked against what a sync would write today (invented trips). */
import assert from "node:assert/strict";
import test from "node:test";
import { websiteDepartureSchedule } from "../src/lib/connectedTripMapping";
import { websitePricesDiffer } from "../src/lib/websitePriceDrift";
import { websiteTripPayload } from "../src/lib/websiteTripPayload";
import { trip } from "./helpers/understandingRoutingFixtures";

const NOW = new Date("2098-01-01T04:00:00Z");
const row = (date: string, hotel: string, adult: number) =>
  ({ dates: [date], date_keys: [date], hotel, adult_price: adult, status: "open" });

const tarvin = trip("t1", "ТАРВИН АЯЛАЛ", ["2098-02-10", "2098-03-10"], [9_000_000, null, null] as never, {
  extra: {
    price_groups: [row("2098-02-10", "Алфа", 3_900_000), row("2098-02-10", "Бета", 3_100_000), row("2098-03-10", "Алфа", 2_500_000)],
  },
});
const dates = (first: number, second: number) => [
  { startDate: "2098-02-10", price: first, childPrice: null, infantPrice: null },
  { startDate: "2098-03-10", price: second, childPrice: null, infantPrice: null },
];

test("the «from» price is the cheapest date on sale, not the next one", () => {
  const payload = websiteTripPayload(tarvin, websiteDepartureSchedule(tarvin, NOW), NOW);
  assert.equal(payload.price, 2_500_000);
  assert.deepEqual(payload.departures.map((departure) => departure.price), [3_100_000, 2_500_000]);
});

test("a date price written from one hotel option, or a stale «from» price, is seen as drift", () => {
  const site = { price: 2_500_000, childPrice: null, infantPrice: null };
  assert.equal(websitePricesDiffer(tarvin, site, dates(3_100_000, 2_500_000), NOW), false);
  assert.equal(websitePricesDiffer(tarvin, site, dates(3_900_000, 2_500_000), NOW), true);
  assert.equal(websitePricesDiffer(tarvin, { ...site, price: 3_100_000 }, dates(3_100_000, 2_500_000), NOW), true);
});

test("a date the website does not hold yet is sent again; a date cancelled there is left alone", () => {
  const site = { price: 2_500_000, childPrice: null, infantPrice: null };
  assert.equal(websitePricesDiffer(tarvin, site, dates(3_100_000, 2_500_000).slice(1), NOW), true);
  const cancelled = dates(3_900_000, 2_500_000).map((row, index) => (index === 0 ? { ...row, status: "CANCELLED" } : row));
  assert.equal(websitePricesDiffer(tarvin, site, cancelled, NOW), false);
});

test("a date already past is not missing from the website", () => {
  const later = new Date("2098-02-20T04:00:00Z");
  const site = { price: 2_500_000, childPrice: null, infantPrice: null };
  assert.equal(websitePricesDiffer(tarvin, site, dates(3_100_000, 2_500_000).slice(1), later), false);
});
