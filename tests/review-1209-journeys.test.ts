import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { day, textOf, trip } from "./helpers/understandingRoutingFixtures";

/**
 * Review of the real Messenger chats of 2026-12-02 .. 12-09 (139 conversations, 226 bot replies). Each journey reproduces the
 * shape of a conversation that went wrong on the code of 12-09. Every town, trip, price and date is invented.
 */
const days = Array.from({ length: 5 }, (_, i) => day(i + 1, `ӨДӨР ${i + 1}`, `Хөтөлбөр ${i + 1} (invented).`));
const kind = (transport: string) => ({ extra: { transport_type: transport, aliases: [], itinerary_days: days } });

// Live 12-05: the fare card of one trip, then «2 tom hun» (two adults) got silence (and a staff lead). Another trip's price
// table had a row labelled «Том хүн» (a fare row typed into the label column); that label was read as a PACKAGE name, and
// the customer's «том хүн» chose it for the trip they were asking about, which has no such package.
test("«2 том хүн» under a fare card is answered with the party's total, whatever another trip's price row is labelled", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  const odd = trip("odd", "ЗЕНТРА ХОТЫН АЯЛАЛ", ["2099-02-03"], [3_000_000, 2_000_000, null], {
    ...kind("direct_flight"),
    extra: { ...kind("direct_flight").extra, price_groups: [{ label: "Том хүн", dates: ["Том хүн"], adult_price: null, child_price: null }] },
  });
  harness.catalog([trip("w", "ВЕЛМОРА ХОТЫН АЯЛАЛ-2-Р МАРШРУТ", ["2099-02-09", "2099-02-16"], [2_190_000, 1_690_000, null], kind("land_flight")), odd]);
  try {
    await harness.turn("p1", "velmora 2 sariin 9 nii aylal", { unavailable: true });
    await harness.turn("p1", "Sonirhood", { unavailable: true });
    for (const [id, text] of [["p1", "2 tom hun"], ["p2", "2 том хүн"]] as const) {
      if (id === "p2") { await harness.turn("p2", "velmora 2 sariin 9 nii aylal", { unavailable: true }); await harness.turn("p2", "Sonirhood", { unavailable: true }); }
      const said = textOf((await harness.turn(id, text, { unavailable: true })).sends);
      assert.match(said, /4,380,000₮/u, `${text}: ${said}`);
    }
  } finally {
    await harness.close();
  }
});

// Live 12-06 00:18: a two-city New Year trip was on screen, the customer typed «<date>-ны орой» (the evening of that date)
// and the bot switched to another trip because its title says «оройн зоогтой» (with an evening dinner). The time of day beside a
// date is no trip name.
test("«12.30-ны орой» stays on the trip in the conversation; the time of day does not pick a «оройн зоогтой» trip", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("w", "ЗЕНТРА, ВЕЛМОРА ХОТЫН ШИНЭ ЖИЛИЙН ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ", ["2099-12-27", "2099-12-30"], [2_190_000, 1_890_000, null], kind("land_flight")),
    trip("x", "ЛУМИА - НОРВЕЛ - шинэ жилийн оройн зоогтой аялал", ["2099-12-29", "2099-12-30"], [1_190_000, 990_000, null], kind("land_flight")),
  ]);
  try {
    await harness.turn("e1", "zentra velmora shine jiliin aylal", { unavailable: true });
    await harness.turn("e1", "12.30", { unavailable: true });
    const said = textOf((await harness.turn("e1", "12.30-ны орой", { unavailable: true })).sends);
    assert.doesNotMatch(said, /оройн зоогтой/u, `the time of day did not choose a trip: ${said}`);
    // A customer who really asks for the dinner trip still gets it.
    const dinner = textOf((await harness.turn("e2", "12.30 оройн зоогтой аялал", { unavailable: true })).sends);
    assert.match(dinner, /оройн зоогтой/u, dinner);
  } finally {
    await harness.close();
  }
});

