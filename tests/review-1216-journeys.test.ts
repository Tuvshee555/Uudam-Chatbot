/**
 * The chats of 2026-12-16 (a destination forgotten on the next message), as journeys through the signed webhook.
 * Every place, trip, price and date is invented.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const direct = { transport_type: "direct_flight", destinations: ["Велмор"] };
const land = { transport_type: "land_flight", destinations: ["Велмор"] };
const band = (label: string, price: number) => ({ note: "", label: `Хүүхэд ${label}`, price, currency: "MNT", age_range: label });
const family = { dates: ["2098-03-25"], adult_price: 2_000_000, child_price: 1_500_000, infant_price: null,
  passenger_prices: [band("4-11 нас", 1_500_000), band("2-3 нас", 1_200_000)] };

const catalogue = () => [
  trip("v1", "ВЕЛМОР ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2098-03-06", "2098-03-20"], [2_900_000, 2_700_000, null], { extra: direct }),
  trip("v2", "ВЕЛМОР АРЛЫН ШУУД НИСЛЭГ", ["2098-03-07", "2098-04-02"], [3_100_000, 2_800_000, null], { extra: direct }),
  trip("v3", "ВЕЛМОР ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ", ["2098-03-09"], [2_100_000, 1_900_000, null], { extra: land }),
  trip("v4", "ВЕЛМОР ДАМЖИН АЯЛАЛ 14 ХОНОГ", ["2098-03-29"], [4_100_000, 3_900_000, null], { duration_text: "14 өдөр", extra: land }),
  trip("o", "ОРТАН ХОТЫН 3-Р САРЫН АЯЛАЛ", ["2098-03-12"], [1_100_000, 900_000, null], { extra: { transport_type: "direct_flight", destinations: ["Ортан"] } }),
  trip("f", "САЛВИН ХОТЫН АЯЛАЛ", ["2098-03-25"], [2_000_000, 1_500_000, null], { extra: { destinations: ["Салвин"], age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-23 сар" }, price_groups: [family] } }),
];

const DIRECT_1 = /ВЕЛМОР ШУУД НИСЛЭГТЭЙ|Велмор шууд нислэгтэй/iu;
const DIRECT_2 = /ВЕЛМОР АРЛЫН|Велмор арлын/iu;
const COMBO = /ВЕЛМОР ГАЗАР|Велмор газар/iu;
const LONG = /ДАМЖИН|дамжин/u;
const OTHER = /ОРТАН|Ортан/u;

test("the chats of 12-16", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  const say = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  const said = async (sender: string, text: string) => textOf((await say(sender, text)).sends);
  try {
    await context.test("a new customer's first «hello» gets the website, once", async () => {
      const { BOOKING_WEBSITE_URL } = await import("../src/lib/bookingWebsite");
      const first = await said("hello", "Сайн байна уу");
      assert.ok(first.includes(BOOKING_WEBSITE_URL), first);
      assert.match(first, /Ямар аялал сонирхож байна\?$/u, first);
      assert.equal(await said("hello", "Сайн уу"), "Ямар аялал сонирхож байна?");
    });
    await context.test("calendar words are not destinations", async () => {
      // Imported here: the module reads the environment the harness sets.
      const { destinationWords } = await import("../src/lib/constraintLedger");
      assert.deepEqual(destinationWords("Hi 3 sariin ehnii doloo honogt 7 hun velmor sonirhoj bn", catalogue() as never), ["velmor"]);
    });
    for (const [index, ask] of ["Шууд нислэгтэй бна уу", "Shuud nislegtei", "Shiud nislegtei yu", "шуул нтслэгтэй"].entries()) {
      await context.test(`«${ask}» after a destination stays with that destination`, async () => {
        await say(`direct${index}`, "Велмор");
        const reply = await said(`direct${index}`, ask);
        assert.match(reply, DIRECT_1, reply);
        assert.match(reply, DIRECT_2, reply);
        assert.doesNotMatch(reply, OTHER, reply);
      });
    }
    await context.test("the destination's direct flights, then «other places' direct flights?»; «тийм» lists only those", async () => {
      await say("offer", "Велмор");
      const reply = await said("offer", "Шууд нислэгтэй бна уу");
      assert.match(reply, DIRECT_1, reply);
      assert.doesNotMatch(reply, OTHER, reply);
      assert.match(reply, /Өөр чиглэлийн шууд нислэгтэй аялал сонирхож байна уу\?$/u, reply);
      const yes = await said("offer", "Тийм");
      assert.match(yes, OTHER, yes);
      assert.doesNotMatch(yes, DIRECT_1, yes);
      assert.doesNotMatch(yes, DIRECT_2, yes);
      await say("offer2", "Велмор");
      const typed = await said("offer2", "Oor shuud nislegtei aylal bna uu");
      assert.match(typed, OTHER, typed);
      assert.doesNotMatch(typed, DIRECT_1, typed);
    });
    await context.test("no other place has that kind: no such question", async () => {
      await say("nooffer", "Велмор");
      const reply = await said("nooffer", "Gazar nisleg hosolson aylal");
      assert.doesNotMatch(reply, /Өөр чиглэлийн/u, reply);
    });
    await context.test("after «no departure that week», «direct flight» still means the destination asked", async () => {
      await say("miss", "Hi 3 sariin ehnii doloo honogt 7 hun velmor sonirhoj bn");
      const reply = await said("miss", "Shuud nislegtei");
      assert.match(reply, DIRECT_1, reply);
      assert.doesNotMatch(reply, OTHER, reply);
    });
    await context.test("«land and flight» after a destination stays with that destination", async () => {
      await say("combo", "Велмор");
      const reply = await said("combo", "Gazar nisleg hosolson aylal");
      assert.match(reply, COMBO, reply);
      assert.doesNotMatch(reply, OTHER, reply);
    });
    await context.test("«7,8 nights» keeps the destination and drops the 14-day trip", async () => {
      await say("length", "Велмор");
      const reply = await said("length", "7,8 honog");
      assert.match(reply, DIRECT_1, reply);
      assert.doesNotMatch(reply, LONG, reply);
      assert.doesNotMatch(reply, OTHER, reply);
    });
    for (const [index, [ask, other]] of ([["3-сарын 6,20нд велмор аялал байгаа юу", DIRECT_2], ["3 сарын эхээр 6 нд велмор", COMBO], ["3 сарын 6/7 нд велмор", COMBO]] as const).entries()) {
      await context.test(`«${ask}» answers those days and no other day`, async () => {
        const reply = await said(`dates${index}`, ask);
        assert.match(reply, DIRECT_1, reply);
        assert.doesNotMatch(reply, other, reply);
      });
    }
    await context.test("«from the 8th of March» lists only what leaves from then on", async () => {
      const reply = await said("from", "3 сарын 8 наас хойш Велмор аялал");
      assert.match(reply, COMBO, reply);
      assert.match(reply, LONG, reply);
    });
    await context.test("«interested, going 3/6» with a destination is answered", async () => {
      await say("going", "Велмор");
      const reply = await said("going", "Sonirhoj bn 3/6nd ywah");
      assert.match(reply, /3 сарын 6/u, reply);
    });
    await context.test("a child of «2 years 9 months» is not September", async () => {
      await say("months", "САЛВИН ХОТЫН АЯЛАЛ");
      const reply = await said("months", "2 ой 9 сар");
      assert.doesNotMatch(reply, /хуваарь байхгүй/u, reply);
    });
    await context.test("«5» under «how many are going?» is five people", async () => {
      const first = await said("five", "САЛВИН ХОТЫН АЯЛАЛ 3 сарын 25-нд байгаа юу");
      assert.match(first, /Хэдэн хүн явах вэ/u, first);
      const reply = await said("five", "5");
      assert.match(reply, /10,000,000/u, reply);
    });
    await context.test("«3tai 6tai» answers the children's ages question", async () => {
      await say("ages", "САЛВИН ХОТЫН АЯЛАЛ");
      const ask = await said("ages", "2 tom hvn 2 huuhed");
      assert.match(ask, /насыг хэлнэ үү/u, ask);
      const reply = await said("ages", "3tai 6tai");
      assert.match(reply, /6,700,000/u, reply);
    });
    await context.test("one age for two children asks for the other, and the first is kept", async () => {
      await say("one-age", "САЛВИН ХОТЫН АЯЛАЛ");
      await say("one-age", "2 tom hvn 2 huuhed");
      const again = await said("one-age", "3 настай");
      assert.match(again, /насыг хэлнэ үү/u, again);
      const reply = await said("one-age", "6 настай");
      assert.match(reply, /6,700,000/u, reply);
    });
    await context.test("«is this one direct?» under a picture the bot has not placed lists nothing", async () => {
      await harness.rawDelivery({ object: "page", entry: [{ id: "1234567890", time: Date.now(), messaging: [{
        sender: { id: "picture" }, recipient: { id: "1234567890" }, timestamp: Date.now(),
        message: { mid: "m_picture_1", attachments: [{ type: "image", payload: { url: "https://scontent.fixture.invalid/poster.jpg" } }] } }] }] });
      const reply = await said("picture", "Sn bnu Ene shuud nislegteimu");
      assert.doesNotMatch(reply, DIRECT_1, reply);
      assert.doesNotMatch(reply, OTHER, reply);
    });
  } finally {
    await harness.close();
  }
});
