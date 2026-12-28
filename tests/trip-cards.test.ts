/**
 * Owner, 2026-12-02: older customers do not open the website link, so a reply that links ONE trip is followed by that
 * trip's picture. Since 2026-12-13 it is one page with everything on it. Trip names, prices and dates here are invented.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { applyTestEnv } from "./helpers/env";
import type { TravelTrip } from "../src/lib/travelTypes";

applyTestEnv();

function trip(fields: Partial<TravelTrip> = {}): TravelTrip {
  return {
    id: "velmor-1", category: "Аялал", operator_name: "", route_name: "Вэлмор – Кардан аялал", duration_text: "8 өдөр 7 шөнө",
    adult_price: 1_100_000, child_price: 900_000, infant_price: null, currency: "MNT", departure_dates: ["2098-03-17"],
    seats_total: null, seats_left: null, has_food: true, status: "active", notes: "", hotel: "", source_description: "",
    photo_urls: ["https://example.test/velmor.jpg"],
    extra: {
      website_slug: "velmor-kardan", website_published: true,
      itinerary_days: [
        { day: 1, title: "Вэлмор хот", description: "Хотоор алхана. Музей үзнэ.", photo: "https://example.test/day1.jpg" },
        { day: 2, title: "Кардан нуур", description: "Завиар явна." },
      ],
    },
    created_at: "", updated_at: "", ...fields,
  };
}
const NOW = new Date("2098-01-10T04:00:00Z");
const load = async () => ({ ...await import("../src/lib/tripCards/content"), ...await import("../src/lib/tripFareBlock") });
type Page = import("../src/lib/tripCards/content").TripCardContent;
/** «3/17, 3/24: 1,100,000₮ · 900,000₮», one line per price row of the page. */
const rowsOf = (page: Page) => page.fares.map((row) => [
  row.months.map((month) => month.days.map((day) => `${month.year ? `${month.year}.` : ""}${month.month}/${day}`).join(", ")).join(", ") + ":",
  [row.adult, row.child].map((price) => price ? price.amount + (price.from ? "-өөс" : "") : "—").join(" · "), row.sale].filter(Boolean).join(" "));

test("the page prints the bot's own fares, never a second price", async () => {
  const { buildTripCardContent, buildFareSection } = await load();
  const page = buildTripCardContent(trip(), { now: NOW, phones: ["7700-0000"] });
  assert.deepEqual(rowsOf(page), ["3/17: 1,100,000₮ · 900,000₮"]);
  const spoken = buildFareSection(trip(), NOW).join("\n");
  for (const row of page.fares) for (const price of [row.adult, row.child]) assert.ok(spoken.includes(price!.amount), price!.amount);
  assert.equal(page.priceLabel, "Том хүн");
  assert.equal(page.title, "Вэлмор – Кардан аялал");
  assert.equal(page.duration, "8 өдөр 7 шөнө");
  assert.deepEqual([page.phones, page.dates, page.soldOut], [["7700-0000"], [], false]);
});

test("a trip with no fare prints no price, only its dates; a full one says so, with neither", async () => {
  const { buildTripCardContent } = await load();
  const unknown = buildTripCardContent(trip({ adult_price: null, child_price: null }), { now: NOW });
  assert.deepEqual([unknown.fares, unknown.dates, unknown.soldOut], [[], [{ year: "", month: "3", days: ["17"] }], false]);
  const closed = (status: string) => trip({ extra: { ...trip().extra, website_departure_availability: [{ date: "2098-03-17", status, seatsLeft: 0 }] } });
  const full = buildTripCardContent(closed("SOLD_OUT"), { now: NOW });
  assert.deepEqual([full.fares, full.dates, full.soldOut], [[], [], true]);
});

// Live 2026-12-13: a trip with seventeen departures, most of them closed, showed only its first ones: a limit of sixteen
// dates counted the closed ones too.
test("every open date is on the page and in the bot's answer, however many closed ones come before it", async () => {
  const { buildTripCardContent, buildFarePriceLines, adultFaresOf } = await load();
  const dates = Array.from({ length: 22 }, (_, i) => `2098-03-${String(i + 5).padStart(2, "0")}`);
  const busy = trip({ departure_dates: dates, extra: { ...trip().extra,
    website_departure_availability: dates.map((date, i) => ({ date, status: i < 18 ? "SOLD_OUT" : "OPEN", seatsLeft: null })) } });
  assert.deepEqual(buildFarePriceLines(busy, NOW).onSale, dates.slice(18));
  assert.deepEqual(rowsOf(buildTripCardContent(busy, { now: NOW })), ["3/23, 3/24, 3/25, 3/26: 1,100,000₮ · 900,000₮"]);
  assert.deepEqual(adultFaresOf(busy, NOW).flatMap((fare) => fare.dates), dates.slice(18));
  const wide = trip({ departure_dates: dates });
  assert.equal(buildTripCardContent(wide, { now: NOW }).fares[0].months[0].days.length, 22, "none is left out");
});

