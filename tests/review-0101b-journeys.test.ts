/** Conversation shapes of the Instagram chats of 2026-12-31 and 2027-01-01: the route, and a «free» trip. Invented trips only. */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { day, textOf, trip } from "./helpers/understandingRoutingFixtures";

const ROUTE = "Улаанбаатар – Дорвик – Мелдор – Улаанбаатар";
const days = (titles: string[]) => titles.map((title, index) => day(index + 1, title, "Хотын аялал."));
const site = (slug: string) => ({ website_slug: slug, website_published: true });
const inCountry = (country: string) => ({ website_details: { weather: { places: [{ country }] } } });
const catalogue = () => [
  trip("dorvik", "Дорвик-Мелдор аялал", ["2098-02-16", "2098-02-23"], [3_110_000, 2_220_000, null], { extra: { ...site("dorvik"), route: ROUTE,
    itinerary_days: days(["УЛААНБААТАР – ДОРВИК", "ДОРВИК ХОТЫН АЯЛАЛ", "ДОРВИК ЧӨЛӨӨТ ӨДӨР", "МЕЛДОР", "МЕЛДОР – УЛААНБААТАР"]) } }),
  trip("narvik", "Нарвик уулын аялал", ["2098-02-18"], [4_330_000, 3_440_000, null], { extra: { ...site("narvik"),
    itinerary_days: days(["УЛААНБААТАР – НАРВИК", "НАРВИК УУЛ", "НАРВИК – УЛААНБААТАР"]) } }),
  trip("lumia", "Лумиа хотын чөлөөт аялал", ["2098-02-20"], [5_550_000, 4_660_000, null], { extra: { ...site("lumia"), itinerary_days: days(["УЛААНБААТАР – ЛУМИА", "ЧӨЛӨӨТ ӨДРҮҮД"]) } }),
  trip("horvent", "Хорвент хотын аялал", ["2098-02-19"], [7_990_000, 6_880_000, null], { extra: { ...site("horvent"), itinerary_days: days(["УЛААНБААТАР – ХОРВЕНТ", "ХОРВЕНТ ХОТ", "ХОРВЕНТ УУЛ", "ХОРВЕНТ НУУР", "ХОРВЕНТ – УЛААНБААТАР"]) } }),
  trip("korvani", "Корвани арлын аялал", ["2098-02-21"], [6_770_000, 5_880_000, null], { extra: site("korvani") }),
];

