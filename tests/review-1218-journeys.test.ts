/**
 * Mistakes found in the chats of 2026-12-16..18 on both brands, each in the shape it was typed. Every place, trip,
 * price and date is invented.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const air = { transport_type: "direct_flight", destinations: ["Тарвин"] };
/** A weekly trip whose date list stops short of its price rows: February is listed, March is only priced. */
const weekly = () => trip("t1", "ТАРВИН АРЛЫН АЯЛАЛ-МЯГМАР", ["2098-02-04", "2098-02-11"], [2_890_000, 2_590_000, null], {
  duration_text: "8 өдөр 7 шөнө",
  extra: {
    ...air,
    price_groups: ["2098-02-04", "2098-02-11", "2098-03-11", "2098-03-18", "2098-03-25"].map((date) => (
      { dates: [date], adult_price: 2_890_000, child_price: 2_590_000, infant_price: null })),
    website_departure_availability: [
      { date: "2098-02-04", status: "SOLD_OUT", seatsLeft: 0 },
      { date: "2098-02-11", status: "SOLD_OUT", seatsLeft: 0 },
      ...["2098-03-11", "2098-03-18", "2098-03-25"].map((date) => ({ date, status: "OPEN", seatsLeft: null })),
    ],
  },
});
const catalogue = () => [
  weekly(),
  trip("t2", "КОРВИН ХОТЫН ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2098-02-25", "2098-03-25"], [1_900_000, 1_400_000, null],
    { extra: { transport_type: "direct_flight", destinations: ["Корвин"], aliases: ["шууд нислэгтэй Корвин"] }, status: "sold_out" }),
  trip("t3", "ЛОРНАН АРЛЫН ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2098-02-25", "2098-03-05", "2098-03-25"], [2_900_000, 2_400_000, null],
    { extra: { transport_type: "direct_flight", destinations: ["Лорнан"] } }),
  trip("t5", "ШИНЭ ОНЫ ТАРВИН ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ", ["2098-02-25"], [3_600_000, 3_100_000, null],
    { extra: { transport_type: "land_flight", destinations: ["Тарвин"] } }),
];

test("the chats of 12-16..18: dates, head counts and questions that were answered with something else", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  const say = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  const said = async (sender: string, text: string) => textOf((await say(sender, text)).sends);
  const choose = async (sender: string) => { await say(sender, "Тарвин"); await say(sender, "ТАРВИН АРЛЫН АЯЛАЛ-МЯГМАР"); };
  const silentWithLead = async (sender: string, text: string) => {
    const turn = await say(sender, text);
    assert.equal(textOf(turn.sends), "", `${text} => ${textOf(turn.sends)}`);
    assert.ok(turn.leads.length >= 1, `a hand-off lead for ${text}`);
  };
  try {
    await context.test("a priced date the plain date list lacks is a departure", async () => {
      await choose("priced");
      const reply = await said("priced", "3sariin 18");
      assert.doesNotMatch(reply, /гарах аялал алга|гарах хуваарь байхгүй/u, reply);
      assert.match(reply, /3 сарын 18/u, reply);
    });
    await context.test("«1.3 irheer» style: the day of return gives the departure, not a departure that day", async () => {
      await choose("return");
      assert.equal(await said("return", "3.18 irheer"), "3 сарын 11-нд гарвал 3 сарын 18-нд ирнэ (8 өдөр 7 шөнө).");
    });
    await context.test("a return day nothing comes back on is not guessed", async () => {
      await choose("noreturn");
      await silentWithLead("noreturn", "3.3 irheer");
    });
    await context.test("«3huuhed 6-10 tom hun» is a party, not June 10", async () => {
      await say("party", "Тарвин");
      assert.doesNotMatch(await said("party", "3huuhed 6-10 tom hun"), /6 сарын 10/u);
    });
    await context.test("«3н том хүн» is three adults, with their total", async () => {
      await choose("three");
      await say("three", "3 сарын 18");
      assert.match(await said("three", "3н том хүн"), /x 3/u);
    });
    await context.test("«25niih shuud nisleg uu» lists the direct flights of the 25th", async () => {
      const reply = await said("day25", "25niih shuud nisleg uu");
      assert.match(reply, /3\/25|2\/25/u, reply);
      assert.doesNotMatch(reply, /3\/11|3\/5/u, reply);
    });
    await context.test("a bare «Shuud» lists direct flights, not the full trip whose alias holds the word", async () => {
      const reply = await said("bare", "Shuud");
      assert.doesNotMatch(reply, /суудал дууссан|суудал дүүрсэн/u, reply);
      assert.match(reply, /ЛОРНАН/u, reply);
    });
    await context.test("several days of two months in one message are listed, not met with silence", async () => {
      await say("days", "Тарвин");
      const reply = await said("days", "3 sar 24,25 udruud 4sar 1,2");
      assert.match(reply, /3\/25|3 сарын 25/u, reply);
    });
    await context.test("«hi medeelel uguuch» is answered in Mongolian", async () => {
      assert.doesNotMatch(await said("hello", "hi medeelel uguuch"), /Which trip/u);
    });
    await context.test("the programme typo «хатөлбөр» asks which trip", async () => {
      assert.equal(await said("typo", "хатөлбөр үнэ авья"), "Ямар аялал сонирхож байна вэ? Чиглэл эсвэл явах сараа бичээрэй 😊");
    });
    await context.test("how big the group is goes to staff", async () => {
      await choose("size");
      await silentWithLead("size", "Нийт хэдэн хүн явдаг вэ");
    });
    await context.test("«Зэрэгхотоос нисэх үү» goes to staff, not to a list or a price", async () => {
      // A land+flight trip: nothing saved says which town its flight leaves from.
      await say("origin", "Тарвин");
      await say("origin", "ШИНЭ ОНЫ ТАРВИН ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ");
      await silentWithLead("origin", "Зэрэгхотоос нисэх үү");
    });
    await context.test("«dangaarn ticket» is a ticket sale, not a trip list", async () => {
      await silentWithLead("ticket", "shuud nislegin ticket dangaarn zarhuu");
    });
    await context.test("«Hymdral bga yu» is answered as a discount question", async () => {
      await choose("cheap");
      await say("cheap", "3 сарын 18");
      await say("cheap", "2 том хүн");
      const reply = await said("cheap", "Hymdral bga yu");
      assert.match(reply, /хямдрал/iu, reply);
    });
  } finally {
    await harness.close();
  }
});
