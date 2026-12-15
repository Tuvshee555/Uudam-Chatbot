/**
 * The chats of 2026-12-12 .. 12-15, as journeys through the signed webhook. Every place, trip, price and date is invented.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { detectHoliday } from "../src/lib/holidayCalendar";
import { sanitizeAssistantReply } from "../src/lib/reply";
import { isPassengerCountOnly } from "../src/lib/travelFastPathsPricing";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const LOAN = "Болно. Фикспэй зэрэг зээлийн аппаар төлж болно.";
const FAQ = [{ question: "Аяллын үнийг төлбөртэй эсвэл зээлийн аргаар төлж болох уу?", answer: LOAN }];

const catalogue = () => [
  trip("l1", "ЛУМИА ХОТЫН АЯЛАЛ", ["2098-03-06", "2098-03-20"], [1_900_000, 1_700_000, null], { hotel: "5 одтой зочид буудал",
    extra: { price_groups: [{ dates: ["2098-03-06"], adult_price: 2_100_000, child_price: 1_900_000 }, { dates: ["2098-03-20"], adult_price: 1_900_000, child_price: 1_700_000 }] } }),
  trip("l2", "ЛУМИА ХОТЫН ЧӨЛӨӨТ АЯЛАЛ", ["2098-02-20"], [1_500_000, 1_300_000, null], { hotel: "5* буудал" }),
  trip("l3", "ЛУМИА ДАЛАЙН АЯЛАЛ", ["2098-02-24"], [2_300_000, 2_100_000, null]),
  trip("l4", "ЛУМИА АРЛЫН АЯЛАЛ", ["2098-03-07"], [2_600_000, 2_400_000, null]),
  trip("k", "КОРВИН ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2099-01-05"], [2_900_000, 2_700_000, null]),
];
const named = (said: string, name: RegExp) => assert.match(said, name, said);
const L1 = /ЛУМИА ХОТЫН АЯЛАЛ|Лумиа хотын аялал/u;
const L2 = /ЛУМИА ХОТЫН ЧӨЛӨӨТ|Лумиа хотын чөлөөт/u;
const L4 = /ЛУМИА АРЛЫН|Лумиа арлын/u;

test("the chats of 12-12 .. 12-15", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  harness.settings({ faq: FAQ });
  const say = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  try {
    await context.test("«the hotel of this trip?» answers, though another trip's hotel is only written as «5* буудал»", async () => {
      await say("hotel", "ЛУМИА ХОТЫН АЯЛАЛ");
      const reply = await say("hotel", "Энэ аяллын буудал?");
      named(textOf(reply.sends), /5 одтой зочид буудал/u);
    });
    await context.test("«3 and 1, how do they differ» compares rows 3 and 1 of the list on screen", async () => {
      const list = textOf((await say("compare", "lumia aylal")).sends);
      const rows = [...list.matchAll(/^(\d)\.\s+(.+?)(?:\s+·.*)?$/gmu)].map((row) => row[2]);
      assert.ok(rows.length >= 3, list);
      const said = textOf((await say("compare", "3 bolon 1 yugaaraa yalgaatai ve")).sends);
      assert.ok(said.includes(rows[0]) && said.includes(rows[2]), said);
      assert.ok(!said.includes(rows[1]), said);
      assert.doesNotMatch(said, /\d{4}-\d\d-\d\d|Хоол: Тийм/u, said);
    });
    await context.test("a row the list does not have is compared with nothing", async () => {
      await say("compare-missing", "lumia aylal");
      const said = textOf((await say("compare-missing", "9 bolon 2 yugaaraa yalgaatai ve")).sends);
      assert.doesNotMatch(said, /харьцуулалт/u, said);
    });
    for (const [index, ask] of ["Зээлийн апп болно биздээ", "Апп.р төлбөрөө төлдөг үү", "хуваан төлөх боломжтой юу"].entries()) {
      await context.test(`«${ask}» gets the saved loan answer, not a price or a seat line`, async () => {
        await say(`loan${index}`, "ЛУМИА ХОТЫН АЯЛАЛ");
        const reply = await say(`loan${index}`, ask);
        assert.equal(textOf(reply.sends), LOAN);
      });
    }
    await context.test("payment terms nothing answers: staff, never the trip's price again", async () => {
      await say("terms", "ЛУМИА ХОТЫН АЯЛАЛ");
      const reply = await say("terms", "төлбөрийн нөхцөл юу вэ");
      assert.deepEqual(reply.sends, []);
    });
    await context.test("«3 people from our organisation» is a party of three, not the group catalogue", async () => {
      await say("org", "lumia aylal");
      const said = textOf((await say("org", "Baiguullagaas 3 hun yavuulj bgan")).sends);
      assert.doesNotMatch(said, /Каталог/iu, said);
    });
    await context.test("a range typed with one mark lists every departure in it, also of trips the short list left out", async () => {
      await say("range", "lumia aylal");
      const said = textOf((await say("range", "3-5-3-8")).sends);
      named(said, L1);
      named(said, L4);
      assert.doesNotMatch(said, L2, said);
    });
    await context.test("two days with «бхгүй юу» are dates, not an unknown place", async () => {
      await say("days", "lumia aylal");
      const reply = await say("days", "3 сарын 6, 7-нд бхгүй юу");
      assert.ok(reply.sends.length > 0, "silent");
    });
    await context.test("a dotted range is two dates, not row 3, and each departure shows its own fare", async () => {
      const said = textOf((await say("dotted", "3.6-3.12 -ны аялал байгаа юу")).sends);
      named(said, L1);
      assert.match(said, /2,100,000₮/u, said);
      assert.doesNotMatch(said, /1,900,000₮/u, said);
    });
    await context.test("«after New Year» is January", async () => {
      const said = textOf((await say("newyear", "Он гараад аялал бна уу?")).sends);
      named(said, /КОРВИН|Корвин/u);
      assert.doesNotMatch(said, L2, said);
    });
    await context.test("a quoted price asked about flights is not the direct-flight list", async () => {
      const said = textOf((await say("quoted", "1900000 нь нислэгтэй үнэ үү")).sends);
      assert.doesNotMatch(said, /Шууд нислэгтэй аяллууд/u, said);
    });
  } finally {
    await harness.close();
  }
});

test("a model reply that corrects itself sends only the corrected answer", () => {
  assert.equal(sanitizeAssistantReply("Эхний хариу 1/2.\n\nЗассан хариу:\n\nЛумиа 3/6"), "Лумиа 3/6");
  assert.equal(sanitizeAssistantReply("Лумиа 3/6"), "Лумиа 3/6");
});

test("«2 хүн явах юм» is a head count, and «2 сарын цагаан» is Tsagaan Sar", () => {
  assert.ok(isPassengerCountOnly("2 хүн явах юм"));
  const february = detectHoliday("2 сарын цагаан хөтөлбөр байна уу");
  assert.ok(february && february !== "unspecified" && february.holiday.key === "tsagaan_sar");
});
