/** The chat of 2027-01-01 that met silence, in the shape it was typed. Every place, trip, price and date is invented. */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { slippedPlaces } from "../src/lib/placeLikeTokens";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const start = async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("g1", "ХОРВЕНТ ЧӨЛӨӨТ АЯЛАЛ", ["2098-02-14"], [1_990_000, 1_790_000, null], { extra: { transport_type: "direct_flight", destinations: ["Хорвент"] } }),
    trip("g2", "ДОРВИК – МЕЛДОР АЯЛАЛ", ["2098-02-14"], [990_000, 890_000, null], { extra: { transport_type: "land", destinations: ["Дорвик", "Мелдор"] } }),
  ]);
  return async (sender: string, text: string) => textOf((await harness.turn(sender, text, {}, undefined, { platform: "facebook" })).sends);
};

test("a place whose first sound Russian writes as «г» is the catalogue's own place", async (context) => {
  const said = await start(context);
  for (const [index, asked] of ["Горвент чөлөөт аялал хэд вэ", "горвент аялал хэд вэ", "Горвентын аялал үнэ", "Горвентод аялал хэд вэ", "Горвентоор аялах үнэ хэд вэ"].entries()) {
    const reply = await said(`russian-${index}`, asked);
    assert.match(reply, /1,990,000₮/u, asked);
    assert.doesNotMatch(reply, /990,000₮[\s\S]*МЕЛДОР/u, asked);
  }
});

test("a place not sold stays unanswered, however it is spelled", async (context) => {
  const said = await start(context);
  assert.doesNotMatch(await said("unknown", "Гандвик аялал хэд вэ"), /₮/u);
});

test("an everyday word is never corrected into a place one slip away", () => {
  const trips = [trip("e1", "САЙНХА АЯЛАЛ", ["2098-02-14"], [1_990_000, 1_790_000, null], { extra: { destinations: ["Сайнха"] } }),
    trip("e2", "САНЛА АЯЛАЛ", ["2098-02-14"], [1_490_000, 1_290_000, null], { extra: { destinations: ["Санла", "Дорвик"] } }),
    trip("e3", "ХАТЭН АЯЛАЛ", ["2098-02-14"], [1_490_000, 1_290_000, null], { extra: { destinations: ["Хатэн", "Мелдор"] } })] as never;
  for (const said of ["7 хоног яг сайхан амарч байгаад ирэх", "yag saihan amraad ireh", "сайхнаа амраад ирэх", "яг саихан амарч ирэх", "yag saihnaa amraad ireh", "yag sayhan amraad ireh",
    "Дорвик явах санал байна уу", "Мелдор явах хатан хүн"]) assert.equal(slippedPlaces(said, trips), null, said);
  const chinese = [trip("e5", "ХЕМЖОУ АЯЛАЛ", ["2098-02-14"], [1_490_000, 1_290_000, null], { extra: { destinations: ["Хемжоу"] } }),
    trip("e6", "ШАНИХА АЯЛАЛ", ["2098-02-14"], [1_490_000, 1_290_000, null], { extra: { destinations: ["Шаниха"] } })] as never;
  assert.equal(slippedPlaces("Гемжоу аялал хэд вэ", chinese), null, "another place, not another spelling");
  assert.match(slippedPlaces("Шайхан аялал байна уу", chinese) ?? "", /шаниха/iu, "only the word written with «с» is everyday");
  const ending = [trip("e4", "ХЕЛВОРГ АЯЛАЛ", ["2098-02-14"], [1_490_000, 1_290_000, null], { extra: { destinations: ["Хелворг"] } })] as never;
  for (const said of ["Гелворгийн аялал хэд вэ", "Гелворгт очих аялал"]) assert.match(slippedPlaces(said, ending) ?? "", /хелворг/iu, said);
  assert.match(slippedPlaces("Санйха аялал хэд вэ", trips) ?? "", /сайнха/iu, "a real slip is still read");
});
