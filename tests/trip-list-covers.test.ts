/**
 * A trip list as pictures (owner, 2026-12-11): the short list text, the parsers that read its rows back, the album of
 * numbered pages and the swipeable cards behind it, and the picture endpoint's refusals. Invented trips only.
 */
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { displayedClarificationTrips } from "../src/lib/clarificationOptions";
import { askedSlots } from "../src/lib/nextQuestion";
import { dayOfOfferedDate } from "../src/lib/selectionAnswer";
import { AMBIGUOUS_REPLY_MARKER, buildAmbiguousTripReply, compactChoiceFooter, formatCompactTripRow, PICTURE_LIST_MAX, withTripListLayout } from "../src/lib/travelFastPathsPricing";
import { listPhotoOf, photoOfVersion, photoVersion, squarePhoto } from "../src/lib/tripCards/listPhoto";
import { tripFromRecentMenu } from "../src/lib/tripMenuChoice";
import { presentAssistantReply } from "../src/lib/chatbotReplyPolicy";
import { applyTestEnv } from "./helpers/env";
import { trip } from "./helpers/understandingRoutingFixtures";

applyTestEnv();

const now = new Date("2098-02-01T04:00:00Z");
const trips = [
  trip("x1", "ЗЕНТРА НИСЛЭГТЭЙ АЯЛАЛ", ["2098-03-20"], [3_090_000, 2_790_000, null]),
  trip("x2", "ВЕЛМОРА ХОТЫН АЯЛАЛ", ["2098-03-03", "2098-03-17"], [3_390_000, 2_890_000, null]),
  trip("x3", "ЛУМИА АРЛЫН АЯЛАЛ", ["2098-03-08"], [4_790_000, 4_490_000, null]),
  trip("x4", "КОРВИН АЯЛАЛ", ["2098-03-12"], [2_990_000, 2_590_000, null]),
];

test("the short list: one line per trip, soonest first, every trip shown, a footer that is not the phone ask", () => {
  const reply = buildAmbiguousTripReply(trips, undefined, { customerText: "аялал", layout: "compact" }, now);
  assert.equal(reply, [
    "Аяллууд:",
    "",
    "1. ВЕЛМОРА ХОТЫН АЯЛАЛ · 3,390,000₮",
    "2. ЛУМИА АРЛЫН АЯЛАЛ · 4,790,000₮",
    "3. КОРВИН АЯЛАЛ · 2,990,000₮",
    "4. ЗЕНТРА НИСЛЭГТЭЙ АЯЛАЛ · 3,090,000₮",
    "",
    `${AMBIGUOUS_REPLY_MARKER} Дугаарыг нь бичээрэй 😊`,
  ].join("\n"));
  assert.doesNotMatch(reply, /дугаараа/u);
  assert.ok(!askedSlots(reply).has("next_step"), "the party-and-phone line can still follow");
  // The card layout is unchanged by default, and inside withTripListLayout the default follows the caller.
  const cards = buildAmbiguousTripReply(trips, undefined, { customerText: "аялал" }, now);
  assert.match(cards, /💰[^]*Өөр 1 сонголт бий/u);
  assert.equal(withTripListLayout("compact", () => buildAmbiguousTripReply(trips, undefined, { customerText: "аялал" }, now)), reply);
  assert.equal(withTripListLayout("cards", () => buildAmbiguousTripReply(trips, undefined, { customerText: "аялал" }, now)), cards);
});

