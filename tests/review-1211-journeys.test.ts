import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { day, textOf, trip } from "./helpers/understandingRoutingFixtures";
import { unknownPlaceTokens } from "../src/lib/placeLikeTokens";

/**
 * Review of the real Messenger chats of 2026-12-06 .. 12-11. Each journey reproduces the shape of a conversation that went
 * wrong on the code of 12-10. Every town, trip, price and date is invented.
 */
const days = Array.from({ length: 5 }, (_, i) => day(i + 1, `ӨДӨР ${i + 1}`, `Хөтөлбөр ${i + 1} (invented).`));
const group = (date: string, passengers: Array<{ label: string; price: number; age_range?: string }>, fares: [number, number, number]) => ({
  label: "", note: "", dates: [date], display_dates: [date], hotel: "Invented Resort", adult_price: fares[0], child_price: fares[1], infant_price: fares[2],
  passenger_prices: passengers.map((p) => ({ note: "", currency: "MNT", age_range: "", ...p })),
});

// Live 12-10: two island trips stored their child fares as «Хүүхэд-ортой» / «Хүүхэд-оргүй» (with bed / no bed, hyphenated).
// The hyphen let the child word swallow «ортой», both rows read as the same child with two prices, the trip became a
// contradiction: the list card had no price and the customer's «1» (picking it) got silence.
test("hyphenated «Хүүхэд-ортой» / «Хүүхэд-оргүй» fares are two fares, and the trip is quoted, not silenced", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("h", "ВЕЛМОРА АРЛЫН АЯЛАЛ", ["2099-01-04"], [6_110_000, 5_710_000, 770_000], {
      extra: {
        transport_type: "land_flight", aliases: [], itinerary_days: days, age_rules: { adult: "", child: "", infant: "" },
        price_groups: [group("2099-01-04", [{ label: "Хүүхэд-ортой", price: 5_710_000 }, { label: "Хүүхэд-оргүй", price: 4_710_000 }, { label: "Нярай", price: 770_000 }], [6_110_000, 5_710_000, 770_000])],
      },
    }),
  ]);
  try {
    const said = textOf((await harness.turn("b1", "velmora arliin aylal une", { unavailable: true })).sends);
    assert.match(said, /6,110,000₮/u, `the adult fare is quoted: ${said}`);
  } finally {
    await harness.close();
  }
});

// Live 12-10: a trip's infant fare row was aged «2 ой хүрээгүй» (not yet 2 years old; «ой» = years of age). The age was
// unread, every date's fare card was an invalid age band, and the trip got no price at all.
test("an infant fare aged «2 ой хүрээгүй» is read as under two, and the trip's fares are quoted", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("p", "ЛУМИА ХӨТӨЛБӨРТЭЙ АЯЛАЛ ШУУД НИСЛЭГ", ["2099-01-17"], [5_330_000, 4_530_000, 730_000], {
      extra: {
        transport_type: "direct_flight", aliases: [], itinerary_days: days, age_rules: { adult: "", child: "", infant: "2 ой хүрээгүй" },
        price_groups: [group("2099-01-17", [{ label: "Хүүхэд ортой", price: 4_530_000 }, { label: "Хүүхэд ор эзлэхгүй", price: 3_430_000 }, { label: "Нярай", price: 730_000, age_range: "2 ой хүрээгүй" }], [5_330_000, 4_530_000, 730_000])],
      },
    }),
  ]);
  try {
    const said = textOf((await harness.turn("q1", "lumia aylal une hed ve", { unavailable: true })).sends);
    assert.match(said, /5,330,000₮/u, `the adult fare is quoted: ${said}`);
  } finally {
    await harness.close();
  }
});

const plain = (transport: string, aliases: string[] = []) => ({ extra: { transport_type: transport, aliases, itinerary_days: days } });

// Live 12-08: «Танайх египтийн аялалын хөтөлбөр үнэ явуулаад өнөөрэй 12/26 хавьд» (send the programme and price of your
// <country> trip, around 12/26). No trip goes there, but «танайх» (yours), «хавьд» (around) and the misspelt «өнөөрэй»
// (send it) were counted as places too, so the unknown country was not noticed and other countries' trips were listed.
test("a country no trip goes to is no answer, even beside «танайх», «хавьд» and a misspelt «өнөөрэй»", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("a", "ВЕЛМОРА ХОТЫН ХӨТӨЛБӨРТЭЙ АЯЛАЛ", ["2098-12-25"], [5_010_000, 4_610_000, null], plain("direct_flight")),
    trip("b", "ЛУМИА – ЗЕНТРА НИСЛЭГ", ["2098-12-21"], [5_610_000, 4_910_000, null], plain("direct_flight")),
  ]);
  try {
    const ask = "Танайх кордавийн аялалын хөтөлбөр үнэ явуулаад өнөөрэй 12/26 хавьд";
    // The unknown country is the one word left over (it was lost among four "place" candidates).
    assert.deepEqual(unknownPlaceTokens(ask, [trip("a", "ВЕЛМОРА ХОТЫН ХӨТӨЛБӨРТЭЙ АЯЛАЛ", ["2098-12-25"], [1, 1, null])]), ["кордавийн"]);
    const said = textOf((await harness.turn("g1", ask, { unavailable: true })).sends);
    assert.doesNotMatch(said, /ВЕЛМОРА|ЛУМИА/u, `no other country's trips: ${said}`);
  } finally {
    await harness.close();
  }
});

