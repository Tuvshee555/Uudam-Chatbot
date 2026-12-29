/**
 * The chats of 2026-12-29 that got a wrong answer or none, each in the shape it was typed. Every place, sight, trip, price
 * and date is invented.
 */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { readableSpelling } from "../src/lib/customerSpelling";
import { asksForCompanion } from "../src/lib/wayOfTravel";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const day = (number: number, title: string, description: string) => ({ day: number, title, description });
const catalogue = () => [
  trip("s1", "ДОРВИК – МЕЛДОР АЯЛАЛ", ["2098-02-14", "2098-02-26"], [990_000, 890_000, null], { extra: { transport_type: "land", destinations: ["Дорвик", "Мелдор"],
    included_items: ["Автобус", "Буудал"], excluded_items: ["Өрөөнд ганцаараа байрлах нэмэлт төлбөр 210,000₮"],
    itinerary_days: [day(1, "ДОРВИК", "Дорвикт хүрнэ."), day(2, "МЕЛДОР", "Хүсвэл Zelmar Park-д өдрийг өнгөрүүлж болно. Тасалбар үнэд багтаагүй.")] } }),
  trip("s2", "ДОРВИК – КОРВАНИ АЯЛАЛ", ["2098-02-14", "2098-03-05"], [1_490_000, 1_190_000, null], { extra: { transport_type: "land", destinations: ["Дорвик", "Корвани"],
    included_items: ["Автобус"], itinerary_days: [day(3, "КОРВАНИ", "Zelmar Park-д бүтэн өдрийг өнгөрүүлнэ.")] } }),
  trip("s3", "ДОРВИК – ТАЛИСА АЯЛАЛ", ["2098-02-20"], [1_290_000, 1_090_000, null], { extra: { transport_type: "land", destinations: ["Дорвик", "Талиса"],
    itinerary_days: [day(2, "ТАЛИСА", "Хотын төвөөр зугаална.")] } }),
  trip("s4", "ФЕРВИК АРЛЫН АЯЛАЛ", ["2098-02-14", "2098-03-14"], [4_490_000, 4_190_000, null], { extra: { transport_type: "direct_flight", destinations: ["Фервик"] } }),
  trip("s5", "ДОРВИК ЗЕЛМАР ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2098-02-18"], [3_290_000, 2_990_000, null], { status: "sold_out", extra: { transport_type: "direct_flight", destinations: ["Дорвик", "Зелмар"] } }),
];

const start = async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  return async (sender: string, ...texts: string[]) => {
    let last: Awaited<ReturnType<typeof harness.turn>> | null = null;
    for (const text of texts) last = await harness.turn(sender, text, {}, undefined, { platform: "facebook" });
    return { reply: textOf(last!.sends), leads: last!.leads };
  };
};

test("a sight asked about under a list: the open trips that go there, not the full trip named after it", async (context) => {
  const said = await start(context);
  for (const [index, asked] of ["Дорвик зелмар үзүүлэх үү", "Зелмар орох уу", "zelmar uzeh uu", "Зелмарт орох уу"].entries()) {
    const { reply } = await said(`sight-${index}`, "Дорвик аялал", asked);
    assert.match(reply, /МЕЛДОР[\s\S]*2-р өдөр: Хүсвэл Zelmar Park-д өдрийг өнгөрүүлж болно\. Тасалбар үнэд багтаагүй\./u, asked);
    assert.match(reply, /КОРВАНИ[\s\S]*3-р өдөр: Zelmar Park-д бүтэн өдрийг өнгөрүүлнэ\./u, asked);
    assert.doesNotMatch(reply, /ТАЛИСА|дууссан/u, asked);
  }
});

