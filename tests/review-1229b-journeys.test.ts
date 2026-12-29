/**
 * The chats of 2026-12-26 .. 12-29 on both pages that got a wrong answer or none, each in the shape it was typed. Every
 * place, trip, airline route, price and date is invented.
 */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { readableSpelling } from "../src/lib/customerSpelling";
import { asksIfByFlight, asksLandOrFlight, asksToJoinThere, travelDetailUnknown } from "../src/lib/wayOfTravel";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const kind = (transport: string, destinations: string[]) => ({ transport_type: transport, destinations });
const catalogue = () => [
  trip("t1", "ДОРВИК – МЕЛДОР АЯЛАЛ", ["2098-02-14", "2098-02-26"], [990_000, 890_000, null], { duration_text: "7 өдөр 6 шөнө", extra: kind("land", ["Дорвик", "Мелдор"]) }),
  trip("t2", "ДОРВИК – КОРВАНИ АЯЛАЛ", ["2098-02-14", "2098-03-05"], [1_490_000, 1_190_000, null], { duration_text: "8 өдөр 7 шөнө", extra: kind("land", ["Дорвик", "Корвани"]) }),
  trip("t3", "ФЕРВИК АРЛЫН АЯЛАЛ", ["2098-02-14", "2098-03-14"], [4_490_000, 4_190_000, null], { duration_text: "8 өдөр 7 шөнө", extra: kind("direct_flight", ["Фервик"]) }),
  trip("t4", "ХАЛДЕН ХОТЫН АЯЛАЛ", ["2098-02-14", "2098-03-20"], [3_090_000, 2_790_000, null], { duration_text: "9 өдөр 8 шөнө", extra: kind("direct_flight", ["Халден"]) }),
  trip("t5", "ТАРВИНА АЯЛАЛ МИАТ ШУУД НИСЛЭГ", ["2098-03-18"], [5_090_000, 4_790_000, null], { duration_text: "8 өдөр 7 шөнө", extra: kind("direct_flight", ["Тарвина"]) }),
];

const start = async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  const said = async (sender: string, ...texts: string[]) => {
    let last: Awaited<ReturnType<typeof harness.turn>> | null = null;
    for (const text of texts) last = await harness.turn(sender, text, {}, undefined, { platform: "facebook" });
    return { reply: textOf(last!.sends), leads: last!.leads };
  };
  return { harness, said };
};

test("words typed on a phone are read", () => {
  for (const [typed, read] of [
    ["une hedwe", "une hed ve"], ["31 ii aylald", "31 nii aylald"], ["29 nih heden honog", "29 nii heden honog"], ["1.14niii aylal", "1.14nii aylal"],
    ["2.14 noor", "2.14-нд"], ["2.14-ноор", "2.14-нд"], ["2.14-ны орчим", "2.14-нд"], ["mrgshiin garah aylal", "margaash garah aylal"],
    ["маргаашийн аялал", "маргааш аялал"], ["medeelel garsanu", "medeelel garsan uu"], ["нислэгтэй нь бнауу", "нислэгтэй нь байна уу"],
    ["Чжандор", "жандор"],
  ]) assert.equal(readableSpelling(typed).toLowerCase(), read.toLowerCase(), typed);
  const now = new Date("2098-01-10T00:00:00Z");
  // The years read only up to 2039; the clock here is a year such children live in.
  const then = new Date("2026-12-26T00:00:00Z");
  assert.equal(readableSpelling("2012 bolon 2015 bolon 2019", then), "төрсөн 14, 11, 7 настай");
  assert.equal(readableSpelling("3 huuhed 2012, 2015, 2019 onii", then), "3 huuhed төрсөн 14, 11, 7 настай");
  assert.equal(readableSpelling("2014 онд төрсөн", then), "төрсөн 12 настай");
  assert.equal(readableSpelling("2 том хүн 2014 онд төрсөн 12 настай хүүхэд", then), "2 том хүн хүүхэд төрсөн 12 настай");
  for (const text of ["2027 оны 2 сарын аялал", "2026", "2027", "2027.02.14", "2026 оны хүүхдийн аялал үнэ"]) assert.equal(readableSpelling(text, then), text);
  assert.equal(readableSpelling("2012 bolon 2015", now), "2012 bolon 2015");
});

