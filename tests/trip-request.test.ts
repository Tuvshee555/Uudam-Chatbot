import assert from "node:assert/strict";
import test from "node:test";
import { buildTripRequest, mergeTripSelection, parseRequestedPassengers, requestedPassengersFromText } from "../src/lib/tripRequest";
import type { TravelTrip } from "../src/lib/travelTypes";
import { tripMatchesRequestedDuration } from "../src/lib/travelFastPathsSearch";

const now = new Date("2026-10-02T04:00:00Z");

test("one request preserves prices, dates, hotel and passenger questions together", () => {
  const request = buildTripRequest("10 сарын 8-нд 2 том хүн, 5, 8 настай хүүхдүүд, буудал, нийт үнэ хэд вэ?", [], undefined, now);
  assert.equal(request.date, "2026-10-08");
  assert.ok(request.topics.includes("price"));
  assert.ok(request.topics.includes("availability"));
  assert.ok(request.topics.includes("hotel"));
  assert.deepEqual(request.passengers, [{ kind: "adult", count: 2 }, { kind: "child", count: 1, age: 5 }, { kind: "child", count: 1, age: 8 }]);
});

test("a hotel star requirement never becomes a passenger age or duration", () => {
  const request = buildTripRequest("4 одтой буудал уу 5 одтой юу", [], undefined, now);
  assert.deepEqual(request.passengers, []);
  assert.equal(request.days, null);
  assert.ok(request.topics.includes("hotel"));
});

test("offer selection is retained across follow-ups and reset on a different trip", () => {
  const previous = { tripId: "one", date: "2026-10-08", hotel: "Hotel Lumi", package: "program", passengers: [{ kind: "adult" as const, count: 2 }] };
  const request = buildTripRequest("үнэ хэд вэ", [], undefined, now);
  assert.deepEqual(mergeTripSelection("one", request, previous), previous);
  assert.deepEqual(mergeTripSelection("two", request, previous), { tripId: "two", date: null, hotel: null, package: null, passengers: [] });
});

test("invalid passenger counts and ages cannot enter pricing", () => {
  assert.deepEqual(parseRequestedPassengers([{ kind: "child", count: 1, age: -1 }, { kind: "adult", count: 0 }, { kind: "adult", count: 1000000 }]), []);
  assert.deepEqual(requestedPassengersFromText("2 том хүн 3 хүүхэд"), [{ kind: "adult", count: 2 }, { kind: "child", count: 3 }]);
});

test("a nearby duration is an alternative rather than an exact match", () => {
  const trip = { duration_text: "7 өдөр 6 шөнө", extra: {} } as TravelTrip;
  assert.equal(tripMatchesRequestedDuration(trip, [5, 6]), false);
  assert.equal(tripMatchesRequestedDuration(trip, [6, 7]), true);
});

test("infant months and ambiguous comma ages are not silently converted into years", () => {
  assert.deepEqual(requestedPassengersFromText("6 сартай нярай"), [{ kind: "infant", count: 1, age: 6, ageUnit: "month" }]);
  assert.deepEqual(requestedPassengersFromText("1,5 настай хүүхэд"), []);
  assert.deepEqual(requestedPassengersFromText("2 хүүхэд 5,8 настай"), [{ kind: "child", count: 1, age: 5 }, { kind: "child", count: 1, age: 8 }]);
});

test("a child-age follow-up does not drop the adults already supplied", () => {
  const previous = { tripId: "one", date: "2026-10-08", hotel: null, package: null, passengers: [{ kind: "adult" as const, count: 2 }, { kind: "child" as const, count: 1 }] };
  const request = buildTripRequest("6 настай хүүхэд", [], undefined, now);
  const selection = mergeTripSelection("one", request, previous);
  assert.deepEqual(selection.passengers, [{ kind: "adult", count: 2 }, { kind: "child", count: 1, age: 6 }]);
});

// Live 2026-12-13: families who wrote their children as «охин», «хүү» or a comma list of ages got silence.
test("a girl, a boy and a comma list of ages are travellers of their own beside the counted adults", () => {
  const read = (text: string) => { const request = buildTripRequest(text, [], undefined, now); return request.unsupportedPassengerSelection ? "unread" : request.passengers; };
  const adults = (count: number) => ({ kind: "adult", count });
  const aged = (age: number) => ({ kind: age < 2 ? "infant" : age < 12 ? "child" : "adult", count: 1, age });
  for (const text of ["8 nas ohin 12 nas ohin 2 tom hun", "8 nas ohin / 12 nas ohin / 2 tom hun", "8 нас охин 12 нас охин 2 том хүн"]) {
    assert.deepEqual(read(text), [adults(2), aged(8), aged(12)], text);
  }
  assert.deepEqual(read("2 том хүн, 14 настай охин, 9 настай хүү"), [adults(2), aged(14), aged(9)]);
  assert.deepEqual(read("2 tom hun 13 nastai huu"), [adults(2), aged(13)]);
  assert.deepEqual(read("14,7,2 nastai huuhduud uniin medeelel"), [aged(14), aged(7), aged(2)]);
  assert.deepEqual(read("2 том хүн 6,9 настай хүүхэд"), [adults(2), aged(6), aged(9)]);
  // Still never guessed: an adult's own age, a year and a half, a number that may be a half, and «хүү» as bank interest.
  for (const text of ["2 том хүн 35 настай", "3 том хүн 16 настай 1", "2 том хүн 1,5 настай хүүхэд", "2 том хүн 3,5 настай хүүхэд", "банкны хүү хэд вэ 2 том хүн 30 настай"]) {
    assert.equal(read(text), "unread", text);
  }
});

test("counts written after their words are not moved to the next word", () => {
  const read = (text: string) => buildTripRequest(text, [], undefined, now).passengers;
  assert.deepEqual(read("том хүн 3 хүүхэд 2"), [{ kind: "adult", count: 3 }, { kind: "child", count: 2 }]);
  assert.deepEqual(read("tom hun 2, huuhed 1 nyarai 1"), [{ kind: "adult", count: 2 }, { kind: "child", count: 1 }, { kind: "infant", count: 1 }]);
  assert.deepEqual(read("том хүн 2 хүүхэд 2 (10, 7 настай)"), [{ kind: "adult", count: 2 }, { kind: "child", count: 1, age: 10 }, { kind: "child", count: 1, age: 7 }]);
  assert.deepEqual(read("том хүн 2 хүүхэд 5 настай"), [{ kind: "adult", count: 2 }, { kind: "child", count: 1, age: 5 }]);
  assert.deepEqual(read("2 том хүн 2 хүүхэд 1 нярай"), [{ kind: "adult", count: 2 }, { kind: "child", count: 2 }, { kind: "infant", count: 1 }]);
});