test("the short list shows at most ten trips, a child question keeps its labels, and the footer fits the count", () => {
  const many = Array.from({ length: 12 }, (_, i) => trip(`m${i}`, `ЗЕНТРА АЯЛАЛ ${i + 1}`, [`2098-03-${String(i + 10)}`], [1_000_000 + i, 900_000, null]));
  const reply = buildAmbiguousTripReply(many, undefined, { customerText: "аялал", layout: "compact" }, now);
  assert.equal((reply.match(/^\d{1,2}\. /gmu) || []).length, PICTURE_LIST_MAX);
  assert.match(reply, /Өөр 2 сонголт бий\./u);
  const child = buildAmbiguousTripReply(trips.slice(0, 2), undefined, { customerText: "хүүхдийн үнэ", layout: "compact" }, now);
  assert.match(child, /· Хүүхэд 2,890,000₮/u, child);
  assert.deepEqual(compactChoiceFooter(1), [AMBIGUOUS_REPLY_MARKER]);
  assert.deepEqual(compactChoiceFooter(2), [`${AMBIGUOUS_REPLY_MARKER} Дугаарыг нь бичээрэй 😊`]);
  assert.equal(formatCompactTripRow(3, trips[0], { dates: ["2098-03-20", "Ням гараг бүр"], price: "1₮", note: "Суудал дүүрсэн" }, now),
    "3. ЗЕНТРА НИСЛЭГТЭЙ АЯЛАЛ · 3/20, Ням гараг бүр · 1₮ · Суудал дүүрсэн");
});

test("the short rows are read back: the list's trips in order, a listed day, and «2-ын хөтөлбөр»", async () => {
  const reply = buildAmbiguousTripReply(trips, undefined, { customerText: "аялал", layout: "compact" }, now);
  assert.deepEqual(displayedClarificationTrips(reply, trips).map((entry) => entry.id), ["x2", "x3", "x4", "x1"]);
  const history = [{ role: "user", text: "аялал" }, { role: "assistant", text: reply }];
  // The rows carry no dates since 2026-12-12 (the numbered pictures do): the listed trips' own departures are read.
  const { departuresByTripName } = await import("../src/lib/tripCards/listCovers");
  const departures = departuresByTripName(trips, now);
  assert.equal(dayOfOfferedDate(history, "12нд", departures), "КОРВИН АЯЛАЛ 3 сарын 12");
  assert.equal(dayOfOfferedDate(history, "3 17", departures), "ВЕЛМОРА ХОТЫН АЯЛАЛ 3 сарын 17");
  assert.equal(tripFromRecentMenu("2-ын хөтөлбөр", history as never, trips)?.id, "x3");
});

test("a list cover URL never looks like the trip's own pictures, and the switch turns the list pictures off alone", async () => {
  // Loaded after the test environment is set: it reads the database settings when loaded.
  const { tripListCoverUrl, tripListPicturesEnabled } = await import("../src/lib/tripCards/listCovers");
  const url = tripListCoverUrl("x2", "abcdef0123456789abcd-k1", 4);
  assert.match(url, /\/api\/trip-cards\?list=4&id=x2&v=abcdef0123456789abcd-k1$/);
  assert.ok(!url.includes("/api/trip-cards?id=x2&"), "send.ts sentBefore() must not count it");
  assert.equal(tripListPicturesEnabled({ TRIP_CARDS: "on" } as never), true);
  assert.equal(tripListPicturesEnabled({ TRIP_CARDS: "on", TRIP_LIST_PICTURES: "off" } as never), false);
  assert.equal(tripListPicturesEnabled({ TRIP_CARDS: "off" } as never), false);
});

/** A trip customers can open on the website, with one photo of its own. */
const onWebsite = (entry: (typeof trips)[number]) => ({ ...entry, duration_text: "8 өдөр 7 шөнө", photo_urls: [`https://photos.invalid/${entry.id}.jpg`],
  extra: { ...entry.extra, website_published: true, website_slug: `trip-${entry.id}` } });