// Live 12-06 13:29: the customer had one trip's card (one date only) and asked «<other date> гарах байна уу?». The reply was built
// right — «not on that date, nearest <its date>, and that day in the same direction: …» — and then thrown away: its heading
// «<month> сарын <day>-нд ижил чиглэлд:» was read by the reply checker as a departure of the trip above it. Silence + a lead.
test("a date the chosen trip does not leave on is answered with its real dates and the same-direction trips of that date", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("w", "ВЕЛМОРА АРЛЫН АЯЛАЛ – УЛААНБААТАРААС ШУУД НИСЛЭГТЭЙ", ["2099-01-09"], [3_980_000, 3_580_000, null], kind("direct_flight")),
    trip("x", "ВЕЛМОРА – ЛУМИА АРЛЫН АЯЛАЛ", ["2098-12-23", "2098-12-30"], [3_290_000, 2_790_000, null], kind("land_flight")),
  ]);
  try {
    await harness.turn("n1", "велмора аялал шууд нислэгтэй", { unavailable: true });
    const said = textOf((await harness.turn("n1", "12/23 гарах байна уу?", { unavailable: true })).sends);
    assert.ok(said.length > 0, "the customer is answered, not silenced");
    assert.match(said, /гарахгүй|алга/u, said);
    assert.match(said, /1 сарын 9/u, `the trip's real date: ${said}`);
  } finally {
    await harness.close();
  }
});

// Live 12-08: «12sariin 26 hoish shuudal 4 bna u shanhai» (from the 26th on, 4 seats): «hoish» with no «-aas» before it was read as
// the single day 26, the bot said «no trip on the 26th» and offered a departure that had already left before the 26th.
test("«12 sariin 26 hoish» means from the 26th on: the later departure is offered, not «none on the 26th» and an earlier date", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("w", "ВЕЛМОРА ХОТЫН АЯЛАЛ", ["2098-12-29"], [3_290_000, 2_990_000, null], kind("direct_flight")),
    trip("x", "ВЕЛМОРА ХОТЫН 12-Р САРЫН АЯЛАЛ", ["2098-12-22"], [2_890_000, 2_490_000, null], kind("direct_flight")),
  ]);
  try {
    for (const [id, text] of [["h1", "velmora 12sariin 26 hoish"], ["h2", "Велмора 12 сарын 26 хойш"]] as const) {
      const said = textOf((await harness.turn(id, text, { unavailable: true })).sends);
      assert.match(said, /12\/29|12 сарын 29/u, `${text}: ${said}`);
      assert.doesNotMatch(said, /12\/22|12 сарын 22|26-нд гарах аялал алга/u, `${text}: ${said}`);
    }
  } finally {
    await harness.close();
  }
});

// Live 12-06 .. 12-09: «<island> аялал» (eight trips to one island) listed three late departures and hid the trips leaving
// days earlier under «Өөр 5 сонголт бий»: among equally fitting trips the list kept the matcher's order.
// A list that cannot show every trip shows the soonest-leaving ones.
const island = () => [
  trip("a", "ВЕЛМОРА АРЛЫН АЯЛАЛ – ДАМЖИН НИСЛЭГТЭЙ 14 ХОНОГ", ["2098-03-29"], [6_790_000, 5_990_000, null], kind("connecting_flight")),
  trip("b", "ВЕЛМОРА – ЛУМИА АЯЛАЛ", ["2098-03-20", "2098-03-27"], [3_090_000, 2_790_000, null], kind("direct_flight")),
  trip("c", "ВЕЛМОРА АРЛЫН АЯЛАЛ – УЛААНБААТАРААС ШУУД НИСЛЭГТЭЙ", ["2098-04-09"], [3_980_000, 3_580_000, null], kind("direct_flight")),
  trip("d", "ЗЕНТРА – ВЕЛМОРА АРЛЫН ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ", ["2098-03-03", "2098-03-17"], [3_390_000, 2_890_000, null], kind("land_flight")),
  trip("e", "ВЕЛМОРА АРЛЫН АЯЛАЛ – НОРВЕЛ ХОТООС НИСЛЭГТЭЙ 2", ["2098-03-05", "2098-03-19"], [3_190_000, 2_490_000, 700_000], kind("land_flight")),
  trip("f", "ВЕЛМОРА – ЛУМИА АРЛЫН АМРАЛТЫН АЯЛАЛ 10 ХОНОГ", ["2098-03-08"], [3_590_000, 2_990_000, null], kind("direct_flight")),
];

