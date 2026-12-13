/**
 * A trip list with numbered pictures (owner, 2026-12-11): the short list text, the parsers that read its rows back,
 * the number stamped on a cover, and the picture endpoint's refusals. Invented trips only.
 */
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { displayedClarificationTrips } from "../src/lib/clarificationOptions";
import { askedSlots } from "../src/lib/nextQuestion";
import { dayOfOfferedDate } from "../src/lib/selectionAnswer";
import { AMBIGUOUS_REPLY_MARKER, buildAmbiguousTripReply, compactChoiceFooter, formatCompactTripRow, PICTURE_LIST_MAX, withTripListLayout } from "../src/lib/travelFastPathsPricing";
import { badgeColours, stampListNumber, standInCover } from "../src/lib/tripCards/badge";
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

test("a list whose drawn covers are not ready still goes with a numbered picture of every trip", async () => {
  // 2026-12-12: an edit or a passed date makes a drawn cover stale, and the list went out as bare text.
  const { chooseTripListLayout } = await import("../src/lib/tripCards/listCovers");
  const { photoVersion } = await import("../src/lib/tripCards/covers");
  const open = trips.map((entry) => ({ ...entry, photo_urls: [`https://photos.invalid/${entry.id}.jpg`],
    extra: { ...entry.extra, website_published: true, website_slug: `trip-${entry.id}` } }));
  const before = process.env.TRIP_CARDS;
  process.env.TRIP_CARDS = "on";
  const list = (of: typeof trips) => chooseTripListLayout({ trips: of, platform: "facebook", token: "t", staffOwned: false, now,
    build: (layout) => buildAmbiguousTripReply(of, undefined, { customerText: "аялал", layout }, now) });
  try {
    const { covers, displayed, body } = await list(open);
    assert.deepEqual(covers?.map((cover) => [cover.number, cover.tripId]), [[1, "x2"], [2, "x3"], [3, "x4"], [4, "x1"]]);
    assert.deepEqual(displayed.map((entry) => entry.id), ["x2", "x3", "x4", "x1"]);
    assert.ok(covers!.every((cover) => cover.url.includes(`?list=${cover.number}&id=${cover.tripId}&v=photo-`)));
    assert.match(body, /^1\. ВЕЛМОРА ХОТЫН АЯЛАЛ · 3,390,000₮$/mu, "the short rows, as the pictures are numbered");
    // No public website page, or no photo: no picture, today's richer text.
    assert.equal((await list(open.map((entry) => ({ ...entry, photo_urls: [] })))).covers, null);
    assert.equal((await list(open.map((entry) => ({ ...entry, extra: {} })))).covers, null);
  } finally {
    if (before === undefined) delete process.env.TRIP_CARDS; else process.env.TRIP_CARDS = before;
  }
  assert.notEqual(photoVersion(open[0], now), photoVersion({ ...open[0], photo_urls: ["https://photos.invalid/new.jpg"] }, now), "a new photo is a new address");
  assert.match(photoVersion(open[0], now) ?? "", /^[a-z0-9-]{10,60}$/, "the endpoint's version format");
});

test("the stand-in cover is the trip's card: photo, name, length, price, dates and phone, whole with or without a photo", async () => {
  const { cardContentOf, photoVersion } = await import("../src/lib/tripCards/covers");
  const photo = await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 200, g: 60, b: 40 } } }).jpeg().toBuffer();
  const open = { ...trips[1], duration_text: "8 өдөр 7 шөнө", photo_urls: ["https://photos.invalid/x2.jpg"],
    extra: { ...trips[1].extra, website_published: true, website_slug: "trip-x2" } };
  const facts = { ...cardContentOf(open, null, now), phones: ["9900 0000"] };
  assert.equal(facts.headline?.price, "3,390,000₮");
  assert.equal(facts.dates, "3/3, 3/17");
  const look = async (jpeg: Buffer) => {
    const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => { const i = (y * info.width + x) * info.channels; return [data[i], data[i + 1], data[i + 2]]; };
    let gold = 0;
    for (let y = 400; y < 1200; y += 3) for (let x = 40; x < 1000; x += 3) { const [r, g, b] = at(x, y); if (r > 200 && g > 140 && g < 210 && b < 100) gold += 1; }
    return { size: [info.width, info.height], top: at(900, 150), body: at(1060, 1150), foot: at(1070, 1330), gold };
  };
  const card = await look(await standInCover(photo, facts));
  assert.deepEqual(card.size, [1080, 1350]);
  assert.ok(card.top[0] > 180 && card.top[1] < 90, `the photo on top: ${JSON.stringify(card)}`);
  assert.ok(card.body[0] < 40 && card.foot[0] > 240, `the facts on the brand's colour, the white foot: ${JSON.stringify(card)}`);
  assert.ok(card.gold > 300, `the price in gold (${card.gold} samples)`);
  assert.ok((await look(await standInCover(photo, { ...facts, headline: null }))).gold < 20, "no readable fare: no price");
  for (const bad of [null, Buffer.from("not a picture")]) {
    const plain = await look(await standInCover(bad, facts));
    assert.deepEqual(plain.size, [1080, 1350]);
    assert.ok(plain.top[0] < 50 && plain.gold > 300, "never no picture: one missing picture loses the whole list's");
  }
  // The longest names and markup characters still fit.
  assert.deepEqual((await look(await standInCover(photo, { ...facts, title: "ЗЕНТРА <НИСЛЭГ> & ВЕЛМОРА – ".repeat(6), dates: "3/3, 3/17, 3/24, 3/31, 4/7, 4/14 …" }))).size, [1080, 1350]);
  // A changed price or date is a new address: a kept picture never shows the old one.
  assert.notEqual(photoVersion(open, now), photoVersion({ ...open, departure_dates: ["2098-03-17"] }, now));
  assert.notEqual(photoVersion(open, now), photoVersion({ ...open, adult_price: 3_590_000 }, now));
});