test("a list becomes one short line and a card per row: photo, «N. name», the row's price, the length and the dates", async () => {
  const { chooseTripListLayout, listAsCards, listCardPick, LIST_CARD_BUTTON } = await import("../src/lib/tripCards/listCovers");
  const open = trips.map(onWebsite);
  const before = process.env.TRIP_CARDS;
  process.env.TRIP_CARDS = "on";
  const list = (of: typeof trips) => chooseTripListLayout({ trips: of, platform: "facebook", token: "t", staffOwned: false, now,
    build: (layout) => buildAmbiguousTripReply(of, undefined, { customerText: "аялал", layout }, now) });
  try {
    const { covers, displayed, body } = await list(open);
    assert.deepEqual(displayed.map((entry) => entry.id), ["x2", "x3", "x4", "x1"]);
    assert.ok(covers!.every((cover, i) => cover.number === i + 1 && cover.url.includes(`?list=${i + 1}&id=${cover.tripId}&v=photo-`)));
    const { intro, cards } = listAsCards(body, covers!)!;
    assert.equal(intro, "4 аялал байна. Сонирхсоныхоо дугаарыг бичээрэй 👇");
    assert.doesNotMatch(intro, /дугаараа/u, "that word reads as the phone ask");
    assert.equal(cards[0].title, "1. ВЕЛМОРА ХОТЫН АЯЛАЛ");
    assert.equal(cards[0].subtitle, "3,390,000₮ · 8 өдөр 7 шөнө · 3/3, 3/17");
    assert.match(cards[0].link ?? "", /\/trips\/trip-x2$/u);
    assert.deepEqual(cards[0].button, { title: LIST_CARD_BUTTON, payload: "1. ВЕЛМОРА ХОТЫН АЯЛАЛ" });
    assert.ok(LIST_CARD_BUTTON.length <= 20, "Meta's limit for a button");
    // Never a card for a row the checker dropped, and never a list with a row missing.
    assert.equal(listAsCards(body.replace(/^2\. .*$/mu, ""), covers!), null);
    assert.equal(listAsCards(body, covers!.slice(1)), null);
    // A price the checker took off the row is not on the card either.
    assert.equal(listAsCards(body.replace(" · 3,390,000₮", ""), covers!)!.cards[0].subtitle, "8 өдөр 7 шөнө · 3/3, 3/17");
    // The button's own word is never the customer's message; any other postback is read as before.
    assert.equal(listCardPick({ title: LIST_CARD_BUTTON, payload: "2. ЛУМИА АРЛЫН АЯЛАЛ" }), "2. ЛУМИА АРЛЫН АЯЛАЛ");
    assert.equal(listCardPick({ title: "Холбогдох", payload: "HUMAN" }), null);
    // No public website page, or no photo: today's richer text.
    assert.equal((await list(open.map((entry) => ({ ...entry, photo_urls: [] })))).covers, null);
    assert.equal((await list(open.map((entry) => ({ ...entry, extra: {} })))).covers, null);
  } finally {
    if (before === undefined) delete process.env.TRIP_CARDS; else process.env.TRIP_CARDS = before;
  }
});

