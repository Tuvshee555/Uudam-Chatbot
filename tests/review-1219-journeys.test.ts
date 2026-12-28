/**
 * Mistakes found in the chats of 2026-12-16..19 on both brands, each in the shape it was typed: customers who came from
 * an ad and named no trip, and short questions that met silence. Every ad, place, trip, price and date is invented.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const on = (destination: string, transport = "direct_flight") => ({ transport_type: transport, destinations: [destination] });
const page = (slug: string) => ({ website_slug: slug, website_published: true });
const catalogue = () => [
  trip("a1", "ТАРВИН АРЛЫН ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2098-02-04", "2098-02-11"], [4_890_000, 4_590_000, null], { extra: { ...on("Тарвин"), ...page("tarvin-direct") } }),
  trip("a2", "ЗУНЫ БАЯРЫН ТАРВИН АЯЛАЛ", ["2098-02-25"], [3_690_000, 3_190_000, null], { duration_text: "10 өдөр 9 шөнө", extra: { ...on("Тарвин", "land_flight"), ...page("tarvin-feast") } }),
  trip("a3", "КОРВИН ХОТЫН АЯЛАЛ", ["2098-02-14", "2098-02-21", "2098-03-06"], [2_590_000, 2_390_000, null], { extra: { ...on("Корвин"), ...page("korvin") } }),
  trip("a4", "ЛОРНАН НУУРЫН АЯЛАЛ", ["2098-02-18"], [1_290_000, 990_000, null], { extra: { ...on("Лорнан", "land"), ...page("lornan") } }),
];

test("the chats of 12-16..19: customers from an ad, and short questions that got silence", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  const { setAdContext } = await import("../src/lib/adContext");
  const say = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  const said = async (sender: string, text: string) => textOf((await say(sender, text)).sends);
  const fromAd = (sender: string, ...tripIds: string[]) => setAdContext(sender, { adId: "990001", tripIds });
  try {
    for (const [index, text] of ["Аяллын хөтөлбөр", "Une", "medeelel", "мэдээлэл авий", "Нэг хүний хэд билээ", "Хөтөлбөр танилцуулна уу?", "3"].entries()) {
      await context.test(`«${text}» right after an ad is about the ad's trip`, async () => {
        await fromAd(`ad${index}`, "a2");
        const reply = await said(`ad${index}`, text);
        assert.match(reply, /ЗУНЫ БАЯРЫН ТАРВИН|tarvin-feast/iu, reply);
        assert.doesNotMatch(reply, /Аль аялал вэ|Ямар аялал сонирхож|КОРВИН|ЛОРНАН/iu, reply);
      });
    }
    await context.test("an ad that lists several trips gets those trips, not «Аль аялал вэ?»", async () => {
      await fromAd("several", "a3", "a4");
      const reply = await said("several", "Аяллын хөтөлбөр");
      assert.match(reply, /КОРВИН[\s\S]*ЛОРНАН|ЛОРНАН[\s\S]*КОРВИН/iu, reply);
      assert.doesNotMatch(reply, /ТАРВИН/iu, reply);
    });
    await context.test("the ad's place typed alone: the ad's trip is the first row, the others follow", async () => {
      await fromAd("place", "a2");
      const reply = await said("place", "Тарвин");
      assert.match(reply, /1\. ЗУНЫ БАЯРЫН ТАРВИН[\s\S]*2\. ТАРВИН АРЛЫН/iu, reply);
    });
    await context.test("«энэ Тарвин аялал» is the ad's trip itself", async () => {
      await fromAd("this", "a2");
      assert.doesNotMatch(await said("this", "Ene Тарвин аялал sonirhoj bna"), /АРЛЫН ШУУД/iu);
    });
    await context.test("«Hi» from a one-trip ad offers that trip, and «тийм» shows it", async () => {
      await fromAd("hi", "a2");
      assert.match(await said("hi", "Hi"), /ЗУНЫ БАЯРЫН ТАРВИН/iu);
      assert.match(await said("hi", "тийм"), /3,690,000/u);
    });
    await context.test("another kind, another place and another day are not about the ad", async () => {
      await fromAd("kind", "a2");
      assert.match(await said("kind", "шууд нислэгтэй аялал"), /АРЛЫН ШУУД/iu);
      await fromAd("other", "a2");
      assert.match(await said("other", "Корвин"), /КОРВИН/iu);
      await fromAd("day", "a2");
      assert.match(await said("day", "2/18 аялал байна уу"), /ЛОРНАН/iu);
    });
    await context.test("a first message that is only a number asks where to, with the departures page", async () => {
      assert.match(await said("number", "3"), /хаашаа аялахаар[\s\S]*\/departures/u);
    });

    for (const [index, text] of ["2/18d suudal bga u", "2 sariin 18nd suudal bga yu", "2 sariin 18 nii tasalbar b.a uu", "2/18 nii ayalal bnauu", "2.18 суудал байгаа юу", "2 sar 18,19,20 udruud 3sar6,7"].entries()) {
      await context.test(`«${text}» names only a day: what leaves then`, async () => {
        assert.match(await said(`day${index}`, text), /ЛОРНАН/iu);
      });
    }
    await context.test("«2.20-наас эхлэх үү» lists what leaves from that day on", async () => {
      const reply = await said("from", "2.20-наас эхлэх үү");
      assert.match(reply, /2 сарын 21|2\/21|2\/25|2 сарын 25/u, reply);
      assert.doesNotMatch(reply, /2\/18|2 сарын 18/u, reply);
    });
    await context.test("«2 sar.n 14» takes the 14th of February", async () => {
      await say("abbr", "Корвин");
      const reply = await said("abbr", "2 sar.n 14");
      assert.match(reply, /2 сарын 14: захиалга/u, reply);
    });
    await context.test("«14 noos omno bnuu»: nothing leaves earlier, and the first day is named", async () => {
      await say("before", "Корвин");
      for (const text of ["14 noos omno bnuu", "2сарын 14 нөөс өмнө байна уу"]) {
        const reply = await said("before", text);
        assert.match(reply, /өмнө гарах өдөр алга[\s\S]*2 сарын 14/u, reply);
        assert.doesNotMatch(reply, /захиалга нээлттэй/u, reply);
      }
      const later = await said("before", "3 сарын 6-наас өмнө гарах уу");
      assert.match(later, /2 сарын 14[\s\S]*2 сарын 21/u, later);
    });
    await context.test("«Хэдэнд монголд ирэх вэ?» under a chosen day", async () => {
      await say("back", "Лорнан");
      await say("back", "2 сарын 18");
      assert.match(await said("back", "Хэдэнд монголд ирэх вэ?"), /2 сарын 25-нд ирнэ/u);
    });
    await context.test("«2.25 irheer» with no trip in hand: what gets back that day", async () => {
      const reply = await said("returning", "2.25 irheer");
      assert.match(reply, /ЛОРНАН[^\n]*\n2 сарын 18-нд гарвал 2 сарын 25-нд ирнэ/iu, reply);
      assert.doesNotMatch(reply, /ЗУНЫ БАЯРЫН/iu, reply);
    });
    await context.test("«Аяллын хөтөлбөр» under a list gives every trip's page, and a number still picks", async () => {
      await say("pages", "Тарвин");
      const reply = await said("pages", "Аяллын хөтөлбөр");
      assert.match(reply, /tarvin-direct/u, reply);
      assert.match(reply, /tarvin-feast/u, reply);
      assert.match(await said("pages", "2"), /ТАРВИН/iu);
    });
    await context.test("another row number after one was picked is that row of the same list", async () => {
      const list = await said("rows", "Тарвин");
      const second = /2\. ([^\n·]+)/u.exec(list)?.[1].trim().slice(0, 12) ?? "?";
      const first = /1\. ([^\n·]+)/u.exec(list)?.[1].trim().slice(0, 12) ?? "?";
      assert.match(await said("rows", "2"), new RegExp(second, "iu"));
      assert.match(await said("rows", "1"), new RegExp(first, "iu"));
    });
    await context.test("«Хаягаа явуулаарай» is the office address", async () => {
      harness.settings({ extra: { office_address: "Зохиомол гудамж 5" } });
      assert.match(await said("address", "Хаягаа явуулаарай"), /Зохиомол гудамж 5/u);
    });
    await context.test("«Нэг хүний хэд билээ» from an ad gets the fare, not only a link", async () => {
      await fromAd("adfare", "a2");
      assert.match(await said("adfare", "Нэг хүний хэд билээ"), /3,690,000/u);
    });
    await context.test("the fares read back to be confirmed are answered with the trip's fares", async () => {
      await say("confirm", "ЗУНЫ БАЯРЫН ТАРВИН АЯЛАЛ");
      const reply = await said("confirm", "Ene aylal tom hun 3say690 / Huuhed 3say190 / Gj oilgoloo zuw uuuu");
      assert.match(reply, /3,690,000/u, reply);
      assert.match(reply, /3,190,000/u, reply);
    });
    await context.test("two places after a trip was chosen are the list of both", async () => {
      await say("both", "ЛОРНАН НУУРЫН АЯЛАЛ");
      const reply = await said("both", "Тарвин, Корвин");
      assert.match(reply, /ТАРВИН/iu, reply);
      assert.match(reply, /КОРВИН/iu, reply);
    });
    await context.test("a misspelt thank-you is a thank-you", async () => {
      await say("thanks", "ЛОРНАН НУУРЫН АЯЛАЛ");
      assert.match(await said("thanks", "Үзсэн болсон оо бачрлалаа"), /^Зүгээр ээ/u);
    });
    await context.test("after «Та … чиглэлийг асууж байна уу?» a number is that row of the list as shown", async () => {
      // Found in catalogue order, shown soonest first: the second row is not the second trip found.
      harness.catalog([["m1", "МЭЛДОРА ХАВРЫН АЯЛАЛ", "2098-05-20"], ["m2", "МЭЛДОРА УУЛЫН АЯЛАЛ", "2098-04-10"], ["m3", "МЭЛДОРА ДАЛАЙН АЯЛАЛ", "2098-02-12"],
        ["m4", "МЭЛДОРА НУУРЫН АЯЛАЛ", "2098-02-20"], ["m5", "МЭЛДОРА ХОТЫН АЯЛАЛ", "2098-03-15"]]
        .map(([id, name, date]) => trip(id, name, [date], [2_000_000, 1_500_000, null], { extra: on("Мэлдора") })));
      const list = await said("meant", "Мэдлора");
      assert.match(list, /Та «Мэлдора» чиглэлийг асууж байна уу/iu, list);
      const second = /2\. ([^\n·]+)/u.exec(list)![1].trim();
      const reply = await said("meant", "2");
      assert.match(reply, new RegExp(second, "iu"), reply);
    });
  } finally {
    await harness.close();
  }
});
