import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { day, textOf, trip } from "./helpers/understandingRoutingFixtures";
import { dayOfOfferedDate } from "../src/lib/selectionAnswer";

/**
 * Review of every real Messenger chat of 2026-11-25 .. 12-05 (80 conversations, 155 bot replies judged). Each journey
 * reproduces the shape of a conversation that still went wrong on the code of 12-05. Every town, trip, price and date
 * is invented.
 */
const days = Array.from({ length: 5 }, (_, i) => day(i + 1, `ӨДӨР ${i + 1}`, `Хөтөлбөр ${i + 1} (invented).`));
const kind = (transport: string) => ({ extra: { transport_type: transport, aliases: [], itinerary_days: days } });
const asked = (text: string) => [{ role: "user", text: "x" }, { role: "assistant", text }];

// Live 11-25 / 11-28 / 11-28: «12 23», «12 30bnu», «10nd» under «Гарах өдрүүд: • … Аль өдөр нь танд тохирох вэ?», and
// «28нд» under a numbered trip list, each got the same list again (one chat five times in a row).
test("a date typed under either wording of the bot's date list, or under a numbered trip list, is that departure", () => {
  const listFirst = asked("НОРВЕЛ АРЛЫН АЯЛАЛ\n\nГарах өдрүүд:\n• 12 сарын 16\n• 12 сарын 23\n• 12 сарын 30\n\nАль өдөр нь танд тохирох вэ?");
  assert.equal(dayOfOfferedDate(listFirst, "12 23"), "12 сарын 23");
  assert.equal(dayOfOfferedDate(listFirst, "12 30bnu"), "12 сарын 30");
  assert.equal(dayOfOfferedDate(listFirst, "12.16"), "12 сарын 16");
  assert.equal(dayOfOfferedDate(listFirst, "23нд"), "12 сарын 23");
  assert.equal(dayOfOfferedDate(listFirst, "12 25"), null, "a date the list does not have is left alone");
  assert.equal(dayOfOfferedDate(listFirst, "2"), null, "a small bare number is still a position");
  assert.equal(dayOfOfferedDate(listFirst, "2 tom hun"), null, "a party is not a date");

  const feb = asked("НОРВЕЛ АРЛЫН АЯЛАЛ\n\nГарах өдрүүд:\n• 2 сарын 3\n• 2 сарын 7\n• 2 сарын 10\n\nАль өдөр нь танд тохирох вэ?");
  assert.equal(dayOfOfferedDate(feb, "10nd"), "2 сарын 10");

  const questionFirst = asked("НОРВЕЛ\nАль гарах өдрөөр аялах вэ?\n• 12 сарын 16 — Том хүн 5,390,000₮\n• 12 сарын 23 — Том хүн 5,590,000₮");
  assert.equal(dayOfOfferedDate(questionFirst, "12 23"), "12 сарын 23");

  const tripList = asked("Аяллууд:\n\n1. ЛУМИА ШИНЭ ЖИЛИЙН АЯЛАЛ\n💰 Том хүн 3,590,000₮\n📅 12/25\n\n2. НОРВЕЛ ШИНЭ ЖИЛИЙН АЯЛАЛ\n💰 Том хүн 4,290,000₮\n📅 12/27, 12/28\n\nАль аяллыг нь сонирхож байна вэ?\n1 эсвэл 2 гэж бичээрэй 😊");
  assert.equal(dayOfOfferedDate(tripList, "28нд"), "НОРВЕЛ ШИНЭ ЖИЛИЙН АЯЛАЛ 12 сарын 28");
  assert.equal(dayOfOfferedDate(tripList, "2"), null, "a position under a trip list stays a position");
  assert.equal(dayOfOfferedDate(tripList, "12/26"), null);
});

test("customer picks «12 23» from the bot's own date list: that departure is answered, not the list again", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([trip("norvel", "НОРВЕЛ АРЛЫН АЯЛАЛ - ТОРВЕНООР ДАМЖИХ", ["2098-12-16", "2098-12-23", "2098-12-30"], [5_090_000, 4_590_000, null], kind("land_flight"))]);
  try {
    const first = await harness.turn("pick", "12 sard norvel arlin medeelel away", { unavailable: true });
    const listed = textOf(first.sends);
    assert.match(listed, /12 сарын 23/u, listed);
    const picked = await harness.turn("pick", "12 23", { unavailable: true });
    const said = textOf(picked.sends);
    assert.ok(picked.sends.length > 0, "the pick is answered");
    assert.doesNotMatch(said, /Аль гарах өдрөөр аялах вэ|Аль өдөр нь танд тохирох вэ/u, `the list is not asked again: ${said}`);
    assert.match(said, /12 сарын 23|12\/23/u, said);
  } finally {
    await harness.close();
  }
});