test("Instagram, 31 December and 1 January", async (context) => {
  const harness = await conversationGateHarness(context);
  const { rememberAdReferral } = await import("../src/lib/adReferral");
  try {
    harness.catalog(catalogue());
    const say = async (sender: string, text: string) => textOf((await harness.turn(sender, text, {}, undefined, { platform: "instagram" })).sends);
    const fromAd = (sender: string, title: string) => rememberAdReferral({ senderId: sender, platform: "instagram", trips: catalogue() as never, pageToken: null,
      referral: { source: "ADS", type: "OPEN_THREAD", ad_id: `fixture-${sender}`, ads_context_data: { ad_title: title } } });

    for (const [index, text] of ["Маршрут?", "marshrut ni ymr we", "Маршрут нь ямар вэ"].entries()) {
      await context.test(`«${text}» after an ad: the route itself, not only a link`, async () => {
        await fromAd(`route${index}`, "Дорвик-Мелдор аялал");
        const reply = await say(`route${index}`, text);
        assert.ok(reply.includes(`Маршрут: ${ROUTE}`), reply);
        assert.match(reply, /\/trips\/dorvik/u, reply);
        assert.doesNotMatch(reply, /3,110,000/u, reply);
      });
    }
    await context.test("a trip with no route written: its days", async () => {
      await fromAd("route-days", "Нарвик уулын аялал");
      const reply = await say("route-days", "Маршрут?");
      assert.match(reply, /1-р өдөр:[^\n]*Нарвик/iu, reply);
      assert.match(reply, /3-р өдөр:/u, reply);
    });
    await context.test("«marshrut ni» under a list: every trip's own page", async () => {
      await say("route-list", "2 сард ямар аялал байгаа вэ?");
      const reply = await say("route-list", "marshrut ni");
      for (const slug of ["dorvik", "narvik", "horvent"]) assert.ok(reply.includes(`/trips/${slug}`), reply);
    });

    for (const ad of [true, false]) {
      await context.test(`«<place> чөлөөт аялал хэд вэ» ${ad ? "after its ad" : "as a first message"}: that trip, which has a programme, and its fare`, async () => {
        const sender = `free-${ad}`;
        if (ad) { await fromAd(sender, "Дорвик-Мелдор аялал"); await say(sender, "Medeelel aviya"); }
        const reply = await say(sender, "Дорвик чөлөөт аялал хэд вэ");
        assert.match(reply, /Энэ аялал хөтөлбөртэй\. Чөлөөт өдөр: 3-р өдөр\./u, reply);
        assert.match(reply, /3,110,000₮/u, reply);
        assert.doesNotMatch(reply, /Лумиа/iu, reply);
      });
    }
    await context.test("the same with the place spelled the Russian way", async () => {
      const reply = await say("free-russian", "Горвент чөлөөт аялал хэд вэ");
      assert.match(reply, /Энэ аялал хөтөлбөртэй\./u, reply);
      assert.match(reply, /7,990,000₮/u, reply);
    });
    await context.test("«<place> чөлөөт аялал» where that place has one: that one", async () => {
      const reply = await say("free-named", "Лумиа чөлөөт аялал хэд вэ");
      assert.match(reply, /5,550,000₮/u, reply);
      assert.doesNotMatch(reply, /хөтөлбөртэй/u, reply);
    });
    await context.test("a trip sold as a free one keeps its plain answer", async () => {
      await say("free-own", "Лумиа аялал");
      const reply = await say("free-own", "чөлөөт аялал хэд вэ");
      assert.match(reply, /5,550,000₮/u, reply);
      assert.doesNotMatch(reply, /хөтөлбөртэй/u, reply);
    });
    await context.test("no programme in the data: a consultant answers", async () => {
      const turn = await harness.turn("free-unknown", "Корвани чөлөөт аялал хэд вэ", {}, undefined, { platform: "instagram" });
      assert.doesNotMatch(textOf(turn.sends), /хөтөлбөртэй|6,770,000|Лумиа/u);
      assert.equal(turn.leads.length, 1);
    });
    await context.test("«marshrut ni» with no trip in play: which trip?", async () => {
      for (const [index, text] of ["marshrut ni", "aylaliin marshrut medeelel yvuulad uguuch", "Аяллын маршрут нь байна уу"].entries()) {
        assert.match(await say(`route-none${index}`, text), /Ямар (?:аялал|чиглэл)/u, text);
      }
    });
  } finally { await harness.close(); }
});

/** The review's own findings: the free trips themselves asked for, and what may not be claimed about a trip. */
const withFreeTrips = () => [
  // The country stands in the name of one trip only, which has a programme; its two free trips name their city.
  trip("varda", "Марвия — Варда аялал", ["2098-02-16"], [3_110_000, 2_220_000, null], { extra: { ...site("varda"), ...inCountry("Марвия"),
    itinerary_days: days(["УЛААНБААТАР – ВАРДА", "ВАРДА ХОТ", "ЧӨЛӨӨТ ӨДӨР", "ВАРДА", "ВАРДА – УЛААНБААТАР"]) } }),
  trip("lumia", "Лумиа хотын чөлөөт аялал", ["2098-02-20"], [5_550_000, 4_660_000, null], { extra: { ...site("lumia"), ...inCountry("Марвия") } }),
  trip("sorena", "Сорена арлын чөлөөт аялал", ["2098-02-21"], [6_770_000, 5_880_000, null], { extra: { ...site("sorena"), ...inCountry("Марвия") } }),
  trip("dorvik", "Дорвик-Мелдор аялал", ["2098-02-16"], [7_110_000, 6_220_000, null], { extra: { ...site("dorvik"), ...inCountry("Тавния"),
    itinerary_days: days(["УЛААНБААТАР – ДОРВИК", "ДОРВИК", "ДОРВИК ЧӨЛӨӨТ ӨДӨР", "МЕЛДОР", "МЕЛДОР – УЛААНБААТАР"]) } }),
  ...["Элмора", "Бертан"].map((name, index) => trip(`tavnia-${index}`, `${name} хотын аялал`, ["2098-02-17"], [7_220_000, 6_330_000, null], { extra: { ...site(`tavnia-${index}`), ...inCountry("Тавния") } })),
  // Sold both ways; the free package has no open day left.
  trip("korvani", "Корвани арлын аялал", ["2098-02-18"], [8_330_000, 7_440_000, null], { extra: { ...site("korvani"), package_options: [{ id: "Хөтөлбөртэй аялал" }, { id: "Чөлөөт аялал" }],
    itinerary_days: days(["УЛААНБААТАР – КОРВАНИ", "КОРВАНИ", "ЧӨЛӨӨТ ӨДӨР", "КОРВАНИ", "КОРВАНИ – УЛААНБААТАР"]) } }),
  // Three placeholder days of an eight-day trip: no programme to speak of.
  trip("narvik", "Нарвик уулын аялал", ["2098-02-19"], [9_330_000, 8_440_000, null], { extra: { ...site("narvik"), itinerary_days: days(["УЛААНБААТАР – НАРВИК", "НАРВИК", "НАРВИК – УЛААНБААТАР"]) } }),
];

