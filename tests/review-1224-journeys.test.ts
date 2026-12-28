/**
 * Mistakes found in the review of the week 12-17 … 12-24, each in the shape it happened. Every ad, place, trip, price,
 * date and name is invented.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const MIN = 60_000;
const on = (destinations: string[], transport = "direct_flight") => ({ transport_type: transport, destinations });
const page = (slug: string) => ({ website_slug: slug, website_published: true });
const catalogue = () => [
  trip("n1", "НОРВЕЛ ХОТЫН АЯЛАЛ", ["2098-03-05", "2098-03-19"], [2_490_000, 2_190_000, null], { extra: { ...on(["Норвел"]), ...page("norvel") } }),
  trip("n2", "КОРВАНИ АРЛЫН АЯЛАЛ", ["2098-03-07", "2098-03-14"], [4_490_000, 4_190_000, null], { extra: { ...on(["Корвани"]), ...page("korvani") } }),
];

test("an ad's own question and Meta's own greeting", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  const { setAdContext } = await import("../src/lib/adContext");
  const turn = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  /** A tapped question of an ad, as Meta delivers it: its own code as the payload, the question as the text. */
  const adQuestion = (sender: string, text: string, payload: string, mid = `m_ad_${sender}`) => harness.rawDelivery({ object: "page", entry: [{ id: "1234567890", time: Date.now(), messaging: [{
    sender: { id: sender }, recipient: { id: "1234567890" }, timestamp: Date.now(), message: { mid, text, quick_reply: { payload } } }] }] });
  try {
    await context.test("a tapped ad question is answered as the question, not as Meta's code for it (12-17, 12-22, 12-23)", async () => {
      await setAdContext("asked-in-ad", { adId: "990101", tripIds: ["n1"] });
      const { sends } = await adQuestion("asked-in-ad", "Аяллын үнэ хэд вэ?", "custom_question_0");
      assert.match(textOf(sends), /2,490,000₮/u, textOf(sends));
      const stored = harness.history.filter((row) => row.sender_id === "asked-in-ad" && row.role === "user").map((row) => row.text);
      assert.deepEqual(stored, ["Аяллын үнэ хэд вэ?"], "consultants read the question too");
    });
    await context.test("our own buttons still arrive with their full label", async () => {
      const list = textOf((await turn("own-button", "Ямар аяллууд байна?")).sends);
      assert.match(list, /1\. /u, list);
      const { sends } = await adQuestion("own-button", "2. КОРВАНИ АРЛЫН А…", "2. КОРВАНИ АРЛЫН АЯЛАЛ");
      assert.match(textOf(sends), /КОРВАНИ АРЛЫН АЯЛАЛ/u, textOf(sends));
    });

    // Meta greets a new customer in English. While the thread was short that was known to be a greeting; once it held 25
    // messages it was read as a consultant's, and the customer was never answered again (7 people, 2 of them this week).
    context.mock.timers.tick(3 * 60 * MIN); // the bot has been recording its own messages for longer than this chat
    const greeting = "Hi Номин! Please let us know how we can help you.";
    const longThread = (sender: string) => harness.thread(sender, { messages: [
      { from: "page", text: greeting, agoMs: 90 * MIN, source: "web", id: `m_hello_${sender}` },
      ...Array.from({ length: 24 }, (_, i) => ({ from: "customer" as const, text: `мессеж ${i + 1}`, agoMs: (80 - i * 3) * MIN })),
    ] });
    await context.test("Meta's greeting at the top of a long chat is not a consultant", async () => {
      longThread("greeted-long");
      const { sends } = await turn("greeted-long", "Норвел хотын аялал үнэ");
      assert.match(textOf(sends), /2,490,000₮/u, textOf(sends));
      assert.equal(harness.pauseState("greeted-long"), null);
    });
    await context.test("a chat that only this greeting had taken from the bot is given back when the customer writes", async () => {
      harness.staffRow("taken-by-greeting", greeting, 90 * MIN);
      harness.pause("taken-by-greeting", "2999-12-31T00:00:00.000Z", "operator_reply");
      longThread("taken-by-greeting");
      const { sends } = await turn("taken-by-greeting", "Норвел хотын аялал үнэ");
      assert.match(textOf(sends), /2,490,000₮/u, textOf(sends));
      assert.equal(harness.pauseState("taken-by-greeting"), null);
    });
    await context.test("a chat a consultant wrote in stays with the consultant, greeting or not", async () => {
      harness.staffRow("really-taken", greeting, 90 * MIN);
      harness.staffRow("really-taken", "Сайн байна уу, би тусалъя", 60 * MIN);
      harness.pause("really-taken", "2999-12-31T00:00:00.000Z", "operator_reply");
      assert.equal((await turn("really-taken", "Норвел хотын аялал үнэ")).sends.length, 0);
      harness.pause("unknown-writer", "2999-12-31T00:00:00.000Z", "operator_reply");
      assert.equal((await turn("unknown-writer", "Норвел хотын аялал үнэ")).sends.length, 0, "no stored message says who took it: stays held");
      harness.staffRow("by-hand", greeting, 90 * MIN);
      harness.pause("by-hand", "2999-12-31T00:00:00.000Z", "manual");
      assert.equal((await turn("by-hand", "Норвел хотын аялал үнэ")).sends.length, 0, "«Би хариулна» in the admin is a person's choice");
    });
  } finally { await harness.close(); }
});

