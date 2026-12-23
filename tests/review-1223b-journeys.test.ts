/**
 * Mistakes found in the chats of 2026-12-23 (the «Өдрийн шалгалт» list), each in the shape it was typed. Every ad,
 * place, trip, price and date is invented.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";
import { slippedPlaces } from "../src/lib/placeLikeTokens";
import { lowestAdultFareFrom } from "../src/lib/tripOffers";
import { sameDirectionTrips } from "../src/lib/endedTrip";

const on = (destinations: string[], transport = "direct_flight") => ({ transport_type: transport, destinations });
const page = (slug: string) => ({ website_slug: slug, website_published: true });
const row = (date: string, adult: number) => ({ dates: [date], date_keys: [date], adult_price: adult, child_price: adult - 300_000 });
const catalogue = () => [
  trip("k1", "ШИНЭ ОНЫ ТАРВИНА, ВЕЛМОРА, МАЛИО АЯЛАЛ", ["2098-02-25"], [2_890_000, 2_590_000, null], { extra: { ...on(["Тарвина", "Велмора", "Малио", "Дорвик"], "land_flight"), ...page("feast"), age_rules: null } }),
  trip("k2", "ТАРВИНА-ВЕЛМОРА-МАЛИО ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2098-03-04", "2098-03-11", "2098-03-18"], [3_790_000, 3_490_000, null],
    { extra: { ...on(["Тарвина", "Велмора", "Малио"]), ...page("direct"), price_groups: [row("2098-03-04", 3_990_000)] } }),
  trip("k3", "КОРВАНИ АРЛЫН АЯЛАЛ", ["2098-02-28", "2098-03-07", "2098-03-14"], [4_490_000, 4_190_000, null],
    { extra: { ...on(["Корвани"]), ...page("korvani"), website_departure_availability: [{ date: "2098-02-28", status: "SOLD_OUT", seatsLeft: null }, { date: "2098-03-07", status: "OPEN", seatsLeft: null }, { date: "2098-03-14", status: "OPEN", seatsLeft: null }] } }),
  trip("k4", "ДОРВИК – МЕЛДОР – 4 ХОТЫН АЯЛАЛ", ["2098-02-26", "2098-03-05"], [1_690_000, 1_390_000, null], { extra: { ...on(["Дорвик", "Мелдор"], "land"), ...page("four") } }),
  trip("k5", "МЕЛДОР ХОТЫН ЧӨЛӨӨТ АЯЛАЛ", ["2098-03-21"], [2_190_000, 1_890_000, null], { extra: { ...on(["Мелдор"]), ...page("free") } }),
  trip("k6", "НАРВИК ХОТЫН ЧӨЛӨӨТ АЯЛАЛ", ["2098-03-22"], [2_290_000, 1_990_000, null], { extra: { ...on(["Нарвик"]), ...page("free-two") } }),
];

test("the chats of 12-23: rows picked in words, dates, slips and an ad's child-age button", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  const { setAdContext } = await import("../src/lib/adContext");
  const turn = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  const said = async (sender: string, text: string) => textOf((await turn(sender, text)).sends);
  const fromAd = (sender: string, ...tripIds: string[]) => setAdContext(sender, { adId: "990003", tripIds });
  /** The list, and the trip its row `n` names. */
  const listed = async (sender: string, n: number) => {
    const list = await said(sender, "Малио аялал");
    const name = new RegExp(`(?:^|\\n)${n}\\. ([^\\n·]+)`, "u").exec(list)?.[1].trim();
    assert.ok(name, list);
    return name;
  };
  try {
    await context.test("«2 зүгээр санагдаж байна, шууд нислэгтэй юу» is row 2 and the question about it", async () => {
      harness.catalog([["s1", "СЭЛВОРА НУУРЫН АЯЛАЛ", "2098-03-05"], ["s2", "СЭЛВОРА УУЛЫН АЯЛАЛ", "2098-03-06"], ["s3", "СЭЛВОРА ЦӨЛИЙН АЯЛАЛ", "2098-03-07"]]
        .map(([id, name, date]) => trip(id, name, [date], [2_000_000, 1_500_000, null], { extra: on(["Сэлвора"], id === "s3" ? "land" : "direct_flight") })));
      const list = await said("liked", "Сэлвора аялал");
      assert.match(list, /2\. СЭЛВОРА УУЛЫН[\s\S]*3\. СЭЛВОРА ЦӨЛИЙН/u, list);
      const reply = await said("liked", "2 зүгээр санагдаж байна, шууд нислэгтэй юу");
      assert.match(reply, /УУЛЫН[\s\S]*Шууд нислэгтэй/u, reply);
      assert.doesNotMatch(reply, /НУУРЫН/u, reply);
      await said("by-land", "Сэлвора аялал");
      assert.match(await said("by-land", "3 зүгээр санагдаж байна, шууд нислэгтэй юу"), /НУУРЫН[\s\S]*УУЛЫН/u);
      harness.catalog(catalogue());
    });
    await context.test("«2 иын хөтөлбөр үзье» is row 2's programme", async () => {
      await listed("ordinal", 2);
      assert.match(await said("ordinal", "2 иын хөтөлбөр үзье"), /uudamtravel|\/trips\//iu);
    });
    await context.test("«Аль алийг нь үзчихье» answers both rows", async () => {
      await listed("both", 2);
      const reply = await said("both", "Аль алийг нь үзчихье");
      assert.match(reply, /ШИНЭ ОНЫ ТАРВИНА/iu, reply);
      assert.match(reply, /ШУУД НИСЛЭГТЭЙ/iu, reply);
    });
    await context.test("«xutulbur xarii» under a list sends the programmes", async () => {
      await listed("latin", 2);
      const reply = await said("latin", "Xutulbur xarii");
      assert.equal((reply.match(/\/trips\//gu) ?? []).length, 2, reply);
    });
    await context.test("«3.14 өдөр / 2 хүн» under a trip is the 14th for two", async () => {
      await said("day", "Корвани арлын аялал");
      assert.match(await said("day", "3.14 өдөр\n2 хүн"), /8,980,000/u);
    });
    for (const [index, text] of ["2-28 аялал байгаа юу", "2.28 d 2tom 3 huuhed"].entries()) {
      await context.test(`«${text}» from an ad whose trip is full that day: said, with its other days`, async () => {
        await fromAd(`full${index}`, "k3");
        const reply = await said(`full${index}`, text);
        assert.match(reply, /дүүрсэн/u, reply);
        assert.match(reply, /3 сарын 7|3\/7/u, reply);
      });
    }
    await context.test("«4hotiin aylal» is the trip with that in its name", async () => {
      assert.match(await said("cities", "4hotiin aylal"), /4 ХОТЫН АЯЛАЛ/iu);
    });
    await context.test("«chuluut aylal» is «чөлөөт аялал»", async () => {
      assert.match(await said("free", "3sard chuluut aylal bgayu"), /ЧӨЛӨӨТ/iu);
    });
    await context.test("«Vel Mora Maliu аялал»: a place one vowel off, beside another place of the same trip", async () => {
      const reply = await said("slip", "Vel Mora Maliu аялал хэдэнд гарах вэ");
      assert.match(reply, /МАЛИО/iu, reply);
    });
    await context.test("«Корнави» is «Корвани» with its letters swapped", async () => {
      assert.match(await said("swap", "Корнави аялал байгаа юу? 2 том хүн үнэ хэд вэ?"), /КОРВАНИ/iu);
    });
    await context.test("the ad button «Хүүхдийн насны хязгаар» never asks which trip: staff are told, the child's age is asked", async () => {
      await fromAd("age", "k1");
      const { sends, leads } = await turn("age", "Хүүхдийн насны хязгаар ямар байна?");
      const reply = textOf(sends);
      assert.match(reply, /ШИНЭ ОНЫ ТАРВИНА/iu, reply);
      assert.match(reply, /хэдэн настай/u, reply);
      assert.doesNotMatch(reply, /₮|Аль аял/u, reply);
      assert.equal(leads.length, 1);
    });
  } finally {
    await harness.close();
  }
});

test("a «from» price is the lowest of the days on sale, also when one day has its own dearer row", () => {
  const now = new Date("2098-02-01T00:00:00Z");
  assert.equal(lowestAdultFareFrom(catalogue()[1], null, now)?.amount, 3_790_000);
  assert.equal(lowestAdultFareFrom(catalogue()[1], ["2098-03-04"], now)?.amount, 3_990_000);
});

test("a city a trip only passes through does not make another trip «ижил чиглэлд»", () => {
  const trips = catalogue();
  assert.deepEqual(sameDirectionTrips(trips[0], trips, null, new Date("2098-02-01T00:00:00Z")).map((found) => found.trip.id), ["k2"]);
});

test("ordinary words and correct places are never «corrected»", () => {
  for (const text of ["Корвани аялал", "Малио хот", "Маргааш ярья", "Корваниас нисэх үү", "medeelel avya"]) assert.equal(slippedPlaces(text, catalogue()), null, text);
});