test("the free trips themselves are asked for", async (context) => {
  const harness = await conversationGateHarness(context);
  try {
    harness.catalog(withFreeTrips());
    const say = async (sender: string, text: string) => textOf((await harness.turn(sender, text, {}, undefined, { platform: "instagram" })).sends);
    const bothFree = (reply: string) => { assert.match(reply, /Лумиа/iu, reply); assert.match(reply, /Сорена/iu, reply); assert.doesNotMatch(reply, /хөтөлбөртэй|Дорвик|Варда/iu, reply); };
    for (const [index, text] of ["Марвия чөлөөт аялал хэд вэ", "Марвия чөлөөт аялал байна уу", "Марвия руу чөлөөт аялал 2 том хүн хэд вэ"].entries()) {
      await context.test(`«${text}»: that country's free trips`, async () => bothFree(await say(`country${index}`, text)));
    }
    for (const [index, text] of ["Өөр чөлөөт аялал байна уу", "Ямар чөлөөт аялал байна вэ", "Чөлөөт аялалууд юу байна", "Чөлөөт аялал хайж байна"].entries()) {
      await context.test(`«${text}» with another trip in hand: the free trips`, async () => {
        await say(`others${index}`, "Дорвик аялал");
        bothFree(await say(`others${index}`, text));
      });
    }
    await context.test("«<place>оос өөр чөлөөт аялал»: never the place ruled out", async () => bothFree(await say("except", "Дорвикоос өөр чөлөөт аялал байна уу")));
    await context.test("a trip sold both ways whose free package is over: said so, with the programme's fare", async () => {
      const reply = await say("both-ways", "5 том хүн Корвани чөлөөт аялал хэд вэ");
      assert.match(reply, /Чөлөөт хувилбарт захиалах боломжтой өдөр одоогоор алга/u, reply);
      assert.match(reply, /8,330,000₮/u, reply);
      assert.doesNotMatch(reply, /Энэ аялал хөтөлбөртэй|Лумиа|Сорена/u, reply);
    });
    await context.test("«чөлөөт багц» and «чөлөөт хувилбар» ask the same: never the programme's fare as the free one's", async () => {
      for (const [sender, words] of [["both-pack", "чөлөөт багц хэд вэ"], ["both-kind", "чөлөөт хувилбар нь хэд вэ"], ["both-latin", "chuluut bagts hed ve"]]) {
        await say(sender, "Корвани аялал");
        const reply = await say(sender, words);
        assert.match(reply, /Чөлөөт хувилбарт захиалах боломжтой өдөр одоогоор алга/u, `${words}: ${reply}`);
      }
    });
    await context.test("three placeholder days of an eight-day trip: no programme is claimed", async () => {
      assert.doesNotMatch(await say("placeholder", "Нарвик чөлөөт аялал хэд вэ"), /хөтөлбөртэй/u);
    });
    await context.test("a country with no free trip: said so, never another country's", async () => {
      const reply = await say("no-free", "Тавния чөлөөт аялал байгаа юу");
      assert.match(reply, /Тавния руу чөлөөт аялал одоогоор алга/u, reply);
      assert.doesNotMatch(reply, /Лумиа|Сорена|Тийм ээ/u, reply);
    });
  } finally { await harness.close(); }
});