test("a new date for the same trip, a reply or two after the list, is read too; a bare number there is not", () => {
  const history = [
    { role: "user", text: "x" },
    { role: "assistant", text: "НОРВЕЛ\n\nГарах өдрүүд:\n• 12 сарын 16\n• 12 сарын 23\n• 12 сарын 30\n\nАль өдөр нь танд тохирох вэ?" },
    { role: "user", text: "12 23" },
    { role: "assistant", text: "12 сарын 23: захиалга нээлттэй." },
  ];
  assert.equal(dayOfOfferedDate(history, "12 30bnu"), "12 сарын 30");
  assert.equal(dayOfOfferedDate(history, "30нд"), "12 сарын 30");
  assert.equal(dayOfOfferedDate(history, "3"), null, "a bare number belongs to the last reply only");
});

test("a list of trips with several hotels says its lowest real fare as «-аас», never nothing", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  const row = (date: string, hotel: string, adult: number) => ({ label: date, dates: [date], adult_price: adult, child_price: adult - 200_000, hotel, package_id: "Хөтөлбөргүй" });
  const multi = trip("multi", "ВЕЛМОРА – МАРИН АЯЛАЛ-Лхагва", ["2099-01-20", "2099-01-27"], [3_090_000, 2_890_000, null], {
    extra: { ...kind("direct_flight").extra, price_groups: [row("2099-01-20", "Лумиа", 3_090_000), row("2099-01-20", "Норвел", 3_590_000), row("2099-01-27", "Лумиа", 3_190_000), row("2099-01-27", "Норвел", 3_690_000)] },
  });
  harness.catalog([multi, trip("single", "ВЕЛМОРА АРЛЫН АЯЛАЛ – УБ-ААС ШУУД НИСЛЭГТЭЙ", ["2099-01-09"], [3_980_000, 3_580_000, null], kind("direct_flight"))]);
  try {
    const result = await harness.turn("from", "1 sariin velmora aylaliin uniin medeelel", { unavailable: true });
    const said = textOf(result.sends);
    assert.match(said, /ВЕЛМОРА – МАРИН АЯЛАЛ-Лхагва[\s\S]*?3,090,000₮-аас/u, said);
    assert.doesNotMatch(said, /3,590,000/u, "only the lowest fare");
  } finally {
    await harness.close();
  }
});

const flyDays = (town: string) => [day(1, `УЛААНБААТАР – ${town}`, `Энэ өдөр нисэх онгоцны буудал руу явж Улаанбаатар хотоос ${town} хот руу ниснэ.`), ...days.slice(1)];

// Live 11-30: «Shanghai ruu 12.21 shuud nisleg» left out the trip leaving 12/22 — saved with no transport type, though its
// first day flies out of Ulaanbaatar — and offered dates two weeks off instead.
test("a trip saved with no transport type whose first day flies from Ulaanbaatar counts as a direct flight", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("dec", "УБ-Норвел хотын 12-р сарын аяллын хөтөлбөр", ["2098-12-22"], [2_890_000, 2_490_000, null], { extra: { aliases: ["Norvel"], itinerary_days: flyDays("Норвел") } }),
    trip("cheap", "УБ-Норвел хямдралтай аялал", ["2098-12-05"], [2_490_000, 2_290_000, null], { extra: { ...kind("direct_flight").extra, aliases: ["Norvel"] } }),
  ]);
  try {
    const said = textOf((await harness.turn("direct", "Norvel ruu 12.21 shuud nisleg bga yu", { unavailable: true })).sends);
    assert.match(said, /УБ-Норвел хотын 12-р сарын аяллын хөтөлбөр[^\n]*12 сарын 22/u, said);
  } finally {
    await harness.close();
  }
});

