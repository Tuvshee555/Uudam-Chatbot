import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { day, trip, textOf } from "./helpers/understandingRoutingFixtures";

const route = trip("route", "ДЭЛВЭРИН – МАРИН АЯЛАЛ", ["2098-02-25"], [2_751_000, 2_031_000, null]);
const island = trip("island", "ЛУМИРА АРЛЫН АЯЛАЛ", ["2098-03-08"], [3_816_000, 2_467_000, null], {
  extra: { aliases: ["Дэлвэрэнь", "Delveren"] },
});
const connection = trip("connection", "ЛУМИРА – ДАМЖИН НИСЛЭГТЭЙ АЯЛАЛ", ["2098-03-12"], [3_715_000, 2_467_000, null], {
  extra: { itinerary_days: [day(1, "КОРВЕЛ – ДЭЛВЭРИН", ""), day(2, "ДЭЛВЭРИН – ЛУМИРА", "")] },
});

test("a dated inquiry about a city cannot be answered by an island trip carrying both scripts of that city as aliases", async context => {
  const h = await conversationGateHarness(context);
  try {
    h.catalog([island, route]);
    const miss = await h.turn("dated-city-miss", "Дэлвэрэн 2.24 ганц эрэгтэй", { unavailable: true });
    assert.match(textOf(miss.sends), /ДЭЛВЭРИН – МАРИН/, "nearby departures include the named city's own tour");
    assert.notEqual(miss.selection?.tripId, island.id);
    const result = await h.turn("dated-city", "Дэлвэрэн 2.25 ганц эрэгтэй", { unavailable: true });
    assert.equal(result.selection?.tripId, route.id);
    assert.match(textOf(result.sends), /2 сарын 25|2\/25/);
    assert.doesNotMatch(textOf(result.sends), /ЛУМИРА|гарах аялал алга/);
  } finally { await h.close(); }
});

test("a journey via one city to another needs the outbound connection in the programme", async context => {
  const h = await conversationGateHarness(context);
  const ask = "сайн байна уу? дэлвэринээр дамжаад лумира явах аялал байгаа юу?";
  try {
    h.catalog([route, island, connection]);
    const result = await h.turn("via-city", ask, { unavailable: true });
    assert.equal(result.selection?.tripId, connection.id);
    assert.match(textOf(result.sends), /ЛУМИРА – ДАМЖИН/);
    assert.doesNotMatch(textOf(result.sends), /МАРИН АЯЛАЛ|АРЛЫН АЯЛАЛ/);
    const backOnly = { ...connection, extra: { ...connection.extra, itinerary_days: [
      day(1, "КОРВЕЛ – ЛУМИРА", ""), day(2, "ЛУМИРА – ДЭЛВЭРИН", ""), day(3, "ДЭЛВЭРИН – КОРВЕЛ", ""),
    ] } };
    h.catalog([route, island, backOnly]);
    const missing = await h.turn("unproven-via", ask, { certainty: "one", tripId: island.id });
    assert.equal(missing.sends.length, 0);
    assert.ok(missing.leads.some(lead => lead.kind === "handoff"));
  } finally { await h.close(); }
});

test("a returning customer's romanized evening greeting takes the greeting path without a model call", async context => {
  const h = await conversationGateHarness(context);
  try {
    h.catalog([route]);
    await h.turn("evening", route.route_name, { tripId: route.id, certainty: "one" });
    const greeting = await h.turn("evening", "oroin mend", { finalReply: "Сайн уу" });
    assert.equal(greeting.modelCalls + greeting.answerModelCalls, 0);
    assert.match(textOf(greeting.sends), /Ямар аялал сонирхож байна/);
    const question = await h.turn("evening", "oroin mend " + route.route_name, { tripId: route.id, certainty: "one" });
    assert.doesNotMatch(textOf(question.sends), /Ямар аялал сонирхож байна/);
  } finally { await h.close(); }
});