// Live 12-10: «… шууд нислэг байгаа юу» listed first a trip whose title says it connects through another city («…-ээр
// дамжих»), saved with the direct-flight transport type.
test("a trip whose title says it connects through another city is not offered as a direct flight", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("t", "ВЕЛМОРА АРЛЫН АЯЛАЛ - НОРВЕЛЭЭР ДАМЖИХ", ["2099-01-06"], [5_490_000, 4_990_000, null], plain("direct_flight", ["Велмора"])),
    trip("d", "Велмора арлын аялал - 1 сарын 11", ["2099-01-11"], [7_190_000, 6_590_000, null], plain("direct_flight")),
  ]);
  try {
    const said = textOf((await harness.turn("t1", "велмора 1 сард шууд нислэг байгаа юу", { unavailable: true })).sends);
    assert.match(said, /1 сарын 11/u, said);
    assert.doesNotMatch(said, /ДАМЖИХ/u, `the connecting trip is not a direct flight: ${said}`);
  } finally {
    await harness.close();
  }
});

// Live 12-11: «Тайланд, Вьетнамын аялал … Үнийн санал …» (a price quote) listed an island trip first: «санал» began with the
// sound of a four-letter place name of other trips («Сана»), and every trip of that place joined the list.
test("«үнийн санал» (a price quote) does not name a place whose name sounds like its start", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("s", "ВЕЛМОРА – САНА АРЛЫН АЯЛАЛ", ["2098-12-11"], [3_190_000, 2_490_000, null], plain("land_flight", ["Сана"])),
    trip("l", "ЛУМИА — ЗЕНТРА АЯЛАЛ", ["2098-12-12"], [4_990_000, 4_490_000, null], plain("direct_flight")),
    trip("n", "НОРВЕЛ ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ", ["2098-12-13"], [3_790_000, 3_350_000, null], plain("land_flight")),
  ]);
  try {
    const said = textOf((await harness.turn("s1", "Лумиа, Норвелийн аялал байгаа юу. Үнийн санал болон аялалын хөтөлбөр явуулж өгнө үү.", { unavailable: true })).sends);
    assert.match(said, /ЛУМИА/u, said);
    assert.doesNotMatch(said, /САНА АРЛЫН/u, `«санал» named no trip: ${said}`);
  } finally {
    await harness.close();
  }
});

// Live 12-11: «20 хүн» under a list of trips: the same list was sent again with nothing about the group.
test("«20 хүн» under a list: the group is told a consultant prices it, and staff get a lead", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("l", "ЛУМИА — ЗЕНТРА АЯЛАЛ", ["2098-12-12"], [4_990_000, 4_490_000, null], plain("direct_flight")),
    trip("m", "ЛУМИА – ВЕЛМОРА НИСЛЭГ", ["2098-12-21"], [5_690_000, 4_990_000, null], plain("direct_flight")),
  ]);
  try {
    await harness.turn("r1", "Лумиа аялал байгаа юу", { unavailable: true });
    const said = textOf((await harness.turn("r1", "20 хүн", { unavailable: true })).sends);
    assert.match(said, /20 хүний группийн нийт үнийг/u, said);
  } finally {
    await harness.close();
  }
});

