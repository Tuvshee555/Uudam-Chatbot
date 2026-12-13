/**
 * The owner's own test in Messenger, 2026-12-13, as journeys. Every place, trip, price and date is invented.
 */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { conversationGateHarness, type FixtureTrip } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

// «<city> aylal hari» (show me): an ENDED trip's name began like «hari», so the message named a place no open trip has,
// and the customer got silence, twice. The same words in Cyrillic, and «ilgee», went the same way.
for (const [index, ask] of ["lumia aylal hari", "lumia aylal haria", "Лумиа аялал хариа", "лумиа аялал харыыы", "lumia aylal ilgee"].entries()) {
  test(`«${ask}» shows the trips to that city, also when an ended trip's name begins like the verb`, async (context: TestContext) => {
    const harness = await conversationGateHarness(context);
    harness.catalog([
      trip("l1", "ЛУМИА ХОТЫН АЯЛАЛ", ["2098-02-10"], [1_900_000, 1_700_000, null]),
      trip("l2", "ЛУМИА ХОТЫН ЧӨЛӨӨТ АЯЛАЛ", ["2098-02-20"], [1_500_000, 1_300_000, null]),
      trip("k", "КОРВИН АЯЛАЛ", ["2098-02-16"], [2_500_000, 2_300_000, null]),
      trip("gone", "ОРСИН – ХАРИЛМОР – ИЛГЭЭРИН АЯЛАЛ", ["2097-11-16"], [1_100_000, 900_000, null], { status: "archived", extra: { aliases: ["Harilmor", "Ilgeerin"] } } as never),
    ]);
    try {
      const { sends } = await harness.turn(`sh${index}`, ask, { certainty: "several", trips: ["T1", "T2"], intent: "catalog" } as never);
      const said = textOf(sends);
      assert.match(said, /ЛУМИА ХОТЫН АЯЛАЛ|Лумиа хотын аялал/u, `the city's trips, not silence: «${said}»`);
      assert.doesNotMatch(said, /корвин|харилмор/iu, said);
    } finally {
      await harness.close();
    }
  });
}

// A place only an ended trip has is still not answered with other trips (placeCoverage.ts keeps its job).
test("«<city> <a place only an ended trip had> aylal» is still not answered with the city's trips", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("l1", "ЛУМИА ХОТЫН АЯЛАЛ", ["2098-02-10"], [1_900_000, 1_700_000, null]),
    trip("gone", "ХАРИЛМОР АЯЛАЛ", ["2097-11-16"], [1_100_000, 900_000, null], { status: "archived", extra: { aliases: ["Harilmor"] } } as never),
  ]);
  try {
    const said = textOf((await harness.turn("gone1", "lumia harilmor aylal", { unavailable: true })).sends);
    assert.doesNotMatch(said, /1,900,000/u, `not sold as the trip asked for: «${said}»`);
  } finally {
    await harness.close();
  }
});

// The customer had seen the trip's picture earlier that day, asked for the list again and tapped the trip: the answer
// came with a link and no picture.
test("a trip picked from a list brings its page again, also when the page came earlier the same day; its link is not repeated", async (context: TestContext) => {
  const harness = await conversationGateHarness(context, { env: { TRIP_CARDS: "on" } });
  process.env.TRIP_CARDS = "on";
  const made = (id: string, name: string) => {
    const base = trip(id, name, ["2098-03-06", "2098-03-20"], [1_391_000, 1_191_000, null]) as unknown as { extra: Record<string, unknown> };
    return { ...base, extra: { ...base.extra, customer_visible: true, website_slug: id, website_published: true } } as unknown as FixtureTrip;
  };
  harness.catalog([made("velmor", "ВЭЛМОР ЭРГИЙН АЯЛАЛ"), made("velmor2", "ВЭЛМОР АРЛЫН ЧӨЛӨӨТ АЯЛАЛ"), made("norvel", "НОРВЕЛ ХОТЫН АЯЛАЛ")]);
  const pagesOf = () => harness.images.filter((image) => image.senderId === "again" && !new URL(image.url).searchParams.get("list")).map((image) => new URL(image.url).searchParams.get("id"));
  const say = (text: string, model: Parameters<typeof harness.turn>[2] = { unavailable: true }) => harness.turn("again", text, model, undefined, { platform: "facebook" });
  try {
    await say("Вэлмор аялал");
    const first = await say("1");
    const [shown] = pagesOf();
    assert.ok(shown, `the pick brought its page: ${textOf(first.sends)}`);
    await say("Вэлмор аялал");
    const again = await say("1");
    assert.deepEqual(pagesOf(), [shown, shown], `picked again, shown again: ${textOf(again.sends)}`);
    assert.ok((textOf(again.sends).match(/\/trips\//gu) ?? []).length <= 1, textOf(again.sends));
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});
