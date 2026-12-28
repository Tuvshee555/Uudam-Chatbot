/** Which trips an ad sells, read from what its picture prints (adTrips.ts, adContext.ts tripsOfAd). Invented ads and trips. */
import assert from "node:assert/strict";
import test from "node:test";
import { applyTestEnv } from "./helpers/env";
import { trip } from "./helpers/understandingRoutingFixtures";
import type { TravelTrip } from "../src/lib/travelTypes";

applyTestEnv();
const now = new Date("2098-02-01T04:00:00Z");
const on = (destination: string) => ({ extra: { transport_type: "direct_flight", destinations: [destination] } });
const trips = [
  trip("t1", "ТАРВИН АРЛЫН ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2098-02-25", "2098-03-04"], [5_290_000, 4_990_000, null], on("Тарвин")),
  trip("t2", "ЗУНЫ БАЯРЫН ТАРВИН АЯЛАЛ", ["2098-02-25"], [3_690_000, 3_190_000, null], { ...on("Тарвин"), duration_text: "10 өдөр 9 шөнө" }),
  trip("t3", "КОРВИН ХОТЫН АЯЛАЛ", ["2098-02-25"], [1_490_000, 1_190_000, null], on("Корвин")),
  trip("t4", "ЛОРНАН НУУРЫН АЯЛАЛ", ["2098-02-27"], [2_890_000, 2_590_000, null], on("Лорнан")),
] as unknown as TravelTrip[];

test("an ad's picture settles which trips it sells", async (context) => {
  const { matchAdTrips } = await import("../src/lib/adTrips");
  const { tripsOfAd } = await import("../src/lib/adContext");
  const ids = (text: string) => matchAdTrips(text, trips, now)?.trips.map((own) => own.id) ?? null;

  await context.test("two trips to one place on one day: the printed fare decides", () => {
    assert.deepEqual(ids("ЗУНААР ТАРВИНД УГТААРАЙ 2/25 Том хүн 3,690,000₮ Хүүхэд 3,190,000₮"), ["t2"]);
    assert.deepEqual(ids("ТАРВИН 2/25 Том хүн 5,290,000₮ Хүүхэд 4,990,000₮"), ["t1"]);
  });
  await context.test("a table of several trips is all of them", () => {
    assert.deepEqual(ids("ТАРВИН 2/25 3,690,000₮ 3,190,000₮ КОРВИН 2/25 1,490,000₮ ЛОРНАН 2/27 2,890,000₮")?.sort(), ["t2", "t3", "t4"]);
  });
  await context.test("an old fare still finds the trip by its day and length, and is flagged", () => {
    const match = matchAdTrips("ЗУНЫ БАЯРЫН ТАРВИН АЯЛАЛ 2/25 10 өдөр 9 шөнө 3,590,000₮", trips, now);
    assert.equal(match?.trips[0].id, "t2");
    assert.equal(match?.priceDiffers, true);
  });
  await context.test("a place no trip goes to, or only a place two trips share, settles nothing", () => {
    assert.equal(ids("ФАЛДЕН ХОТ 2/25 3,690,000₮"), null);
    assert.equal(ids("ТАРВИН АРАЛ РУУ АЯЛЦГААЯ"), null);
  });
  await context.test("an ad keeps the trip it was matched to when its printed day or fare is gone, while that trip is on sale", () => {
    const ad = { title: 'Post: "ДУЛААН ОРОНД ШУУД НИСЛЭГТЭЙ АЯЛАЛ"', imageText: "ТАРВИН 2/18 Том хүн 5,090,000₮", staffTripIds: [], trips, now };
    assert.equal(tripsOfAd(ad).trips.length > 1, true, "the picture fits nothing now: the kind of trip it advertises");
    assert.deepEqual(tripsOfAd({ ...ad, earlierTripId: "t1" }), { trips: [trips[0]], priceDiffers: false, by: "earlier" });
    const ended = trips.map((own) => own.id === "t1" ? { ...own, departure_dates: ["2098-01-10"] } as TravelTrip : own);
    assert.notEqual(tripsOfAd({ ...ad, trips: ended, earlierTripId: "t1" }).by, "earlier", "a trip with no departure left is not offered");
    assert.deepEqual(tripsOfAd({ ...ad, imageText: "ТАРВИН 2/25 Том хүн 3,690,000₮", earlierTripId: "t1" }).trips.map((own) => own.id), ["t2"], "what the picture proves today wins");
  });
  await context.test("staff's own choice wins, a closed trip falls back to the picture", () => {
    const ad = { title: "", imageText: "ТАРВИН 2/25 Том хүн 3,690,000₮", trips, now };
    assert.deepEqual(tripsOfAd({ ...ad, staffTripIds: ["t4"] }).trips.map((own) => own.id), ["t4"]);
    const closed = trips.map((own) => own.id === "t4" ? { ...own, status: "archived" } as TravelTrip : own);
    assert.equal(tripsOfAd({ ...ad, trips: closed, staffTripIds: ["t4"] }).by, "picture");
  });
});

test("only Facebook's own picture servers are fetched for an ad", async () => {
  const { adPictureUrl } = await import("../src/lib/adStore");
  const of = (photo_url: string) => adPictureUrl({ ad_id: "990001", ads_context_data: { photo_url } });
  assert.ok(of("https://scontent.xx.fbcdn.net/v/a.jpg"));
  for (const bad of ["http://scontent.xx.fbcdn.net/a.jpg", "https://fbcdn.net.example.com/a.jpg", "https://example.com/a.jpg", "http://169.254.169.254/", "not a link"]) assert.equal(of(bad), null, bad);
});

test("an ad's title reads as a person would say it", async () => {
  const { adDestination, adTitle } = await import("../src/lib/adOverviewTypes");
  assert.equal(adTitle('Post: "🌴 **ТАРВИН** –  АЯЛАЛ"'), "🌴 ТАРВИН – АЯЛАЛ");
  assert.equal(adTitle("Ongoing messages ad Fixture", "ТАРВИН 2/25"), "ТАРВИН 2/25");
  assert.equal(adTitle("Ongoing messages ad Fixture"), "Байнгын чат зар");
  assert.equal(adDestination("123_456"), "https://www.facebook.com/123_456");
  assert.equal(adDestination("javascript:alert(1)"), null);
});
