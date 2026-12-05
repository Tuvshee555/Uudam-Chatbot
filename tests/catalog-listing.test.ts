import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test, { before } from "node:test";
import { applyTestEnv } from "./helpers/env";
import type { TravelTrip } from "../src/lib/travelTypes";

let buildCatalogListingReply: typeof import("../src/lib/catalogListing").buildCatalogListingReply;
before(async () => {
  applyTestEnv();
  ({ buildCatalogListingReply } = await import("../src/lib/catalogListing"));
});
const NOW = new Date("2026-10-03T04:00:00Z");
function trip(index = 0, fields: Partial<TravelTrip> = {}): TravelTrip {
  return { id: `invented-${index}`, category: "Шууд нислэгтэй аялал", operator_name: "Invented",
    route_name: `Вэлмор${index} шууд нислэгтэй аялал`, duration_text: `${index + 3} өдөр`,
    adult_price: 1_200_000, child_price: null, infant_price: null, currency: "MNT",
    departure_dates: ["2026-12-17"], seats_total: null, seats_left: null, has_food: null,
    status: "active", notes: "", hotel: "", source_description: "", photo_urls: [],
    extra: {}, created_at: "", updated_at: "", ...fields };
}
function listing(text: string, trips: TravelTrip[]) {
  const result = buildCatalogListingReply(text, trips, NOW);
  assert.ok(result);
  // Rows are "• name — …" (grouped catalogue) or numbered cards "1. name".
  const visible = result.reply.split("\n").flatMap((line) => {
    const row = /^(?:• |\d{1,2}\. )(.+)$/.exec(line);
    return row ? [row[1].split(" — ")[0]] : [];
  });
  assert.equal(result.listed.length, visible.length);
  assert.deepEqual(result.listed.map((t) => t.route_name), visible);
  return result;
}

test("category and generic lists default to three with remaining count; explicit all/full allows eight", () => {
  const trips = Array.from({ length: 12 }, (_, i) => trip(i));
  for (const text of ["шууд нислэгтэй аяллууд", "аяллууд"]) {
    const result = listing(text, trips);
    assert.equal(result.listed.length, 3);
    assert.match(result.reply, /Өөр 9 сонголт бий/);
    assert.doesNotMatch(result.reply, /https:/);
    assert.ok(!result.reply.includes(trips[3].route_name));
  }
  for (const text of ["бүх шууд нислэгтэй аяллууд", "full шууд нислэгтэй аяллууд", "all trips"]) {
    const result = listing(text, trips);
    assert.equal(result.listed.length, 8);
    assert.match(result.reply, /Өөр 4 сонголт бий/);
    assert.ok(!result.reply.includes(trips[8].route_name));
  }
});

test("explicit whole catalog stays grouped and listed IDs match visible rows", () => {
  const trips = Array.from({ length: 12 }, (_, i) => trip(i, { category: i < 4 ? "Ангилал А" : "Ангилал Б" }));
  const result = listing("бүх аяллын жагсаалт", trips);
  assert.equal(result.listed.length, 8);
  assert.match(result.reply, /Ангилал А:/);
  assert.match(result.reply, /Ангилал Б:/);
  assert.ok(!/том хүн/i.test(result.reply));
});

test("shortest recommendations show two by default and five explicitly requested", () => {
  const trips = Array.from({ length: 7 }, (_, i) => trip(i)).reverse();
  const compact = listing("богино хоногтой аялал", trips);
  assert.deepEqual(compact.listed.map((t) => t.id), ["invented-0", "invented-1"]);
  assert.match(compact.reply, /Өөр 5 сонголт бий/);
  assert.equal(listing("бүх богино хоногтой аялал", trips).listed.length, 5);
});