// Live 2026-12-13: the pictures were made from the saved trip, the answers from the cleaned one. A price row left over
// from a departure staff had taken off showed that date, at the trip's old base price.
test("a departure staff took off is not on the page, and a saved trip and a cleaned one make the same page", async () => {
  const { buildTripCardContent, tripCardHash } = await load();
  const { sanitizeTripForCustomers } = await import("../src/lib/travelFastPathsSearch");
  const saved = trip({ extra: { ...trip().extra, price_groups: [
    { label: "3 сарын 17", dates: ["2098-03-17"], adult_price: 1_300_000, child_price: 1_000_000 },
    { label: "3 сарын 24", dates: ["2098-03-24"] },
  ] } });
  const page = buildTripCardContent(saved, { now: NOW });
  assert.deepEqual(rowsOf(page), ["3/17: 1,300,000₮ · 1,000,000₮"]);
  assert.equal(tripCardHash(page), tripCardHash(buildTripCardContent(sanitizeTripForCustomers(saved), { now: NOW })));
});

test("one date at several prices shows the lowest with «-өөс» and says what it depends on; dates at one price share a row", async () => {
  const { buildTripCardContent } = await load();
  const hotels = trip({ departure_dates: ["2098-03-17", "2098-03-24", "2098-04-07"], extra: { ...trip().extra, price_groups: [
    ...["2098-03-17", "2098-03-24"].flatMap((date) => [
      { label: "Үнэ", dates: [date], hotel: "Алтан Тал", adult_price: 1_500_000, child_price: 1_200_000 },
      { label: "Үнэ", dates: [date], hotel: "Мөнгөн Тал", adult_price: 1_400_000, child_price: 1_200_000 }]),
    { label: "Үнэ", dates: ["2098-04-07"], hotel: "Алтан Тал", adult_price: 1_600_000, child_price: 1_300_000 },
  ] } });
  const page = buildTripCardContent(hotels, { now: NOW });
  assert.deepEqual(rowsOf(page), ["3/17, 3/24: 1,400,000₮-өөс · 1,200,000₮", "4/7: 1,600,000₮ · 1,300,000₮"]);
  assert.equal(page.dependsOn, "Үнэ буудлаас хамаарна");
  assert.equal(buildTripCardContent(trip(), { now: NOW }).dependsOn, "", "one price depends on nothing");
});

// Live 2026-12-16: rows were grouped by price, so a later month stood above an earlier one and one line had no price.
test("several prices: the dates go in calendar order, one line per month and price, every line with its price", async () => {
  const { buildTripCardContent } = await load();
  const fare = (dates: string[], adult_price: number) => ({ label: "Үнэ", dates, adult_price, child_price: 800_000 });
  const mixed = trip({ departure_dates: ["2098-03-17", "2098-03-24", "2098-03-31", "2098-04-07", "2098-04-14", "2098-05-05"],
    extra: { ...trip().extra, price_groups: [
      fare(["2098-03-17", "2098-03-24", "2098-04-07", "2098-04-14"], 1_100_000),
      fare(["2098-03-31", "2098-05-05"], 1_300_000),
    ] } });
  assert.deepEqual(rowsOf(buildTripCardContent(mixed, { now: NOW })), [
    "3/17, 3/24: 1,100,000₮ · 800,000₮",
    "3/31: 1,300,000₮ · 800,000₮",
    "4/7, 4/14: 1,100,000₮ · 800,000₮",
    "5/5: 1,300,000₮ · 800,000₮",
  ]);
  const flat = trip({ departure_dates: ["2098-03-17", "2098-04-07", "2098-05-05"] });
  assert.deepEqual(rowsOf(buildTripCardContent(flat, { now: NOW })), ["3/17, 4/7, 5/5: 1,100,000₮ · 900,000₮"], "one price: one row");
});