test("a number under that answer picks its row; the ticket is told only when the trip's data tells it", async (context) => {
  const said = await start(context);
  const { reply } = await said("sight-pick", "Зелмар үзэх үү", "1", "Зелмарын тасалбар орсон уу");
  assert.match(reply, /Тасалбар үнэд багтаагүй/u);
  const unknown = await said("sight-unknown", "ДОРВИК – КОРВАНИ АЯЛАЛ", "Зелмарын тасалбар орсон уу");
  assert.equal(unknown.reply, "");
  assert.ok(unknown.leads.length > 0);
  const inHand = await said("sight-hand", "ДОРВИК – КОРВАНИ АЯЛАЛ", "Зелмар орох уу");
  assert.match(inHand.reply, /Тийм, хөтөлбөрт нь байгаа\.\n3-р өдөр: Zelmar Park-д/u);
});

test("the full trip itself, asked by its name, is still said to be full", async (context) => {
  const said = await start(context);
  assert.match((await said("full", "Дорвик зелмар аялал")).reply, /дууссан/u);
});

test("«ганцаараа»: one grown-up, a single room, or who else goes; never the whole list of what the fare holds", async (context) => {
  const said = await start(context);
  const other = await said("alone-1", "ДОРВИК – МЕЛДОР АЯЛАЛ", "Би нь ганцаараа явах нь ээ\n2 сарын 14 ны аялалд явах өөр ганцаараа эмэгтэй хүн бгаа болов уу");
  assert.equal(other.reply, "");
  assert.ok(other.leads.length > 0);
  const total = await said("alone-2", "ДОРВИК – МЕЛДОР АЯЛАЛ", "Би ганцаараа явна");
  assert.match(total.reply, /990,000₮/u);
  assert.doesNotMatch(total.reply, /багтсан/u);
  const room = await said("alone-3", "ДОРВИК – МЕЛДОР АЯЛАЛ", "ганцаараа явж болох уу");
  assert.match(room.reply, /Өрөөнд ганцаараа байрлах нэмэлт төлбөр 210,000₮/u);
  assert.doesNotMatch(room.reply, /Автобус/u);
});

test("who shares the room is a consultant's question", () => {
  for (const text of ["өрөөний хань олдох уу", "uruunii hani oldoh uu", "өөр ганцаараа явах хүн байгаа юу", "ганцаараа явах эмэгтэй хүн бгаа юу"]) assert.equal(asksForCompanion(text), true, text);
  for (const text of ["Би ганцаараа явна", "ганцаараа явж болох уу", "өөр аялал байна уу", "өрөөнд хэдүүлээ орох вэ", "1 хүн явна"]) assert.equal(asksForCompanion(text), false, text);
});

test("«Ямар2 аялал бна вэ» and «Ойрхон нислэг явах газар бну» are lists", async (context) => {
  const said = await start(context);
  assert.equal(readableSpelling("Ямар2 аялал бна вэ"), "Ямар Ямар аялал бна вэ");
  assert.equal(readableSpelling("2 хүн"), "2 хүн");
  for (const [index, text] of ["Ямар2 аялал бна вэ", "yamar2 aylal bna we"].entries()) {
    assert.match((await said(`twice-${index}`, text)).reply, /МЕЛДОР[\s\S]*КОРВАНИ/u, text);
  }
  for (const [index, text] of ["Ойрхон нислэг явах газар бну", "нислэгээр явах газар бну", "Ойрхон нислэгтэй газар бну"].entries()) {
    const { reply } = await said(`fly-${index}`, "ДОРВИК – МЕЛДОР АЯЛАЛ", text);
    assert.match(reply, /ФЕРВИК/u, text);
    assert.doesNotMatch(reply, /МЕЛДОР|КОРВАНИ/u, text);
  }
});

test("a joke word is not taken for the customer's name", async () => {
  const { sanitizeAssistantReply } = await import("../src/lib/reply");
  assert.equal(sanitizeAssistantReply("Таны нэр Зөгий юу? Аль аялал сонирхож байна вэ?"), "Аль аялал сонирхож байна вэ?");
  assert.equal(sanitizeAssistantReply("Зөгий гэж ойлголоо. Аль аялал сонирхож байна вэ?"), "Аль аялал сонирхож байна вэ?");
});
