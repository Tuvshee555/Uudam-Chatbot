/**
 * The chats still waiting for an answer on 12-29, each in the shape it was typed. Every place, country, trip, price and
 * date is invented.
 */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { readableSpelling } from "../src/lib/customerSpelling";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const on = (destinations: string[], country: string, transport = "direct_flight") =>
  ({ transport_type: transport, destinations, website_details: { weather: { places: destinations.map((name) => ({ name, country })) } } });
const catalogue = () => [
  trip("n1", "НОРДИЯ — ГАЛДОР АЯЛАЛ", ["2098-02-14", "2098-03-07"], [2_190_000, 1_890_000, null], { duration_text: "8 өдөр 7 шөнө", extra: on(["Галдор"], "Нордия") }),
  trip("n2", "ФЕРВИК АРЛЫН АЯЛАЛ", ["2098-02-20", "2098-03-14"], [4_490_000, 4_190_000, null], { duration_text: "7 өдөр 6 шөнө", hotel: "Lumen Bay Hotel 5*", extra: on(["Фервик"], "Нордия") }),
  trip("n3", "ХАЛДЕН ХОТЫН АЯЛАЛ", ["2098-02-21", "2098-03-20"], [3_090_000, 2_790_000, null], { duration_text: "9 өдөр 8 шөнө", extra: on(["Халден"], "Нордия") }),
  trip("v1", "ДОРВИК – МЕЛДОР АЯЛАЛ", ["2098-02-12", "2098-02-26"], [990_000, 890_000, null], { duration_text: "5 өдөр 4 шөнө", hotel: "4 одтой", extra: on(["Дорвик", "Мелдор"], "Велдария", "land") }),
  trip("v2", "ДОРВИК – КОРВАНИ АЯЛАЛ", ["2098-02-12", "2098-03-05"], [1_490_000, 1_190_000, null], { duration_text: "8 өдөр 7 шөнө", hotel: "Корвани Палас 5 одтой", extra: on(["Дорвик", "Корвани"], "Велдария", "land") }),
  trip("v3", "ДОРВИК – ТАРВИНА АЯЛАЛ", ["2098-02-18", "2098-03-12"], [1_790_000, 1_590_000, null], { duration_text: "8 өдөр 7 шөнө", extra: on(["Дорвик", "Тарвина"], "Велдария", "land") }),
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

test("a trip's length, however it is typed", async (context) => {
  const { harness, said } = await start(context);
  try {
    for (const [index, text] of ["5 өдрийн аялал байна уу", "5 honogiin aylal bnu", "5 udriin ayalal bga yu"].entries()) {
      await context.test(`«${text}» lists the five-day trips`, async () => {
        const { reply } = await said(`length${index}`, text);
        assert.match(reply, /5 өдрийн аяллууд/u, reply);
        assert.match(reply, /ДОРВИК – МЕЛДОР/u, reply);
        assert.doesNotMatch(reply, /ФЕРВИК|ХАЛДЕН/u, reply);
      });
    }
    await context.test("a day of the month is not a length", () => {
      for (const text of ["2 сарын 5 өдрийн аялал", "12/5 өдрийн аялал"]) assert.equal(readableSpelling(text), text);
    });
  } finally { await harness.close(); }
});

test("a country means every trip that goes there", async (context) => {
  const { harness, said } = await start(context);
  try {
    // «Нордия» stands in one trip's name only; that trip alone used to be the answer.
    for (const [index, text] of ["Нордия аялал байна уу", "Nordiya aylal bnu", "Нордия аялал 3 сард", "nardiyagiin 3 sariin aylaliin medeelel awii"].entries()) {
      await context.test(`«${text}»`, async () => {
        const { reply } = await said(`country${index}`, text);
        for (const name of [/ГАЛДОР/u, /ФЕРВИК/u, /ХАЛДЕН/u]) assert.match(reply, name, reply);
        assert.doesNotMatch(reply, /ДОРВИК/u, reply);
      });
    }
    await context.test("«<Улс>ын аялал хэд хоног вэ»: each trip with its length", async () => {
      const { reply } = await said("lengths", "Нордия Галдор аялал", "Нордиягийн аялал хэд хоног вэ");
      assert.match(reply, /ГАЛДОР.* — 8 өдөр/u, reply);
      assert.match(reply, /ХАЛДЕН.* — 9 өдөр/u, reply);
    });
    await context.test("a country many trips go to is listed once a month narrows it", async () => {
      const more = [1, 2, 3, 4, 5, 6, 7].map((n) => trip(`w${n}`, `${["САЛВИК", "ОРМЕНТ", "БЕРГАЛ", "ТЮРВЕН", "ЛОСТАР", "ВИНДЕЛ", "ГРАНОР"][n - 1]} АЯЛАЛ`,
        n === 1 ? ["2098-04-10"] : ["2098-02-25"], [1_290_000, 990_000, null], { extra: on([["Салвик", "Ормент", "Бергал", "Тюрвен", "Лостар", "Виндел", "Гранор"][n - 1]], "Велдария", "land") }));
      harness.catalog([...catalogue(), ...more]);
      const { reply } = await said("month", "Велдария 4 сард аялал бну");
      assert.match(reply, /САЛВИК/u, reply);
      assert.doesNotMatch(reply, /ОРМЕНТ|НОРДИЯ|ГАЛДОР/u, reply);
      harness.catalog(catalogue());
    });
    await context.test("a city beside the country is still that trip", async () => {
      const { reply } = await said("city", "Нордия Галдор аялал");
      assert.match(reply, /ГАЛДОР/u, reply);
      assert.doesNotMatch(reply, /ФЕРВИК|ХАЛДЕН/u, reply);
    });
    await context.test("a question about visas is not answered with a list", async () => {
      const { reply } = await said("visa", "Нордия виз хэрэгтэй юу");
      assert.doesNotMatch(reply, /ФЕРВИК|ХАЛДЕН/u, reply);
    });
    await context.test("«<Улс>ын 3 хотын аялал» is asked which city", async () => {
      const { reply } = await said("cities", "Велдариягийн 3 хотын аялал");
      assert.match(reply, /Велдария .*Аль хот руу/u, reply);
    });
  } finally { await harness.close(); }
});

test("stars asked over a list come from the trips' own hotels", async (context) => {
  const { harness, said } = await start(context);
  try {
    await context.test("the trips with such a hotel are listed, and said so", async () => {
      const { reply } = await said("stars", "Дорвик 2 том хүн 1 хүүхэд 5 одтой аялал сонирхож бна");
      assert.match(reply, /5 одтой буудалтай/u, reply);
      assert.match(reply, /КОРВАНИ/u, reply);
      assert.doesNotMatch(reply, /МЕЛДОР|ТАРВИНА/u, reply);
    });
    await context.test("no trip states them: a consultant's question", async () => {
      const { reply, leads } = await said("nostars", "Дорвик 3 одтой буудалтай аялал бну");
      assert.equal(reply, "");
      assert.equal(leads.length, 1);
    });
  } finally { await harness.close(); }
});

test("our own ad sent back as a picture", async (context) => {
  const { harness, said } = await start(context);
  const { buildOwnAdTripsReply } = await import("../src/lib/webhookAttachments");
  const { enqueueAttachmentReply } = await import("../src/pages/api/webhook");
  const { appendMessage } = await import("../src/lib/conversation");
  const picture = (fields: Record<string, string>) => [{ category: "trip_screenshot", extracted_json: { trip: { operator: "Uudam Travel Agency", ...fields } } }];
  const send = async (senderId: string, fields: Record<string, string>) => {
    await appendMessage(senderId, "user", "[Хэрэглэгч зураг илгээсэн]");
    const reply = await buildOwnAdTripsReply(picture(fields));
    if (reply) await enqueueAttachmentReply({ platform: "facebook", senderId, pageId: "1234567890", token: "fixture-token" }, reply);
    return harness.history.filter((row) => row.sender_id === senderId && row.role === "assistant").at(-1)?.text ?? "";
  };
  try {
    await context.test("two trips on one poster: the two at the printed prices, and the next question is about them", async () => {
      const list = await send("poster", { title: "Дорвик – Мелдор, Дорвик – Корвани аялал", price_text: "Том хүн 990,000₮; том хүн 1,490,000₮" });
      assert.match(list, /ДОРВИК – МЕЛДОР/iu, list);
      assert.match(list, /ДОРВИК – КОРВАНИ/iu, list);
      assert.doesNotMatch(list, /ТАРВИНА/iu, list);
      const { reply } = await said("poster", "3 sard ene ayalal bga yu");
      assert.match(reply, /КОРВАНИ/u, reply);
      assert.match(reply, /3\/5|3 сарын 5/u, reply);
    });
    await context.test("a place several trips go to is listed as when it is typed", async () => {
      const list = await send("place", { title: "Дорвик аялал", price_text: "" });
      for (const name of [/МЕЛДОР/iu, /КОРВАНИ/iu, /ТАРВИНА/iu]) assert.match(list, name, list);
    });
    await context.test("another company's ad, or a title with no place of ours, stays with the staff", async () => {
      assert.equal(await buildOwnAdTripsReply(picture({ title: "Дорвик аялал", operator: "Invented Tours" })), null);
      assert.equal(await buildOwnAdTripsReply(picture({ title: "Шинэ жилийн аяллууд" })), null);
    });
  } finally { await harness.close(); }
});