test("a date on sale has its own row with the sale, and the regular fare stays on the others", async () => {
  const { buildTripCardContent } = await load();
  const { DEALS_KEY } = await import("../src/lib/departureDeals");
  const sale = trip({ departure_dates: ["2098-03-17", "2098-03-24"], extra: { ...trip().extra, [DEALS_KEY]: [
    { date: "2098-03-24", regular_adult_price: 1_100_000, regular_child_price: 900_000, sale_adult_price: 990_000, sale_child_price: null, featured: false }] } });
  const rows = rowsOf(buildTripCardContent(sale, { now: NOW }));
  assert.equal(rows[0], "3/17: 1,100,000₮ · 900,000₮");
  assert.match(rows[1], /^3\/24: 990,000₮ · 900,000₮ .*10%/u);
});

test("the child's ages are one band when the bands meet, and a baby's price is said only when it is known", async () => {
  const { buildTripCardContent } = await load();
  const bands = (passenger_prices: unknown[], infant_price: number | null = null) => buildTripCardContent(trip({ child_price: null, infant_price, extra: { ...trip().extra,
    price_groups: [{ label: "Үнэ", dates: ["2098-03-17"], adult_price: 1_100_000, passenger_prices }] } }), { now: NOW });
  const two = bands([{ label: "Хүүхэд", age_range: "2-5 нас", price: 700_000 }, { label: "Хүүхэд", age_range: "6-11.99 нас", price: 900_000 }]);
  assert.equal(two.childAges, "2–11 нас");
  assert.deepEqual(two.fares[0].child, { amount: "700,000₮", from: true });
  assert.equal(bands([{ label: "Хүүхэд", age_range: "2-5 нас", price: 700_000 }, { label: "Хүүхэд", age_range: "9-11 нас", price: 900_000 }]).childAges, "", "a gap: no band is true");
  assert.equal(two.infant, "", "nobody told the baby's price: the page says nothing");
  assert.equal(bands([{ label: "Нярай", age_range: "0-23 сар", price: 250_000 }]).infant, "250,000₮");
});

// Live 2026-12-17: a trip with a 2–4 and a 4–12 child price printed «Хүүхэд 2–12 нас 3,990,000-өөс»: a ten-year-old read
// the younger child's price. The bands' own prices now stand on the page; one price for every band stays one line.
test("children priced by age: each band has its own price on the page; bands at one price stay one band", async () => {
  const { buildTripCardContent } = await load();
  const priced = (passenger_prices: unknown[]) => buildTripCardContent(trip({ child_price: null, departure_dates: ["2098-03-17", "2098-03-24"], extra: { ...trip().extra, price_groups: [
    { label: "Үнэ", dates: ["2098-03-17", "2098-03-24"], adult_price: 1_100_000, passenger_prices }] } }), { now: NOW });
  const young = { label: "Хүүхэд", age_range: "2-4 нас", price: 700_000 };
  const older = { label: "Хүүхэд", age_range: "4-12 нас", price: 900_000 };
  assert.deepEqual(priced([young, older]).childBands, [
    { ages: "2–4 нас", price: { amount: "700,000₮", from: false } }, { ages: "4–12 нас", price: { amount: "900,000₮", from: false } }]);
  assert.equal(priced([young, { ...older, price: 700_000 }]).childBands, undefined, "one price for both bands: no list of bands");
  assert.equal(priced([{ ...young, age_range: "" }, older]).childBands, undefined, "a fare with no ages is not placed in a band");
  const bed = priced([{ label: "Хүүхэд ор эзлэхгүй", age_range: "2-12 нас", price: 700_000 }, { label: "Хүүхэд ортой", age_range: "12-оос доош нас", price: 1_000_000 }]);
  assert.deepEqual(bed.childBands?.map((band) => [band.ages, band.price.amount]), [["12-оос доош нас, ортой", "1,000,000₮"], ["2–12 нас, ор эзлэхгүй", "700,000₮"]]);
  assert.equal(buildTripCardContent(trip(), { now: NOW }).childBands, undefined, "a plain trip's page is unchanged");
});