test("a card's two lines fit Meta's 80 characters: dates are dropped from the end, the price never", async () => {
  const { coversOf, listAsCards } = await import("../src/lib/tripCards/listCovers");
  const dates = Array.from({ length: 9 }, (_, i) => `2098-03-${String(10 + i)}`);
  const open = [trips[0], trips[1]].map((entry) => ({ ...onWebsite(entry), departure_dates: dates, route_name: `${entry.route_name} – ${"ЗЕНТРА ВЕЛМОРА ".repeat(6).trim()}` }));
  const covers = coversOf(open, now)!;
  const body = (rows: string[][]) => [`🎄 Өвлийн аяллууд:`, "", ...rows.flatMap((row) => [...row, ""]), "Өөр 3 сонголт бий.", "", `${AMBIGUOUS_REPLY_MARKER} Дугаарыг нь бичээрэй 😊`].join("\n");
  const { intro, cards } = listAsCards(body(open.map((entry, i) => [`${i + 1}. ${entry.route_name}`, "💰 Том хүн 3,390,000₮ · Хүүхэд 2,890,000₮", "📅 3 сарын 10, 3 сарын 11", "✅ Өвлийн баярын өдрүүдийг хамарна"])), covers)!;
  assert.equal(intro, "🎄 Өвлийн аяллууд\nӨөр 3 сонголт бий.\nСонирхсоныхоо дугаарыг бичээрэй 👇");
  for (const card of cards) assert.ok(card.title!.length <= 80 && card.subtitle!.length <= 80, `${card.title} / ${card.subtitle}`);
  assert.equal(cards[0].subtitle, "Том хүн 3,390,000₮ · Хүүхэд 2,890,000₮ · 8 өдөр 7 шөнө · 3/10, 3/11");
  // A row without dates of its own shows the trip's, as many as fit.
  assert.match(listAsCards(body(open.map((entry, i) => [`${i + 1}. ${entry.route_name} · 3,390,000₮`])), covers)!.cards[0].subtitle!, /^3,390,000₮ · 8 өдөр 7 шөнө · 3\/10, 3\/11.* …$/u);
  // A full trip says so first, and offers no dates.
  assert.equal(listAsCards(body(open.map((entry, i) => [`${i + 1}. ${entry.route_name} · 3,390,000₮ · Суудал дүүрсэн`])), covers)!.cards[0].subtitle, "Суудал дүүрсэн · 3,390,000₮ · 8 өдөр 7 шөнө");
});

test("an answer that lists trips as blocks becomes numbered cards; one that repeats a trip, or names one, stays text", async () => {
  const { blocksAsCardList, listAsCards } = await import("../src/lib/tripCards/listCovers");
  const open = trips.map(onWebsite);
  const block = (i: number, date: string) => `• ${open[i].route_name}\n📅 ${date}\n💰 Том хүн 3,090,000₮`;
  const text = `Тийм ээ, 3 сард гарах аяллууд байна 😊\n\n${block(1, "3 сарын 3")}\n\n${block(2, "3 сарын 8")}\n\nАль чиглэл сонирхож байна вэ?`;
  const list = blocksAsCardList(text, open, now)!;
  assert.deepEqual(list.displayed.map((entry) => entry.id), ["x2", "x3"]);
  assert.match(list.reply, /^1\. ВЕЛМОРА[^]*^2\. ЛУМИА[^]*Дугаарыг нь бичээрэй/mu);
  const { intro, cards } = listAsCards(list.reply, list.covers)!;
  assert.equal(intro, "Тийм ээ, 3 сард гарах аяллууд байна 😊\nСонирхсоныхоо дугаарыг бичээрэй 👇");
  assert.deepEqual(cards.map((card) => card.subtitle), ["3,090,000₮ · 8 өдөр 7 шөнө · 3/3", "3,090,000₮ · 8 өдөр 7 шөнө · 3/8"]);
  const oneLine = `Тийм ээ, 3 сарын 12-нд гарах аялал байна 😊\n\n• ${open[0].route_name} (том хүн 3,090,000₮, 4 суудал)\n• ${open[3].route_name} (том хүн 2,990,000₮)`;
  const short = blocksAsCardList(oneLine, open, now)!;
  assert.deepEqual(listAsCards(short.reply, short.covers)!.cards.map((card) => card.subtitle),
    ["3,090,000₮ · 8 өдөр 7 шөнө · 3/12 · 4 суудал", "2,990,000₮ · 8 өдөр 7 шөнө · 3/12"], "the asked day, not the trip's other days");
  const later = blocksAsCardList(`3 сард гарах аялал алга байна. Дараа нь гарах аяллууд:\n\n• 4 сарын 2 — ${open[0].route_name}\n• 4 сарын 5 — ${open[1].route_name}`, open, now)!;
  assert.deepEqual(listAsCards(later.reply, later.covers)!.cards.map((card) => card.subtitle), ["8 өдөр 7 шөнө · 4/2", "8 өдөр 7 шөнө · 4/5"]);
  assert.equal(blocksAsCardList(`${block(1, "3 сарын 3")}\n\n${block(1, "3 сарын 17")}`, open, now), null);
  assert.equal(blocksAsCardList(block(1, "3 сарын 3"), open, now), null);
  assert.equal(blocksAsCardList("• Зочид буудал\n• Өглөөний цай", open, now), null);
});