test("how the trip travels: told apart from a wish for a kind of trip", () => {
  for (const text of ["Аав хүү явах бна газрааруу нислэгүү", "Газраар уу онгоцоор уу", "nislegeer uu gazraar uu", "Нислэг үү автобус уу"]) assert.equal(asksLandOrFlight(text), true, text);
  for (const text of ["Газар нислэг хосолсон аялал байна уу", "газраар яваад нислэгээр буцах аялал", "газрын аялал байна уу"]) assert.equal(asksLandOrFlight(text), false, text);
  for (const text of ["Нислэгтэй", "нислэгтэй нь байна уу", "nislegtei yu"]) assert.equal(asksIfByFlight(text), true, text);
  for (const text of ["Шууд нислэгтэй юу", "нислэгтэй аялал 3 сард", "Фервик нислэгтэй юу"]) assert.equal(asksIfByFlight(text), false, text);
  assert.equal(asksToJoinThere("Мелдорт нэгдээд танай группт ороод явах боломжтой юу"), true);
  for (const text of ["нэгдүгээр сарын аялал", "нэгдэх өдөр гарах аялал", "нэгдсэн аялал"]) assert.equal(asksToJoinThere(text), false, text);
  const land = { route_name: "Мелдор", extra: { included_items: ["Галт тэрэгний купе"] } };
  assert.equal(travelDetailUnknown("вагон нь купе юу", land), false);
  assert.equal(travelDetailUnknown("вагон нь нийтийн үү", land), true);
  assert.equal(travelDetailUnknown("галт тэргээр явах уу", land), false);
});

test("the trip in hand answers for itself", async (context) => {
  const { harness, said } = await start(context);
  try {
    for (const [index, text] of ["Аав хүү явах бна газрааруу нислэгүү", "Нислэгтэй нь бнауу"].entries()) {
      await context.test(`«${text}» of a trip by land`, async () => {
        const { reply } = await said(`land${index}`, "Мелдор аялал", text);
        assert.match(reply, /Газрын аялал/u, reply);
        assert.doesNotMatch(reply, /хосолсон|990,000/u, reply);
      });
    }
    await context.test("an airline the trip does not name goes to staff, never to another trip that carries the name", async () => {
      const { reply, leads } = await said("airline", "Фервик аялал", "Nisleg ni miat uuu?");
      assert.equal(reply, "");
      assert.equal(leads.length, 1);
    });
    await context.test("the train class nobody wrote down goes to staff, not the fares again", async () => {
      const { reply, leads } = await said("train", "Мелдор аялал", "Вагон нь нийтийн үү");
      assert.equal(reply, "");
      assert.equal(leads.length, 1);
    });
    await context.test("joining the group on the way goes to staff", async () => {
      const { reply, leads } = await said("join", "Мелдорт нэгдээд танай группт ороод явах боломж байдаг уу");
      assert.equal(reply, "");
      assert.equal(leads.length, 1);
    });
  } finally { await harness.close(); }
});

test("a day keeps its trips", async (context) => {
  const { harness, said } = await start(context);
  try {
    await context.test("«2/14-ны аялал хэд хоног вэ» gives each trip's length", async () => {
      const { reply } = await said("length", "2/14-ны аялал хэд хоног вэ?");
      for (const line of [/МЕЛДОР.*7 өдөр 6 шөнө/u, /ФЕРВИК.*8 өдөр 7 шөнө/u, /ХАЛДЕН.*9 өдөр 8 шөнө/u]) assert.match(reply, line, reply);
    });
    await context.test("«shuud nisleg munuu» narrows that day's trips", async () => {
      const { reply } = await said("direct", "2.14 noor", "shuud nisleg munuu");
      for (const name of [/ФЕРВИК/u, /ХАЛДЕН/u]) assert.match(reply, name, reply);
      assert.doesNotMatch(reply, /ТАРВИНА|МЕЛДОР/u, reply);
    });
    await context.test("«une hedwe» under the day's list prices it", async () => {
      const { reply } = await said("price", "2/14 aylal baigayu", "une hedwe");
      assert.match(reply, /990,000/u, reply);
      assert.match(reply, /4,490,000/u, reply);
    });
  } finally { await harness.close(); }
});