test("the programme is one short line a day: equal days once, «Өдөр 3» replaced by what happens, no arrows, no capitals", async () => {
  const { buildTripCardContent } = await load();
  const days = (itinerary_days: unknown[]) => buildTripCardContent(trip({ extra: { ...trip().extra, itinerary_days } }), { now: NOW }).days;
  assert.deepEqual(days([
    { day: 1, title: "ВЭЛМОР ХОТ → КАРДАН", description: "Хотоор алхана." },
    { day: 2, title: "Кардан нуур", description: "Завиар явна." },
    { day: 3, title: "Кардан нуур", description: "Чөлөөт өдөр." },
    { day: 4, title: "Өдөр 4", description: "Нуурын эргийн музей үзнэ. Дараа нь нуурын эргээр удаан алхаж, орой нь галын дэргэд сууна." },
    { day: 5, title: "", description: "" },
  ]), [
    { from: 1, to: 1, title: "Вэлмор хот – Кардан" },
    { from: 2, to: 3, title: "Кардан нуур" },
    { from: 4, to: 4, title: "Нуурын эргийн музей үзнэ" },
  ]);
  const long = days([{ day: 1, title: "Өдөр 1", description: "нуурын эргээр алхана ".repeat(20) }])[0].title;
  assert.ok(long.length <= 60 && long.endsWith("…"), long);
});

test("a long text keeps whole sentences; a changed price changes the page's version", async () => {
  const { buildTripCardContent, dayExcerpt, tripCardHash } = await load();
  assert.equal(dayExcerpt("Хотоор алхана. Музей үзнэ. Дараа нь нуур руу явна.", 30), "Хотоор алхана. Музей үзнэ.");
  assert.match(dayExcerpt("үг ".repeat(100), 50), /^.{1,50}$/u);
  const hash = (fields: Partial<TravelTrip>) => tripCardHash(buildTripCardContent(trip(fields), { now: NOW }));
  assert.equal(hash({}), hash({}));
  assert.notEqual(hash({}), hash({ adult_price: 1_200_000 }));
});

test("pictures follow exactly one open trip's link", async () => {
  const { tripLinkedInReply, tripCardsEnabled } = await import("../src/lib/tripCards/send");
  const link = "https://uudamtravel.mn/trips/velmor-kardan";
  assert.equal(tripLinkedInReply(`Вэлмор\n${link}`, [trip()])?.id, "velmor-1");
  assert.equal(tripLinkedInReply("Вэлмор 1,100,000₮", [trip()]), null);
  assert.equal(tripLinkedInReply(`${link}\nhttps://uudamtravel.mn/trips/other`, [trip()]), null);
  assert.equal(tripLinkedInReply(link, [trip({ status: "sold_out" })]), null);
  assert.equal(tripCardsEnabled({ NODE_ENV: "test" }), false);
  assert.equal(tripCardsEnabled({ NODE_ENV: "production", VERCEL_ENV: "production" }), true);
  assert.equal(tripCardsEnabled({ NODE_ENV: "production", VERCEL_ENV: "production", TRIP_CARDS: "off" }), false);
});

test("sending: the trip's one page with the reply's buttons on it; a refusal, a server error or a failed drawing never fails the turn", async (context) => {
  const { sendTripCardsForReply } = await import("../src/lib/tripCards/send");
  process.env.TRIP_CARDS = "on";
  type Picture = { payload: { url: string } };
  const messages: Array<{ attachment?: Picture; attachments?: Picture[]; quick_replies?: unknown[]; metadata: string }> = [];
  let drawing = 200, meta = 200;
  context.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    if (String(input).includes("/api/trip-cards")) return new Response(JSON.stringify({ version: "abc-1" }), { status: drawing });
    assert.match(String(input), /^https:\/\/graph\.facebook\.com\//);
    messages.push(JSON.parse(String(init?.body)).message);
    return new Response(JSON.stringify({ message_id: "m" }), { status: meta });
  });
  const link = "Вэлмор\nhttps://uudamtravel.mn/trips/velmor-kardan";
  const send = (reply: string, platform = "facebook") => sendTripCardsForReply({ platform, senderId: "cards-sender", reply, token: "test-token",
    trips: async () => [trip()], replyRowId: null, asked: true, buttons: ["Захиалах"] });
  try {
    assert.equal(await send(link), true);
    // Owner, 2026-12-13: "only one page for each trip ... everything in one photo".
    assert.equal(messages.length, 1);
    assert.match(messages[0].attachment!.payload.url, /\/api\/trip-cards\?id=velmor-1&v=abc-1&n=1$/u);
    assert.equal(messages[0].quick_replies?.length, 1, "Messenger drops the reply's buttons once a picture follows: it carries them");
    assert.equal(messages[0].metadata, "uudam-bot-message", "an untagged echo would pause the bot");
    // Nobody can tell whether it arrived: never a second picture. (A refusal, which did not arrive, has its own test below.)
    messages.length = 0;
    meta = 500;
    assert.equal(await send(link), false);
    assert.equal(messages.length, 1);
    meta = 200;
    messages.length = 0;
    assert.equal(await send("Вэлмор 1,100,000₮"), false);
    assert.equal(await send(link, "instagram"), false);
    drawing = 500;
    assert.equal(await send(link), false);
    assert.deepEqual(messages, []);
  } finally {
    delete process.env.TRIP_CARDS;
  }
});

