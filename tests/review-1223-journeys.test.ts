/**
 * Mistakes found in the chats of 2026-12-20..23 on both brands, each in the shape it was typed. Every ad, place, trip,
 * price and date is invented.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const on = (destination: string, transport = "direct_flight") => ({ transport_type: transport, destinations: [destination] });
const page = (slug: string) => ({ website_slug: slug, website_published: true });
const catalogue = () => [
  trip("n1", "ТАРВИНА АРЛЫН ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2098-02-08", "2098-02-15"], [4_490_000, 4_190_000, null], { extra: { ...on("Тарвина"), ...page("tarvina-direct") } }),
  trip("n2", "ШИНЭ ОНЫ ТАРВИНА, ЛОРНАН ХОТЫН АЯЛАЛ", ["2098-02-25"], [2_890_000, 2_590_000, null], { extra: { ...on("Тарвина", "land_flight"), age_rules: null, ...page("tarvina-feast"),
    itinerary_days: [{ day: 1, title: "УЛААНБААТАР", description: "Галт тэргэнд сууна." }, { day: 2, title: "ТАРВИНА", description: "Тарвина цамхгийн гадна талд зураг авхуулна." }] } }),
  trip("n3", "КОРВИН ХОТЫН ОРОЙН ЗООГТОЙ АЯЛАЛ", ["2098-02-14", "2098-03-06"], [2_590_000, 2_390_000, null], { extra: { ...on("Корвин"), ...page("korvin") } }),
  trip("n4", "МЕЛДОР ХОТЫН АЯЛАЛ-2-Р МАРШРУТ", ["2098-02-18"], [1_290_000, 990_000, null], { hotel: "**** эсвэл адил зэрэглэлтэй буудал", extra: { ...on("Мелдор", "land"), ...page("meldor") } }),
  trip("n5", "МАЙРОН АРЛЫН АЯЛАЛ", ["2098-02-20"], [3_990_000, 3_690_000, null], { extra: { ...on("Майрон"), ...page("mairon") } }),
];

test("the chats of 12-20..23: silences, lost places and wrong head counts", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  const { setAdContext } = await import("../src/lib/adContext");
  const said = async (sender: string, text: string) => textOf((await harness.turn(sender, text, {}, undefined, { platform: "facebook" })).sends);
  const fromAd = (sender: string, ...tripIds: string[]) => setAdContext(sender, { adId: "990002", tripIds });
  try {
    await context.test("the ad button «Аяллын үнийг төлбөртэй эсэх?» gets the ad trip's price", async () => {
      await fromAd("preset", "n2");
      assert.match(await said("preset", "Аяллын үнийг төлбөртэй эсэх?"), /2,890,000/u);
      assert.match(await said("preset", "Аялал мэдээлэл авъя"), /Хугацаа|Гарах өдр/u);
    });
    await context.test("«<sight> очих уу?» from an ad is about the ad's trip, not every trip to that place", async () => {
      await fromAd("sight", "n2");
      const reply = await said("sight", "Тарвина цамхагт очих уу?");
      assert.match(reply, /ШИНЭ ОНЫ ТАРВИНА/iu, reply);
      assert.doesNotMatch(reply, /ШУУД НИСЛЭГТЭЙ/iu, reply);
    });
    await context.test("words that were read as places: «yawnaa»", async () => {
      await fromAd("latin", "n2");
      assert.match(await said("latin", "4 hun yawnaa une hed we"), /11,560,000/u);
    });
    await context.test("a day only one of the ad's trips leaves on is that trip", async () => {
      await fromAd("day", "n1", "n3");
      const reply = await said("day", "2.14nd medeelel away");
      assert.match(reply, /КОРВИН/iu, reply);
      assert.doesNotMatch(reply, /ТАРВИНА/iu, reply);
    });
    await context.test("a day the ad's one trip does not leave on: said, with the day it does", async () => {
      await fromAd("missed", "n2");
      assert.match(await said("missed", "2/20 хөтөлбөр авья"), /2 сарын 25|2\/25/u);
    });
    await context.test("a child's age limit the trip does not state is not answered with a price", async () => {
      await fromAd("limit", "n2");
      assert.doesNotMatch(await said("limit", "Хүүхдийн насны хязгаар ямар байна?"), /₮/u);
    });
    await context.test("«Маршрут» asks for the programme, not for the trip with that word in its name", async () => {
      await fromAd("route", "n2");
      assert.doesNotMatch(await said("route", "Маршрут"), /МЕЛДОР/iu);
    });
    await context.test("«Оройн мэнд», «оройн хоолтой» do not name the dinner trip", async () => {
      await said("evening", "Тарвина арлын шууд нислэгтэй аялал");
      assert.doesNotMatch(await said("evening", "Өглөө, оройн хоолтой юм бна тэ"), /КОРВИН/iu);
      assert.match(await said("dinner", "оройн зоогтой аялал"), /КОРВИН/iu);
    });
    for (const [index, [text, place]] of ([["\"Тарвина\" аялал 2 сард бгаа юу", /ТАРВИНА/iu], ["2 sard mayron aylal bga yu", /МАЙРОН/iu]] as const).entries()) {
      await context.test(`«${text}» lists that place only`, async () => {
        const reply = await said(`month${index}`, text);
        assert.match(reply, place, reply);
        assert.doesNotMatch(reply, /КОРВИН|МЕЛДОР/iu, reply);
      });
    }
    await context.test("a chartered train is not a booking", async () => {
      assert.doesNotMatch(await said("charter", "Захиалгат галт тэрэгний аялалууд сонирхсон юмаа"), /Утасны дугаараа бичнэ үү/u);
    });
    await context.test("parents and two daughters are four people", async () => {
      await said("family", "2 сарын 8 Тарвина арлын шууд нислэгтэй");
      const reply = await said("family", "aaw eej\n2 ohintoi\n1 ohin 12nastai\n1 ohin 5 nastai");
      assert.match(reply, /17,660,000/u, reply);
    });
    await context.test("a 14-year-old alone is not a party of one", async () => {
      await said("teen", "2 сарын 8 Тарвина арлын шууд нислэгтэй");
      const reply = await said("teen", "14 настай хүүхэдтэйгээ явах үнэ");
      assert.doesNotMatch(reply, /Нийт/u, reply);
      assert.match(reply, /4,490,000[\s\S]*Хэдэн том хүн/u, reply);
    });
    await context.test("a hotel stored as stars is said in words", async () => {
      const reply = await said("stars", "Мелдор хотын аялал 2 сарын 18 2 том хүн");
      assert.match(reply, /4 одтой эсвэл адил/u, reply);
      assert.doesNotMatch(reply, /\*/u, reply);
    });
  } finally {
    await harness.close();
  }
});