// Live 11-28: «За миний дүү … Шанхай … 2 сарын 5,6» — «миний» (my) read as «МИНИ» and the Mini Avatar trip's dates came back.
test("«миний» (my) is no place: a question about another town never gets a «МИНИ …» trip", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("norvel", "УБ-Норвел хотын аяллын хөтөлбөр", ["2098-02-18"], [2_890_000, 2_490_000, null], kind("direct_flight")),
    trip("mini", "ЖИНЛОН-МИНИ ТАРВИС-ХӨЛ ХОТЫН АЯЛАЛ", ["2098-02-04", "2098-02-07"], [990_000, 890_000, null], kind("land")),
  ]);
  try {
    const said = textOf((await harness.turn("mine", "Сайн уу. За миний дүү ажил нь тавлаг уу. Норвел аялал мэдээлэл авий. 2 сарын 5,6 наар байгаа юу", { unavailable: true })).sends);
    // The asked town's own nearest dates; the other trip may only appear among "other trips around then".
    const own = said.split("Тэр үеэр гарах өөр аяллууд:")[0];
    assert.doesNotMatch(own, /МИНИ/u, said);
    assert.match(own, /УБ-Норвел хотын аяллын хөтөлбөр: 2 сарын 18/u, said);
  } finally {
    await harness.close();
  }
});

// Live 12-05: «Bali aylal bgayu 12 sarin» — one of two same-named trips («…аялал-1 сарын 4», glued note) was taken as the
// customer's trip and the reply opened «… 12 сард гарахгүй», though the third trip of that island leaves 12/16 and 12/23.
// Live 11-30: «Bali ruu shuud nisleg hed ve» got «Шууд нислэгтэй аялал.» for a trip that flies through another city.
test("a month asked of an island with several trips lists the one leaving then; a connecting flight is never called direct", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("jan4", "Лумиа арлын аялал-1 сарын 4", ["2099-01-04"], [5_490_000, 4_990_000, null], { extra: { ...kind("direct_flight").extra, aliases: ["Lumia"] } }),
    trip("jan11", "Лумиа арлын аялал - 1 сарын 11", ["2099-01-11"], [5_490_000, 4_990_000, null], { extra: { ...kind("direct_flight").extra, aliases: ["Lumia"] } }),
    trip("via", "ЛУМИА АРЛЫН АЯЛАЛ - ТОРВЕНООР ДАМЖИХ", ["2098-12-16", "2098-12-23"], [5_390_000, 4_890_000, null], { extra: { ...kind("direct_flight").extra, aliases: ["Lumia"] } }),
  ]);
  try {
    const december = textOf((await harness.turn("isle", "Lumia aylal bgayu 12 sarin", { unavailable: true })).sends);
    assert.match(december, /ЛУМИА АРЛЫН АЯЛАЛ - ТОРВЕНООР ДАМЖИХ/u, december);
    assert.match(december, /12 сарын 16|12\/16/u, december);
    assert.doesNotMatch(december, /12 сард гарахгүй/u, december);
    const direct = textOf((await harness.turn("isle-direct", "Lumia ТОРВЕНООР ДАМЖИХ shuud nisleg hed ve", { unavailable: true })).sends);
    assert.doesNotMatch(direct, /Шууд нислэгтэй аялал\./u, direct);
  } finally {
    await harness.close();
  }
});

// Live 11-27 / 11-30 / 12-02: «dan tiiz», «Dan nisleg zardag uu», «Aylald bish dan tiiz zarah uu» — a ticket-only question got
// a trip's date list (twice) or "I didn't understand"; no one answered any of the three.
test("«dan nisleg» / «dan tiiz» is a ticket-only question for staff, not a trip's date list", async () => {
  const { classifyMessageNeed } = await import("../src/lib/messageNeed");
  for (const text of ["Dan nisleg zardag uu", "Aylald bish dan tiiz zarah uu", "sain baina uu, dan tiiz, 1/8-1/12niig dairuulaad bgaa yu?", "Дан нислэг зардаг уу"]) {
    assert.deepEqual(classifyMessageNeed(text)?.signals, ["ticket_only"], text);
  }
  for (const text of ["Дан нислэгтэй аялал байна уу", "шууд нислэгтэй аялал", "Хайнан дан аялал"]) assert.equal(classifyMessageNeed(text), null, text);
});

