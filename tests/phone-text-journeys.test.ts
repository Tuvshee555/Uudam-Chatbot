import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { linesAboutTheAskedItem } from "../src/lib/includedItems";
import { readableTripName } from "../src/lib/tripNameText";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { day, textOf, trip } from "./helpers/understandingRoutingFixtures";

/**
 * The bot's texts as read on a phone (owner, 2026-12-12: "the texts are really bad … on a phone it feels like reading a
 * book"). Each journey is the shape of that day's test chat. Every town, trip, price and date is invented.
 */
const days = Array.from({ length: 3 }, (_, i) => day(i + 1, `ӨДӨР ${i + 1}`, `Хөтөлбөр ${i + 1} (invented).`));
const island = (n: number) => ["НЭГ", "ХОЁР", "ГУРАВ", "ДӨРӨВ", "ТАВ", "ЗУРГАА", "ДОЛОО"].slice(0, n).map((word, i) =>
  trip(`pt${i + 1}`, `ВЕЛМОРА АРЛЫН АЯЛАЛ – ${word} КАЛДАРА`, [`2098-03-${String(10 + i * 3)}`], [1_000_000 + i * 100_000, 900_000, null],
    { extra: { transport_type: "direct_flight", aliases: [], itinerary_days: days, website_slug: `pt${i + 1}`, website_published: true,
      included_items: ["Зочид буудал", "Халуун рашааны тасалбар", "Өглөөний цай"], excluded_items: ["Даатгал", "Оройн зоог"] } }));

async function chat(context: TestContext, count = 7) {
  const harness = await conversationGateHarness(context, { env: { TRIP_CARDS: "on" } });
  process.env.TRIP_CARDS = "on";
  harness.catalog(island(count));
  harness.storeTripCovers(island(count).map((entry) => entry.id));
  const say = (sender: string, text: string, model: Parameters<typeof harness.turn>[2] = { unavailable: true }) =>
    harness.turn(sender, text, model, undefined, { platform: "facebook" });
  return { harness, say, close: async () => { delete process.env.TRIP_CARDS; await harness.close(); } };
}

test("a trip name is read in normal letters; words that are written in capitals stay", () => {
  assert.equal(readableTripName("ВЕЛМОРА АРЛЫН АЯЛАЛ – УБ-ААС ШУУД НИСЛЭГТЭЙ"), "Велмора арлын аялал – УБ-аас шууд нислэгтэй");
  assert.equal(readableTripName("КАЛДАРА хотын аялал МИАТ"), "Калдара хотын аялал МИАТ");
  assert.equal(readableTripName("Велмора хотын аялал VIP"), "Велмора хотын аялал VIP");
  assert.equal(readableTripName(""), "");
});

test("a trip list on a phone: normal letters, one short line per trip, one question", async (context) => {
  const { harness, say, close } = await chat(context);
  try {
    harness.refuseAlbums(); // The list as text: what goes out when neither its pages nor its cards can (listCovers.ts).
    harness.refuseCards();
    await say("ph1", "Велмора аялал");
    const sent = harness.rawSends.filter((send) => send.senderId === "ph1").map((send) => send.text);
    const list = sent.at(-1) ?? "";
    assert.match(list, /^1\. Велмора арлын аялал – Нэг Калдара · 1,000,000₮$/mu, list);
    assert.doesNotMatch(sent.join("\n"), /[А-ЯӨҮЁ]{4,}/u, `no shouting: ${sent.join("\n")}`);
    assert.equal((list.match(/Дугаарыг нь бичээрэй/gu) || []).length, 1, list);
    assert.ok(list.split("\n").every((line) => line.length <= 75), `no long line: ${list}`);
  } finally { await close(); }
});

test("the rows carry their dates only when the customer asked about time", async (context) => {
  const { harness, say, close } = await chat(context);
  try {
    harness.refuseAlbums(); // A page holds every date; the swipeable cards behind it show the asked ones.
    await say("ph2", "3 сард Велмора аялал байна уу");
    const cards = harness.carousels.find((sent) => sent.senderId === "ph2")?.cards ?? [];
    assert.match(cards.map((card) => card.subtitle).join("\n"), /3\/10|3 сарын 10/u, JSON.stringify(cards));
  } finally { await close(); }
});

test("a day typed under the date-less list («22нд») is the listed trip leaving that day", async (context) => {
  const { say, close } = await chat(context);
  try {
    await say("ph3", "Велмора аялал");
    const reply = await say("ph3", "22нд");
    const said = textOf(reply.sends);
    assert.match(said, /ТАВ КАЛДАРА/u, said);
    assert.doesNotMatch(said, /(?:НЭГ|ДОЛОО) КАЛДАРА/u, said);
  } finally { await close(); }
});