test("a link is not a booking", async (context) => {
  const { harness } = await start(context);
  try {
    const { isBookingIntent } = await import("../src/lib/webhookMedia");
    assert.equal(isBookingIntent("https://www.facebook.com/share/p/abc123/"), false);
    assert.equal(isBookingIntent("https://www.facebook.com/share/p/abc123/ захиалъя"), true);
  } finally { await harness.close(); }
});

test("a pick after one long message of questions gets the trip, and the questions go to staff", async (context) => {
  const { harness } = await start(context);
  harness.catalog([...catalogue(), trip("t6", "ФЕРВИК ЧӨЛӨӨТ АЯЛАЛ", ["2098-02-14"], [3_990_000, 3_690_000, null], { duration_text: "8 өдөр 7 шөнө", extra: kind("direct_flight", ["Фервик"]) })]);
  try {
    const long = "Сайн байна уу? 2098 оны 2-р сарын 14-ний Фервикийн 8 өдөр, 7 шөнийн аялалд 2 хүн явна. 4 одтой буудалд нэг өрөөнд.\n1. 2 хүний сул суудал байгаа юу?\n2. Нэг хүний үнэ хэд вэ?\n3. Шууд нислэг мөн үү?\n4. Үнэд нислэг, буудал, хоол, даатгал багтсан уу?\n5. Урьдчилгаа хэдэн төгрөг төлөх вэ?";
    const list = textOf((await harness.turn("long", long, {}, undefined, { platform: "facebook" })).sends);
    const row = /^(\d+\. .*ЧӨЛӨӨТ.*)$/mu.exec(list)?.[1];
    assert.ok(row, list);
    const picked = await harness.turn("long", row, {}, undefined, { platform: "facebook" });
    const reply = textOf(picked.sends);
    assert.match(reply, /3,990,000/u, reply);
    assert.match(reply, /зөвлөхөд дамжууллаа/u, reply);
    assert.equal(picked.leads.length, 1);
  } finally { await harness.close(); }
});

test("«Шууд нислэгтэй нь» under a country's list never picks the by-land trip with «нислэг» in its name", async (context) => {
  const { harness } = await start(context);
  const there = (id: string, name: string, transport: string, dates: string[]) => trip(id, name, dates, [2_000_000, 1_900_000, null], { extra: kind(transport, ["Фервик", "Халден"]) });
  harness.catalog([
    there("c1", "Фервик газар нислэг хосолсон аялал -Дорвик-Халден -2", "land_flight", ["2098-02-10", "2098-02-12"]),
    there("c2", "ФЕРВИК — ТАРВИНА АЯЛАЛ", "direct_flight", ["2098-03-14"]),
    there("c3", "ФЕРВИК - ДОРВИК – ХАЛДЕН- ГАЗАР НИСЛЭГ ХОСОЛСОН", "land_flight", ["2098-03-20"]),
    there("c4", "ФЕРВИК – Халден нислэг", "direct_flight", ["2098-02-14"]),
    there("c5", "ФЕРВИКИЙН АЯЛАЛ — ХАЛДЕН", "direct_flight", ["2098-02-24"]),
  ]);
  try {
    await harness.turn("kind", "Фервик", {}, undefined, { platform: "facebook" });
    const reply = textOf((await harness.turn("kind", "Шууд нислэгтэй нь", {}, undefined, { platform: "facebook" })).sends);
    for (const name of [/ФЕРВИК – Халден нислэг/u, /ФЕРВИКИЙН АЯЛАЛ/u, /ТАРВИНА/u]) assert.match(reply, name, reply);
    assert.doesNotMatch(reply, /хосолсон/iu, reply);
  } finally { await harness.close(); }
});