test("Lunar listings show three by default and eight for explicit full requests", () => {
  const trips = Array.from({ length: 10 }, (_, i) => trip(i, { route_name: `Сар шинийн Вэлмор${i}` }));
  const compact = listing("Сар шинийн аялал", trips);
  assert.equal(compact.listed.length, 3); assert.equal(compact.authoritative, true);
  assert.match(compact.reply, /Өөр 7 сонголт бий/);
  assert.equal(listing("бүх Сар шинийн аялал", trips).listed.length, 8);
  // Changed 2026-11-04: with no trip named for the holiday and none leaving around it, the answer
  // used to be "no special lunar trip is registered, a consultant will clarify" — a no-data
  // deflection the owner forbids. It now says the holiday's schedule is not out and shows the
  // closest departures under their own heading, never as holiday trips.
  const none = listing("Сар шинийн аялал", [trip()]);
  assert.match(none.reply, /^Цагаан сарын үеэр \(2027 оны 2 сарын 6–9 орчим\) гарах аяллын хуваарь одоогоор гараагүй/);
  // Changed 2026-11-11: a departure months from the holiday is no longer printed as "the closest"
  // (it answered nothing about the holiday); further than ~6 weeks, only the website link is given.
  assert.match(none.reply, /Шинэ хуваарийг эндээс харна уу: https:\/\/uudamtravel\.mn$/);
  assert.doesNotMatch(none.reply, /Вэлмор0|хамгийн ойр гарах аяллууд|📅/);
  assert.doesNotMatch(none.reply, /аялах боломжтой аяллууд/);
});

test("message-budget truncation returns only complete visible options, including grouped lists", () => {
  const trips = Array.from({ length: 12 }, (_, i) => trip(i, { route_name: `Вэлмор${i} ${"а".repeat(350)}` }));
  for (const text of ["all trips", "full шууд нислэгтэй аяллууд"]) {
    const result = listing(text, trips);
    assert.ok(result.reply.length <= 1800);
    assert.ok(result.listed.length > 0 && result.listed.length < 8);
    assert.match(result.reply, new RegExp(`Өөр ${12 - result.listed.length} сонголт бий`));
    for (const hidden of trips.filter((t) => !result.listed.includes(t))) assert.ok(!result.reply.includes(hidden.route_name));
  }
});

test("canonical hotel/date fare replaces stale scalar without choosing an arbitrary hotel", () => {
  const single = trip(0, { extra: { price_groups: [
    { hotel: "Verified Lodge", package_id: "standard", dates: ["2026-12-17"], adult_price: 4_000_000 },
  ] } });
  const result = listing("аяллууд", [single]);
  assert.match(result.reply, /4,000,000₮.*Verified Lodge.*standard/);
  assert.ok(!result.reply.includes("1,200,000"));
  const ambiguous = trip(0, { extra: { price_groups: [
    { hotel: "First Lodge", adult_price: 4_000_000 },
    { hotel: "Other Lodge", adult_price: 5_000_000 },
  ] } });
  const uncertain = listing("аяллууд", [ambiguous]);
  assert.ok(!/том хүн/i.test(uncertain.reply));
  assert.ok(!uncertain.reply.includes("Lodge"));
  assert.ok(!uncertain.reply.includes("1,200,000"));
});

test("different date prices, conflicting groups and unverified fares omit price instead of scalar fallback", () => {
  // Owner, 2026-12-05 (every-chat review): dates sold at different real fares show the lowest of them as «-аас» — a true
  // "from" price, never the stale scalar. Listed bare, customers asking prices got none (a Sanya trip, 6 chats).
  const byDate = listing("аяллууд", [trip(0, { departure_dates: ["2026-12-17", "2026-12-20"], extra: { price_groups: [
    { hotel: "Same Lodge", dates: ["2026-12-17"], adult_price: 4_000_000 },
    { hotel: "Same Lodge", dates: ["2026-12-20"], adult_price: 5_000_000 },
  ] } })]);
  assert.match(byDate.reply, /Том хүн 4,000,000₮-аас/u);
  assert.ok(!byDate.reply.includes("5,000,000") && !byDate.reply.includes("1,200,000"));
  const variants = [
    trip(0, { extra: { price_groups: [{ adult_price: 4_000_000 }, { adult_price: 5_000_000 }] } }),
    trip(0, { extra: { price_groups: [{ passenger_prices: [{ label: "adult", price: null }] }] } }),
    trip(0, { adult_price: 0, extra: { discounts: [{ condition: "Pay before deadline", adult_price: 2_000_000 }] } }),
  ];
  for (const value of variants) {
    const result = listing("аяллууд", [value]);
    assert.ok(!/том хүн/i.test(result.reply));
    assert.ok(!result.reply.includes("1,200,000"));
  }
});

