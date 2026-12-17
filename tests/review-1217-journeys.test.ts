/**
 * The chat of 2026-12-16 on the second brand's bot: a trip and its date were chosen, then «3 нд яваад хэдэнд ирэх үү»
 * (leaving on the 3rd, when do I get back?) was read as a new date search: «no trip leaves on 2/3», with other trips.
 * Staff answer it with the return date. Every place, trip, price and date is invented.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const dest = { transport_type: "direct_flight", destinations: ["Тарвин"] };
const catalogue = () => [
  trip("t1", "ТАРВИН АРЛЫН АЯЛАЛ-ЛХАГВА", ["2098-02-17", "2098-03-03", "2098-03-10"], [3_790_000, 3_190_000, null], { duration_text: "9 өдөр 8 шөнө", extra: dest }),
  // Leaves on the 3rd of the NEXT month, the day a bare «3» means when the chosen date is forgotten.
  trip("t2", "КОРВИН ХОТЫН АЯЛАЛ", ["2098-02-03"], [1_900_000, 1_400_000, null], { extra: { transport_type: "direct_flight", destinations: ["Корвин"] } }),
  trip("t3", "ЛОРНАН АРЛЫН АЯЛАЛ", ["2098-03-05"], [2_900_000, 2_400_000, null], { duration_text: "", extra: { transport_type: "direct_flight", destinations: ["Лорнан"] } }),
];
const NOT_SCHEDULED = /гарах аялал алга/u;

test("the chat of 12-16 on the second brand: when the chosen trip gets back", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  const say = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  const said = async (sender: string, text: string) => textOf((await say(sender, text)).sends);
  try {
    await context.test("«3 нд яваад хэдэнд ирэх үү» under the chosen 3/3 departure: its return, no date search", async () => {
      await say("back", "Тарвин");
      await say("back", "ТАРВИН АРЛЫН АЯЛАЛ-ЛХАГВА");
      await say("back", "3/3 ных хэд бэ");
      const reply = await said("back", "3 нд яваад хэдэнд ирэх үү");
      assert.equal(reply, "3 сарын 3-нд гарвал 3 сарын 11-нд ирнэ (9 өдөр 8 шөнө).");
      assert.doesNotMatch(reply, NOT_SCHEDULED);
    });
    await context.test("«3/12 нд ирэх үү» is the same question: the chosen departure's return", async () => {
      await say("arrive", "Тарвин");
      await say("arrive", "ТАРВИН АРЛЫН АЯЛАЛ-ЛХАГВА");
      await say("arrive", "3/3 ных хэд бэ");
      const reply = await said("arrive", "3/12 нд ирэх үү");
      assert.equal(reply, "3 сарын 3-нд гарвал 3 сарын 11-нд ирнэ (9 өдөр 8 шөнө).");
    });
    await context.test("«хэзээ буцаж ирэх вэ» with only the date chosen earlier", async () => {
      await say("later", "ТАРВИН АРЛЫН АЯЛАЛ-ЛХАГВА 3 сарын 10-нд байгаа юу");
      const reply = await said("later", "хэзээ буцаж ирэх вэ");
      assert.equal(reply, "3 сарын 10-нд гарвал 3 сарын 18-нд ирнэ (9 өдөр 8 шөнө).");
    });
    await context.test("a trip that does not say how long it lasts is not guessed: staff are told, the customer is not answered", async () => {
      await say("nolen", "ЛОРНАН АРЛЫН АЯЛАЛ 3 сарын 5-нд байгаа юу");
      const turn = await say("nolen", "хэдэнд ирэх үү");
      assert.equal(textOf(turn.sends), "", textOf(turn.sends));
      assert.ok(turn.leads.length >= 1, "a hand-off lead");
    });
    await context.test("«3 нд гарах аялал байгаа юу» is still a date search", async () => {
      await say("search", "Тарвин");
      await say("search", "ТАРВИН АРЛЫН АЯЛАЛ-ЛХАГВА");
      const reply = await said("search", "3 нд гарах аялал байгаа юу");
      assert.doesNotMatch(reply, /ирнэ \(/u, reply);
    });
  } finally {
    await harness.close();
  }
});