test("«1 том хүн» after the children's ages keeps every child, one paying the adult fare too", async () => {
  const { buildTripRequest, mergeTripSelection } = await import("../src/lib/tripRequest");
  const trips = catalogue(), now = new Date("2098-02-01T04:00:00Z");
  const children = mergeTripSelection("t1", buildTripRequest("төрсөн 14, 11, 7 настай", trips, undefined, now), null);
  const party = mergeTripSelection("t1", buildTripRequest("1 том хүн", trips, undefined, now), children);
  assert.equal(party?.passengers.reduce((sum, row) => sum + row.count, 0), 4, JSON.stringify(party));
  // A new count of grown-ups still replaces the old one.
  const two = mergeTripSelection("t1", buildTripRequest("2 том хүн", trips, undefined, now), mergeTripSelection("t1", buildTripRequest("1 том хүн", trips, undefined, now), null));
  assert.equal(two?.passengers.reduce((sum, row) => sum + row.count, 0), 2, JSON.stringify(two));
});

test("a trip priced by birth year: a 12-year-old gets both totals, a typed year gets the one", async (context) => {
  const { harness, said } = await start(context);
  const priced = (id: string, name: string, dates: string[]) => trip(id, name, dates, [1_600_000, 0, null], { child_price: null, extra: { ...kind("land", ["Мелдор"]), age_rules: {},
    price_groups: [{ passenger_prices: [
      { label: "Том хүн", age_range: "", price: 1_600_000 }, { label: "Хүүхэд", age_range: "2086-2087 он", price: 1_400_000 }, { label: "Хүүхэд", age_range: "2088-2095 он", price: 1_300_000 },
    ] }] } });
  harness.catalog([priced("b1", "МЕЛДОР ХОТЫН АЯЛАЛ", ["2098-02-14", "2098-02-26"]), priced("b2", "КОРВАНИ АЯЛАЛ", ["2098-02-20"])]);
  try {
    for (const [index, turns] of [["Мелдор аялал", "2 том хүн 12 настай хүүхэд"], ["Мелдор аялал", "2 том хүн 1 хүүхэд", "12 настай"], ["Корвани аялал", "2 том хүн 12 настай хүүхэд"]].entries()) {
      await context.test(`«${turns.join("» → «")}»`, async () => {
        const { reply } = await said(`both${index}`, ...turns);
        assert.match(reply, /12 настай хүүхэд 2086 онд төрсөн бол нийт 4,600,000₮, 2085 онд төрсөн бол нийт 4,800,000₮/u, reply);
        assert.match(reply, /1,400,000/u, reply);
      });
    }
    await context.test("«2086» after that is the child's birth year: one total", async () => {
      const { reply } = await said("year", "Мелдор аялал", "2 том хүн 12 настай хүүхэд", "2086");
      assert.match(reply, /Нийт: 4,600,000₮/u, reply);
      assert.doesNotMatch(reply, /төрсөн бол|хуваарь байхгүй/u, reply);
    });
    await context.test("«2085» is before every child line: the adult fare", async () => {
      const { reply } = await said("earlier", "Мелдор аялал", "2 том хүн 12 настай хүүхэд", "2085 онд төрсөн");
      assert.match(reply, /Нийт: 4,800,000₮/u, reply);
      assert.doesNotMatch(reply, /хуваарь байхгүй/u, reply);
    });
    await context.test("birth years typed at once", async () => {
      const { reply } = await said("typed", "Мелдор аялал", "2 том хүн 2 хүүхэд 2086, 2090 оны");
      assert.match(reply, /Нийт: 5,900,000₮/u, reply);
      assert.doesNotMatch(reply, /хуваарь байхгүй/u, reply);
    });
    await context.test("two children on two lines: their birth years are asked, and answer it", async () => {
      const asked = await said("two", "Мелдор аялал", "2 том хүн 2 хүүхэд 12, 10 настай");
      assert.match(asked.reply, /12, 10 настай хүүхдүүд хэдэн онд төрсөн бэ\?/u, asked.reply);
      const { reply } = await said("two", "2086 2088");
      assert.match(reply, /Нийт: 5,900,000₮/u, reply);
      assert.doesNotMatch(reply, /хуваарь байхгүй/u, reply);
    });
    await context.test("an age inside one line is a total as before", async () => {
      const { reply } = await said("plain", "Мелдор аялал", "2 том хүн 7 настай хүүхэд");
      assert.match(reply, /Нийт: 4,500,000₮/u, reply);
    });
  } finally { await harness.close(); }
});