test("verified ranges and free fares survive with hotel/package qualifications", () => {
  const range = listing("аяллууд", [trip(0, { adult_price: 3_000_000, extra: { adult_price_range: { min: 3_000_000, max: 4_000_000 } } })]);
  assert.match(range.reply, /3,000,000₮ - 4,000,000₮/);
  const free = listing("аяллууд", [trip(0, { adult_price: 0, extra: { adult_price_free: true } })]);
  assert.match(free.reply, /Том хүн Үнэгүй/);
  const longQualifier = listing("аяллууд", [trip(0, { extra: { price_groups: [{ hotel: "а".repeat(230), adult_price: 4_000_000 }] } })]);
  assert.ok(!/том хүн/i.test(longQualifier.reply));
  assert.ok(!longQualifier.reply.includes("4,000,000"));
});

test("known closed/conflicting departures are never advertised as upcoming bookable dates", () => {
  for (const status of ["SOLD_OUT", "PAUSED", "CANCELLED", "CLOSED"]) {
    const value = trip(0, { departure_dates: ["2026-12-17", "2026-12-20"], extra: { website_departure_availability: [
      { date: "2026-12-17", status, seatsLeft: 0 },
      { date: "2026-12-20", status: "OPEN", seatsLeft: 5 },
    ] } });
    const result = listing("аяллууд", [value]);
    assert.ok(!result.reply.includes("2026-12-17") && !/📅[^\n]*\b12\/17\b/.test(result.reply));
    assert.match(result.reply, /📅 12\/20/);
  }
  const closed = listing("аяллууд", [trip(0, { seats_left: 0 })]);
  assert.ok(!closed.reply.includes("📅"));
  assert.ok(!/том хүн/i.test(closed.reply));
  const groupClosed = listing("аяллууд", [trip(0, { extra: { price_groups: [{ dates: ["2026-12-17"], status: "closed" }] } })]);
  assert.ok(!groupClosed.reply.includes("2026-12-17") && !/📅[^\n]*\b12\/17\b/.test(groupClosed.reply));
  const conflict = listing("аяллууд", [trip(0, { extra: { website_departure_availability: [
    { date: "2026-12-17", status: "OPEN", seatsLeft: 4 }, { date: "2026-12-17", status: "SOLD_OUT", seatsLeft: 0 },
  ] } })]);
  assert.ok(!conflict.reply.includes("2026-12-17") && !/📅[^\n]*\b12\/17\b/.test(conflict.reply));
});

test("expired departures are excluded using Mongolia's day boundary while today and future remain", () => {
  // UTC is still October 3, but it is already October 4 in Mongolia.
  const now = new Date("2026-10-03T16:30:00Z");
  const value = trip(0, { departure_dates: ["2026-10-03", "2026-10-04", "2026-10-05"], extra: {
    website_departure_availability: [
      { date: "2026-10-03", status: "OPEN", seatsLeft: 5 },
      { date: "2026-10-04", status: "OPEN", seatsLeft: 5 },
      { date: "2026-10-05", status: "OPEN", seatsLeft: 5 },
    ],
  } });
  const result = buildCatalogListingReply("аяллууд", [value], now);
  assert.ok(result);
  assert.ok(!result.reply.includes("2026-10-03") && !/📅[^\n]*\b10\/3\b/.test(result.reply));
  assert.match(result.reply, /📅 10\/4, 10\/5/);
});

test("active trips with all departures closed use neutral compact and grouped headings", () => {
  const trips = Array.from({ length: 10 }, (_, i) => trip(i, { seats_left: 0 }));
  for (const text of ["аяллууд", "all trips"]) {
    const result = listing(text, trips);
    assert.match(result.reply, /^(?:✈️ )?Манай аяллууд/);
    assert.ok(!result.reply.includes("Одоо захиалга"));
    assert.ok(!result.reply.includes("2026-12-17") && !/📅[^\n]*\b12\/17\b/.test(result.reply));
  }
});

test("catalog and reply-policy modules load in either order without a new runtime cycle", () => {
  for (const order of [["catalogListing", "chatbotReplyPolicy"], ["chatbotReplyPolicy", "catalogListing"]]) {
    const code = `(async () => { for (const name of ${JSON.stringify(order)}) await import('./src/lib/' + name + '.ts'); })().catch(e => { console.error(e); process.exitCode = 1; });`;
    const result = spawnSync(process.execPath, ["--import", "tsx", "--eval", code], { encoding: "utf8", env: process.env });
    assert.equal(result.status, 0, result.stderr);
  }
});

