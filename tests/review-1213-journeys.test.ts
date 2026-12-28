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

// Facebook's suggested-question buttons send one sentence letter for letter. «Can I pay by loan?» arrived nine times in
// three days and was met with silence (a staff lead each time), while staff typed the same answer by hand.
test("a question staff saved an answer to gets that answer word for word, with no model call; other wording and a short saved question do not", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([trip("l1", "ЛУМИА ХОТЫН АЯЛАЛ", ["2098-02-10"], [1_900_000, 1_700_000, null])]);
  const question = "Аяллын төлбөрийг хэсэгчлэн эсвэл зээлээр төлж болох уу?";
  const answer = "Болно. Кардан, Вэлмор аппаар хувааж төлөх боломжтой.";
  const leadsOf = (sender: string) => harness.leads.filter((lead) => lead.sender_id === sender);
  try {
    // Nothing saved: the bot does not know, says nothing, and staff get the question (the rule that stays).
    const before = await harness.turn("faq0", question, { unavailable: true });
    assert.deepEqual(before.sends, [], "no saved answer: silence");
    assert.equal(leadsOf("faq0").length, 1, "and a staff lead");

    harness.settings({ faq: [{ question, answer }, { question: "Үнэ хэд вэ?", answer: "Үнэ аялал бүрд өөр." }] });
    for (const [index, typed] of [question, "аяллын төлбөрийг хэсэгчлэн эсвэл зээлээр төлж болох уу", "  Аяллын төлбөрийг хэсэгчлэн, эсвэл зээлээр төлж болох уу ?? "].entries()) {
      const tapped = await harness.turn(`faq${index + 1}`, typed, { unavailable: true });
      assert.deepEqual(tapped.sends.map((send) => send.text), [answer], `«${typed}»: the staff's own words`);
      assert.equal(tapped.modelCalls, 0, "no model was asked");
      assert.equal(leadsOf(`faq${index + 1}`).length, 0, "answered: no hand-off lead");
    }
    // A short saved question never takes a message: «үнэ хэд вэ» under a trip is that trip's price.
    await harness.turn("faq9", "Лумиа аялал", { unavailable: true });
    const price = textOf((await harness.turn("faq9", "Үнэ хэд вэ?", { unavailable: true })).sends);
    assert.doesNotMatch(price, /аялал бүрд өөр/u, price);
    assert.match(price, /1,900,000/u, price);
  } finally {
    harness.settings({});
    await harness.close();
  }
});

// Live 12-11: «what trips are there» → a numbered list; «Medeelel» → «Аль аялал вэ?»; «2» → silence. The model had read
// «Medeelel» as "no trip meant", which dropped the list the bot's own question was about.
for (const [label, reading] of [["no trip meant", { certainty: "none", intent: "other", topics: [] }], ["a catalogue ask", { certainty: "none", intent: "catalog" }], ["a trip ask", { certainty: "none", intent: "trip" }]] as const) {
  test(`«2» after «Medeelel» → «Аль аялал вэ?» picks row 2 of the list above it (the model read it as ${label})`, async (context: TestContext) => {
    const harness = await conversationGateHarness(context);
    harness.catalog(["ЛУМИА ХОТЫН АЯЛАЛ", "КОРВИН АЯЛАЛ", "ВЭЛМОР ЭРГИЙН АЯЛАЛ", "НОРВЕЛ ХОТЫН АЯЛАЛ", "КАЛДОР ХОТЫН АЯЛАЛ"]
      .map((name, index) => trip(`t${index}`, name, [`2098-02-1${index}`], [1_900_000 + index * 100_000, 1_700_000, null])));
    const say = (text: string, model: Parameters<typeof harness.turn>[2]) => harness.turn("which", text, model, undefined, { platform: "facebook" });
    try {
      const list = textOf((await say("Yamar yamar aylal bgan", { certainty: "none", intent: "catalog" } as never)).sends);
      const second = /2\. ([^\n·]+)/u.exec(list)?.[1].trim();
      assert.ok(second, list);
      assert.equal(textOf((await say("Medeelel", reading as never)).sends).trim(), "Ямар аялал сонирхож байна вэ? Чиглэл эсвэл явах сараа бичээрэй 😊");
      const picked = await say("2", reading as never);
      assert.ok(textOf(picked.sends).includes(second), `row 2 (${second}), not silence: «${textOf(picked.sends)}»`);
      assert.equal(picked.leads.length, 0, "answered: no hand-off");
    } finally {
      await harness.close();
    }
  });
}

// A number with no list above it still means nothing to the bot: silence and a staff lead (unchanged).
test("«Аль аялал вэ?» with no list above it: a number typed next is still not a pick", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([trip("l1", "ЛУМИА ХОТЫН АЯЛАЛ", ["2098-02-10"], [1_900_000, 1_700_000, null]), trip("k", "КОРВИН АЯЛАЛ", ["2098-02-16"], [2_500_000, 2_300_000, null])]);
  try {
    const none = { certainty: "none", intent: "other", topics: [] } as never;
    assert.equal(textOf((await harness.turn("nolist", "Medeelel", none)).sends).trim(), "Ямар аялал сонирхож байна вэ? Чиглэл эсвэл явах сараа бичээрэй 😊");
    const number = await harness.turn("nolist", "2", none);
    assert.deepEqual(number.sends, []);
    assert.equal(number.leads.length, 1);
  } finally {
    await harness.close();
  }
});

// Live 12-13: under a trip a family wrote «8 nas ohin / 12 nas ohin / 2 tom hun» (girls of 8 and 12, two adults) and got
// silence: «охин» was not a child word, so the 12 was taken for an adult's own age and the party was left unread.
test("a family written as «N nas ohin … 2 tom hun» under a trip gets its total, not silence", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([trip("f", "КОРВИН ХОТЫН АЯЛАЛ", ["2098-02-16"], [3_000_000, 2_000_000, 500_000])]);
  try {
    for (const [index, words] of ["8 nas ohin / 12 nas ohin / 2 tom hun", "2 том хүн, 14 настай охин, 9 настай хүү", "том хүн 3 хүүхэд 1"].entries()) {
      await harness.turn(`fam${index}`, "korvin hotiin aylal", { unavailable: true });
      const { sends, leads } = await harness.turn(`fam${index}`, words, { unavailable: true });
      const said = textOf(sends);
      assert.match(said, /11,000,000₮/u, `three adult fares and one child fare for «${words}»: «${said}»`);
      assert.equal(leads.length, 0, "answered, so no hand-off");
    }
  } finally {
    await harness.close();
  }
});