test("a card's photo is the trip's own, square, with nothing on it; another photo is another address; unreadable is the logo, never nothing", async () => {
  const two = { photo_urls: ["https://photos.invalid/a.jpg", "https://photos.invalid/b.jpg"] };
  assert.equal(listPhotoOf(two), two.photo_urls[0]);
  assert.equal(listPhotoOf(two, new Set([two.photo_urls[0]])), two.photo_urls[1], "a sister trip showed the first one");
  assert.equal(listPhotoOf(two, new Set(two.photo_urls)), two.photo_urls[0]);
  assert.equal(listPhotoOf({ photo_urls: ["http://photos.invalid/a.jpg"] }), null);
  assert.match(photoVersion(two.photo_urls[0]), /^[a-z0-9-]{10,60}$/, "the endpoint's version format");
  assert.notEqual(photoVersion(two.photo_urls[0]), photoVersion(two.photo_urls[1]));
  assert.equal(photoOfVersion(two, photoVersion(two.photo_urls[1])), two.photo_urls[1]);
  assert.equal(photoOfVersion(two, "photo-0000000000000000"), two.photo_urls[0], "a photo replaced since");
  const red = { r: 200, g: 60, b: 40 };
  const photo = await sharp({ create: { width: 900, height: 600, channels: 3, background: red } }).jpeg().toBuffer();
  const look = async (jpeg: Buffer) => {
    const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    return { size: [info.width, info.height], at: (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)] };
  };
  const square = await look(await squarePhoto(photo, null));
  assert.deepEqual(square.size, [1080, 1080]);
  for (const [x, y] of [[40, 40], [540, 540], [1040, 1040], [40, 1040]]) assert.ok(square.at(x, y)[0] > 180 && square.at(x, y)[1] < 80, "only the photo");
  const logo = await sharp({ create: { width: 200, height: 200, channels: 3, background: red } }).png().toBuffer();
  for (const bad of [null, Buffer.from("not a picture")]) {
    const plain = await look(await squarePhoto(bad, logo));
    assert.deepEqual(plain.size, [1080, 1080]);
    assert.ok(plain.at(10, 10)[1] > 250 && plain.at(540, 540)[1] < 100, "the logo on white");
  }
  assert.deepEqual((await look(await squarePhoto(null, null))).size, [1080, 1080]);
});

test("the page is subscribed to button taps unless Meta says it is", async () => {
  const { missingPageFields, PAGE_FIELDS } = await import("../src/lib/messengerSubscription");
  assert.equal(missingPageFields(["messages", "messaging_postbacks", "message_echoes", "messaging_referrals"]), null);
  assert.deepEqual(missingPageFields(null), PAGE_FIELDS, "not readable: subscribe again");
  assert.deepEqual(missingPageFields(["feed", "messages"])?.slice(0, 2), ["feed", "messages"], "what is on stays on");
  assert.ok(missingPageFields(["messages"])?.includes("messaging_postbacks"));
});

test("the picture endpoint refuses a list number without a version, or past ten", async () => {
  const handler = (await import("../src/pages/api/trip-cards")).default;
  const call = async (query: Record<string, string>) => {
    let status = 200;
    const res = { status(code: number) { status = code; return res; }, json() { return res; }, send() { return res; }, setHeader() {} };
    await handler({ method: "GET", query } as never, res as never);
    return status;
  };
  assert.equal(await call({ list: "3", id: "x2" }), 400, "a list request without v never draws");
  assert.equal(await call({ list: "11", id: "x2", v: "abcdef0123456789abcd-k1" }), 400);
  assert.equal(await call({ list: "0", id: "x2", v: "abcdef0123456789abcd-k1" }), 400);
  assert.equal(await call({ list: "2x", id: "x2", v: "abcdef0123456789abcd-k1" }), 400);
});

