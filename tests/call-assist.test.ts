/**
 * The call helper (src/lib/callAssist): a caller types the customer's words in shorthand and gets the trip's real day,
 * fare, seats and the other options back. Invented catalogue, no database, no model (the coach is a fake transport).
 *
 * Every journey also checks the helper's own rules: nothing is guessed (an unknown place is "not in the catalogue"),
 * a closed day is never offered, every price on the card is a catalogue fare or arithmetic on them, and the party's
 * total adds up.
 */
import assert from "node:assert/strict";
import test from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { applyTestEnv } from "./helpers/env";

applyTestEnv();

import type { CallAssistResult, CallState } from "../src/lib/callAssist";
import type { TravelTrip } from "../src/lib/travelTypes";

/** The helper's modules read the server environment when they load, so they load after applyTestEnv(). */
async function lib() {
  const [assist, catalogue, coach, parse, claude, search, fare] = await Promise.all([
    import("../src/lib/callAssist"),
    import("../src/lib/callAssist/catalogue"),
    import("../src/lib/callAssist/coach"),
    import("../src/lib/callAssist/parse"),
    import("../src/lib/anthropicChat"),
    import("../src/lib/travelFastPathsSearch"),
    import("../src/lib/tripFareBlock"),
  ]);
  return { ...assist, ...catalogue, ...coach, ...parse, ...claude, ...search, ...fare };
}

const NOW = new Date("2098-11-20T05:00:00Z");
type Row = Record<string, unknown>;

const trip = (id: string, name: string, dates: string[], fares: [number, number, number | null], extra: Row = {}, fields: Row = {}): TravelTrip => ({
  id, route_name: name, operator_name: "Fixture agency", category: "Аялал", adult_price: fares[0], child_price: fares[1], infant_price: fares[2],
  currency: "MNT", status: "active", duration_text: "5 өдөр 4 шөнө", departure_dates: dates, seats_total: 20, seats_left: 10,
  has_food: null, hotel: "", photo_urls: [], notes: "", source_description: "", created_at: "", updated_at: "",
  extra: { customer_visible: true, age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-23 сар" }, ...extra }, ...fields,
}) as unknown as TravelTrip;
const avail = (rows: Array<[string, string, number | null]>): Row => ({ website_departure_availability: rows.map(([date, status, seatsLeft]) => ({ date, status, seatsLeft })) });

const ZEN = trip("zen", "ЗЕНОРА ХОТЫН АЯЛАЛ", ["2098-12-26", "2098-12-30", "2099-01-06"], [3_590_000, 2_990_000, 351_000],
  { aliases: ["Зенора", "Zenora"], destinations: ["Зенора"], ...avail([["2098-12-26", "ALMOST_FULL", 3], ["2098-12-30", "OPEN", 8], ["2099-01-06", "SOLD_OUT", 0]]) }, { has_food: true, hotel: "Zenora Palace" });
const ZENM = trip("zenm", "ЗЕНОРА - МИРАНДА ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2098-12-28", "2098-12-30"], [4_190_000, 3_500_000, null],
  { aliases: ["Миранда"], destinations: ["Зенора", "Миранда"], transport_type: "direct_flight" });
const VEL = trip("vel", "ВЭЛМОР ДАЛАЙН ЭРГИЙН АЯЛАЛ", ["2098-12-29", "2098-12-31"], [1_391_000, 1_191_000, null],
  { booking_terms: { visa: "Тестийн виз мэдээлэл." }, website_slug: "velmor-test", website_published: true });
const NORV = trip("norv", "НОРВЕЛ ХОТЫН АЯЛАЛ", ["2098-12-30", "2099-01-13"], [1_791_000, 1_591_000, 381_000],
  { aliases: ["Норвел"], destinations: ["Норвел"], ...avail([["2098-12-30", "SOLD_OUT", 0], ["2099-01-13", "OPEN", null]]) });
