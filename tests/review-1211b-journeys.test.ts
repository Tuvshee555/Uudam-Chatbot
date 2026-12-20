import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { day, textOf, trip } from "./helpers/understandingRoutingFixtures";
import { requestedReturnScope } from "../src/lib/travelDates";
import { verifyTripReply } from "../src/lib/tripReplyVerification";

/**
 * Review of the real Messenger chats of 2026-12-06 .. 12-11, second part. Each journey reproduces the shape of a
 * conversation that went wrong on the code of 12-11. Every town, trip, price and date is invented.
 */
const days = Array.from({ length: 5 }, (_, i) => day(i + 1, `ӨДӨР ${i + 1}`, `Хөтөлбөр ${i + 1} (invented).`));
const lasting = (durationText: string) => ({ duration_text: durationText, extra: { transport_type: "land_flight", aliases: [], itinerary_days: days } });

// «Leave on day X, back by day Y» (live 12-07: «12.10,11 yvaad 16 nd ireh aylal bnuu», «12/20 гараад 25 нд ирэх аялал
// байна уу»). The bot listed every trip leaving those days and ignored the day of coming back: a 9-day trip was offered
// for "back on the 25th", and the Latin «yvaad» was not read at all, so «16 nd» became one more day of leaving.
test("«2.10,11 yvaad 16 nd ireh»: only the trip back by the 16th, with its day of return; «16 nd» is not a departure", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("v", "ВЕЛМОРА ХОТЫН АЯЛАЛ", ["2098-02-10"], [1_900_000, 1_700_000, null], lasting("6 өдөр 5 шөнө")),
    trip("l", "ЛУМИА АРЛЫН УРТ АЯЛАЛ", ["2098-02-10"], [3_900_000, 3_500_000, null], lasting("13 өдөр 12 шөнө")),
    trip("z", "ЗЕНТРА НИСЛЭГТЭЙ АЯЛАЛ", ["2098-02-11"], [2_900_000, 2_500_000, null], lasting("8 өдөр 7 шөнө")),
    trip("k", "КОРВИН АЯЛАЛ", ["2098-02-16"], [1_500_000, 1_300_000, null], lasting("5 өдөр 4 шөнө")),
  ]);
  try {
    const { sends } = await harness.turn("lr1", "2.10,11 yvaad 16 nd ireh aylal bnuu", { unavailable: true });
    const said = textOf(sends);
    assert.equal(sends.length, 1, `one answer: ${said}`);
    assert.match(said, /ВЕЛМОРА/u, `the trip back by the 16th: ${said}`);
    assert.match(said, /2 сарын 10 гараад 2 сарын 15-нд ирнэ/u, `its day of coming back: ${said}`);
    assert.doesNotMatch(said, /ЛУМИА|ЗЕНТРА|КОРВИН/u, `no trip back after the 16th, none leaving on the 16th: ${said}`);
  } finally {
    await harness.close();
  }
});

// Stored departures are ISO days or the operator's own text («2 сарын 20»); both shapes are in the live catalogue.
const isoDay = (ymd: string) => ymd;
const textDay = (ymd: string) => `${Number(ymd.slice(5, 7))} сарын ${Number(ymd.slice(8, 10))}`;
const nearCatalog = (on: (ymd: string) => string = isoDay) => [
  trip("o", "ОРСИН РАШААН АЯЛАЛ", [on("2098-02-20")], [1_290_000, 1_090_000, null], lasting("7 өдөр 6 шөнө")),
  trip("d", "ДЕЛВАР АРЛЫН АЯЛАЛ", [on("2098-02-19")], [2_190_000, 1_990_000, null], lasting("7 өдөр 6 шөнө")),
  trip("c", "КАЛВЕН ХОТЫН АЯЛАЛ", [on("2098-02-20")], [2_290_000, 2_090_000, null], lasting("10 өдөр 9 шөнө")),
  trip("t", "ТОРМИН АЯЛАЛ", [on("2098-03-05")], [3_590_000, 3_190_000, null], lasting("8 өдөр 7 шөнө")),
];

// With text departures, «2 сарын 20» on the row is a trip's own wording and was dropped before the fare check, which
// then priced the trip on its day of coming back and silenced the whole answer.
for (const [shape, on] of [["ISO", isoDay], ["text", textDay]] as const) test(`«2/20 гараад 25 нд ирэх» (${shape} departures): nothing fits, so it says so and gives the closest real trips with their days`, async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(nearCatalog(on));
  try {
    const said = textOf((await harness.turn(`lr2${shape}`, "2/20 гараад 25 нд ирэх аялал байна уу", { unavailable: true })).sends);
    assert.match(said, /байхгүй/u, `no trip fits exactly: ${said}`);
    assert.doesNotMatch(said, /^Тийм ээ/u, `not a yes: ${said}`);
    assert.match(said, /ОРСИН[^]*2 сарын 20 гараад 2 сарын 26-нд ирнэ/u, `leaves that day, back a day late: ${said}`);
    assert.match(said, /ДЕЛВАР[^]*2 сарын 19 гараад 2 сарын 25-нд ирнэ/u, `leaves a day early, back that day: ${said}`);
    assert.ok(said.indexOf("ОРСИН") < said.indexOf("ДЕЛВАР"), `leaving on the asked day comes first: ${said}`);
    assert.doesNotMatch(said, /КАЛВЕН|ТОРМИН/u, `nothing far off: ${said}`);
  } finally {
    await harness.close();
  }
});

for (const [index, ask] of [
  "2/20-нд гарч 25-нд ирнэ аялал байна уу",
  "2/20 явж 25нд буцаж ирэх аялал байна уу",
  "2/20 yvaad 25 nd ireh aylal bnuu",
].entries()) {
  test(`the day of coming back is read in «${ask}»`, async (context: TestContext) => {
    assert.deepEqual(requestedReturnScope(ask, new Date("2098-02-01T04:00:00Z")), { kind: "dates", dates: ["2098-02-25"] });
    const harness = await conversationGateHarness(context);
    harness.catalog([...nearCatalog(), trip("n", "НОВА ЭРГИЙН АЯЛАЛ", ["2098-02-25"], [990_000, 890_000, null], lasting("5 өдөр 4 шөнө"))]);
    try {
      const said = textOf((await harness.turn(`lr3${index}`, ask, { unavailable: true })).sends);
      assert.match(said, /2 сарын 26-нд ирнэ/u, `the near trip with its day of return: ${said}`);
      assert.doesNotMatch(said, /НОВА|КАЛВЕН/u, `the 25th is not a day of leaving, and no trip far off: ${said}`);
    } finally {
      await harness.close();
    }
  });
}