test("head counts, dates and the advertised trip are read as typed", async () => {
  const { buildTripRequest } = await import("../src/lib/tripRequest");
  const { requestedDepartureScope } = await import("../src/lib/travelDates");
  const { advertisedTrip } = await import("../src/lib/adReferral");
  const now = new Date("2098-02-01T04:00:00Z");
  const trips = catalogue();
  const party = (text: string) => buildTripRequest(text, trips, undefined, now).passengers.map((row) => `${row.count} ${row.kind}${row.age === undefined ? "" : ` ${row.age}`}`);
  assert.deepEqual(party("15, 11,4 тэй 3 хүүхэд нөхөртэйгөө 5лаа"), ["2 adult", "1 adult 15", "1 child 11", "1 child 4"]);
  assert.deepEqual(party("2 охинтой 1 охин 12 настай 1 охин 5 настай 2 том хүн"), ["2 adult", "1 adult 12", "1 child 5"]);
  assert.deepEqual(party("Аав ээжтэйгээ 1 хүүхэд"), ["1 child"]);
  assert.equal(buildTripRequest("10 хүний аялал сонирхож байна", trips, undefined, now).groupSize, 10);
  assert.deepEqual(requestedDepartureScope("2.08-nii Tarvina", now), { kind: "dates", dates: ["2098-02-08"] });
  assert.equal(advertisedTrip(trips[0], { trips: [trips[1]], by: "picture" })?.id, "n2");
  assert.equal(advertisedTrip(trips[0], { trips: [trips[1]], by: "title" })?.id, "n1");
  assert.equal(advertisedTrip(trips[0], { trips: [trips[1], trips[2]], by: "staff" }), null);
});