// Loaded after applyTestEnv: the routing module reads the server environment when it loads.
const routing = () => import("../src/lib/fastPathRouting");

test("several picks at once: only list positions and joiners, never a head count, a day, a date, a price or a phone", async () => {
  const { parseNumberedChoices } = await routing();
  const picks: Array<[string, number[] | null]> = [
    ["4, 7", [4, 7]], ["4 7", [4, 7]], ["4 болон 7", [4, 7]], ["4,7-г", [4, 7]], ["2 ба 5 нь", [2, 5]], ["4 and 7", [4, 7]],
    ["4, 7 хоёулаа", [4, 7]], ["7, 4", [4, 7]], ["2-р 5-р", [2, 5]], ["1 2 3 4", [1, 2, 3, 4]], ["4 7?", [4, 7]], ["4, 7 👍", [4, 7]],
    ["4 bolon 7", [4, 7]], ["2 ба 3 сонирхож байна", [2, 3]],
    ["2 хүн", null], ["4 том хүн 1 хүүхэд", null], ["3 өдөр", null], ["4 5 одтой", null], ["1 2 хүүхэд", null],
    ["1, 2н бүтэн хөтөлбөрийг үзье", null], ["12/30", null], ["4.7", null], ["2-5", null], ["99112233", null],
    ["3,390,000", null], ["10:30", null], ["4", null], ["4 4", null], ["0 2", null], ["2 3 хүн", null],
    // Two bare numbers, the larger first, answer the list's «Хэдэн хүн явахаа бичээд …» as well (2 adults, 1 child).
    ["2 1", null], ["2, 1", null], ["3 2", null], ["4 1", null], ["2-р 1-р", [1, 2]], ["3 болон 1", [1, 3]],
  ];
  for (const [text, expected] of picks) assert.deepEqual(parseNumberedChoices(text), expected, text);
});

test("several picks belong to the open numbered list: every number a row of it, at most three answered", async () => {
  const { listMultiPick, MULTI_PICK_LIMIT_REPLY } = await routing();
  const list = `Аяллууд:\n\n1. A\n2. B\n3. C\n4. D\n\n${AMBIGUOUS_REPLY_MARKER}`;
  const history = [{ role: "user" as const, text: "аялал" }, { role: "assistant" as const, text: list }];
  const pending = { candidateTripIds: ["a", "b", "c", "d"], createdAt: Date.now() };
  assert.deepEqual(listMultiPick("2, 4", history, pending), { positions: [2, 4] });
  assert.deepEqual(listMultiPick("1 2 3 4", history, pending), { tooMany: [1, 2, 3, 4] });
  assert.equal(listMultiPick("2, 5", history, pending), null, "row 5 is not on the list");
  assert.equal(listMultiPick("2, 4", history, null), null, "no open list");
  assert.equal(listMultiPick("2, 4", history, { candidateTripIds: ["a"], createdAt: Date.now() }), null, "a list of one");
  assert.equal(listMultiPick("2, 4", [...history, { role: "assistant", text: "Баярлалаа! Дугаарыг тань авлаа 😊" }], pending), null, "the list is not the last word");
  // The ask for at most three keeps the list open, is sent whole, and never reads as the phone question.
  assert.ok(MULTI_PICK_LIMIT_REPLY.includes(AMBIGUOUS_REPLY_MARKER));
  assert.doesNotMatch(MULTI_PICK_LIMIT_REPLY, /дугаараа/u);
  assert.equal(askedSlots(MULTI_PICK_LIMIT_REPLY).has("next_step"), false);
  assert.equal(presentAssistantReply({ reply: MULTI_PICK_LIMIT_REPLY, userText: "1 2 3 4", hasPriorReply: true, phoneAlreadyRequested: true }), MULTI_PICK_LIMIT_REPLY);
});