test("a page Meta refuses goes as a file, then as the trip's photo card; after a timeout or a server error nothing more (2026-12-14)", async (context) => {
  const { sendTripCardsForReply } = await import("../src/lib/tripCards/send");
  process.env.TRIP_CARDS = "on";
  const REFUSAL = JSON.stringify({ error: { message: "(#100) Upload attachment failure. access_token=secret-token", code: 100, error_subcode: 2018047 } });
  type Way = "address" | "file" | "card" | "upload";
  let tried: Way[] = [], answers: Partial<Record<Way, number>> = {}, uploaded: Array<{ type: string; size: number }> = [], chips: number[] = [];
  const logged: string[] = [];
  context.mock.method(console, "warn", (...parts: unknown[]) => { logged.push(parts.map(String).join(" ")); });
  context.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/trip-cards") && url.includes("&n=1")) return new Response(new Uint8Array(64), { status: 200, headers: { "Content-Type": "image/jpeg" } });
    if (url.includes("/api/trip-cards")) return Response.json({ version: "abc-1" });
    const answer = (way: Way) => {
      tried.push(way);
      const status = answers[way] ?? 200;
      return new Response(status === 200 ? JSON.stringify({ message_id: "m", attachment_id: "777" }) : REFUSAL, { status });
    };
    if (url.includes("/me/message_attachments")) {
      const file = (init!.body as FormData).get("filedata") as File;
      uploaded.push({ type: file.type, size: file.size });
      return answer("upload");
    }
    const message = JSON.parse(String(init?.body)).message;
    assert.equal(message.metadata, "uudam-bot-message", "an untagged echo would pause the bot");
    chips.push(message.quick_replies?.length ?? 0);
    if (message.attachment.type === "template") {
      assert.match(message.attachment.payload.elements[0].image_url, /\/api\/trip-cards\?list=1&id=velmor-1&v=photo-/u);
      return answer("card");
    }
    if (message.attachment.payload.attachment_id) { assert.equal(message.attachment.payload.attachment_id, "777"); return answer("file"); }
    return answer("address");
  });
  const withPhoto = { ...trip(), photo_urls: ["https://example.com/velmor.jpg"] };
  const run = async (next: typeof answers, over: Partial<Parameters<typeof sendTripCardsForReply>[0]> = {}) => {
    tried = []; uploaded = []; chips = []; answers = next;
    return sendTripCardsForReply({ platform: "facebook", senderId: "refused-sender", reply: "Вэлмор\nhttps://uudamtravel.mn/trips/velmor-kardan", token: "test-token",
      trips: async () => [withPhoto], replyRowId: null, asked: true, buttons: ["Захиалах"], ...over });
  };
  try {
    assert.equal(await run({ address: 400 }), true);
    assert.deepEqual(tried, ["address", "upload", "file"]);
    assert.deepEqual(uploaded, [{ type: "image/jpeg", size: 64 }], "the page itself is handed over");
    assert.deepEqual(chips, [1, 1], "the reply's buttons stay on whichever picture goes");

    assert.equal(await run({ address: 400, upload: 400 }), true);
    assert.deepEqual(tried, ["address", "upload", "card"]);
    assert.equal(await run({ address: 400, upload: 500 }), true, "an upload reaches nobody: the card may follow whatever happened to it");
    assert.deepEqual(tried, ["address", "upload", "card"]);
    assert.equal(await run({ address: 400, file: 400 }), true);
    assert.deepEqual(tried, ["address", "upload", "file", "card"]);

    assert.equal(await run({ address: 400, file: 500 }), false);
    assert.deepEqual(tried, ["address", "upload", "file"], "it may have arrived");
    assert.equal(await run({ address: 429 }), false);
    assert.deepEqual(tried, ["address"], "asked to slow down: no more calls");
    assert.equal(await run({ address: 400, upload: 400, card: 400 }), false);
    assert.equal(await run({ address: 400, upload: 400 }, { trips: async () => [{ ...trip(), photo_urls: [] }] }), false, "a trip with no photo has no card");
    assert.deepEqual(tried, ["address", "upload"]);

    const log = logged.join("\n");
    assert.match(log, /2018047/, "Meta's reason is in the log");
    assert.doesNotMatch(log, /secret-token|test-token/, "a token never is");
  } finally {
    delete process.env.TRIP_CARDS;
  }
});