test("a plain \"нислэгтэй аялал\" question lists the direct-flight trips instead of reaching the model", () => {
  const trips = [trip(0), trip(1, { category: "Газрын аялал", route_name: "Занданзуу0 газрын аялал", extra: { transport_type: "land" } })];
  for (const text of ["Уб-аас нислэгтэй аялал бн уу", "нислэгтэй аялал байна уу", "nislegtei aylal bn uu"]) {
    const result = listing(text, trips);
    assert.deepEqual(result.listed.map((t) => t.id), ["invented-0"]);
    assert.match(result.reply, /^✈️ Шууд нислэгтэй аяллууд/);
  }
});

test("catalog lists write departures as month and day, never ISO", () => {
  const result = listing("шууд нислэгтэй аяллууд", [trip(0)]);
  assert.match(result.reply, /📅 12\/17/);
  assert.doesNotMatch(result.reply, /\d{4}-\d{2}-\d{2}/);
});

test("\"call me if a seat opens\" is a handoff request, not another sold-out answer", async () => {
  const { isHandoffRequest } = await import("../src/lib/handoffDetection");
  for (const text of ["Суудал гарвал холбогдоорой", "суудал гарвал мэдэгдээрэй", "suudal garwal holbogdooroi"]) assert.equal(isHandoffRequest(text, []), true, text);
  assert.equal(isHandoffRequest("суудал хэд вэ", []), false);
});

test("a month with no day or place lists the trips leaving that month", () => {
  const trips = [trip(0), trip(1, { departure_dates: ["2026-11-05"] })];
  const december = buildCatalogListingReply("12 сард гарах аялал", trips, NOW)!;
  assert.deepEqual(december.listed.map((t) => t.id), ["invented-0"]);
  assert.match(december.reply, /^12 сард гарах аяллууд/);
  assert.match(december.reply, /📅 12\/17/);
  const november = buildCatalogListingReply("11. Сарын аялалын маршрут явуулаарай", trips, NOW)!;
  assert.deepEqual(november.listed.map((t) => t.id), ["invented-1"]);
  const none = buildCatalogListingReply("9 сард гарах аялал", trips, NOW)!;
  assert.equal(none.listed.length, 0);
  assert.match(none.reply, /9 сард гарах аялал одоогоор алга/);
  // A day, or a date written 12/17, makes it a date question for the other paths.
  assert.equal(buildCatalogListingReply("12 сарын 17 аялал", trips, NOW), null);
  assert.equal(buildCatalogListingReply("12/17 гарах аялал", trips, NOW), null);
});

test("when / season / length / 'other trips' questions list the catalogue instead of going silent", () => {
  const trips = [
    trip(0, { duration_text: "3 өдөр 2 шөнө" }),
    trip(1, { departure_dates: ["2026-11-05"], duration_text: "5 өдөр 4 шөнө" }),
    trip(2, { departure_dates: ["2027-07-12"], duration_text: "8 өдөр 7 шөнө", route_name: "Вэлмор далайн аялал" }),
  ];
  const ids = (text: string) => buildCatalogListingReply(text, trips, NOW)?.listed.map((t) => t.id);
  assert.deepEqual(ids("Хамгийн ойрын гарах аялал"), ["invented-1", "invented-0", "invented-2"]);
  assert.deepEqual(ids("Ирэх сард гарах аялал"), ["invented-1"]); // NOW is October
  assert.deepEqual(ids("Өвлийн аялал байна уу"), ["invented-0"]);
  assert.deepEqual(ids("Наадмаар аялал байна уу"), ["invented-2"]);
  assert.deepEqual(ids("Зуны аялал байна уу"), ["invented-2"]);
  assert.deepEqual(ids("5 хоногийн аялал байна уу"), ["invented-1"]);
  assert.deepEqual(ids("Далайтай аялал байна уу"), ["invented-2"]);
  assert.equal(ids("Өөр аялал байна уу")?.length, 3);
  // No trip of that length: say so and offer the nearest lengths.
  const none = buildCatalogListingReply("10 хоногийн аялал байна уу", trips, NOW)!;
  assert.match(none.reply, /10 өдрийн аялал одоогоор алга байна/);
  assert.ok(none.listed.length > 0);
  // No cruise in the catalogue: an honest answer, not silence.
  const cruise = buildCatalogListingReply("Усан онгоцны аялал байна уу", trips, NOW)!;
  assert.equal(cruise.listed.length, 0);
  assert.match(cruise.reply, /круз\) аялал нээлттэй байхгүй/);
});