// ── Review 12-11, second pass: the covers' own send, a trip that never draws, the claims a second brand writes ───────
test("a list's cards go as ONE message: refused, once more without the chips, then the caller is told; a server error is not repeated", async (context) => {
  const asked: Array<{ cards: number; chips: number }> = [];
  let status = 400;
  context.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    asked.push({ cards: body.message?.attachment?.payload?.elements?.length ?? 0, chips: body.message?.quick_replies?.length ?? 0 });
    return new Response(JSON.stringify({ error: { message: "(#100) Invalid template", code: 100 } }), { status });
  });
  const { sendTripListCards } = await import("../src/lib/tripCards/send");
  const cards = Array.from({ length: 8 }, (_, i) => ({ imageUrl: `https://example.test/${i}.jpg`, title: `${i + 1}. ЗЕНТРА`, button: { title: "Дэлгэрэнгүй", payload: `${i + 1}. ЗЕНТРА` } }));
  assert.deepEqual(await sendTripListCards({ senderId: "cards-refused", token: "t", cards }), [], "nothing went: the caller sends the text");
  assert.deepEqual(asked, [{ cards: 8, chips: 8 }, { cards: 8, chips: 0 }]);
  asked.length = 0;
  status = 500;
  assert.deepEqual(await sendTripListCards({ senderId: "cards-refused", token: "t", cards }), []);
  assert.equal(asked.length, 1);
});

// Owner, 2026-12-13: "only one page for each trip ... when we send nine photos we send everything beside it".
test("a list's pages go as ONE album with the number chips; what Meta refuses goes without them, then as cards; an unknown end sends nothing more", async (context) => {
  type Sent = { pages: number; cards: number; chips: Array<{ title: string; payload: string }> };
  const asked: Sent[] = [];
  let answer: (sent: Sent) => number = () => 200;
  context.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const message = JSON.parse(String(init?.body ?? "{}")).message ?? {};
    const sent: Sent = { pages: message.attachments?.length ?? 0, cards: message.attachment?.payload?.elements?.length ?? 0,
      chips: (message.quick_replies ?? []).map((chip: { title: string; payload: string }) => ({ title: chip.title, payload: chip.payload })) };
    asked.push(sent);
    return new Response(JSON.stringify({ message_id: "m" }), { status: answer(sent) });
  });
  const { sendTripListCards } = await import("../src/lib/tripCards/send");
  const cards = Array.from({ length: 9 }, (_, i) => ({ imageUrl: `https://example.test/photo-${i}.jpg`, title: `${i + 1}. ЗЕНТРА`, button: { title: "Дэлгэрэнгүй", payload: `${i + 1}. ЗЕНТРА` } }));
  const pages = cards.map((_, i) => `https://example.test/page-${i}.jpg`);
  const send = () => sendTripListCards({ senderId: "pages", token: "t", cards, pages });
  assert.deepEqual(await send(), pages);
  assert.deepEqual(asked.map((sent) => [sent.pages, sent.cards, sent.chips.length]), [[9, 0, 9]], "one message");
  assert.deepEqual(asked[0].chips[2], { title: "3", payload: "3. ЗЕНТРА" }, "a tapped chip says its row");
  asked.length = 0;
  answer = (sent) => sent.pages && sent.chips.length ? 400 : 200;
  assert.deepEqual(await send(), pages);
  assert.deepEqual(asked.map((sent) => [sent.pages, sent.chips.length]), [[9, 9], [9, 0]]);
  asked.length = 0;
  answer = (sent) => sent.pages ? 400 : 200;
  assert.deepEqual(await send(), cards.map((card) => card.imageUrl), "the cards, with their own photos");
  assert.deepEqual(asked.map((sent) => [sent.pages, sent.cards]), [[9, 0], [9, 0], [0, 9]]);
  // A server error may mean the album arrived: not a second list of pictures under it.
  asked.length = 0;
  answer = () => 500;
  assert.deepEqual(await send(), []);
  assert.equal(asked.length, 1);
});

