import test from "node:test";
import assert from "node:assert/strict";
import type { PosterTrip } from "../src/components/admin/poster/PosterTab";
import { buildSheet } from "../src/lib/poster/sheet";
import { sheetHtml } from "../src/lib/poster/sheetHtml";
import type { TravelTrip } from "../src/lib/travelTypes";

const NOW = new Date("2030-01-01T00:00:00Z");
const row = (date: string, adult: number, child: number, childLabel = "Хүүхэд 2-11 нас") => ({
  dates: [date], date_keys: [date], adult_price: adult, child_price: child,
  passenger_prices: [{ label: childLabel, age_range: childLabel.includes("2-11") ? "2-11 нас" : "", price: child, currency: "MNT" }],
});
const trip = (availability: unknown[]): TravelTrip => ({
  id: "trip-test", route_name: "Туршилтын аялал", duration_text: "8 өдөр 7 шөнө", status: "active", currency: "MNT",
  adult_price: 1000000, child_price: 800000, hotel: "Туршилтын буудал", departure_dates: ["2030-03-01", "2030-03-08", "2030-04-05"],
  photo_urls: [], notes: "", category: "", operator_name: "", seats_total: null, seats_left: null, has_food: null,
  extra: {
    price_groups: [row("2030-03-01", 1000000, 800000), row("2030-03-08", 1000000, 800000, "Хүүхэд"), row("2030-04-05", 1200000, 900000)],
    itinerary_days: [{ day: 1, title: "Эхний өдөр", description: "Нисэх\nбуух", meals: { dinner: true } }],
    included_items: ["Буудал"], website_departure_availability: availability,
  },
} as unknown as TravelTrip);
const poster = { title: "Хуучин нэр", price_table: { columns: ["Том хүн"], rows: [{ dates: "хуучин", cells: ["1₮"] }] }, days: [] } as unknown as PosterTrip;

test("the PDF prints the trip's fares date by date, not the poster's stored copy", () => {
  const sheet = buildSheet(poster, trip([]), NOW);
  assert.equal(sheet.title, "Туршилтын аялал");
  assert.ok(sheet.facts.includes("Буудал: Туршилтын буудал"));
  assert.deepEqual(sheet.table?.columns, ["Том хүн", "Хүүхэд 2-11 нас"]);
  assert.deepEqual(sheet.table?.rows.map((entry) => entry.cells), [["1,000,000₮", "800,000₮"], ["1,200,000₮", "900,000₮"]]);
  assert.equal(sheet.days[0]?.text, "Нисэх буух");
  assert.equal(sheet.days[0]?.extra, "Хоол: орой");
});

test("a full date leaves the price table and is named, a typed seat count is shown", () => {
  const sheet = buildSheet(poster, trip([
    { date: "2030-03-01", status: "SOLD_OUT", seatsLeft: null },
    { date: "2030-03-08", status: "OPEN", seatsLeft: 7 },
  ]), NOW);
  assert.ok(!sheet.table?.rows.some((entry) => /сарын 1\b/.test(entry.dates)));
  assert.ok(sheet.tableNotes.some((line) => line.startsWith("Суудал дүүрсэн: 2030 оны 3 сарын 1")));
  assert.ok(sheet.tableNotes.some((line) => line.startsWith("7 суудал үлдсэн: 2030 оны 3 сарын 8")));
});

test("when no date can be booked the old fares are not offered", () => {
  const full = ["2030-03-01", "2030-03-08", "2030-04-05"].map((date) => ({ date, status: "SOLD_OUT", seatsLeft: 0 }));
  const sheet = buildSheet(poster, trip(full), NOW);
  assert.equal(sheet.table, null);
  assert.ok(sheet.tableNotes[0]?.includes("боломжтой өдөр алга"));
});

test("a poster with no trip prints its own table, and typed markup stays text", () => {
  const sheet = buildSheet({ ...(poster as object), title: "<b>x</b>" } as unknown as PosterTrip, null, NOW);
  assert.deepEqual(sheet.table?.rows, [{ dates: "хуучин", cells: ["1₮"] }]);
  const html = sheetHtml(sheet, { logoSrc: "data:,", name: "Brand", phones: [], address: "", websiteHost: "example.com" });
  assert.ok(html.includes("&lt;b&gt;x&lt;/b&gt;"));
});
