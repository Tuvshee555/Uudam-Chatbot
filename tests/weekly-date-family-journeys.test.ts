/**
 * Live 2026-12-20: a family came from the ad of a trip that leaves every Sunday and wrote its place, two days and
 * «4uulee … 13nastai 2 huuhedtei». They were answered about another country's trip that only passes through that place
 * (the only one with the day written out), with the fare of children under 11, and asked how many adults there were.
 * Every trip is invented.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { trip } from "./helpers/understandingRoutingFixtures";
import { requestedPassengersFromText } from "../src/lib/tripRequest";

const open = (date: string, status = "OPEN") => ({ date, status, seatsLeft: null });
const tier = (label: string, price: number) => ({ label: `Хүүхэд ${label}`, price, currency: "MNT", age_range: label });
const weekly = () => trip("sunday", "КОРВИН – ЛОРНАН – 4 ХОТЫН АЯЛАЛ", ["Ням гараг бүр"], [1_690_000, 1_490_000, null], { extra: {
  destinations: ["Корвин", "Лорнан"], website_departure_availability: [open("2098-02-09"), open("2098-02-16", "CANCELLED"), open("2098-02-23")],
  price_groups: [{ label: "Үнэ", dates: [], adult_price: 1_690_000, child_price: 1_490_000, passenger_prices: [tier("2086-2087 он", 1_490_000), tier("2088-2095 он", 1_390_000)] }],
} });
const through = () => trip("through", "ТАРВИН АЯЛАЛ – КОРВИН – ТАРВИН", ["2098-02-09", "2098-02-16"], [3_790_000, 3_350_000, null], { extra: { destinations: ["Корвин", "Тарвин"], age_rules: { child: "11 наснаас доош" } } });
const FAMILY = "2sariin 8,9nd Korvin aylald 4uulee yavmaar bgn..13nastai 2 huuhedtei";

test("a family, a weekly trip and a day", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([weekly(), through()]);
  const { setAdContext } = await import("../src/lib/adContext");
  const say = async (sender: string, text: string) => (await harness.turn(sender, text, { unavailable: true })).sends.map((send) => send.text).join("\n");
  try {
    await context.test("from the ad: the advertised trip, four people's total, no question already answered", async () => {
      await setAdContext("ad", { adId: "1", tripIds: ["sunday"] });
      const reply = await say("ad", FAMILY);
      assert.match(reply, /6,760,000₮/u, reply);
      assert.match(reply, /13 настай хүүхэд том хүний үнээр/u);
      assert.doesNotMatch(reply, /Тарвин|3,350,000|1,490,000|Хэдэн том хүн/iu);
    });
    await context.test("without the ad: both trips leaving that day are listed", async () => {
      const reply = await say("plain", FAMILY);
      assert.match(reply, /4 хотын/iu, reply);
      assert.match(reply, /Тарвин/iu);
    });
    await context.test("a Sunday the website has cancelled is not offered for the weekly trip", async () => {
      assert.doesNotMatch(await say("closed", "2 сарын 16-нд Корвин аялал"), /1,690,000/u);
    });
    await context.test("an age between two birth-year tiers: every fare with its years, never a guess", async () => {
      await setAdContext("edge", { adId: "1", tripIds: ["sunday"] });
      const reply = await say("edge", "2 сарын 9-нд Корвин 4үүлээ 12 настай 2 хүүхэдтэй хэд вэ");
      for (const part of ["1,690,000", "1,490,000", "2086-2087"]) assert.ok(reply.includes(part), `${part}: ${reply}`);
      assert.doesNotMatch(reply, /Нийт/u);
    });
  } finally {
    await harness.close();
  }
});

test("who travels, as families write it", () => {
  const party = (text: string) => requestedPassengersFromText(text).map((row) => `${row.count}${row.kind}${row.age ?? ""}`).join(" ");
  assert.equal(party("4үүлээ 8 настай 2 хүүхэдтэй"), "2adult 1child8 1child8");
  assert.equal(party("Эхнэр бид 2 хүүхдүүдтэйгээ 4үүлээ явна"), "", "children who were not counted are never taken for adults");
  assert.equal(party("4үүлээ, 2 том хүн 2 хүүхэд"), "2adult 2child", "counted adults are not counted twice");
});
