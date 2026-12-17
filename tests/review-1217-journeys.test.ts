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

/**
 * Same chat, the rest of its mistakes. After a trip and its date were chosen the customer wrote «Хөдөлбөр сонирхоё»
 * (a typo of «хөтөлбөр», the programme), «2.3 нд явж болж бна» (the date works for me) and «2.3 нд бга гэсэн биздээ»
 * (the date exists, I saw it). The first got only a price echo, the other two nothing at all: «болж» and «биздээ» were
 * read as a place no trip goes to. Staff answer the date with its seats and the programme with the days.
 */
const days = [{ day: 1, title: "Улаанбаатар – Тарвин" }, { day: 2, title: "Тарвин хотын аялал" }, { day: 3, title: "Чөлөөт өдөр" }];
const withProgramme = () => [
  trip("t1", "ТАРВИН АРЛЫН АЯЛАЛ-ЛХАГВА", ["2098-03-24", "2098-03-31", "2098-04-07"], [3_790_000, 3_190_000, null], { duration_text: "9 өдөр 8 шөнө", extra: { ...dest, itinerary_days: days } }),
  trip("t2", "ТАРВИН ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ", ["2098-03-27"], [2_790_000, 2_390_000, null], { extra: { transport_type: "land_flight", destinations: ["Тарвин"], itinerary_days: days } }),
];

test("the chat of 12-16 on the second brand: programme typo and «the date works» statements", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(withProgramme());
  const say = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  const chosen = async (sender: string) => {
    await say(sender, "Тарвин");
    await say(sender, "ТАРВИН АРЛЫН АЯЛАЛ-ЛХАГВА");
    await say(sender, "3/31 ных хэд бэ");
  };
  try {
    await context.test("«Хөдөлбөр сонирхоё» gets the days of the programme", async () => {
      await chosen("prog");
      const reply = textOf((await say("prog", "Хөдөлбөр сонирхоё")).sends);
      assert.match(reply, /1-р өдөр: Улаанбаатар – Тарвин/u, reply);
      assert.match(reply, /3-р өдөр: Чөлөөт өдөр/u, reply);
    });
    await context.test("«3.31 нд явж болж бна» gets that date's seats", async () => {
      await chosen("can");
      const turn = await say("can", "3.31 нд явж болж бна");
      assert.match(textOf(turn.sends), /3 сарын 31: захиалга нээлттэй, 10 суудал үлдсэн/u, textOf(turn.sends));
    });
    await context.test("«3/31 нд бга гэсэн биздээ» gets that date's seats, not silence", async () => {
      await chosen("saw");
      const turn = await say("saw", "3/31 нд бга гэсэн биздээ");
      assert.match(textOf(turn.sends), /3 сарын 31: захиалга нээлттэй, 10 суудал үлдсэн/u, textOf(turn.sends));
    });
  } finally {
    await harness.close();
  }
});

/**
 * Same chat: the customer said «late March, early April, 2 people» first, then picked the trip. The card listed every
 * departure, the one leaving that day first, though the selection already held the window.
 */
test("a window asked before the trip pick narrows the picked trip's card to that window", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("t1", "ТАРВИН АРЛЫН АЯЛАЛ-ЛХАГВА", ["2098-02-02", "2098-02-08", "2098-03-10", "2098-03-24", "2098-03-31", "2098-04-07", "2098-05-12"], [3_790_000, 3_190_000, null], { duration_text: "9 өдөр 8 шөнө", extra: dest }),
    trip("t2", "ТАРВИН ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ", ["2098-03-27"], [2_790_000, 2_390_000, null], { extra: { transport_type: "land_flight", destinations: ["Тарвин"] } }),
  ] as never);
  const say = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  try {
    await context.test("the card lists the window's departures only", async () => {
      await say("win", "Тарвин 3 сарын сүүлээр 4 сарын эхээр 2 хүн бна");
      const reply = textOf((await say("win", "1. ТАРВИН АРЛЫН АЯЛАЛ-ЛХАГВА")).sends);
      assert.match(reply, /📅 Гарах өдрүүд:\n3\/24, 3\/31, 4\/7\n/u, reply);
      assert.doesNotMatch(reply, /2\/2|2\/8|5\/12/u, reply);
    });
    await context.test("no window asked: the card keeps every departure", async () => {
      await say("all", "Тарвин");
      const reply = textOf((await say("all", "1. ТАРВИН АРЛЫН АЯЛАЛ-ЛХАГВА")).sends);
      assert.match(reply, /2\/2, 2\/8, 3\/10, 3\/24, 3\/31, 4\/7, 5\/12/u, reply);
    });
  } finally {
    await harness.close();
  }
});