test("the number is stamped big, gold with a dark figure, on a 1080-wide cover", async () => {
  const navy = { r: 13, g: 43, b: 78 };
  const cover = await sharp({ create: { width: 1620, height: 2025, channels: 3, background: navy } }).jpeg().toBuffer();
  const stamped = await stampListNumber(cover, 7);
  const { data, info } = await sharp(stamped).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 1080);
  assert.equal(info.height, 1350);
  const at = (x: number, y: number) => { const i = (y * info.width + x) * info.channels; return { r: data[i], g: data[i + 1], b: data[i + 2] }; };
  const d = Math.round(1080 * 0.2), margin = Math.round(1080 * 0.035), centre = margin + d / 2;
  const gold = at(Math.round(centre), Math.round(margin + d * 0.12));
  assert.ok(Math.abs(gold.r - 0xf2) < 30 && Math.abs(gold.g - 0xb6) < 30 && Math.abs(gold.b - 0x32) < 40, `gold fill: ${JSON.stringify(gold)}`);
  let dark = 0;
  for (let y = Math.round(centre - d * 0.2); y < centre + d * 0.2; y += 2) {
    for (let x = Math.round(centre - d * 0.15); x < centre + d * 0.15; x += 2) { const p = at(x, y); if (p.r < 90 && p.g < 110 && p.b < 140) dark += 1; }
  }
  assert.ok(dark > 40, `the figure is drawn in the circle (${dark} dark samples)`);
  assert.ok(Math.abs(at(1000, 1300).r - navy.r) < 20, "the rest of the cover is untouched");
  assert.deepEqual(badgeColours(":root{--navy:#0f2140;--gold:#d4a64a}"), { gold: "#d4a64a", navy: "#0f2140" });
  assert.deepEqual(badgeColours(""), { gold: "#f2b632", navy: "#0d2b4e" });
  await assert.rejects(stampListNumber(cover, 0));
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
  assert.equal(listMultiPick("2, 4", [...history, { role: "assistant", text: "Дугаарыг бүртгэлээ." }], pending), null, "the list is not the last word");
  // The ask for at most three keeps the list open, is sent whole, and never reads as the phone question.
  assert.ok(MULTI_PICK_LIMIT_REPLY.includes(AMBIGUOUS_REPLY_MARKER));
  assert.doesNotMatch(MULTI_PICK_LIMIT_REPLY, /дугаараа/u);
  assert.equal(askedSlots(MULTI_PICK_LIMIT_REPLY).has("next_step"), false);
  assert.equal(presentAssistantReply({ reply: MULTI_PICK_LIMIT_REPLY, userText: "1 2 3 4", hasPriorReply: true, phoneAlreadyRequested: true }), MULTI_PICK_LIMIT_REPLY);
});

// ── Review 12-11, second pass: the covers' own send, a trip that never draws, the claims a second brand writes ───────
test("a list's covers go as ONE album or not at all: refused twice (with and without buttons), never picture by picture", async (context) => {
  const previous = process.env.TRIP_CARDS;
  process.env.TRIP_CARDS = "on";
  const albums: number[] = [];
  let singles = 0;
  context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (body.message?.attachments) albums.push(body.message.attachments.length);
    else if (body.message?.attachment) singles += 1;
    return new Response(JSON.stringify({ error: { message: "(#100) Invalid image", code: 100 } }), { status: 400 });
  });
  try {
    const { sendTripListCovers } = await import("../src/lib/tripCards/send");
    const covers = Array.from({ length: 8 }, (_, i) => ({ tripId: `x${i}`, name: `ЗЕНТРА ${i}`, number: i + 1, url: `https://example.test/api/trip-cards?list=${i + 1}&id=x${i}&v=abcdef0123456789-k1` }));
    const sent = await sendTripListCovers({ platform: "facebook", senderId: "cover-refused", token: "t", covers, replyRowId: null, buttons: ["1", "2"] });
    assert.equal(sent, 0);
    assert.deepEqual(albums, [8, 8], "the album, then the album without buttons");
    assert.equal(singles, 0, "no loose pictures");
  } finally {
    if (previous === undefined) delete process.env.TRIP_CARDS; else process.env.TRIP_CARDS = previous;
  }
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
    return failing.has(id) ? new Response("{}", { status: 500 }) : Response.json({ version: "v", count: 2 });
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

test("a second brand may write its own drawing claims and prune its own pictures", async () => {
  const { classifyBrandWrite } = await import("../src/lib/brandWriteGuard");
  for (const sql of [
    "INSERT INTO trip_card_claims (brand, trip_id, hash) VALUES ($1, $2, $3) ON CONFLICT (brand, trip_id, hash) DO UPDATE SET claimed_at = NOW() RETURNING 1",
    "DELETE FROM trip_card_claims WHERE brand = $1 AND claimed_at < NOW() - INTERVAL '1 day'",
    "DELETE FROM trip_card_images WHERE brand = $1 AND NOT (trip_id = ANY($2::text[]))",
  ]) assert.deepEqual(classifyBrandWrite(sql), { allowed: true }, sql);
});