test("a list that cannot show every trip of a destination shows the soonest-leaving ones", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(island());
  try {
    const said = textOf((await harness.turn("l1", "Велмора аялал", { unavailable: true })).sends);
    assert.match(said, /Өөр 3 сонголт бий/u, said);
    for (const soon of [/(?<![\d/])3\/3\b/u, /(?<![\d/])3\/5\b/u, /(?<![\d/])3\/8\b/u]) assert.match(said, soon, said);
    for (const late of [/(?<![\d/])3\/29\b/u, /(?<![\d/])4\/9\b/u]) assert.doesNotMatch(said, late, `a later trip waits behind «Өөр …»: ${said}`);
  } finally {
    await harness.close();
  }
});

// Live 12-06 (a city list): under a list of three shown trips and «Өөр 3 сонголт бий», the customer typed a date two trips leave
// on, one shown and one hidden; only the shown one was answered. A typed date is checked against the hidden trips too.
test("a date typed under a shortened list names every trip of that list leaving then, the hidden ones included", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(island());
  try {
    await harness.turn("l2", "Велмора аялал", { unavailable: true });
    const said = textOf((await harness.turn("l2", "3 сарын 17", { unavailable: true })).sends);
    assert.match(said, /ЗЕНТРА – ВЕЛМОРА АРЛЫН ГАЗАР НИСЛЭГ/u, `the shown trip leaving 3/17: ${said}`);
    const other = textOf((await harness.turn("l3", "Велмора аялал", { unavailable: true })).sends);
    assert.ok(!other.includes("ВЕЛМОРА – ЛУМИА АЯЛАЛ\n"), `the 3/20 trip is hidden in the list: ${other}`);
    const hidden = textOf((await harness.turn("l3", "3 сарын 20", { unavailable: true })).sends);
    assert.match(hidden, /ВЕЛМОРА – ЛУМИА АЯЛАЛ/u, `the hidden trip leaving 3/20 is offered: ${hidden}`);
    assert.doesNotMatch(hidden, /гарах аялал алга|гарахгүй/u, hidden);
  } finally {
    await harness.close();
  }
});

// Live 12-08 23:01: «<country, misspelt> <city> аялал үнэ хэд вэ <date>-<date> хавьцаа» (a country, then a city, then a window) got
// silence. The country matched the one trip whose TITLE names it (another city of that country); it alone left in the window,
// was chosen, then held back for not visiting the city. The city's own trips name the country only in their summary.
test("a country beside a city asks about the city's trips: the window is answered for them, not silence", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  const city = (id: string, name: string, dates: string[]) => trip(id, name, dates, [4_610_000, 4_270_000, null],
    { extra: { ...kind("direct_flight").extra, website_summary: "Лумиа бол Зентрийн хамгийн сайн далайн эргийн хот (invented)." } });
  harness.catalog([
    trip("w", "ЗЕНТРИ — ВЕЛМОРА АЯЛАЛ", ["2098-03-12", "2098-03-16"], [4_990_000, 4_490_000, null], kind("direct_flight")),
    city("x", "ЛУМИА хотын хөтөлбөртэй аялал", ["2098-03-07", "2098-03-28"]),
    city("y", "ЛУМИА хотын чөлөөт аялал", ["2098-03-07", "2098-03-28"]),
  ]);
  try {
    const said = textOf((await harness.turn("v1", "Зентри лумиа аялал үнэ хэд вэ 3.10-3.20 хавьцаа", { unavailable: true })).sends);
    assert.ok(said.length > 0, "the customer is answered, not silenced");
    assert.match(said, /ЛУМИА/u, said);
    assert.doesNotMatch(said, /^ЗЕНТРИ — ВЕЛМОРА/mu, `the other city's trip is not the answer: ${said}`);
  } finally {
    await harness.close();
  }
});