// Live 12-10: on a trip of one island the customer asked «Shuud nislegtei aylal bnu» (is there a direct-flight trip?) and
// got 24 direct-flight trips of other countries, not the island's own direct flights.
test("a direct-flight question naming no place keeps to the destination the customer asked about", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("h1", "ВЕЛМОРА – НОРВЕЛ ХОТООС НИСЛЭГТЭЙ 2", ["2098-12-11", "2099-01-09"], [3_190_000, 2_490_000, null], plain("land_flight")),
    trip("h2", "ВЕЛМОРА АРЛЫН АЯЛАЛ – УЛААНБААТАРААС ШУУД НИСЛЭГТЭЙ", ["2099-01-09"], [3_980_000, 3_580_000, null], plain("direct_flight")),
    trip("x1", "ЗЕНТРА ХОТЫН АЯЛАЛ", ["2098-12-12"], [3_590_000, 3_090_000, null], plain("direct_flight")),
    trip("x2", "ЛУМИА — ДАЛАЙН АЯЛАЛ", ["2098-12-13"], [4_990_000, 4_490_000, null], plain("direct_flight")),
  ]);
  try {
    await harness.turn("v1", "Velmora", { unavailable: true });
    await harness.turn("v1", "1. ВЕЛМОРА – НОРВЕЛ ХОТООС НИСЛЭГТЭЙ 2", { unavailable: true });
    const said = textOf((await harness.turn("v1", "Shuud nislegtei aylal bnu", { unavailable: true })).sends);
    assert.match(said, /УЛААНБААТАРААС ШУУД НИСЛЭГТЭЙ/u, said);
    assert.doesNotMatch(said, /ЗЕНТРА ХОТЫН|ЛУМИА/u, `not other destinations: ${said}`);
  } finally {
    await harness.close();
  }
});

// Live 12-10: «3tom hun 1 huhd 1 nyrai» (3 adults, 1 child, 1 infant, typed in Latin): «huhd» and «nyrai» were not read,
// and a trip's «total» was the three adults' alone.
test("a party typed «3tom hun 1 huhd 1 nyrai» counts the child and the infant", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([trip("p", "ВЕЛМОРА ХОТЫН АЯЛАЛ", ["2099-02-03"], [3_000_000, 2_000_000, 500_000], plain("direct_flight"))]);
  try {
    await harness.turn("c1", "velmora hotiin aylal", { unavailable: true });
    const said = textOf((await harness.turn("c1", "3tom hun 1 huhd 1 nyrai", { unavailable: true })).sends);
    assert.match(said, /11,500,000₮/u, `3 × 3,000,000 + 2,000,000 + 500,000: ${said}`);
  } finally {
    await harness.close();
  }
});

// Live 12-07 (Magnai): «29 30 ны аялахын хөтөлбөр авья» (the programme of the trips on the 29th/30th) — days with no month.
// They were not read as dates, and «хөтөлбөр» (programme) was taken for «төлбөр» (payment), so the bot was silent and staff
// answered by hand with a link the next morning. The trips leaving on those days are the answer.
test("bare days «27 28 ны … хөтөлбөр» list the trips leaving on those days of this month", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("x", "ВЕЛМОРА ХОТЫН АЯЛАЛ", ["2098-02-27"], [2_110_000, 1_810_000, null], plain("direct_flight")),
    trip("y", "ЛУМИА АРЛЫН АЯЛАЛ", ["2098-02-28"], [4_310_000, 3_910_000, null], plain("direct_flight")),
    trip("z", "ЗЕНТРА ХОТЫН АЯЛАЛ", ["2098-03-15"], [3_010_000, 2_610_000, null], plain("direct_flight")),
  ]);
  try {
    const said = textOf((await harness.turn("d1", "27 28 ны аялахын хөтөлбөр авья", { unavailable: true })).sends);
    assert.match(said, /ВЕЛМОРА/u, `the trip on the 27th: ${said}`);
    assert.match(said, /ЛУМИА/u, `the trip on the 28th: ${said}`);
    assert.doesNotMatch(said, /ЗЕНТРА/u, `not a trip on another day: ${said}`);
  } finally {
    await harness.close();
  }
});

// Same chats: «30нд явах аялал байна уу» was silent; and a date answer ended with «Ямар чиглэлд, хэдэн сард аялахаар
// төлөвлөж байна вэ?» — asking the month of a customer who had just given the day. The list is on screen: ask which one.
test("«28нд явах аялал байна уу» lists that day's trips and asks which one, not which month", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("x", "ВЕЛМОРА ХОТЫН АЯЛАЛ", ["2098-02-28"], [2_110_000, 1_810_000, null], plain("direct_flight")),
    trip("y", "ЛУМИА АРЛЫН АЯЛАЛ", ["2098-02-28"], [4_310_000, 3_910_000, null], plain("direct_flight")),
    trip("z", "ЗЕНТРА ХОТЫН АЯЛАЛ", ["2098-03-15"], [3_010_000, 2_610_000, null], plain("direct_flight")),
  ]);
  try {
    const said = textOf((await harness.turn("d2", "28нд явах аялал байна уу", { unavailable: true })).sends);
    assert.match(said, /ВЕЛМОРА/u, `the trips on the 28th: ${said}`);
    assert.match(said, /ЛУМИА/u, `the trips on the 28th: ${said}`);
    assert.doesNotMatch(said, /ЗЕНТРА/u, `not a trip on another day: ${said}`);
    assert.doesNotMatch(said, /хэдэн\s+сард/u, `the month is not asked again: ${said}`);
  } finally {
    await harness.close();
  }
});