// «Шинжилгээний жагсаалт», a question button on two ads of check-up trips: 54 taps in three days. The list of tests stood
// only on a trip that had ended, so nothing answered it; and a trip that does hold the list was never answered with it.
const TESTS = `Мелдор хотод амарч, эрүүл мэндийн үзлэгт орно.

Эрэгтэйчүүдийн биеийн шинжилгээ, үзлэгт хийх зүйлс
Үндсэн үзлэг:
Нүдний үзлэг
Зүрхний бичлэг

Хэт авиан шинжилгээ:
Хэвлийн дээд хэсэг: элэг, бөөр
Хэвлийн доод хэсэг: түрүү булчирхай

Жич: Дараах зургийг бэлгэнд авна.
Компьютер томографи:
1. Толгой
2. Цээж
Дээрх 2 төрлийн зургаас аль нэгийг авна.

Эмэгтэйчүүдийн биеийн шинжилгээ, үзлэгт хийх зүйлс
Үндсэн үзлэг:
Нүдний үзлэг
Зүрхний бичлэг

Хэт авиан шинжилгээ:
Хэвлийн дээд хэсэг: элэг, бөөр
Хэвлийн доод хэсэг: сав, өндгөвч

Нэмэлт шинжилгээ – хүсвэл нэмж хийх зүйлс (төлбөртэй, юаниар)
Соронзон зураг:
Толгойн соронзон зураг: 710 юань`;
const checkup = (id: string, name: string, dates: string[], adult: number, notes = "") => trip(id, name, dates, [adult, adult - 200_000, null],
  { notes, extra: { ...on(["Мелдор"], "land"), ...page(id) } });
const CHECKUPS = [checkup("c1", "МЕЛДОРТ 2 ХОНОГТОЙ ШИНЖИЛГЭЭТЭЙ АЯЛАЛ", ["2098-02-27", "2098-03-06"], 1_390_000),
  checkup("c2", "МЕЛДОР-ДОРВИК ЭРҮҮЛ МЭНДИЙН ШИНЖИЛГЭЭТЭЙ АЯЛАЛ", ["2098-02-26"], 1_290_000)];