test("a span of days or a Latin month gets the trips; a discount or a vague 'warm place' is left to staff", () => {
  const trips = [
    trip(0, { duration_text: "3 өдөр 2 шөнө" }),
    trip(1, { departure_dates: ["2026-11-05"], duration_text: "5 өдөр 4 шөнө" }),
    trip(2, { departure_dates: ["2027-01-04"], duration_text: "8 өдөр 7 шөнө", route_name: "Вэлмор далайн аялал" }),
  ];
  const ids = (text: string) => buildCatalogListingReply(text, trips, NOW)?.listed.map((t) => t.id);
  assert.deepEqual(ids("11/1-ээс 11/6 аялалын хөтөлбөр илгээнэ үү"), ["invented-1"]);
  assert.deepEqual(ids("12/10-12/20"), ["invented-0"]);
  assert.deepEqual(ids("1/4-5нд явах 14хүн"), ["invented-2"]);
  assert.deepEqual(ids("11сарын 1-с хойш гарах аялал"), ["invented-1"]); // after-date: the next 30 days
  assert.deepEqual(ids("11 sard ymar aylal gardag ve"), ["invented-1"]);
  // The owner's rule: no data, no answer. Nothing records a discount, and "warm" is a guess.
  assert.equal(buildCatalogListingReply("Ger buliin hyamdral bgaa yu", trips, NOW), null);
  assert.equal(buildCatalogListingReply("Haluun gazar baih", trips, NOW), null);
  // A single date (no span) and a price are other paths' questions.
  assert.equal(buildCatalogListingReply("11 сарын 25 аялал", trips, NOW), null);
  assert.equal(buildCatalogListingReply("2.890.000 гэсэн аялал", trips, NOW), null);
});

// Live 2026-11-04: the agency's post advertised company New Year trips; "шинэ жилийн аялал" is the
// trips leaving between December 1 and January 10, with the website for the rest.
test("a New Year trip question lists the New Year departures with the website, or the nearest ones", () => {
  const trips = [trip(0, { departure_dates: ["2026-12-20"] }), trip(1, { departure_dates: ["2027-01-05"] }), trip(2, { departure_dates: ["2027-02-14"] })];
  for (const text of ["шинэ жилийн аялал хаашаа вэ", "Sain bnuu ene shine jiliin ayalal haashaa be", "shin jilliin aylaliin medeelel awii", "шинэ оны аялал байна уу", "new year trip?"]) {
    const result = listing(text, trips);
    assert.equal(result.authoritative, true, text);
    assert.deepEqual(result.listed.map((t) => t.route_name), [trips[0].route_name, trips[1].route_name], text);
    assert.match(result.reply, /^🎄 Шинэ жилийн үеэр гарах аяллууд/, text);
    assert.match(result.reply, /Бүх аяллыг эндээс харна уу: https:\/\/uudamtravel\.mn/, text);
  }
  // A greeting or a medical test is not a New Year trip question.
  for (const text of ["Шинэ жилийн мэнд хүргэе", "ПСР шинжилгээ шаардлагатай юу", "шинжилгээ"]) {
    assert.equal(buildCatalogListingReply(text, trips, NOW)?.reply.includes("Шинэ жилийн үеэр") ?? false, false, text);
  }
  // Nothing leaves over New Year: say so, point to the website, show the nearest departures.
  const empty = buildCatalogListingReply("шинэ жилийн аялал байна уу", [trips[2]], NOW);
  assert.ok(empty?.authoritative);
  assert.match(empty.reply, /^Шинэ жилийн үеэр \(12 сар – 1 сарын эхээр\) гарах аялал одоогоор хуваарьт алга байна\. Бүх аяллыг эндээс харна уу: https:\/\/uudamtravel\.mn\n\nОйрын гарах аяллууд:/);
  assert.deepEqual(empty.listed.map((t) => t.route_name), [trips[2].route_name]);
  // Inside the window (early January) the current New Year is still the one asked about.
  const january = buildCatalogListingReply("шинэ жилийн аялал", trips, new Date("2027-01-03T04:00:00Z"));
  assert.deepEqual(january?.listed.map((t) => t.route_name), [trips[1].route_name]);
});