// Live 12-06: «Хайнан аялал хэдэн өдрийн вэ?» (how many days is the Hainan trip) is asked all the time. The bot listed the
// trips with price and dates but not one length, because «өдрийн» (genitive: the vowel drops) was not read as «өдөр».
test("«хэдэн өдрийн / шөнийн вэ?» about a place with several trips: each listed trip says its length", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  const lengths: Array<[string, string, string]> = [["a", "ВЕЛМОРА АРЛЫН АЯЛАЛ – УБ-ААС ШУУД НИСЛЭГТЭЙ", "8 өдөр"], ["b", "ВЕЛМОРА – МАРИН АЯЛАЛ-Лхагва", "9 өдөр 8 шөнө"], ["c", "Лумиа - Велмора аялал", "6 өдөр 5 шөнө"]];
  harness.catalog(lengths.map(([id, name, length], index) => trip(id, name, [`2099-01-${String(9 + index).padStart(2, "0")}`], [3_000_000 + index * 100_000, 2_800_000, null], { ...kind("direct_flight"), duration_text: length })));
  try {
    for (const [id, text] of [["d1", "Велмора аялал хэдэн өдрийн вэ?"], ["d2", "Велмора хэдэн шөнийн аялал вэ"], ["d3", "velmora aylal hed udriin ve"]]) {
      const said = textOf((await harness.turn(id, text, { unavailable: true })).sends);
      for (const [, , length] of lengths) assert.match(said, new RegExp(`⏳ ${length}`, "u"), `${text}: ${said}`);
    }
    const lunch = textOf((await harness.turn("d4", "Велмора аялалд өдрийн хоол багтсан уу", { unavailable: true })).sends);
    assert.doesNotMatch(lunch, /⏳/u, "a lunch question is not a length question");
  } finally {
    await harness.close();
  }
});

// Live 12-05 23:45: «Bangkok» got the trip list, then «1-7 hutulburtei ayalal» (the trip leaving 1/7 that is titled «…хотуудын
// хөтөлбөртэй аялал») got NOTHING: «хөтөлбөртэй» was read as the choice of a «Хөтөлбөртэй» package, the trip sells none,
// and the question went to staff unanswered.
test("«хөтөлбөртэй» in a trip's own title is not a package choice: the date question is answered, not silenced", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("w", "ВЕЛМОРА – ЛУМИА хотуудын хөтөлбөртэй аялал", ["2099-01-07", "2099-01-14"], [5_390_000, 5_390_000, null], kind("direct_flight")),
    trip("x", "НОРВЕЛ АРЛЫН АЯЛАЛ", ["2099-01-21"], [3_990_000, 3_590_000, null], kind("direct_flight")),
  ]);
  try {
    for (const [id, text] of [["p1", "velmora 1-7 hutulburtei ayalal"], ["p2", "Велмора 1/7 хөтөлбөртэй аялал"]]) {
      const said = textOf((await harness.turn(id, text, { unavailable: true })).sends);
      assert.ok(said.length > 0, `${text}: the customer gets an answer`);
      assert.match(said, /5,390,000₮/u, `${text}: ${said}`);
    }
    // A trip that DOES sell the two packages still asks which one.
    const packaged = trip("y", "ЛУМИА БАЙГАЛИЙН АЯЛАЛ", ["2099-01-07"], [2_500_000, 2_200_000, null], {
      ...kind("direct_flight"),
      extra: { ...kind("direct_flight").extra, price_groups: [
        { label: "", dates: ["2099-01-07"], hotel: "Норвел Резорт", package_id: "Хөтөлбөртэй", adult_price: 2_500_000, child_price: 2_200_000 },
        { label: "", dates: ["2099-01-07"], hotel: "Норвел Резорт", package_id: "Хөтөлбөргүй", adult_price: 2_100_000, child_price: 1_900_000 },
      ] },
    });
    harness.catalog([packaged]);
    const withPackage = textOf((await harness.turn("p3", "Лумиа байгалийн аялал 1/7 хөтөлбөртэй үнэ", { unavailable: true })).sends);
    assert.match(withPackage, /2,500,000₮/u, withPackage);
    assert.doesNotMatch(withPackage, /2,100,000/u, "only the package asked for");
  } finally {
    await harness.close();
  }
});
