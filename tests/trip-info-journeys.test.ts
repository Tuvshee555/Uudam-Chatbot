/**
 * Owner's own Messenger test, 2026-12-03, replayed with invented trips:
 *   - a general "aylaliin medeelel awya" hours after a tap was answered with the tapped trip's bare link;
 *   - a misspelled place in "<place> giin aylalin medeelel awya" was answered with the tapped trip too.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness, type FixtureTrip } from "./helpers/conversationGateHarness";

const trip = (id: string, name: string, aliases: string[]) => ({
  id, route_name: name, operator_name: "Fixture agency", category: "Аялал", adult_price: 1_391_000, child_price: 1_191_000, infant_price: 351_000,
  currency: "MNT", status: "active", duration_text: "9 өдөр 8 шөнө", departure_dates: ["2098-03-06", "2098-03-20"], seats_total: 20, seats_left: 10,
  has_food: null, hotel: "", photo_urls: [], notes: "", source_description: "",
  extra: { customer_visible: true, aliases, age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-23 сар" }, website_slug: id, website_published: true },
} as unknown as FixtureTrip);

test("trip information: an old tap and a misspelled place", async (context) => {
  const harness = await conversationGateHarness(context, { env: { TRIP_CARDS: "on" } });
  process.env.TRIP_CARDS = "on";
  harness.catalog([trip("velmor", "ВЭЛМОР ДАЛАЙН ЭРГИЙН АЯЛАЛ", ["Вэлмор"]), trip("dorlan", "ДОРЛАНЖИАБЭ УУЛЫН АЯЛАЛ", ["Дорланжиабэ", "Дорланжабэ"]),
    trip("dorlan-b", "ДОРЛАНЖИАБЭ – КЭСТРИН ХОСОЛСОН АЯЛАЛ", ["Дорланжиабэ"])]);
  const say = (sender: string, text: string, model: Parameters<typeof harness.turn>[2]) => harness.turn(sender, text, model, undefined, { platform: "facebook" });
  const tap = (sender: string) => say(sender, "ВЭЛМОР ДАЛАЙН ЭРГИЙН АЯЛАЛ үнэ хэд вэ", { certainty: "one", tripId: "T1", topics: ["price"] });
  const picturesOf = (sender: string) => harness.images.filter((image) => image.senderId === sender);
  const said = (turn: { sends: Array<{ text: string }> }) => turn.sends.map((send) => send.text).join("\n");
  try {
    await context.test("hours after a tap, «аяллын мэдээлэл» is a fresh question", async () => {
      await tap("info-old");
      const before = picturesOf("info-old").length;
      context.mock.timers.tick(3 * 3_600_000);
      for (const text of ["aylaliin medeelel awya", "аяллын мэдээлэл авъя"]) {
        const turn = await say("info-old", text, { certainty: "one", tripId: "T1", topics: ["program"] });
        assert.match(said(turn), /Ямар чиглэлд/u);
        assert.doesNotMatch(said(turn), /\/trips\/|ВЭЛМОР/u);
      }
      assert.equal(picturesOf("info-old").length, before);
    });
    await context.test("right after the tap it is still that trip: its name, its link and its pictures as one message", async () => {
      await tap("info-now");
      const before = picturesOf("info-now").length;
      const turn = await say("info-now", "aylaliin medeelel awya", { certainty: "one", tripId: "T1", topics: ["program"] });
      assert.match(said(turn), /ВЭЛМОР[^\n]*\n+https:\/\/uudamtravel\.mn\/trips\/velmor/u, "never a bare link");
      const pictures = picturesOf("info-now").slice(before);
      assert.equal(pictures.length, 2);
      assert.equal(new Set(pictures.map((image) => image.message)).size, 1);
    });
    await context.test("a misspelled place is that place, not the tapped trip", async () => {
      for (const [index, text] of ["dorlanjabue giin aylalin medeelel awya", "dorlanjabi aylal", "дорланжиабүгийн аяллын мэдээлэл"].entries()) {
        const sender = `info-typo-${index}`;
        await tap(sender);
        const turn = await say(sender, text, { certainty: "one", tripId: "T1", place: "Дорланжиабэ", topics: ["program"] } as never);
        assert.match(said(turn), /ДОРЛАНЖИАБЭ/u, text);
        assert.doesNotMatch(said(turn), /ВЭЛМОР|\/trips\/velmor/u, text);
      }
    });
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});

test("respelling touches long place words only, never ordinary ones or a guess between two places", async () => {
  const { respelledPlaces } = await import("../src/lib/placeLikeTokens");
  const trips = [trip("a", "ДОРЛАНЖИАБЭ УУЛЫН АЯЛАЛ", ["Дорланжабэ"]), trip("b", "КЭСТРИН ХОТ", []), trip("c", "КЭСТРАН АРАЛ", []), trip("d", "ТЭНГЭРИЙН ШАТ", [])] as never;
  assert.match(respelledPlaces("dorlanjabue giin aylal", trips) ?? "", /дорланжиабэ|дорланжабэ/u);
  for (const text of ["aylaliin medeelel awya", "үнэ хэд вэ хүүхэдтэй явах", "kestron hot", "dorlan", "Баярлалаа сайхан амраарай", "тэнгисийн эрэг", "захиалга өгөх гэсэн юм"]) {
    assert.equal(respelledPlaces(text, trips), null, text);
  }
});