test("«2/20 гараад 25 нд ирэх» with nothing close: no guessed list, staff get the lead", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(nearCatalog().filter((entry) => entry.id === "c" || entry.id === "t"));
  try {
    const { sends, leads } = await harness.turn("lr4", "2/20 гараад 25 нд ирэх аялал байна уу", { unavailable: true });
    assert.equal(sends.length, 0, `silence: ${textOf(sends)}`);
    assert.ok(leads.length >= 1, "a hand-off lead for staff");
  } finally {
    await harness.close();
  }
});

test("a trip's day of coming back in a reply must be its departure plus its length", () => {
  const velmora = trip("v", "ВЕЛМОРА ХОТЫН АЯЛАЛ", ["2098-02-10"], [1_900_000, 1_700_000, null], lasting("6 өдөр 5 шөнө"));
  const now = new Date("2098-02-01T04:00:00Z");
  const reply = (back: number) => `• ВЕЛМОРА ХОТЫН АЯЛАЛ\n  📅 2 сарын 10 гараад 2 сарын ${back}-нд ирнэ\n  💰 Том хүн 1,900,000₮`;
  const trips = [velmora] as unknown as Parameters<typeof verifyTripReply>[0]["trips"];
  assert.equal(verifyTripReply({ reply: reply(15), trips, now }), reply(15));
  assert.equal(verifyTripReply({ reply: reply(17), trips, now }), "REFER");
});

// ── Numbered trip pictures under a trip list (owner, 2026-12-11) ──────────────────────────────────────────────────────
// Live 12-11: «<island>» got «Аяллууд: 1. … ⏳ … 💰 … 📅 … 2. … 3. … Өөр 5 сонголт бий.» The owner: too much to read,
// customers look at the pictures. Since 12-13 ("we just send everything in one photo") a list of 2–10 trips goes out as one
// short line and ONE album: each trip's page, with its number in the list on it (listPages.ts). Swipeable cards with the
// trip's photo stand behind it, for when a page is not ready or Meta refuses the album.
const coverDays = Array.from({ length: 5 }, (_, i) => day(i + 1, `ӨДӨР ${i + 1}`, `Хөтөлбөр ${i + 1} (invented).`));
const published = (slug: string, transport: string) => ({ extra: { transport_type: transport, aliases: [], itinerary_days: coverDays, website_slug: slug, website_published: true } });
const pictureIsland = () => [
  trip("pa", "ВЕЛМОРА АРЛЫН АЯЛАЛ – ДАМЖИН НИСЛЭГТЭЙ 14 ХОНОГ", ["2098-03-29"], [6_790_000, 5_990_000, null], published("pa", "connecting_flight")),
  trip("pb", "ВЕЛМОРА – ЛУМИА АЯЛАЛ", ["2098-03-20", "2098-03-27"], [3_090_000, 2_790_000, null], published("pb", "direct_flight")),
  trip("pc", "ВЕЛМОРА АРЛЫН АЯЛАЛ – УЛААНБААТАРААС ШУУД НИСЛЭГТЭЙ", ["2098-04-09"], [3_980_000, 3_580_000, null], published("pc", "direct_flight")),
  trip("pd", "ЗЕНТРА – ВЕЛМОРА АРЛЫН ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ", ["2098-03-03", "2098-03-17"], [3_390_000, 2_890_000, null], published("pd", "land_flight")),
  trip("pe", "ВЕЛМОРА АРЛЫН АЯЛАЛ – НОРВЕЛ ХОТООС НИСЛЭГТЭЙ 2", ["2098-03-05", "2098-03-19"], [3_190_000, 2_490_000, 700_000], published("pe", "land_flight")),
  trip("pf", "ВЕЛМОРА – ЛУМИА АРЛЫН АМРАЛТЫН АЯЛАЛ 10 ХОНОГ", ["2098-03-08"], [3_590_000, 2_990_000, null], published("pf", "direct_flight")),
  trip("pg", "ВЕЛМОРА АРЛЫН ГЭР БҮЛИЙН АЯЛАЛ", ["2098-03-12"], [2_990_000, 2_590_000, null], published("pg", "direct_flight")),
  trip("ph", "ВЕЛМОРА АРЛЫН ШИНЭ ЖИЛИЙН АЯЛАЛ", ["2098-03-28"], [4_790_000, 4_490_000, null], published("ph", "connecting_flight")),
];
// Date-less since 2026-12-12 (the dates are on the numbered picture; on a phone they wrapped every row).
const COMPACT_ROW = /^\d{1,2}\. .+ · .+₮/gmu;
/** The list as the bot keeps it: under the cards its checked rows are stored, not sent (listCovers.ts). */
const listOf = (reply: { history: Array<{ role: string; text: string }> }) => reply.history.filter((row) => row.role === "assistant").at(-1)?.text ?? "";
const PHONE_INVITE = /утасны дугаараа бичээрэй/iu;

async function pictureHarness(context: TestContext) {
  const harness = await conversationGateHarness(context, { env: { TRIP_CARDS: "on" } });
  process.env.TRIP_CARDS = "on";
  const say = (sender: string, text: string, model: Parameters<typeof harness.turn>[2] = { unavailable: true }) =>
    harness.turn(sender, text, model, undefined, { platform: "facebook" });
  const picturesOf = (sender: string) => harness.images.filter((image) => image.senderId === sender);
  const listed = (url: string) => { const params = new URL(url).searchParams; return { list: params.get("list"), id: params.get("id"), n: params.get("n") }; };
  /** The trip on row `n` of a list text, by its name. */
  const rowTrip = (text: string, n: number) => {
    const line = text.split("\n").find((entry) => entry.startsWith(`${n}. `))!;
    return pictureIsland().find((entry) => line.startsWith(`${n}. ${entry.route_name} ·`))?.id;
  };
  return { harness, say, picturesOf, listed, rowTrip };
}

/** «8 аялал байна. …»: the one line before the pictures, the same over the pages and over the cards. */
const LIST_LINE = "8 аялал байна. Сонирхсоныхоо дугаарыг бичээрэй 👇";