const NORC = trip("norc", "НОРВЕЛ - КАЛДОР ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2098-12-31", "2099-01-02"], [2_391_000, 1_991_000, 381_000], { aliases: ["Калдор"], destinations: ["Норвел", "Калдор"] });
const PAR = trip("par", "ПАРЛИНА АЯЛАЛ", ["2098-12-30"], [2_500_000, 2_000_000, null], {
  aliases: ["Парлина"], ...avail([["2098-12-30", "OPEN", null]]),
  website_departure_deals: [{ date: "2098-12-30", regular_adult_price: 2_500_000, regular_child_price: 2_000_000, sale_adult_price: 2_200_000, sale_child_price: null, featured: false }],
});
const HOT = trip("hot", "ОРВЕЛИЯ ЭРГИЙН АМРАЛТ", ["2098-12-30"], [4_000_000, 2_500_000, null], {
  aliases: ["Орвелия"],
  price_groups: [
    { id: "a", hotel_id: "hotel-a", hotel: "Alpha Resort", dates: ["2098-12-30"], adult_price: 4_000_000, child_price: 2_500_000 },
    { id: "b", hotel_id: "hotel-b", hotel: "Beta Resort", dates: ["2098-12-30"], adult_price: 5_000_000, child_price: 3_500_000 },
  ],
});
const HYP = trip("hyp", "ТАРВИН-ЛИНГКОНГ-МАКАР АЯЛАЛ", ["2098-12-30"], [3_000_000, 2_500_000, null]);
const ENDED = trip("end", "ОРМЕЛ ХОТЫН АЯЛАЛ", ["2098-01-10"], [1_000_000, 900_000, null], { aliases: ["Ормел"], archived_reason: "all_departure_dates_passed" }, { status: "archived" });
const CATALOGUE = [ZEN, ZENM, VEL, NORV, NORC, PAR, HOT, HYP];

const fareAmounts = new Set(CATALOGUE.flatMap((value) => [value.adult_price, value.child_price, value.infant_price,
  ...((value.extra.price_groups as Row[] | undefined) ?? []).flatMap((row) => [row.adult_price, row.child_price]),
  ...((value.extra.website_departure_deals as Row[] | undefined) ?? []).flatMap((row) => [row.regular_adult_price, row.regular_child_price, row.sale_adult_price])]
  .filter((fare): fare is number => typeof fare === "number")));

/** The call as the page drives it: each line sees the state the previous one left. */
function call(trips: TravelTrip[] = CATALOGUE, loadEnded?: () => Promise<TravelTrip[]>) {
  let state: Partial<CallState> = {};
  const step = async (input: { text?: string; pickTripId?: string; state?: Partial<CallState> }): Promise<CallAssistResult> => {
    const m = await lib();
    const result = await m.runCallAssist({ ...input, state: input.state ?? state, trips, loadEnded, now: NOW });
    state = result.state;
    check(result, trips, m.dateIsOnSale);
    return result;
  };
  return { say: (text: string) => step({ text }), pick: (pickTripId: string) => step({ pickTripId }), set: (next: Partial<CallState>) => step({ state: { ...state, ...next } }), get state() { return state as CallState; } };
}