test("warming pictures: a trip whose drawing fails is passed over (the rest are drawn) and skipped next time; two failures in a row stop", async (context) => {
  const saved = { env: process.env.VERCEL_ENV, cards: process.env.TRIP_CARDS };
  process.env.VERCEL_ENV = "production";
  process.env.TRIP_CARDS = "on";
  const asked: string[] = [];
  const failing = new Set(["broken", "down-1", "down-2"]);
  context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const id = new URL(String(input)).searchParams.get("id") || "";
    asked.push(id);
    return failing.has(id) ? new Response("{}", { status: 500 }) : Response.json({ version: "v" });
  });
  try {
    const { warmTripCards, warmTripCardsSoon, resetWarmStateForTests } = await import("../src/lib/tripCards/warm");
    resetWarmStateForTests();
    await warmTripCards(["broken", "lumia", "zentra"]);
    assert.deepEqual(asked, ["broken", "lumia", "zentra"], "the trips after the broken one are still drawn");
    asked.length = 0;
    await warmTripCards(["broken", "lumia", "zentra"]);
    assert.deepEqual(asked, ["lumia", "zentra"], "the broken one is skipped for a while");
    asked.length = 0;
    await warmTripCards(["down-1", "down-2", "korvin"]);
    assert.deepEqual(asked, ["down-1", "down-2"], "a server that cannot draw is left alone");
    // A list's missing covers ask once per few minutes per trip, however many customers see the list.
    asked.length = 0;
    warmTripCardsSoon(["velmora"], { debounce: true });
    warmTripCardsSoon(["velmora"], { debounce: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(asked, ["velmora"]);
  } finally {
    if (saved.env === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = saved.env;
    if (saved.cards === undefined) delete process.env.TRIP_CARDS; else process.env.TRIP_CARDS = saved.cards;
  }
});

test("a changed trip is drawn ahead on both bots, one asked for by a list only on its own", async (context) => {
  const saved = { env: process.env.VERCEL_ENV, cards: process.env.TRIP_CARDS };
  process.env.VERCEL_ENV = "production";
  process.env.TRIP_CARDS = "on";
  const hosts: string[] = [];
  context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    hosts.push(new URL(String(input)).host.split("-")[0]);
    return Response.json({ version: "v" });
  });
  try {
    const { warmTripCardsSoon, resetWarmStateForTests } = await import("../src/lib/tripCards/warm");
    resetWarmStateForTests();
    warmTripCardsSoon(["orvella"], { bothBrands: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(hosts.sort(), ["magnai", "uudam"]);
    hosts.length = 0;
    warmTripCardsSoon(["tessaro"]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(hosts, ["uudam"]);
  } finally {
    if (saved.env === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = saved.env;
    if (saved.cards === undefined) delete process.env.TRIP_CARDS; else process.env.TRIP_CARDS = saved.cards;
  }
});

test("a second brand may write its own drawing claims and prune its own pictures", async () => {
  const { classifyBrandWrite } = await import("../src/lib/brandWriteGuard");
  for (const sql of [
    "INSERT INTO trip_card_claims (brand, trip_id, hash) VALUES ($1, $2, $3) ON CONFLICT (brand, trip_id, hash) DO UPDATE SET claimed_at = NOW() RETURNING 1",
    "DELETE FROM trip_card_claims WHERE brand = $1 AND claimed_at < NOW() - INTERVAL '1 day'",
    "DELETE FROM trip_card_images WHERE brand = $1 AND NOT (trip_id = ANY($2::text[]))",
  ]) assert.deepEqual(classifyBrandWrite(sql), { allowed: true }, sql);
});
