/**
 * Owner, 2026-12-02: older customers do not open the website link, so a reply that links ONE trip is followed by that
 * trip's large-text pictures. Trip names, prices and dates here are invented.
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

test("the pictures print the bot's own fare lines, never a second price", async () => {
  const { buildTripCardContent } = await import("../src/lib/tripCards/content");
  const { buildFareSection } = await import("../src/lib/tripFareBlock");
  const content = buildTripCardContent(trip(), { now: NOW });
  const printed = content.prices.flatMap((group) => group.rows.map((row) => `• ${row.label}: ${row.value}`));
  const spoken = buildFareSection(trip(), NOW).filter((line) => line.startsWith("• "));
  assert.ok(spoken.length > 0);
  assert.deepEqual(printed, spoken);
  assert.equal(content.headline?.price, "1,100,000₮");
  assert.deepEqual(content.days.map((day) => day.day), [1, 2]);
});

test("a trip with no fare prints no price at all", async () => {
  const { buildTripCardContent } = await import("../src/lib/tripCards/content");
  const content = buildTripCardContent(trip({ adult_price: null, child_price: null }), { now: NOW });
  assert.equal(content.headline, null);
  assert.deepEqual(content.prices, []);
});

test("every hotel's prices stay under their own date, hotel and package", async () => {
  const { priceGroupsOf } = await import("../src/lib/tripCards/content");
  const groups = priceGroupsOf(["💰 Үнэ:", "", "3/17:", "Буудал: Алтан · ганцаараа боломжгүй", "Багц: А", "• Том хүн: 1,000,000₮", "",
    "Буудал: Мөнгөн", "Багц: Б", "• Том хүн: 2,000,000₮", "", "3/24:", "• Том хүн: 3,000,000₮", "", "📅 Гарах өдрүүд:", "3/17, 3/24"]);
  assert.deepEqual(groups.map((group) => [group.heading, group.rows[0]?.value ?? group.notes[0]]), [
    ["3/17 · Буудал: Алтан · ганцаараа боломжгүй · Багц: А", "1,000,000₮"],
    ["3/17 · Буудал: Мөнгөн · Багц: Б", "2,000,000₮"],
    ["3/24", "3,000,000₮"],
    ["Гарах өдрүүд", "3/17, 3/24"],
  ]);
});

test("a long day keeps whole sentences; a changed price changes the pictures' version", async () => {
  const { buildTripCardContent, dayExcerpt, tripCardHash } = await import("../src/lib/tripCards/content");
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

test("sending: one message with every picture; refused ones fall back; a failed drawing never fails the turn", async (context) => {
  const { sendTripCardsForReply } = await import("../src/lib/tripCards/send");
  process.env.TRIP_CARDS = "on";
  type Picture = { payload: { url: string } };
  const messages: Array<{ attachment?: Picture; attachments?: Picture[]; quick_replies?: unknown[]; metadata: string }> = [];
  let drawing = 200;
  let refuse: (message: (typeof messages)[number]) => number = () => 0;
  context.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    if (String(input).includes("/api/trip-cards")) return new Response(JSON.stringify({ version: "abc-1", count: 3 }), { status: drawing });
    assert.match(String(input), /^https:\/\/graph\.facebook\.com\//);
    const message = JSON.parse(String(init?.body)).message;
    const refused = refuse(message);
    if (refused) return new Response("{}", { status: refused });
    messages.push(message);
    return new Response(JSON.stringify({ message_id: "m" }), { status: 200 });
  });
  const send = (reply: string, platform = "facebook") => sendTripCardsForReply({ platform, senderId: "cards-sender", reply, token: "test-token",
    trips: async () => [trip()], replyRowId: null, asked: true, buttons: ["Захиалах"] });
  try {
    assert.equal(await send("Вэлмор\nhttps://uudamtravel.mn/trips/velmor-kardan"), 3);
    // Owner, 2026-12-03: "one full package of photo", never one by one.
    const numbers = (pictures: Picture[]) => pictures.map((picture) => new URL(picture.payload.url).searchParams.get("n"));
    assert.equal(messages.length, 1);
    assert.deepEqual(numbers(messages[0].attachments!), ["1", "2", "3"]);
    assert.equal(messages[0].quick_replies?.length, 1);
    const link = "Вэлмор\nhttps://uudamtravel.mn/trips/velmor-kardan";
    // Meta refuses the buttons beside several pictures: still one package.
    messages.length = 0;
    refuse = (message) => message.attachments && message.quick_replies ? 400 : 0;
    assert.equal(await send(link), 3);
    assert.deepEqual(messages.map((message) => [message.attachments?.length, message.quick_replies]), [[3, undefined]]);
    // Meta refuses packages altogether: one by one, buttons on the last picture only.
    messages.length = 0;
    refuse = (message) => message.attachments ? 400 : 0;
    assert.equal(await send(link), 3);
    assert.deepEqual(numbers(messages.map((message) => message.attachment!)), ["1", "2", "3"]);
    assert.deepEqual(messages.map((message) => message.quick_replies?.length ?? 0), [0, 0, 1]);
    // A server error may mean the package arrived: no second set.
    const before = messages.length;
    refuse = () => 500;
    assert.equal(await send(link), 0);
    assert.equal(messages.length, before);
    refuse = () => 0;
    assert.ok(messages.every((message) => message.metadata === "uudam-bot-message"), "an untagged echo would pause the bot");
    messages.length = 0;
    assert.equal(await send("Вэлмор 1,100,000₮"), 0);
    assert.equal(await send("https://uudamtravel.mn/trips/velmor-kardan", "instagram"), 0);
    drawing = 500;
    assert.equal(await send("https://uudamtravel.mn/trips/velmor-kardan"), 0);
    assert.deepEqual(messages, []);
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
      asked: false, firstAsk: { failTag: "price_lookup_fast_path" } }), 0);
    assert.deepEqual(calls, []);
  } finally {
    delete process.env.TRIP_CARDS;
  }
});

// Owner, 2026-12-11: the last picture shows the place — the trip's own website photos, so the customer sees it is real.
test("the last picture is the trip's own photos: those the programme does not show first, never the cover twice", async () => {
  const { buildTripCardContent } = await import("../src/lib/tripCards/content");
  const { tripCardsHtml } = await import("../src/lib/tripCards/html");
  const shots = ["https://example.test/velmor.jpg", "https://example.test/beach.jpg", "https://example.test/day1.jpg", "https://example.test/night.jpg"];
  const content = buildTripCardContent(trip({ photo_urls: shots }), { now: NOW });
  assert.deepEqual(content.gallery, ["https://example.test/beach.jpg", "https://example.test/night.jpg", "https://example.test/day1.jpg"]);
  const photos = Object.fromEntries([...shots].map((url) => [url, "data:image/jpeg;base64,AA"]));
  const html = tripCardsHtml(content, { regular: "", bold: "", logo: "", photos, brandCss: "", asOf: "2098.01.10" });
  // The photo page is photos alone since the v3 design (owner, 2026-12-13): no heading over them.
  assert.match(html, /<section class="card gallery"><div class="body grid g3">/u);
  assert.equal((html.match(/class="shot"/g) || []).length, 3);
  // A trip with only its cover photo gets no photo page: it would repeat the cover.
  assert.deepEqual(buildTripCardContent(trip({ photo_urls: ["https://example.test/velmor.jpg"], extra: { itinerary_days: [] } }), { now: NOW }).gallery, []);
});