test("first ask: an answer about one trip without a link brings the link and the pictures; lists and other replies never do", async (context) => {
  const { sendTripCardsForReply, tripAnsweredAbout } = await import("../src/lib/tripCards/send");
  const other = trip({ id: "norvel-1", route_name: "Норвел хотын аялал", extra: { website_slug: "norvel", website_published: true } });
  const trips = [trip(), other];
  const card = "Вэлмор – Кардан аялал\n• Том хүн: 1,100,000₮";
  assert.equal(tripAnsweredAbout(card, "price_lookup_fast_path", null, trips)?.id, "velmor-1");
  assert.equal(tripAnsweredAbout("• Том хүн: 1,100,000₮", "answer_plan", "velmor-1", trips)?.id, "velmor-1", "a compact answer names no trip: the plan does");
  assert.equal(tripAnsweredAbout(`${card}\nНорвел хотын аялал`, "price_lookup_fast_path", null, trips), null, "a list");
  assert.equal(tripAnsweredAbout(card, "catalog_listing", null, trips), null);
  assert.equal(tripAnsweredAbout(card, "booked_followup", null, trips), null);
  assert.equal(tripAnsweredAbout("Вэлмор – Кардан аялал сайхан", "model_reply", null, trips), null);
  assert.equal(tripAnsweredAbout(card, "price_lookup_fast_path", null, [trip({ extra: {} })]), null, "no website page");

  // Without a database nobody can say whether it was sent before: nothing goes out unasked. Real sends: trip-cards-journeys.test.ts.
  process.env.TRIP_CARDS = "on";
  const calls: string[] = [];
  context.mock.method(globalThis, "fetch", async (input: unknown) => { calls.push(String(input)); return new Response("{}", { status: 200 }); });
  try {
    assert.equal(await sendTripCardsForReply({ platform: "facebook", senderId: "first-ask", reply: card, token: "test-token", trips: async () => trips, replyRowId: 7,
      asked: false, firstAsk: { failTag: "price_lookup_fast_path" } }), false);
    assert.deepEqual(calls, []);
  } finally {
    delete process.env.TRIP_CARDS;
  }
});

// Live 2026-12-28 (owner: "two trip had same two photo"): a list goes out as an album, and five pairs of sister trips
// showed the same picture side by side, because each page took its own trip's first photo.
test("no two trips' pages show the same photo while there are enough of them", async () => {
  const { pagePhotoOwners } = await import("../src/lib/tripCards/pagePhotos");
  const { buildTripCardContent, tripCardHash } = await load();
  const url = (name: string) => `https://example.test/${name}.jpg`;
  const with_ = (id: string, created_at: string, names: string[]) =>
    trip({ id, created_at, photo_urls: names.map(url), extra: { website_slug: id, website_published: true } });
  const older = with_("velmor-1", "2098-01-01", ["shore", "tower"]);
  const newer = with_("velmor-2", "2098-01-02", ["shore", "lake", "tower"]);
  const only = with_("velmor-3", "2098-01-03", ["shore"]);
  const cover = (trips: TravelTrip[], one: TravelTrip) => buildTripCardContent(one, { now: NOW, photoOwners: pagePhotoOwners(trips) }).photos[0];

  assert.equal(cover([newer, older], older), url("shore"), "the older trip keeps staff's first photo");
  assert.equal(cover([newer, older], newer), url("lake"));
  // A trip with one photo gets it; the others have more to choose from.
  const all = [older, newer, only];
  assert.deepEqual(all.map((one) => cover(all, one)), [url("tower"), url("lake"), url("shore")]);
  // Two trips with one and the same photo: the second still shows its photo, never an empty page.
  const twin = with_("velmor-4", "2098-01-04", ["shore"]);
  assert.equal(cover([only, twin], twin), url("shore"));
  // A photo too small for a page is skipped (render.ts): the next tried is never another trip's page photo while the trip has others.
  assert.deepEqual(buildTripCardContent(newer, { now: NOW, photoOwners: pagePhotoOwners(all) }).photos, [url("lake"), url("shore"), url("tower")]);
  // The order trips are read in changes nothing: the list's check and the drawing agree on the picture.
  const hash = (trips: TravelTrip[]) => tripCardHash(buildTripCardContent(newer, { now: NOW, photoOwners: pagePhotoOwners(trips) }));
  assert.equal(hash(all), hash([...all].reverse()));
});