test("«3 7 9» under seven trips: 3 and 7 are answered, and the customer is told there is no 9", async (context) => {
  const { say, close } = await chat(context);
  try {
    await say("ph4", "Велмора аялал");
    const reply = await say("ph4", "3 7 9");
    const said = textOf(reply.sends);
    assert.match(reply.sends[0]?.text ?? "", /1–7[^\n]*\b9 дугаар байхгүй/u, said);
    assert.match(said, /ГУРАВ КАЛДАРА/u, said);
    assert.match(said, /ДОЛОО КАЛДАРА/u, said);
    assert.doesNotMatch(said, /НЭГ КАЛДАРА/u, said);
  } finally { await close(); }
});

test("«халуун рашаан орсон уу» is answered about that, not with the whole included list", async (context) => {
  const { say, close } = await chat(context, 1);
  const about = { certainty: "one", tripId: "pt1", topics: ["includes"] } as never;
  try {
    const reply = await say("ph5", "Велмора арлын аялалд халуун рашаан үнэдээ орсон уу", about);
    const said = textOf(reply.sends);
    assert.match(said, /Халуун рашааны тасалбар/u, said);
    assert.doesNotMatch(said, /Зочид буудал|Өглөөний цай|Оройн зоог/u, said);
  } finally { await close(); }
});

// Replay of 2026-12-12's test chat on the live catalogue: «halun rashaan orson uu» under the picked island trip was
// answered with ANOTHER trip, whose name holds the words, and its whole programme and lists.
test("«halun rashaan orson uu» under a picked trip is about that trip, not the trip named after hot springs", async (context) => {
  const { harness, say, close } = await chat(context, 3);
  harness.catalog([...island(3), trip("spring", "ЛУМАРА ХАЛУУН РАШААН ШИНЖИЛГЭЭТЭЙ АЯЛАЛ", ["2098-03-20"], [700_000, 600_000, null],
    { extra: { transport_type: "land", aliases: [], itinerary_days: days, included_items: ["Халуун рашаантай амралт"], excluded_items: [] } })]);
  try {
    for (const [index, model] of [{ unavailable: true }, { certainty: "one", tripId: "spring", topics: ["includes"] }].entries()) {
      const sender = `ph6-${index}`;
      await say(sender, "Велмора аялал");
      await say(sender, "2", { unavailable: true });
      const reply = await say(sender, "halun rashaan orson uu", model as never);
      const said = textOf(reply.sends);
      assert.doesNotMatch(said, /ЛУМАРА/u, said);
      assert.match(said, /Халуун рашааны тасалбар/u, `${index}: ${said}`);
      assert.doesNotMatch(said, /Зочид буудал/u, said);
      // A destination named in the same kind of question is still that destination's trip.
      const named = await say(sender, "Лумара халуун рашаан орсон уу", { certainty: "one", tripId: "spring", topics: ["includes"] } as never);
      assert.match(textOf(named.sends), /ЛУМАРА/u, textOf(named.sends));
    }
  } finally { await close(); }
});

test("an inclusion question that names no listed item keeps the whole list", () => {
  const included = ["Зочид буудал", "Өглөөний цай"], excluded = ["Даатгал"];
  assert.deepEqual(linesAboutTheAskedItem(included, excluded, "Үнэд юу орсон бэ"), { included, excluded });
  assert.deepEqual(linesAboutTheAskedItem(included, excluded, "даатгал орсон уу"), { included: [], excluded: ["Даатгал"] });
});

test("the programme of a trip with no web page: one short line per day, not every day's whole text", async (context) => {
  const { harness, say, close } = await chat(context, 1);
  const long = "Өглөөний цайны дараа хотын төвөөр зугаалж, орой нь далайн эргээр алхана. ".repeat(6);
  harness.catalog([trip("noweb", "ЛУМАРА УУЛЫН АЯЛАЛ", ["2098-03-20"], [700_000, 600_000, null],
    { extra: { transport_type: "land", aliases: [], itinerary_days: [1, 2, 3, 4].map((n) => day(n, `ЛУМАРА – КАЛДАРА ${n}`, long)) } })]);
  try {
    const said = textOf((await say("ph7", "Лумара уулын аяллын хөтөлбөр", { certainty: "one", tripId: "noweb", topics: ["program"] } as never)).sends);
    assert.match(said, /1-р өдөр: Лумара – Калдара 1/u, said);
    assert.match(said, /4-р өдөр: Лумара – Калдара 4/u, said);
    assert.doesNotMatch(said, /далайн эргээр алхана/u, said);
  } finally { await close(); }
});
