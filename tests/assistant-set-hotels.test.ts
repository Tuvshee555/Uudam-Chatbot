import assert from "node:assert/strict";
import test from "node:test";

import { planSetHotels } from "../src/lib/assistantAgent/setHotels";
import { applyFareChange } from "../src/lib/tripFareChange";
import type { TravelTrip } from "../src/lib/travelTypes";

const row = (hotel: string, adult: number, dates: string[] = []) => ({ hotel, dates, adult_price: adult, child_price: adult - 100, infant_price: 100, single_price: 50, label: "", passenger_prices: [] });
const trip = {
  id: "trip-x", route_name: "Туршилтын аялал", hotel: "Old Palm Resort, Old Sand Resort",
  notes: "Old Palm Resort: том хүн 3000₮. Old Sand Resort: том хүн 2000₮. Группын тоо 10.",
  extra: {
    hotel_profiles: [{ name: "Old Palm Resort" }, { name: "Old Sand Resort" }],
    price_groups: [row("Old Palm Resort", 3000), row("Old Sand Resort", 2000), row("Old Palm Resort", 1500, ["2027-03-01"])],
    infant_prices: [{ hotel: "Old Palm Resort", price: 100 }, { hotel: "Old Sand Resort", price: 100 }],
    itinerary_days: [{ day: 1, hotel: "Old Sand Resort" }, { day: 2 }],
  },
} as unknown as TravelTrip;

const hotels = ["New Bay Hotel", "New Hill Hotel"];

test("different old fares are never merged by guessing", () => {
  const plan = planSetHotels(trip, { hotels });
  assert.equal(plan.ok, false);
  assert.match((plan as { reason: string }).reason, /keep_fares_of/);
});

test("the new hotels share one price row per date, everywhere the old hotels were named", () => {
  const plan = planSetHotels(trip, { hotels, keep_fares_of: "Old Sand" });
  assert.ok(plan.ok);
  const extra = plan.fields.extra as Record<string, Array<Record<string, unknown>>>;
  assert.deepEqual(extra.price_groups.map((group) => [group.hotel, group.adult_price]), [["", 2000], ["", 1500]]);
  assert.deepEqual(extra.hotel_profiles.map((profile) => profile.name), hotels);
  assert.deepEqual(extra.infant_prices, [{ hotel: "", price: 100 }]);
  assert.equal(extra.itinerary_days[0].hotel, "New Bay Hotel эсвэл New Hill Hotel");
  assert.equal(extra.itinerary_days[1].hotel, undefined);
  assert.equal(plan.fields.hotel, "New Bay Hotel эсвэл New Hill Hotel");
  assert.equal(plan.fields.notes, "Группын тоо 10.");
});

test("a generic «hotel» is not a hotel name, and the same hotels again change nothing", () => {
  assert.equal(planSetHotels(trip, { hotels: ["5 одтой буудал"] }).ok, false);
  const done = { ...trip, hotel: "New Bay Hotel", notes: "", extra: { hotel_profiles: [{ name: "New Bay Hotel", url: "", description: "", media: [] }] } } as unknown as TravelTrip;
  assert.deepEqual(planSetHotels(done, { hotels: ["New Bay Hotel"] }), { ok: false, already: "буудал аль хэдийн ийм байна" });
});

test("a new infant fare also reaches the trip's own infant fare list", () => {
  const listed = { ...trip, adult_price: 3000, child_price: 2900, infant_price: 100, currency: "MNT" } as unknown as TravelTrip;
  const { fields } = applyFareChange(listed, { infant: { set: 120 } });
  assert.deepEqual((fields.extra as Record<string, unknown>).infant_prices, [{ hotel: "Old Palm Resort", price: 120 }, { hotel: "Old Sand Resort", price: 120 }]);
});
