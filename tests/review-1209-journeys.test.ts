import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { day, textOf, trip } from "./helpers/understandingRoutingFixtures";

/**
 * Review of the real Messenger chats of 2026-12-02 .. 12-09 (139 conversations, 226 bot replies). Each journey reproduces the
 * shape of a conversation that went wrong on the code of 12-09. Every town, trip, price and date is invented.
 */
const days = Array.from({ length: 5 }, (_, i) => day(i + 1, `ӨДӨР ${i + 1}`, `Хөтөлбөр ${i + 1} (invented).`));
const kind = (transport: string) => ({ extra: { transport_type: transport, aliases: [], itinerary_days: days } });

// Live 12-05: the fare card of one trip, then «2 tom hun» (two adults) got silence (and a staff lead). Another trip's price
// table had a row labelled «Том хүн» (a fare row typed into the label column); that label was read as a PACKAGE name, and
// the customer's «том хүн» chose it for the trip they were asking about, which has no such package.
test("«2 том хүн» under a fare card is answered with the party's total, whatever another trip's price row is labelled", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  const odd = trip("odd", "ЗЕНТРА ХОТЫН АЯЛАЛ", ["2099-02-03"], [3_000_000, 2_000_000, null], {
    ...kind("direct_flight"),
    extra: { ...kind("direct_flight").extra, price_groups: [{ label: "Том хүн", dates: ["Том хүн"], adult_price: null, child_price: null }] },
  });
  harness.catalog([trip("w", "ВЕЛМОРА ХОТЫН АЯЛАЛ-2-Р МАРШРУТ", ["2099-02-09", "2099-02-16"], [2_190_000, 1_690_000, null], kind("land_flight")), odd]);
  try {
    await harness.turn("p1", "velmora 2 sariin 9 nii aylal", { unavailable: true });
    await harness.turn("p1", "Sonirhood", { unavailable: true });
    for (const [id, text] of [["p1", "2 tom hun"], ["p2", "2 том хүн"]] as const) {
      if (id === "p2") { await harness.turn("p2", "velmora 2 sariin 9 nii aylal", { unavailable: true }); await harness.turn("p2", "Sonirhood", { unavailable: true }); }
      const said = textOf((await harness.turn(id, text, { unavailable: true })).sends);
      assert.match(said, /4,380,000₮/u, `${text}: ${said}`);
    }
  } finally {
    await harness.close();
  }
});

// Live 12-06 00:18: a Beijing–Tianjin New Year trip was on screen (12/30), the customer typed «12.30-ны орой» (the evening of 12/30)
// and the bot switched to another trip because its title says «оройн зоогтой» (with an evening dinner). The time of day beside a
// date is no trip name.
test("«12.30-ны орой» stays on the trip in the conversation; the time of day does not pick a «оройн зоогтой» trip", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("w", "ЗЕНТРА, ВЕЛМОРА ХОТЫН ШИНЭ ЖИЛИЙН ГАЗАР НИСЛЭГ ХОСОЛСОН АЯЛАЛ", ["2099-12-27", "2099-12-30"], [2_190_000, 1_890_000, null], kind("land_flight")),
    trip("x", "ЛУМИА - НОРВЕЛ - шинэ жилийн оройн зоогтой аялал", ["2099-12-29", "2099-12-30"], [1_190_000, 990_000, null], kind("land_flight")),
  ]);
  try {
    await harness.turn("e1", "zentra velmora shine jiliin aylal", { unavailable: true });
    await harness.turn("e1", "12.30", { unavailable: true });
    const said = textOf((await harness.turn("e1", "12.30-ны орой", { unavailable: true })).sends);
    assert.doesNotMatch(said, /оройн зоогтой/u, `the time of day did not choose a trip: ${said}`);
    // A customer who really asks for the dinner trip still gets it.
    const dinner = textOf((await harness.turn("e2", "12.30 оройн зоогтой аялал", { unavailable: true })).sends);
    assert.match(dinner, /оройн зоогтой/u, dinner);
  } finally {
    await harness.close();
  }
});

// Live 12-06 13:29: the customer had one trip's card (leaving 1/9 only) and asked «12/23 гарах байна уу?». The reply was built
// right — «12 сарын 23-нд гарахгүй, nearest 1/9, and on 12/23 in the same direction: …» — and then thrown away: its heading
// «12 сарын 23-нд ижил чиглэлд:» was read by the reply checker as a 12/23 departure of the trip above it. Silence + a lead.
test("a date the chosen trip does not leave on is answered with its real dates and the same-direction trips of that date", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("w", "ВЕЛМОРА АРЛЫН АЯЛАЛ – УЛААНБААТАРААС ШУУД НИСЛЭГТЭЙ", ["2099-01-09"], [3_980_000, 3_580_000, null], kind("direct_flight")),
    trip("x", "ВЕЛМОРА – ЛУМИА АРЛЫН АЯЛАЛ", ["2098-12-23", "2098-12-30"], [3_290_000, 2_790_000, null], kind("land_flight")),
  ]);
  try {
    await harness.turn("n1", "велмора аялал шууд нислэгтэй", { unavailable: true });
    const said = textOf((await harness.turn("n1", "12/23 гарах байна уу?", { unavailable: true })).sends);
    assert.ok(said.length > 0, "the customer is answered, not silenced");
    assert.match(said, /гарахгүй|алга/u, said);
    assert.match(said, /1 сарын 9/u, `the trip's real date: ${said}`);
  } finally {
    await harness.close();
  }
});

// Live 12-08: «12sariin 26 hoish shuudal 4 bna u shanhai» (from the 26th on, 4 seats): «hoish» with no «-aas» before it was read as
// the single day 26, the bot said «no trip on 12/26» and offered the 12/22 departure that had already left before the 26th.
test("«12 sariin 26 hoish» means from the 26th on: the later departure is offered, not «none on the 26th» and an earlier date", async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([
    trip("w", "ВЕЛМОРА ХОТЫН АЯЛАЛ", ["2098-12-29"], [3_290_000, 2_990_000, null], kind("direct_flight")),
    trip("x", "ВЕЛМОРА ХОТЫН 12-Р САРЫН АЯЛАЛ", ["2098-12-22"], [2_890_000, 2_490_000, null], kind("direct_flight")),
  ]);
  try {
    for (const [id, text] of [["h1", "velmora 12sariin 26 hoish"], ["h2", "Велмора 12 сарын 26 хойш"]] as const) {
      const said = textOf((await harness.turn(id, text, { unavailable: true })).sends);
      assert.match(said, /12\/29|12 сарын 29/u, `${text}: ${said}`);
      assert.doesNotMatch(said, /12\/22|12 сарын 22|26-нд гарах аялал алга/u, `${text}: ${said}`);
    }
  } finally {
    await harness.close();
  }
});