/** The helper's rules, applied to every card in this file. */
function check(result: CallAssistResult, trips: TravelTrip[], dateIsOnSale: (trip: TravelTrip, date: string, now?: Date) => boolean) {
  const texts = [result.headline, result.noData ?? "", ...result.say.map((line) => line.text), ...result.fares.map((row) => `${row.who} ${row.amount}`), result.total ?? "", result.note];
  for (const text of texts) assert.doesNotMatch(text, /undefined|null|NaN|Invalid Date|\[object/, `leaked value: ${text}`);
  // Every amount on the card is a catalogue fare, or the party's total.
  const total = result.total ? Number(result.total.replace(/[^\d]/g, "")) : null;
  for (const text of texts) for (const match of text.matchAll(/(\d{1,3}(?:,\d{3})+)₮/g)) {
    const amount = Number(match[1].replace(/,/g, ""));
    assert.ok(fareAmounts.has(amount) || amount === total, `amount ${amount} is not a catalogue fare: ${text}`);
  }
  // The total is the sum of the fare lines it is made of.
  if (total !== null) {
    const sum = result.fares.reduce((acc, row) => acc + Number(/× (\d+)/.exec(row.who)?.[1] ?? 0) * Number(row.amount.replace(/[^\d]/g, "")), 0);
    assert.equal(total, sum, `total must add up: ${JSON.stringify(result.fares)}`);
  }
  // A closed day is never offered: every day and trip offered can still be booked.
  const offered = [
    ...result.days.map((option) => ({ id: result.state.tripId, date: option.date })),
    ...result.calendar.map((option) => ({ id: result.state.tripId, date: option.date })),
    ...result.options.sameTrip.map((option) => ({ id: result.state.tripId, date: option.date })),
    ...[...result.options.sameDirection, ...result.options.around, ...result.pick].flatMap((option) => option.dates.map((date) => ({ id: option.tripId, date: date.date }))),
  ];
  for (const { id, date } of offered) {
    const found = trips.find((value) => value.id === id);
    assert.ok(found, `offered trip ${id} is in the catalogue`);
    assert.ok(dateIsOnSale(found, date, NOW), `${id} ${date} is closed but was offered`);
  }
}

test("an open day: the trip, the day, the fares and the question to ask next", async () => {
  const c = call();
  const result = await c.say("velmor 12/31");
  assert.equal(result.status, "trip");
  assert.equal(result.tripName, VEL.route_name);
  assert.equal(result.date?.status, "open");
  assert.match(result.say[0].text, /12 сарын 31-нд гарна — захиалга нээлттэй/);
  assert.ok(result.fares.some((row) => row.who.startsWith("Том хүн") && row.amount === "1,391,000₮"));
  assert.ok(result.fares.some((row) => row.who === "Нярай" && /тодруулж мэдээлэл аваарай/.test(row.amount)), "an infant with no fare is asked about, not left out");
  assert.ok(result.needs.some((need) => need.field === "passengers"));
  assert.equal(result.total, null, "no party yet, no total");
});

test("seats: a typed count is read out, and «цөөн суудал» is said when staff marked it", async () => {
  const c = call();
  await c.say("12/30 zenora");
  const counted = await c.pick("zen");
  assert.match(counted.say.map((line) => line.text).join("\n"), /8 суудал үлдсэн/);
  const low = await c.say("12/26");
  assert.equal(low.date?.status, "low");
  assert.match(low.say.map((line) => line.text).join("\n"), /[Цц]өөн суудал/);
});

test("a full day is said to be full, and only bookable days, trips and dates are offered instead", async () => {
  const c = call();
  const result = await c.say("norvel 12/30");
  assert.equal(result.date?.status, "full");
  assert.match(result.say[0].text, /12 сарын 30-нд суудал дүүрсэн/);
  assert.deepEqual(result.options.sameTrip.map((option) => option.date), ["2099-01-13"]);
  assert.deepEqual(result.calendar.map((option) => option.date), ["2099-01-13"], "the day strip lists only days that can still be booked");
  assert.ok(result.options.sameDirection.some((option) => option.tripId === "norc"), "a trip going the same way is offered");
  assert.equal(result.total, null);
  assert.equal(result.fares.length, 0, "no fare is quoted for a closed day");
});

test("a day the trip never leaves is not «full»: the nearest real days are offered", async () => {
  const c = call();
  const result = await c.say("velmor 12/30");
  assert.equal(result.date?.status, "not_scheduled");
  assert.match(result.say[0].text, /гарахаар товлогдоогүй/);
  assert.deepEqual(result.options.sameTrip.map((option) => option.date).sort(), ["2098-12-29", "2098-12-31"]);
});

test("a day made full by staff stays «full» after the customer-view preparation (the closed day is not dropped)", async () => {
  const m = await lib();
  const raw = { ...ZEN };
  assert.ok(!m.sanitizeTripForCustomers(raw).departure_dates.includes("2099-01-06"), "the bot's own customer view drops a closed day");
  const prepared = m.prepareCallTrip(raw);
  assert.deepEqual(prepared.departure_dates, raw.departure_dates);
  assert.equal(prepared.status, raw.status);
  const c = call([prepared, ZENM, VEL, NORV, NORC, PAR, HOT]);
  await c.say("zenora 1/6");
  const result = await c.pick("zen");
  assert.equal(result.date?.status, "full");
});

test("a place the catalogue does not have is never guessed: a no-data card, the real trips of that day, close spellings offered", async () => {
  const c = call();
  const unknown = await c.say("ravenport 12/30");
  assert.equal(unknown.status, "no_trip");
  assert.equal(unknown.tripName, null);
  assert.match(unknown.noData ?? "", /ravenport/);
  assert.equal(unknown.fares.length, 0);
  assert.equal(unknown.state.tripId, null);
  assert.equal(unknown.state.date, "2098-12-30", "the day the customer asked for is kept");
  assert.ok(unknown.options.around.length > 0, "trips that really leave then are listed");
  const typo = await call().say("zenra 12/30");
  assert.equal(typo.status, "no_trip");
  assert.deepEqual(typo.pick.map((option) => option.tripId).sort(), ["zen", "zenm"], "the close spellings are offered, not chosen");
  assert.equal(typo.say[0].kind, "ask", "a close spelling is asked about, not answered with «no trip»");
  assert.match(typo.say[0].text, /ЗЕНОРА.* гэж байна уу\?/);
  assert.doesNotMatch(typo.say.map((line) => line.text).join(" "), /харагдахгүй/);
  assert.match(unknown.say[0].text, /нээлттэй аялал харагдахгүй байна/, "nothing close: the caller is told there is no such trip");
  assert.equal(typo.state.tripId, null);
  // A place inside a hyphenated name is found by its spelling too (two letters off, same first letter): offered, not chosen.
  const hyphen = await call().say("lingkok 12/30");
  assert.equal(hyphen.status, "no_trip");
  assert.deepEqual(hyphen.pick.map((option) => option.tripId), ["hyp"]);
  // A word two letters off that starts differently is not offered.
  const far = await call().say("pingkok 12/30");
  assert.deepEqual(far.pick, []);
});

test("two trips fit: the caller is asked which, a number or a tap picks, and the asked day and party are kept", async () => {
  const c = call();
  const which = await c.say("12/30 zenora 2+1");
  assert.equal(which.status, "pick_trip");
  assert.deepEqual(which.pick.map((option) => option.tripId), ["zen", "zenm"]);
  assert.equal(which.chips.date, "12 сарын 30");
  assert.equal(which.chips.party, "2 том хүн, 1 хүүхэд");
  const picked = await c.say("2");
  assert.equal(picked.status, "trip");
  assert.equal(picked.tripName, ZENM.route_name);
  assert.equal(picked.state.date, "2098-12-30");
  assert.equal(picked.total, "11,880,000₮", "2 × 4,190,000 + 3,500,000");
});

test("the party changes line by line: the total follows, and a restated adult count replaces the old one", async () => {
  const c = call();
  await c.say("velmor 12/31");
  const family = await c.say("2 том 1 хүүхэд");
  assert.equal(family.total, "3,973,000₮");
  const three = await c.say("3 том");
  assert.equal(three.total, "4,173,000₮");
  assert.equal(three.chips.party, "3 том хүн");
  const shorthand = await call().say("velmor 12/31 2 adults 1 kid");
  assert.equal(shorthand.total, "3,973,000₮");
});

test("a child's age decides the fare band: 15 pays the adult fare, 5 the child fare, and an infant with no fare gives no total", async () => {
  const teen = await call().say("velmor 12/31 2 tom 1 huuhed 15 nastai");
  assert.equal(teen.total, "4,173,000₮", "12 and over is an adult: 3 × 1,391,000");
  const child = await call().say("velmor 12/31 2 tom 1 huuhed 5 nastai");
  assert.equal(child.total, "3,973,000₮", "2 × 1,391,000 + 1,191,000");
  const infant = await call().say("velmor 12/31 2 tom 1 nyaray");
  assert.equal(infant.total, null, "the infant fare is not in the data: no total is made up");
  assert.ok(infant.fares.length > 0, "the other fares are still shown");
  assert.ok(infant.fares.some((row) => /тодруулж мэдээлэл аваарай/.test(row.amount)));
  assert.ok(infant.needs.some((need) => /Нярайн үнэ системд алга/.test(need.question)), "the caller is told to ask the consultant, not to ask the customer a child's age");
  assert.ok(!infant.needs.some((need) => /насыг/.test(need.question)));
  assert.equal(infant.chips.party, "2 том хүн, 1 нярай");
  assert.equal((await call().say("velmor 12/31 2+1+1")).chips.party, "2 том хүн, 1 хүүхэд, 1 нярай");
});

test("ten or more is a group: the fare per person is shown, the total is staff's", async () => {
  const c = call();
  const result = await c.say("velmor 12/31 50 hun");
  assert.equal(result.state.groupSize, 50);
  assert.equal(result.total, null);
  assert.match(result.say.map((line) => line.text).join("\n"), /50 хүнтэй групп — нийт үнийг зөвлөх тооцож хэлнэ/);
  assert.ok(result.fares.length > 0);
});

test("a sale day shows the sale fare with the regular fare beside it", async () => {
  const c = call();
  const result = await c.say("parlina 12/30");
  const adult = result.fares.find((row) => row.who.startsWith("Том хүн"));
  assert.equal(adult?.amount, "2,200,000₮");
  assert.equal(adult?.regular, "2,500,000₮");
  assert.match(result.say.map((line) => line.text).join("\n"), /хэвийн 2,500,000₮/);
});

test("a trip sold by hotel asks which hotel, shows the lowest fare as «-аас», and prices the chosen hotel", async () => {
  const c = call();
  const asked = await c.say("orvelia 12/30");
  const hotel = asked.needs.find((need) => need.field === "hotel");
  assert.deepEqual(hotel?.options.sort(), ["Alpha Resort", "Beta Resort"]);
  assert.equal(asked.fares[0].amount, "4,000,000₮-аас");
  assert.equal(asked.total, null);
  const beta = await c.say("beta resort 2 tom");
  assert.equal(beta.status, "trip");
  assert.equal(beta.chips.hotel, "Beta Resort");
  assert.equal(beta.total, "10,000,000₮");
});

test("only a date or a party typed: the caller is asked where, and the trips of that day are listed", async () => {
  const c = call();
  const day = await c.say("12/30");
  assert.equal(day.status, "need_trip");
  assert.ok(day.options.around.some((option) => option.tripId === "zen"));
  assert.ok(day.say.some((line) => line.kind === "ask"));
  const empty = await (await lib()).runCallAssist({ trips: CATALOGUE, now: NOW });
  assert.equal(empty.status, "need_trip");
  assert.deepEqual(empty.say, []);
});

test("a month asked: the trip's days inside it are listed to read out and tap", async () => {
  const c = call();
  const result = await c.say("velmor 12 sard");
  assert.deepEqual(result.days.map((option) => option.date), ["2098-12-29", "2098-12-31"]);
  assert.match(result.say[0].text, /12 сард гарах өдрүүд/);
  const tapped = await c.set({ date: "2098-12-29", window: null });
  assert.equal(tapped.date?.status, "open");
});

test("removing a chip returns the call to the question before it", async () => {
  const c = call();
  await c.say("velmor 12/31 2+1");
  const noParty = await c.set({ passengers: [], groupSize: null });
  assert.equal(noParty.total, null);
  const noDate = await c.set({ date: null });
  assert.equal(noDate.date, null);
  assert.ok(noDate.days.length > 0);
});

test("an ended trip is called ended, with the group line and open trips going the same way", async () => {
  const c = call(CATALOGUE, async () => [ENDED]);
  const result = await c.say("ormel 12/30");
  assert.equal(result.status, "ended_trip");
  assert.match(result.say[0].text, /аялал дууссан/);
  assert.equal(result.fares.length, 0);
});

test("pushback answers come from the trip's own data; with no data they say so; none promises a discount or confirms a payment", async () => {
  const c = call();
  const result = await c.say("velmor 12/31");
  const line = (id: string) => result.objections.find((objection) => objection.id === id)!.lines.join(" ");
  assert.match(line("price"), /Төсөв хэд вэ\?/);
  assert.doesNotMatch(line("price"), /хямдрал(?!тай өдөр)|буулгаж|хөнгөлж/);
  assert.match(line("visa"), /Тестийн виз мэдээлэл/);
  assert.match(line("payment"), /системд алга/);
  assert.match(line("payment"), /зөвлөх шалгаж баталгаажуулна/);
  assert.doesNotMatch(line("payment"), /төлбөр орсон|хүлээн авлаа/);
  const none = await call().say("norvel 12/30");
  assert.match(none.objections.find((objection) => objection.id === "visa")!.lines.join(" "), /системд алга/);
});

test("the catalogue in memory: used as it is for 20 s, served stale at once while one refresh runs, awaited when old or refreshed by hand", async () => {
  const { createCallCatalogue } = await lib();
  let clock = 1_000_000;
  let reads = 0;
  let release: () => void = () => undefined;
  let blocked = false;
  const load = createCallCatalogue(async () => {
    reads += 1;
    const version = reads;
    if (blocked) await new Promise<void>((resolve) => { release = resolve; });
    return [trip(`v${version}`, `ВЕРСИЯ ${version}`, ["2098-12-30"], [1_000_000, 900_000, null])];
  }, () => clock);
  const first = await load();
  assert.equal(first.trips[0].id, "v1");
  clock += 19_000;
  assert.equal((await load()).trips[0].id, "v1");
  assert.equal(reads, 1, "inside 20 s nothing is read again");
  clock += 2_000;
  blocked = true;
  const stale = await load();
  assert.equal(stale.trips[0].id, "v1", "21 s old: the line is answered at once from memory");
  await load();
  assert.equal(reads, 2, "and only ONE refresh is started");
  release();
  await new Promise((resolve) => setTimeout(resolve, 10));
  blocked = false;
  assert.equal((await load()).trips[0].id, "v2", "the refresh replaced the memory");
  clock += 3 * 60_000;
  assert.equal((await load()).trips[0].id, "v3", "older than 2 min: the line waits for a fresh read");
  assert.equal((await load(true)).trips[0].id, "v4", "the refresh button always reads");
  const failing = createCallCatalogue(async () => { throw new Error("db down"); }, () => clock);
  await assert.rejects(failing(), /db down/);
  await assert.rejects(failing(), /db down/, "a failed read is not remembered: the next line tries again");
});

test("a trip published on the website carries its link, on the card and in every list; an unpublished one has none", async () => {
  const c = call();
  const result = await c.say("velmor 12/31");
  assert.equal(result.tripUrl?.endsWith("/trips/velmor-test"), true);
  const other = await c.say("zenora 12/30");
  const pickIds = other.pick.map((option) => [option.tripId, option.url]);
  assert.deepEqual(pickIds, [["zen", null], ["zenm", null]]);
  const around = (await call().say("12/29")).options.around.find((option) => option.tripId === "vel");
  assert.equal(around?.url?.endsWith("/trips/velmor-test"), true);
});

test("shorthand: «2+1», «kid», «pax» and «хүүх» are read as the words the parser knows", async () => {
  const { normalizeShorthand } = await lib();
  assert.equal(normalizeShorthand("2+1"), "2 том 1 хүүхэд");
  assert.equal(normalizeShorthand("2+1+1"), "2 том 1 хүүхэд 1 нярай");
  assert.match(normalizeShorthand("2 adults 1 kid"), /1 child/);
  assert.equal(normalizeShorthand("3 pax"), "3 хүн");
  assert.match(normalizeShorthand("2 том 1 хүүх 5 настай"), /1 хүүхэд 5/);
  assert.equal(normalizeShorthand("12/30+"), "12/30+", "a day is not a party");
});

test("the state a browser sends back is checked: bad values are dropped", async () => {
  const { sanitizeCallState, EMPTY_CALL_STATE } = await lib();
  const state = sanitizeCallState({ tripId: 5 as never, date: "drop table", passengers: [{ kind: "x", count: -1 }] as never, window: { month: 99, year: 1, range: ["a", "b"] } as never, groupSize: 3 });
  assert.deepEqual(state, EMPTY_CALL_STATE);
  assert.equal(sanitizeCallState({ date: "2098-12-30", groupSize: 12 }).groupSize, 12);
});

test("the coach: only the card's facts reach the model, and an amount that is not on the card is flagged", async () => {
  const { runCallAssist, callFactsText, ungroundedClaims, askCallCoach, coachPrompt, setClaudeClientForTests } = await lib();
  const card = await runCallAssist({ text: "velmor 12/31 2+1", trips: CATALOGUE, now: NOW });
  const facts = callFactsText(card);
  assert.match(facts, /Нийт: 3,973,000₮/);
  assert.match(facts, /Аялал: ВЭЛМОР/);
  assert.deepEqual(ungroundedClaims("Нийт 3,973,000₮, 12 сарын 31-нд гарна.", facts), []);
  assert.deepEqual(ungroundedClaims("Нийт 9,999,000₮, 1 сарын 5-нд гарна.", facts), ["9,999,000₮", "1 сарын 5"]);

  const sent: string[] = [];
  const fetchImpl = async (_url: string | URL | Request, init?: RequestInit) => {
    sent.push(String(init?.body));
    const text = "Нийт 3,973,000₮. Өөр хямдрал харагдахгүй байна.";
    const events = [
      ["message_start", { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 500, output_tokens: 0 } } }],
      ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }],
      ["content_block_stop", { type: "content_block_stop", index: 0 }],
      ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 30 } }],
      ["message_stop", { type: "message_stop" }],
    ] as const;
    return new Response(events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  const saved = { AI_PROVIDER: process.env.AI_PROVIDER, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY };
  Object.assign(process.env, { AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "test-anthropic-key" });
  setClaudeClientForTests(new Anthropic({ apiKey: "test-anthropic-key", fetch: fetchImpl as never, maxRetries: 0 }));
  try {
    const outcome = await askCallCoach({ facts, question: "Найз нь хямдхан авсан гэж байна" });
    assert.ok(outcome.ok);
    assert.match(outcome.ok ? outcome.answer : "", /3,973,000₮/);
    assert.equal(outcome.ok ? outcome.warning : "x", null);
    assert.equal(sent.length, 1, "one click is one model call");
    assert.ok(sent[0].includes(coachPrompt(facts, "Найз нь хямдхан авсан гэж байна").slice(0, 80).replace(/\n/g, "\\n")) || sent[0].includes("ФАКТ"));
    const empty = await askCallCoach({ facts, question: "   " });
    assert.equal(empty.ok, false);
    assert.equal(sent.length, 1, "an empty question never calls the model");
  } finally {
    setClaudeClientForTests(null);
    for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  }
});

test("without any AI key the coach says so and makes no call", async () => {
  const { askCallCoach } = await lib();
  const saved = { AI_PROVIDER: process.env.AI_PROVIDER, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, OPENAI_API_KEY: process.env.OPENAI_API_KEY };
  delete process.env.AI_PROVIDER; delete process.env.ANTHROPIC_API_KEY; delete process.env.OPENAI_API_KEY;
  try {
    const outcome = await askCallCoach({ facts: "x", question: "юу гэх вэ" });
    assert.equal(outcome.ok, false);
    assert.match(outcome.ok ? "" : outcome.error, /AI тохируулаагүй/);
  } finally {
    for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  }
});