// Live 12-03 .. 12-06 (ten chats): a second-brand ad «ӨВЛӨӨС ЗУН РУУ — <island>» names a destination several trips share. Meta's price
// button sends «Аяллын үнийг түрээслэх боломжтой юу?» (a machine translation of "what's the price?"): every one got silence, and
// «Can you tell me more about your ad?» got «Which trip?». The ad's trips are the ones asked about: they are listed with fares.
test("an ad that names a destination of several trips: its price button and «tell me more» list those trips with fares", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  const trips = island();
  harness.catalog(trips);
  const { rememberAdReferral } = await import("../src/lib/adReferral");
  const openFromAd = (sender: string) => rememberAdReferral({ senderId: sender, platform: "facebook", trips: trips as never, pageToken: null,
    referral: { source: "ADS", type: "OPEN_THREAD", ad_id: "fixture-ad", ads_context_data: { ad_title: "Post: \"🌴 ӨВЛӨӨС ЗУН РУУ — ВЕЛМОРА АРАЛ ☀️\"" } } });
  try {
    await openFromAd("ad1");
    const price = textOf((await harness.turn("ad1", "Аяллын үнийг түрээслэх боломжтой юу?", { unavailable: true })).sends);
    assert.match(price, /ВЕЛМОРА/u, `the ad's trips are listed: ${price}`);
    assert.match(price, /3,390,000₮/u, `with their fares, the soonest first: ${price}`);
    await openFromAd("ad2");
    const more = textOf((await harness.turn("ad2", "Can you tell me more about your ad?", { unavailable: true })).sends);
    assert.match(more, /ВЕЛМОРА/u, more);
    assert.doesNotMatch(more, /^Which trip\?/mu, more);
    // Without an ad the same button is still a question («which trip?»), never silence.
    const bare = textOf((await harness.turn("ad3", "Аяллын үнийг түрээслэх боломжтой юу?", { unavailable: true })).sends);
    assert.ok(bare.length > 0, "a customer with no ad context is asked which trip, not silenced");
  } finally {
    await harness.close();
  }
});

// Live 12-07: «uur songt harii» (show me the other options) under a list that ended «Өөр 5 сонголт бий» got silence.
test("«show the other options» under a shortened list lists the trips it did not show", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(island());
  try {
    for (const [id, ask] of [["m1", "uur songt harii"], ["m2", "Өөр сонголт байна уу"]] as const) {
      const first = textOf((await harness.turn(id, "Велмора аялал", { unavailable: true })).sends);
      assert.match(first, /Өөр 3 сонголт бий/u, first);
      const more = textOf((await harness.turn(id, ask, { unavailable: true })).sends);
      assert.match(more, /ВЕЛМОРА – ЛУМИА АЯЛАЛ\n/u, `${ask}: the hidden trips are shown: ${more}`);
      assert.match(more, /ДАМЖИН НИСЛЭГТЭЙ 14 ХОНОГ/u, `${ask}: ${more}`);
      assert.doesNotMatch(more, /ЗЕНТРА – ВЕЛМОРА АРЛЫН ГАЗАР/u, `${ask}: not the same three again: ${more}`);
    }
  } finally {
    await harness.close();
  }
});

// Live 12-05 (twice, an ad's stock question): «Том хүний үнэ <amount>₮ байхад нярайны үнэ ямар байна?» named no trip and got
// silence. Under a list (or an ad's trips) the adult fare quoted picks the trip that sells it. Never across the whole catalogue:
// that ad's price had since gone up, and a trip to another country sold the same amount.
test("an adult fare quoted under a list picks the listed trip that sells it; with nothing in scope nothing is guessed", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([...island(), trip("q", "НОРВЕЛ ХОТЫН АЯЛАЛ", ["2098-03-14"], [4_170_000, 3_890_000, 900_000], kind("direct_flight"))]);
  try {
    await harness.turn("f1", "Велмора аялал", { unavailable: true });
    const said = textOf((await harness.turn("f1", "Том хүний үнэ 3,190,000₮ байхад нярайны үнэ ямар байна?", { unavailable: true })).sends);
    assert.match(said, /НОРВЕЛ ХОТООС НИСЛЭГТЭЙ 2/u, `the listed trip selling 3,190,000₮: ${said}`);
    assert.match(said, /700,000₮/u, `its infant fare: ${said}`);
    const none = textOf((await harness.turn("f2", "Том хүний үнэ 4,170,000₮ байхад нярайны үнэ ямар байна?", { unavailable: true })).sends);
    assert.doesNotMatch(none, /НОРВЕЛ ХОТЫН АЯЛАЛ/u, `no list, no ad: the price alone picks no trip: ${none}`);
  } finally {
    await harness.close();
  }
});
