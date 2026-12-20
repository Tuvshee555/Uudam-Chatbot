/**
 * «👤 Хүнтэй холбогдох» is visible under the bot's answers (owner, 2026-12-20: nobody found it in the ≡ menu), on the
 * LAST message of the answer, because Messenger hides the buttons of every earlier one. Every trip is invented.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { trip } from "./helpers/understandingRoutingFixtures";
import { HUMAN_CHIP, offerHumanButton } from "../src/lib/humanButton";

const HUMAN = "Хүнтэй холбогдох";
const page = (destination: string, slug: string) => ({ extra: { transport_type: "direct_flight", destinations: [destination], website_slug: slug, website_published: true } });
const catalogue = () => [
  trip("h1", "ТАРВИН АРЛЫН АЯЛАЛ", ["2098-02-04", "2098-02-11"], [4_890_000, 4_590_000, null], page("Тарвин", "tarvin")),
  trip("h2", "КОРВИН ХОТЫН АЯЛАЛ", ["2098-02-14"], [2_590_000, 2_390_000, null], page("Корвин", "korvin")),
  trip("h3", "КОРВИН – ЛОРНАН АЯЛАЛ", ["2098-02-21"], [2_990_000, 2_790_000, null], page("Корвин", "korvin-lornan")),
];

test("the button to a person is under the bot's answers", async (context) => {
  assert.ok(HUMAN_CHIP.title.length <= 20, "Messenger shows 20 characters");
  assert.deepEqual(offerHumanButton({ text: "x" }), { text: "x" }, "nothing is added outside a customer's turn");
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  const say = (sender: string, text: string, platform: "facebook" | "instagram" = "facebook") =>
    harness.turn(sender, text, { unavailable: true }, undefined, { platform });
  const buttons = (sender: string) => harness.sendMetadata().filter((send) => send.senderId === sender).map((send) => send.quickReplies);
  try {
    for (const [sender, text] of [["fare", "Тарвин аялал үнэ хэд вэ"], ["list", "Корвин аялал"], ["days", "Тарвин хэзээ гарах вэ"]]) {
      await context.test(`«${text}»: the last message carries it, first in the row, once`, async () => {
        const turn = await say(sender, text);
        assert.ok(turn.sends.length > 0, "answered");
        const last = buttons(sender).at(-1)!;
        assert.equal(last[0], HUMAN, `first: ${last.join(" | ")}`);
        assert.equal(last.filter((payload) => payload === HUMAN).length, 1);
      });
    }
    await context.test("the trip buttons stay beside it, and a row number still picks its trip", async () => {
      const row = buttons("list").at(-1)!;
      assert.ok(row.length > 1, `the list's own buttons stay: ${row.join(" | ")}`);
      assert.match((await say("list", "1")).sends.map((send) => send.text).join("\n"), /КОРВИН/u);
    });
    await context.test("Instagram answers carry it too", async () => {
      await say("insta", "Тарвин аялал үнэ хэд вэ", "instagram");
      assert.equal(buttons("insta").at(-1)?.[0], HUMAN);
    });
    await context.test("a tap reaches staff; the confirmation does not offer it again", async () => {
      const tap = await say("fare", HUMAN);
      assert.equal(tap.sends.length, 1, "the customer is told a person will answer");
      assert.ok(tap.leads.some((lead) => lead.kind === "handoff"), "staff get a lead");
      assert.equal(harness.pauseState("fare")?.pause_reason, "handoff");
      assert.deepEqual(buttons("fare").at(-1), []);
    });
    await context.test("a thank-you is not answered with it", async () => {
      await say("thanks", "Тарвин аялал үнэ хэд вэ");
      const before = buttons("thanks").length;
      await say("thanks", "Баярлалаа");
      for (const row of buttons("thanks").slice(before)) assert.deepEqual(row, []);
    });
  } finally {
    await harness.close();
  }
});