test("the list of medical tests", async (context) => {
  const harness = await conversationGateHarness(context);
  const { setAdContext } = await import("../src/lib/adContext");
  const turn = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  const holding = (ids: string[], notes = TESTS) => harness.catalog([...catalogue(), ...CHECKUPS.map((own) => ids.includes(own.id) ? { ...own, notes } : own)]);
  try {
    await context.test("no open trip holds it: the ad's trips, who sends the list, and a staff lead that says what is missing", async () => {
      holding([]);
      await setAdContext("tests-none", { adId: "990102", tripIds: ["c1", "c2"] });
      const { sends, leads, modelCalls } = await turn("tests-none", "Шинжилгээний жагсаалт");
      const reply = textOf(sends);
      assert.match(reply, /Шинжилгээний жагсаалтыг аяллын зөвлөх илгээнэ/u, reply);
      assert.match(reply, /1\. МЕЛДОРТ 2 ХОНОГТОЙ[\s\S]*2\. МЕЛДОР-ДОРВИК/u, reply);
      assert.doesNotMatch(reply, /НОРВЕЛ|КОРВАНИ/u, "only the check-up trips");
      assert.equal(leads.length, 1);
      assert.match(leads[0].context, /жагсаалт/u);
      assert.equal(modelCalls, 0, "a button costs nothing");
      const picked = textOf((await turn("tests-none", "1")).sends);
      assert.match(picked, /МЕЛДОРТ 2 ХОНОГТОЙ[\s\S]*\/trips\/c1/u, picked);
      assert.doesNotMatch(picked, /жагсаалтыг аяллын зөвлөх/u, "a pick is answered with the trip, not the same line again");
    });
    await context.test("the trip in hand holds it: every test, said once for men and women, with what differs marked", async () => {
      holding(["c1"]);
      await turn("tests-own", "Мелдорт 2 хоногтой шинжилгээтэй аялал");
      for (const ask of ["Шинжилгээний жагсаалт", "Yamar shinjilgee bagtsan be?"]) {
        const { sends, leads, modelCalls } = await turn("tests-own", ask);
        const reply = textOf(sends);
        assert.match(reply, /Үндсэн үзлэг: Нүдний үзлэг, Зүрхний бичлэг/u, reply);
        assert.equal(reply.match(/Нүдний үзлэг/gu)?.length, 1, reply);
        assert.match(reply, /Хэвлийн дээд хэсэг \(элэг, бөөр\)/u, reply);
        assert.match(reply, /Эрэгтэй: Хэвлийн доод хэсэг \(түрүү булчирхай\)/u, reply);
        assert.match(reply, /Эмэгтэй: Хэвлийн доод хэсэг \(сав, өндгөвч\)/u, reply);
        assert.match(reply, /аль нэгийг авна/u, reply);
        assert.doesNotMatch(reply, /710/u, "paid extras are not part of the package");
        assert.match(reply, /Нэмэлт/u, reply);
        assert.equal(leads.length, 0);
        assert.equal(modelCalls, 0);
      }
      const women = textOf((await turn("tests-own", "Эмэгтэй хүний шинжилгээний жагсаалт")).sends);
      assert.match(women, /сав, өндгөвч/u, women);
      assert.doesNotMatch(women, /түрүү/u, women);
      assert.match(textOf((await turn("tests-own", "Нэмэлт төлбөртэй шинжилгээний жагсаалт")).sends), /Толгойн соронзон зураг \(710 юань\)/u);
    });
    await context.test("one of the ad's trips holds it: that trip's tests under its name, and the other trip's come from the consultant", async () => {
      holding(["c1"]);
      await setAdContext("tests-one", { adId: "990102", tripIds: ["c1", "c2"] });
      const { sends, leads } = await turn("tests-one", "Шинжилгээний мэдээлэл");
      const reply = textOf(sends);
      assert.match(reply, /МЕЛДОРТ 2 ХОНОГТОЙ[\s\S]*Нүдний үзлэг/u, reply);
      assert.match(reply, /МЕЛДОР-ДОРВИК[^\n]*аяллын зөвлөх илгээнэ/u, reply);
      assert.equal(leads.length, 1);
      const women = textOf((await turn("tests-one", "Эмэгтэй хүний шинжилгээний жагсаалт")).sends);
      assert.match(women, /сав, өндгөвч/u, women);
      assert.doesNotMatch(women, /ДОРВИК/u, "the trip just answered is the one in hand");
    });
    await context.test("both hold the same list: said once, both trips named, and a number picks one", async () => {
      holding(["c1", "c2"]);
      const reply = textOf((await turn("tests-both", "Ямар шинжилгээнүүдтэй вэ")).sends);
      assert.equal(reply.match(/Нүдний үзлэг/gu)?.length, 1, reply);
      assert.match(reply, /1\. МЕЛДОРТ 2 ХОНОГТОЙ[\s\S]*2\. МЕЛДОР-ДОРВИК/u, reply);
      assert.match(textOf((await turn("tests-both", "2")).sends), /МЕЛДОР-ДОРВИК/u);
    });
    await context.test("a search for a check-up trip, and its price, are answered as before", async () => {
      holding(["c1"]);
      const list = textOf((await turn("tests-search", "Мелдор шинжилгээтэй аялал сонирхож байна")).sends);
      for (const fare of ["1,290,000₮", "1,390,000₮"]) assert.ok(list.includes(fare), list);
      assert.doesNotMatch(list, /Нүдний үзлэг/u, list);
      harness.catalog(catalogue());
      assert.doesNotMatch(textOf((await turn("tests-nowhere", "Шинжилгээний жагсаалт")).sends), /илгээнэ|НОРВЕЛ/u, "no check-up trip at all: nothing is promised");
    });
  } finally { await harness.close(); }
});