test("a list of 8 trips is one short line and ONE album of 8 numbered pages; its rows are stored, and «2» or a chip picks the row", async (context: TestContext) => {
  const { harness, say, picturesOf, listed, rowTrip } = await pictureHarness(context);
  harness.catalog(pictureIsland());
  harness.storeTripCovers(pictureIsland().map((entry) => entry.id));
  try {
    for (const [sender, ask, model] of [
      ["pages1", "Велмора аялал", { unavailable: true }],
      ["pages1s", "Велмора", { certainty: "several", place: "Велмора", topics: [], trips: ["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8"] } as never],
    ] as const) {
      const first = await say(sender, ask, model);
      const list = listOf(first);
      assert.equal((list.match(COMPACT_ROW) || []).length, 8, `eight one-line rows are stored: ${list}`);
      assert.deepEqual(first.sends.map((send) => send.text), [LIST_LINE]);
      const album = harness.albums.filter((sent) => sent.senderId === sender);
      assert.equal(album.length, 1, "one message");
      assert.deepEqual(harness.carousels.filter((sent) => sent.senderId === sender), [], "not the cards too");
      assert.deepEqual(album[0].urls.map((url) => listed(url).list), ["1", "2", "3", "4", "5", "6", "7", "8"]);
      for (const [index, url] of album[0].urls.entries()) {
        assert.equal(listed(url).id, rowTrip(list, index + 1), `page ${index + 1} is the trip on row ${index + 1}`);
        assert.match(new URL(url).searchParams.get("v") ?? "", /-fixturecover$/u, "its current page, not its bare photo");
      }
      assert.deepEqual(album[0].chips.map((chip) => chip.title), ["👤 Хүнтэй холбогдох", "1", "2", "3", "4", "5", "6", "7", "8"]);
      const second = pictureIsland().find((entry) => entry.id === rowTrip(list, 2))!;
      assert.equal(album[0].chips[2].payload, `2. ${second.route_name}`, "a tapped chip says its row");
      const row = first.history.filter((entry) => entry.role === "assistant").at(-1)!;
      assert.deepEqual([row.text, row.attachments.length, first.leads.length], [list, 8, 0], "the list stays the bot's last message, with its pages on its row");

      const picked = await say(sender, sender === "pages1" ? "2" : album[0].chips[2].payload);
      assert.match(picked.sends[0]?.text ?? "", new RegExp(second.route_name.replace(/[–-]/gu, ".")), `row 2 is answered: ${textOf(picked.sends)}`);
      assert.match(textOf(picked.sends), new RegExp(`/trips/${second.id}\\b`), "its own link follows (a page in a list is not its picture)");
      assert.deepEqual(picturesOf(sender).slice(8).map((image) => [listed(image.url).id, listed(image.url).n]), [[second.id, "1"]], "and its page, whole");
    }
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("a page that is not drawn yet is drawn while the customer waits; when it cannot be, or Meta refuses the album, the swipeable cards go", async (context: TestContext) => {
  const { harness, say, listed } = await pictureHarness(context);
  harness.catalog(pictureIsland().map((entry) => ({ ...entry, photo_urls: [`https://photos.invalid/${entry.id}.jpg`] })));
  const missing = ["pb", "pg"];
  harness.storeTripCovers(pictureIsland().map((entry) => entry.id).filter((id) => !missing.includes(id)));
  const sentTo = (sender: string) => ({ albums: harness.albums.filter((sent) => sent.senderId === sender), carousels: harness.carousels.filter((sent) => sent.senderId === sender) });
  try {
    await say("wait1", "Велмора аялал");
    const { albums, carousels } = sentTo("wait1");
    assert.deepEqual([albums.length, albums[0]?.urls.length, carousels.length], [1, 8, 0], "the whole list, as pages");
    assert.deepEqual([...harness.drawn].sort(), missing, "only the two that were missing were drawn");
    assert.deepEqual(albums[0].urls.filter((url) => missing.includes(listed(url).id ?? "")).map((url) => new URL(url).searchParams.get("v")), ["fixture-1", "fixture-1"]);

    harness.failDrawing();
    const failed = await say("wait2", "Велмора аялал");
    assert.deepEqual([sentTo("wait2").albums.length, sentTo("wait2").carousels[0]?.cards.length], [0, 8], "never a list with a trip missing");
    assert.deepEqual(failed.sends.map((send) => send.text), [LIST_LINE]);

    harness.failDrawing(false);
    harness.refuseAlbums();
    const refused = await say("wait3", "Велмора аялал");
    assert.deepEqual([sentTo("wait3").albums.length, sentTo("wait3").carousels[0]?.cards.length], [0, 8]);
    assert.deepEqual(refused.sends.map((send) => send.text), [LIST_LINE], "one line, whatever pictures follow");

    // More than two to draw: nobody waits that long, the cards go at once.
    harness.refuseAlbums(false);
    harness.clearTripCovers();
    harness.drawn.length = 0;
    await say("wait4", "Велмора аялал");
    assert.deepEqual([sentTo("wait4").albums.length, sentTo("wait4").carousels[0]?.cards.length, harness.drawn.length], [0, 8, 0]);
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("without the pages a list of 8 trips is the same short line and ONE set of 8 cards; its rows are stored, and a tapped card, «2» or a chip picks the row", async (context: TestContext) => {
  const { harness, say, picturesOf, listed, rowTrip } = await pictureHarness(context);
  harness.catalog(pictureIsland());
  harness.storeTripCovers(pictureIsland().map((entry) => entry.id));
  harness.refuseAlbums();
  try {
    for (const [sender, ask, model] of [
      ["pic1", "Велмора аялал", { unavailable: true }],
      // The understanding call names the destination: the scoped list (live «Хайнан»).
      ["pic1s", "Велмора", { certainty: "several", place: "Велмора", topics: [], trips: ["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8"] } as never],
    ] as const) {
      const first = await say(sender, ask, model);
      const list = listOf(first);
      assert.equal((list.match(COMPACT_ROW) || []).length, 8, `eight one-line rows: ${list}`);
      // 2026-12-13, the owner on the list sent beside its pictures: "extra". One short line, no rows, no second question.
      assert.deepEqual(first.sends.map((send) => send.text), [LIST_LINE]);
      const carousel = harness.carousels.filter((sent) => sent.senderId === sender);
      assert.equal(carousel.length, 1, "one message");
      for (const [index, card] of carousel[0].cards.entries()) {
        const row = list.split("\n").find((line) => line.startsWith(`${index + 1}. `))!;
        const shown = pictureIsland().find((entry) => entry.id === rowTrip(list, index + 1))!;
        assert.equal(card.title, `${index + 1}. ${shown.route_name}`, card.title);
        assert.equal(card.subtitle.split(" · ")[0], row.split(" · ").at(-1), "the checked row's price first");
        assert.match(card.subtitle, /\d{1,2}\/\d{1,2}/u, `its dates: ${card.subtitle}`);
        assert.match(card.link ?? "", new RegExp(`/trips/${shown.id}$`));
      }
      assert.deepEqual(carousel[0].chips.map((chip) => chip.title), ["👤 Хүнтэй холбогдох", "1", "2", "3", "4", "5", "6", "7", "8"]);
      assert.doesNotMatch(list, /Өөр \d+ сонголт|💰|📅|⏳/u, `nothing hidden, no card lines: ${list}`);
      assert.match(list, /Дугаарыг нь бичээрэй/u, list);
      assert.doesNotMatch(list.split("\n").filter((line) => !PHONE_INVITE.test(line)).join("\n"), /дугаараа бич/u, `the footer is not read as the phone ask: ${list}`);
      assert.doesNotMatch(list, PHONE_INVITE, "what was not sent is not stored as said");
      const pictures = picturesOf(sender);
      assert.equal(pictures.length, 8, `eight covers: ${JSON.stringify(pictures)}`);
      assert.equal(new Set(pictures.map((image) => image.message)).size, 1, "one message");
      assert.deepEqual(pictures.map((image) => listed(image.url).list), ["1", "2", "3", "4", "5", "6", "7", "8"]);
      for (const [index, image] of pictures.entries()) assert.equal(listed(image.url).id, rowTrip(list, index + 1), `picture ${index + 1} is the trip on row ${index + 1}`);
      assert.ok(pictures[0].quickReplies > 0, "the number chips ride on the cards");
      const row = first.history.filter((entry) => entry.role === "assistant").at(-1)!;
      assert.equal(row.text, list, "the list stays the bot's last message");
      assert.equal(row.attachments.length, 8, "the covers are recorded on the list's own row");
      assert.equal(first.leads.length, 0);

      // A tapped card says its row, never the button's word.
      const tapped = carousel[0].cards[1].payload;
      const second = sender === "pic1" ? await say(sender, "2")
        : await harness.turn(sender, "tap", model, undefined, { platform: "facebook", postback: { title: "Дэлгэрэнгүй", payload: tapped } });
      const picked = pictureIsland().find((entry) => entry.id === rowTrip(list, 2))!;
      assert.match(second.sends[0]?.text ?? "", new RegExp(picked.route_name.replace(/[–-]/gu, ".")), `row 2 is answered: ${textOf(second.sends)}`);
      assert.match(textOf(second.sends), new RegExp(`/trips/${picked.id}\\b`), "its own link follows (a list cover is not its pictures)");
      assert.deepEqual(picturesOf(sender).slice(8).map((image) => [listed(image.url).id, listed(image.url).n]), [[picked.id, "1"]]);
    }
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("trips without a photo keep their card (the logo stands in); fewer than two photos is today's text list", async (context: TestContext) => {
  const { harness, say, picturesOf, listed } = await pictureHarness(context);
  const five = pictureIsland().filter((entry) => ["pd", "pe", "pf", "pg", "pb"].includes(entry.id));
  harness.catalog(five);
  harness.refuseAlbums(); // The cards behind the pages.
  try {
    await context.test("three of five have a photo", async () => {
      harness.storeTripCovers(["pd", "pf", "pg"]);
      const list = listOf(await say("pic2", "Велмора аялал"));
      assert.equal((list.match(COMPACT_ROW) || []).length, 5, list);
      assert.deepEqual(picturesOf("pic2").map((image) => listed(image.url).list), ["1", "2", "3", "4", "5"], "no row without a card");
      assert.equal(new Set(picturesOf("pic2").map((image) => new URL(image.url).searchParams.get("v"))).size, 4, "each photo its own address");
    });
    await context.test("Meta refuses the cards: the list goes as text, whole, and is what is stored", async () => {
      harness.refuseCards();
      const refused = await say("pic2r", "Велмора аялал");
      harness.refuseCards(false);
      assert.equal(((refused.sends.at(-1)?.text ?? "").match(COMPACT_ROW) || []).length, 5, textOf(refused.sends));
      assert.equal(listOf(refused), refused.sends.at(-1)?.text);
      assert.deepEqual(picturesOf("pic2r"), []);
    });
    await context.test("one photo only: the card list, no pictures", async () => {
      harness.catalog(five.filter((entry) => entry.id !== "pf" && entry.id !== "pg"));
      const { sends } = await say("pic3", "Велмора аялал");
      const list = sends[0]?.text ?? "";
      assert.match(list, /💰[^]*📅/u, `today's card list: ${list}`);
      assert.doesNotMatch(list, COMPACT_ROW, list);
      assert.deepEqual(picturesOf("pic3"), []);
    });
    await context.test("Instagram: the card list, no pictures", async () => {
      const { sends } = await harness.turn("pic4", "Велмора аялал", { unavailable: true }, undefined, { platform: "instagram" });
      assert.match(sends[0]?.text ?? "", /💰/u, textOf(sends));
      assert.deepEqual(picturesOf("pic4"), []);
    });
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("under the short list: a day picks the trip leaving then, «2-ын хөтөлбөр» is row 2, a head count gets no second set of pictures", async (context: TestContext) => {
  const { harness, say, picturesOf, rowTrip } = await pictureHarness(context);
  harness.catalog(pictureIsland());
  harness.storeTripCovers(pictureIsland().map((entry) => entry.id));
  try {
    for (const [sender, pick] of [["pic5", "12нд"], ["pic6", "3 12"]] as const) {
      const list = listOf(await say(sender, "Велмора аялал"));
      assert.match(list, COMPACT_ROW, list);
      const said = textOf((await say(sender, pick)).sends);
      assert.match(said, /ВЕЛМОРА АРЛЫН ГЭР БҮЛИЙН АЯЛАЛ/u, `«${pick}»: the one listed trip leaving 3/12: ${said}`);
      assert.match(said, /3 сарын 12/u, said);
    }
    const list = listOf(await say("pic7", "Велмора аялал"));
    assert.match(list, COMPACT_ROW, list);
    const second = rowTrip(list, 2)!;
    const program = await say("pic7", "2-ын хөтөлбөр");
    assert.equal(program.selection?.tripId, second, `row 2: ${textOf(program.sends)}`);
    assert.match(textOf(program.sends), new RegExp(`/trips/${second}\\b`), textOf(program.sends));

    const before = picturesOf("pic8").length;
    assert.match(listOf(await say("pic8", "Велмора аялал")), COMPACT_ROW);
    const covers = picturesOf("pic8").length;
    assert.equal(covers - before, 8);
    const again = await say("pic8", "Велмора аялал");
    assert.match(listOf(again), COMPACT_ROW, "the same short list keeps its numbers");
    // Until 2026-12-13 the rows were on screen and came again as text. Now the pictures are the list, so they come again.
    assert.equal(picturesOf("pic8").length, covers + 8, "the same list asked again: its pictures");
    const party = await say("pic8", "2 том хүн 1 хүүхэд");
    assert.ok(party.sends.length > 0, "answered");
    assert.equal(party.leads.length, 0);
    assert.equal(picturesOf("pic8").length, covers + 8, "a head count under the list: no second set of pictures");

    // Something else answered in between (the owner's own retest, 12-12): the list asked for again brings its pictures.
    assert.match(listOf(await say("pic9", "Велмора аялал")), COMPACT_ROW);
    const other = textOf((await say("pic9", "сайн байна уу")).sends);
    assert.doesNotMatch(other, COMPACT_ROW, `another answer, not the list: ${other}`);
    const sent = picturesOf("pic9").length;
    assert.match(listOf(await say("pic9", "Велмора аялал")), COMPACT_ROW, "the short list again");
    assert.equal(picturesOf("pic9").length, sent + 8, "with its pictures");
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("a catalogue list («шууд нислэгтэй аялал байна уу») goes out short with its numbered covers too, and «3» is row 3", async (context: TestContext) => {
  const { harness, say, picturesOf, listed, rowTrip } = await pictureHarness(context);
  harness.catalog(pictureIsland());
  harness.storeTripCovers(pictureIsland().map((entry) => entry.id));
  try {
    const list = listOf(await say("pic9", "шууд нислэгтэй аялал байна уу"));
    assert.equal((list.match(COMPACT_ROW) || []).length, 4, `the four direct-flight trips, one line each: ${list}`);
    assert.doesNotMatch(list, /ДАМЖИН|ГАЗАР НИСЛЭГ|НОРВЕЛ ХОТООС/u, list);
    assert.deepEqual(picturesOf("pic9").map((image) => listed(image.url).list), ["1", "2", "3", "4"]);
    for (const [index, image] of picturesOf("pic9").entries()) assert.equal(listed(image.url).id, rowTrip(list, index + 1));
    const third = await say("pic9", "3");
    assert.equal(third.selection?.tripId, rowTrip(list, 3), textOf(third.sends));
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

// ── Several picks at once under the numbered list (owner, 2026-12-11) ──────────────────────────────────────────────────
// With the numbered pictures on screen customers name two or three of them in one message: «4, 7», «4 болон 7». The
// bare pick took one number only, so «2, 3» under the live island list went silent with a staff lead (designer's replay
// 12-11). Each picked row is now answered in list order exactly as a single pick of it, with its link and pictures.
const tripOnRow = (list: string, n: number) => {
  const line = list.split("\n").find((entry) => entry.startsWith(`${n}. `)) ?? "";
  return pictureIsland().filter((entry) => line.startsWith(`${n}. ${entry.route_name}`))
    .sort((a, b) => b.route_name.length - a.route_name.length)[0];
};
const nameRe = (name: string) => new RegExp(name.replace(/[–-]/gu, ".").replace(/[()]/gu, "."), "u");

test("«4, 7» under the short list: trip 4 then trip 7, each with its own link and pictures; «үнэ хэд вэ» is then about trip 7", async (context: TestContext) => {
  const { harness, say, picturesOf, listed } = await pictureHarness(context);
  harness.catalog(pictureIsland());
  harness.storeTripCovers(pictureIsland().map((entry) => entry.id));
  try {
    const list = listOf(await say("mp1", "Велмора аялал"));
    assert.match(list, COMPACT_ROW, list);
    const [four, seven] = [tripOnRow(list, 4), tripOnRow(list, 7)];
    const covers = picturesOf("mp1").length;
    const both = await say("mp1", "4, 7");
    const said = textOf(both.sends);
    const at = (name: string) => said.search(nameRe(name));
    assert.ok(at(four.route_name) >= 0 && at(seven.route_name) > at(four.route_name), `trip 4 first, then trip 7: ${said}`);
    assert.match(said, new RegExp(`/trips/${four.id}\\b[^]*/trips/${seven.id}\\b`, "u"), `each trip's own link, in order: ${said}`);
    assert.deepEqual(picturesOf("mp1").slice(covers).map((image) => [listed(image.url).id, listed(image.url).n]),
      [[four.id, "1"], [seven.id, "1"]], "each trip's page, trip 4 first");
    assert.equal(both.selection?.tripId, seven.id, "the trip at the bottom of the chat is the one selected");
    assert.equal(both.leads.length, 0, "answered, no hand-off");
    const userRows = both.history.filter((row) => row.role === "user").map((row) => row.text);
    assert.deepEqual(userRows.slice(-1), ["4, 7"], `the customer's words are stored once, not the bare numbers: ${JSON.stringify(userRows)}`);
    const price = await say("mp1", "үнэ хэд вэ");
    assert.ok(price.sends.length > 0, "the follow-up is answered");
    assert.match(textOf(price.sends), /₮/u, textOf(price.sends));
    assert.doesNotMatch(textOf(price.sends), nameRe(four.route_name), `about trip 7, not trip 4: ${textOf(price.sends)}`);
    assert.equal(price.selection?.tripId, seven.id, textOf(price.sends));

    for (const [index, ask] of ["4 7", "4 болон 7", "4,7-г", "4 ба 7 нь", "4 and 7", "4, 7 хоёулаа"].entries()) {
      await context.test(`«${ask}»`, async () => {
        const sender = `mp1-${index}`;
        const shown = listOf(await say(sender, "Велмора аялал"));
        const picked = await say(sender, ask);
        const text = textOf(picked.sends);
        const where = (name: string) => text.search(nameRe(name));
        assert.ok(where(tripOnRow(shown, 4).route_name) >= 0 && where(tripOnRow(shown, 7).route_name) > where(tripOnRow(shown, 4).route_name), `«${ask}»: ${text}`);
        assert.equal(picked.selection?.tripId, tripOnRow(shown, 7).id);
        assert.equal(picked.leads.length, 0);
      });
    }
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("«1 2 3 4»: one short line asks for at most three, the list stays open, then «2, 5» answers rows 2 and 5; head counts, days and a phone number are never picks", async (context: TestContext) => {
  const { harness, say, picturesOf, listed } = await pictureHarness(context);
  harness.catalog(pictureIsland());
  harness.storeTripCovers(pictureIsland().map((entry) => entry.id));
  try {
    const list = listOf(await say("mp2", "Велмора аялал"));
    assert.match(list, COMPACT_ROW, list);
    const covers = picturesOf("mp2").length;
    const many = await say("mp2", "1 2 3 4");
    assert.equal(many.sends.length, 1, textOf(many.sends));
    const ask = many.sends[0].text;
    assert.match(ask, /Аль аяллыг нь сонирхож байна вэ\?/u, ask);
    assert.match(ask, /3 хүртэлх/u, ask);
    assert.doesNotMatch(ask, /дугаараа/u, `never read as the phone ask: ${ask}`);
    assert.doesNotMatch(ask, /₮|\/trips\//u, `no trip answered: ${ask}`);
    assert.equal(many.selection, null, "no trip selected");
    assert.equal(many.leads.length, 0);
    assert.equal(picturesOf("mp2").length, covers, "no pictures");

    const two = await say("mp2", "2, 5");
    const said = textOf(two.sends);
    const [second, fifth] = [tripOnRow(list, 2), tripOnRow(list, 5)];
    assert.match(said, new RegExp(`/trips/${second.id}\\b[^]*/trips/${fifth.id}\\b`, "u"), `rows 2 and 5, in order: ${said}`);
    assert.deepEqual([...new Set(picturesOf("mp2").slice(covers).map((image) => listed(image.url).id))], [second.id, fifth.id]);
    assert.equal(two.selection?.tripId, fifth.id);
    assert.equal(two.leads.length, 0);

    for (const [index, words] of ["2 хүн", "4 том хүн 1 хүүхэд", "3 өдөр", "99112233"].entries()) {
      await context.test(`«${words}» under the list is not a pick`, async () => {
        const sender = `mp2-${index}`;
        assert.match(listOf(await say(sender, "Велмора аялал")), COMPACT_ROW);
        const before = picturesOf(sender).length;
        const reply = await say(sender, words);
        const text = textOf(reply.sends);
        assert.ok((text.match(/\/trips\//gu) || []).length <= 1, `not several trip answers: ${text}`);
        assert.ok(new Set(picturesOf(sender).slice(before).map((image) => listed(image.url).id)).size <= 1, "not several trips' pictures");
      });
    }
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("«2, 3» under today's card list (no pictures): both trips are answered, not silence; «2 5» with only 3 rows shown and «2 3» naming a listed day are not picks", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  const say = (sender: string, text: string) => harness.turn(sender, text, { unavailable: true });
  harness.catalog(pictureIsland());
  try {
    const list = listOf(await say("mp3", "Велмора аялал"));
    assert.match(list, /💰[^]*Өөр 5 сонголт бий/u, `today's card list, three shown: ${list}`);
    const shown = list.split("\n").flatMap((line) => /^\d\.\s/u.test(line) ? [tripOnRow(list, Number(line[0]))] : []);
    assert.equal(shown.length, 3, list);
    const both = await say("mp3", "2, 3");
    const said = textOf(both.sends);
    assert.match(said, new RegExp(`${nameRe(shown[1].route_name).source}[^]*${nameRe(shown[2].route_name).source}`, "u"), `rows 2 and 3 in order: ${said}`);
    assert.equal(both.selection?.tripId, shown[2].id);
    assert.equal(both.leads.length, 0, `answered, not a hand-off: ${said}`);

    await context.test("«2 5»: row 5 is not on screen, so not two picks", async () => {
      await say("mp3b", "Велмора аялал");
      const reply = await say("mp3b", "2 5");
      assert.ok((textOf(reply.sends).match(/\/trips\//gu) || []).length <= 1, textOf(reply.sends));
    });
    // Live replay, 2026-12-13: silence here, for row 5 is not among the three shown.
    await context.test("«5 3 iig hari»: row 3 is answered, and the customer is told there is no row 5", async () => {
      const rows = listOf(await say("mp3d", "Велмора аялал"));
      const reply = await say("mp3d", "5 3 iig hari");
      const said = textOf(reply.sends);
      assert.match(said, /1–3 хүртэл байгаа тул 5 дугаар байхгүй/u, said);
      assert.match(said, nameRe(tripOnRow(rows, 3).route_name), said);
      assert.equal(reply.leads.length, 0, said);
    });
    await context.test("«2 3» is the listed 2/3 departure, not rows 2 and 3", async () => {
      harness.catalog(pictureIsland().map((entry) => entry.id === "pd" ? { ...entry, departure_dates: ["2098-02-03", ...entry.departure_dates] } : entry));
      const shownList = listOf(await say("mp3c", "Велмора аялал"));
      assert.match(shownList, /📅 2\/3/u, shownList);
      const reply = await say("mp3c", "2 3");
      assert.equal(reply.selection?.tripId, "pd", textOf(reply.sends));
      assert.match(textOf(reply.sends), /2 сарын 3/u, textOf(reply.sends));
      assert.ok((textOf(reply.sends).match(/\/trips\//gu) || []).length <= 1, textOf(reply.sends));
    });
  } finally {
    await harness.close();
  }
});

/** One short-list row, without the global flag (a /g regex keeps its lastIndex between assertions). */
const ROW_LINE = new RegExp(COMPACT_ROW.source, "mu");

// ── Review of the numbered list, several picks and the leave/return answer (12-11, second pass) ────────────────────────
// Each journey below reproduces a confirmed review finding on invented trips; each failed on the code before its fix.

test("«2 1» under a text list that asks how many go (2 adults, 1 child) is not rows 1 and 2: no trip answers, staff get it", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(pictureIsland());
  try {
    for (const [index, words] of ["2 1", "2, 1", "3 2"].entries()) {
      const sender = `hc1-${index}`;
      const list = await harness.turn(sender, "Велмора аялал", { unavailable: true }, undefined, { platform: "facebook" });
      assert.match(textOf(list.sends), PHONE_INVITE, "the list asks how many people go");
      // The model reads nothing in it either (it was never asked before the multi-pick read it as rows).
      const reply = await harness.turn(sender, words, {}, undefined, { platform: "facebook" });
      const said = textOf(reply.sends);
      assert.equal(reply.sends.length, 0, `«${words}»: silence: ${said}`);
      assert.ok(reply.leads.length >= 1, `«${words}»: staff get the message`);
    }
  } finally {
    await harness.close();
  }
});

// Owner's own test, 2026-12-13: seven trips on screen, «5 3 iig hari» ("show 5 and 3"), and the bot said nothing.
test("«5 3 iig hari» under the cards answers rows 3 and 5; so does «5 3», for the cards ask only which trip", async (context: TestContext) => {
  const { harness, say } = await pictureHarness(context);
  harness.catalog(pictureIsland());
  harness.storeTripCovers(pictureIsland().map((entry) => entry.id));
  try {
    for (const [index, words] of ["5 3 iig hari", "5 3", "3, 5-ыг үзүүлээч", "5 3 medeelel ugooch"].entries()) {
      const sender = `sh1-${index}`;
      const list = listOf(await say(sender, "Велмора аялал"));
      const [third, fifth] = [tripOnRow(list, 3), tripOnRow(list, 5)];
      const reply = await say(sender, words, {});
      assert.match(textOf(reply.sends), new RegExp(`/trips/${third.id}\\b[^]*/trips/${fifth.id}\\b`, "u"), `«${words}»: ${textOf(reply.sends)}`);
      assert.equal(reply.leads.length, 0, `«${words}»: answered, no hand-off`);
    }
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("under the short list «2 хүн 99112233» keeps the same numbered list (one short line, no rows again), and «6» from a picture still on screen is row 6", async (context: TestContext) => {
  const { harness, say, picturesOf } = await pictureHarness(context);
  harness.catalog(pictureIsland());
  harness.storeTripCovers(pictureIsland().map((entry) => entry.id));
  try {
    for (const [sender, party] of [["sl1", "2 хүн 99112233"], ["sl2", "2 том хүн 1 хүүхэд"], ["sl3", "2 хүн"]] as const) {
      const list = listOf(await say(sender, "Велмора аялал"));
      assert.equal((list.match(COMPACT_ROW) || []).length, 8, list);
      const covers = picturesOf(sender).length;
      const reply = await say(sender, party);
      const said = textOf(reply.sends);
      assert.match(said, /Аль аяллыг нь сонирхож байна вэ\?/u, `«${party}»: the list is still the question: ${said}`);
      assert.doesNotMatch(said, /Өөр \d+ сонголт|💰|📅|1, 2 эсвэл 3/u, `«${party}»: not the long three-row list: ${said}`);
      assert.doesNotMatch(said, ROW_LINE, `«${party}»: the rows on screen are not sent again: ${said}`);
      assert.ok(said.length < 260, `«${party}»: short: ${said.length} characters`);
      assert.equal(picturesOf(sender).length, covers, `«${party}»: no second set of pictures`);
      const six = await say(sender, "6");
      const sixth = tripOnRow(list, 6);
      assert.equal(six.selection?.tripId, sixth.id, `«6» after «${party}» is row 6: ${textOf(six.sends)}`);
      assert.match(textOf(six.sends), nameRe(sixth.route_name), textOf(six.sends));
    }
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("«1 3» then «эхнийх нь хэдэн өдөр вэ» is row 1's length, named; «нөгөөх нь» is the other pick; after «1, 2» a bare «3» is row 3 of the pictures, not a date", async (context: TestContext) => {
  const { harness, say } = await pictureHarness(context);
  const island = pictureIsland().map((entry, index) => ({ ...entry, duration_text: `${index + 5} өдөр ${index + 4} шөнө`,
    extra: { ...(entry.extra as object), duration_days: index + 5 } }));
  harness.catalog(island);
  harness.storeTripCovers(island.map((entry) => entry.id));
  const onRow = (list: string, n: number) => island.find((entry) => entry.id === tripOnRow(list, n).id)!;
  try {
    const list = listOf(await say("fp1", "Велмора аялал"));
    assert.match(list, ROW_LINE, list);
    const [first, third] = [onRow(list, 1), onRow(list, 3)];
    assert.equal((await say("fp1", "1 3")).selection?.tripId, third.id);
    const length = await say("fp1", "эхнийх нь хэдэн өдөр вэ");
    const said = textOf(length.sends);
    assert.equal(length.selection?.tripId, first.id, `the first pick: ${said}`);
    assert.match(said, nameRe(first.route_name), `named: ${said}`);
    assert.match(said, new RegExp(first.duration_text!), `its own length: ${said}`);
    assert.doesNotMatch(said, new RegExp(third.duration_text!), said);

    assert.match(listOf(await say("fp2", "Велмора аялал")), ROW_LINE);
    await say("fp2", "1 3");
    const other = await say("fp2", "нөгөөх нь");
    assert.equal(other.selection?.tripId, first.id, `the other pick: ${textOf(other.sends)}`);
    assert.match(textOf(other.sends), nameRe(first.route_name), textOf(other.sends));

    assert.match(listOf(await say("fp3", "Велмора аялал")), ROW_LINE);
    await say("fp3", "1, 2");
    const row = await say("fp3", "3");
    assert.equal(row.selection?.tripId, third.id, `row 3 of the list: ${textOf(row.sends)}`);
    assert.match(textOf(row.sends), nameRe(third.route_name), textOf(row.sends));
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("«хэд хоног вэ» is about the trip on screen, never the one trip whose name holds «14 хоног» (live replay 12-12)", async (context: TestContext) => {
  const { harness, say } = await pictureHarness(context);
  const island = pictureIsland().map((entry, index) => ({ ...entry, duration_text: `${index + 5} өдөр ${index + 4} шөнө`,
    extra: { ...(entry.extra as object), duration_days: index + 5 } }));
  const long = { ...island[0], id: "trip-long-stay", route_name: "Сорвина – далайн аялал 14 хоног", duration_text: "14 өдөр 13 шөнө",
    extra: { ...(island[0].extra as object), duration_days: 14 } };
  harness.catalog([...island, long]);
  harness.storeTripCovers(island.map((entry) => entry.id));
  const onRow = (list: string, n: number) => island.find((entry) => entry.id === tripOnRow(list, n).id)!;
  try {
    const list = listOf(await say("hn1", "Велмора аялал"));
    const [first, second] = [onRow(list, 1), onRow(list, 2)];
    await say("hn1", "1, 2");
    const other = await say("hn1", "нөгөөх нь хэд хоног вэ");
    assert.equal(other.selection?.tripId, first.id, `the other pick: ${textOf(other.sends)}`);
    assert.match(textOf(other.sends), new RegExp(first.duration_text!), textOf(other.sends));

    for (const [sender, question] of [["hn2", "хэд хоног вэ"], ["hn3", "hed honog ve"], ["hn4", "хэдэн хоногийн аялал вэ"]] as const) {
      await say(sender, "Велмора аялал");
      await say(sender, "2");
      const asked = await say(sender, question);
      assert.equal(asked.selection?.tripId, second.id, `«${question}» keeps the chosen trip: ${textOf(asked.sends)}`);
      assert.match(textOf(asked.sends), new RegExp(second.duration_text!), textOf(asked.sends));
      assert.doesNotMatch(textOf(asked.sends), /Сорвина/u, textOf(asked.sends));
    }
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("a trip whose name holds «ШИНЭ ОНЫ» is answered when its row is picked, as when it is named (it was read as its sibling and silenced)", async (context: TestContext) => {
  const { harness, say } = await pictureHarness(context);
  const labelled = { price_groups: [{ dates: ["2098-03-25"], adult_price: 3_590_000, child_price: 3_090_000, infant_price: null, passenger_prices: [
    { label: "Хүүхэд оргүй", price: 3_090_000, currency: "MNT", age_range: "4-11 нас" },
    { label: "Хүүхэд ор эзлэхгүй", price: 2_590_000, currency: "MNT", age_range: "2-3 нас" }] }] };
  const holidayName = "ГАЗАР НИСЛЭГ ХОСОЛСОН ШИНЭ ОНЫ ВЕЛМОРА АЯЛАЛ";
  const trips = [
    trip("nh", holidayName, ["2098-03-25"], [3_590_000, 3_090_000, null], { extra: { ...(published("nh", "land_flight").extra), ...labelled } }),
    trip("ns", "ЗЕНТРА – ВЕЛМОРА ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ", ["2098-03-12", "2098-03-19"], [3_390_000, 2_890_000, null], published("ns", "land_flight")),
    trip("nd", "ВЕЛМОРА АРЛЫН АЯЛАЛ – ШУУД НИСЛЭГТЭЙ", ["2098-03-09"], [3_980_000, 3_580_000, null], published("nd", "direct_flight")),
  ];
  harness.catalog(trips);
  harness.storeTripCovers(trips.map((entry) => entry.id));
  try {
    const list = listOf(await say("nh1", "Велмора аялал"));
    const row = list.split("\n").find((line) => line.includes(holidayName))?.match(/^(\d)\./u)?.[1];
    assert.ok(row, list);
    const picked = await say("nh1", row!);
    assert.equal(picked.selection?.tripId, "nh", textOf(picked.sends));
    assert.match(picked.sends[0]?.text ?? "", new RegExp(holidayName), `its own answer: ${textOf(picked.sends)}`);
    assert.match(textOf(picked.sends), /3,590,000₮/u, textOf(picked.sends));
    assert.equal(picked.leads.length, 0, "answered, not a hand-off");
    const named = await say("nh2", holidayName);
    assert.equal(named.selection?.tripId, "nh", textOf(named.sends));
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("«2/20 гараад 25 нд ирэх» with no exact fit: numbered close trips, no second consultant line, and «1» is the first of them", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(nearCatalog());
  try {
    const first = await harness.turn("nr1", "2/20 гараад 25 нд ирэх аялал байна уу", { unavailable: true });
    const said = textOf(first.sends);
    assert.match(said, /^1\. ОРСИН[^]*^2\. ДЕЛВАР/mu, `numbered rows: ${said}`);
    assert.match(said, /Аль аяллыг нь сонирхож байна вэ\?/u, said);
    assert.doesNotMatch(said, /Өдрөө тааруулахад/u, `the consultant is named once (the phone line): ${said}`);
    const pick = await harness.turn("nr1", "1", { unavailable: true });
    assert.equal(pick.selection?.tripId, "o", `row 1: ${textOf(pick.sends)}`);
    assert.ok(pick.sends.length > 0, "answered");
    assert.equal(pick.leads.length, 0, "not a hand-off");
  } finally {
    await harness.close();
  }
});

test("«2.10,11 yvaad 16 nd ireh» without the word «аялал» is a trip ask (it got silence)", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("v", "ВЕЛМОРА ХОТЫН АЯЛАЛ", ["2098-02-10"], [1_900_000, 1_700_000, null], lasting("6 өдөр 5 шөнө")),
    trip("l", "ЛУМИА АРЛЫН УРТ АЯЛАЛ", ["2098-02-10"], [3_900_000, 3_500_000, null], lasting("13 өдөр 12 шөнө")),
  ]);
  try {
    const bare = await harness.turn("lr5", "2.10,11 yvaad 16 nd ireh", { unavailable: true });
    const said = textOf(bare.sends);
    assert.match(said, /ВЕЛМОРА[^]*2 сарын 10 гараад 2 сарын 15-нд ирнэ/u, `answered without the word «aylal»: ${said}`);
    assert.doesNotMatch(said, /ЛУМИА/u, said);
  } finally {
    await harness.close();
  }
});

const flying = (durationText: string, transport: string) => ({ duration_text: durationText, extra: { transport_type: transport, aliases: [], itinerary_days: days } });

test("under a destination's list «2/20 гараад 25 нд ирэх»: the day of coming back filters that destination's trips only", async (context: TestContext) => {
  const scoped = await conversationGateHarness(context);
  scoped.catalog([
    trip("a", "ВЕЛМОРА АРЛЫН УРТ АЯЛАЛ", ["2098-02-19"], [6_790_000, 5_990_000, null], flying("14 өдөр 13 шөнө", "connecting_flight")),
    trip("b", "ВЕЛМОРА АРЛЫН ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ", ["2098-02-21", "2098-03-07"], [3_390_000, 2_890_000, null], lasting("5 өдөр 4 шөнө")),
    trip("c", "ВЕЛМОРА АРЛЫН ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2098-03-01"], [3_980_000, 3_580_000, null], flying("8 өдөр 7 шөнө", "direct_flight")),
    trip("x", "КОРВИН ХОТЫН АЯЛАЛ", ["2098-02-20"], [1_500_000, 1_300_000, null], lasting("5 өдөр 4 шөнө")),
  ]);
  try {
    const list = textOf((await scoped.turn("lr6", "Велмора аялал", { unavailable: true })).sends);
    assert.match(list, /Аль аяллыг нь сонирхож байна вэ\?/u, list);
    const back = await scoped.turn("lr6", "2/20 гараад 25 нд ирэх", { unavailable: true });
    const said = textOf(back.sends);
    assert.match(said, /ВЕЛМОРА АРЛЫН ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ[^]*2 сарын 21 гараад 2 сарын 25-нд ирнэ/u, `the island trip back by the 25th: ${said}`);
    assert.doesNotMatch(said, /ВЕЛМОРА АРЛЫН УРТ АЯЛАЛ|КОРВИН/u, `not the 14-day trip, not another destination: ${said}`);
  } finally {
    await scoped.close();
  }
});

test("several picks never wait for a drawing: a picked trip whose pictures are not drawn yet gets its link only, the drawn one its pictures", async (context: TestContext) => {
  const { harness, say, picturesOf, listed } = await pictureHarness(context);
  harness.catalog(pictureIsland());
  // Every cover is drawn but one: the list goes out with its pictures, and row 7's set is the one missing.
  harness.storeTripCovers(pictureIsland().map((entry) => entry.id));
  try {
    const list = listOf(await say("nd1", "Велмора аялал"));
    assert.match(list, ROW_LINE, list);
    const [four, seven] = [tripOnRow(list, 4), tripOnRow(list, 7)];
    const keep = pictureIsland().map((entry) => entry.id).filter((id) => id !== seven.id);
    harness.catalog(pictureIsland());
    harness.clearTripCovers();
    harness.storeTripCovers(keep);
    const covers = picturesOf("nd1").length;
    const both = await say("nd1", "4, 7");
    const said = textOf(both.sends);
    assert.match(said, new RegExp(`/trips/${four.id}\\b[^]*/trips/${seven.id}\\b`, "u"), `both links, in order: ${said}`);
    assert.deepEqual([...new Set(picturesOf("nd1").slice(covers).map((image) => listed(image.url).id))], [four.id], "only the drawn trip's pictures");
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("two trips that share their first photo show two different ones, and a date list goes out as cards with the asked dates", async (context: TestContext) => {
  const { harness, say, picturesOf } = await pictureHarness(context);
  const shared = "https://photos.invalid/shared.jpg";
  harness.catalog(pictureIsland().map((entry) => ({ ...entry, photo_urls: [shared, `https://photos.invalid/${entry.id}.jpg`] })));
  context.mock.timers.tick(60_000);
  try {
    await say("photo1", "Велмора аялал");
    const versions = picturesOf("photo1").map((image) => new URL(image.url).searchParams.get("v"));
    assert.equal(versions.length, 8);
    assert.equal(new Set(versions).size, 8, `no photo twice in one list: ${versions.join()}`);
    assert.ok(versions.every((version) => /^photo-[0-9a-f]{16}$/.test(version ?? "")), versions.join());

    const dated = await say("photo2", "3 сард гарах аялал байна уу");
    const cards = harness.carousels.find((sent) => sent.senderId === "photo2")?.cards ?? [];
    assert.equal(cards.length, 7, `every trip leaving in March, not three: ${textOf(dated.sends)}`);
    assert.ok(cards.every((card) => /₮.* · 3\/\d/u.test(card.subtitle)), cards.map((card) => card.subtitle).join("\n"));
    assert.match(textOf(dated.sends), /^[^\n]*3 сард[^\n]*\nСонирхсоныхоо дугаарыг бичээрэй 👇$/u, textOf(dated.sends));
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});
