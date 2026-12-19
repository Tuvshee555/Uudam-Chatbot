import assert from "node:assert/strict";
import test from "node:test";
import { applyTestEnv } from "./helpers/env";

/**
 * The silent comparison of a cheaper which-trip model (understandingShadow.ts): when it runs, what counts as the two
 * models reading a message the same way, and what would be sent to another company's model. No model is called.
 */
applyTestEnv();

const READING = { place: "норвел", intent: "trip", need: null, topics: ["price", "dates"], requestedFacts: [], hotel: null, package: null,
  passengers: [{ kind: "adult", count: 2, age: null }, { kind: "child", count: 1, age: 6, ageUnit: "year" }], trips: ["T2", "T1"], certainty: "several",
  date: null, from: null, to: null, month: 3, days: null, transport: null, unknown_destination: null };
const json = (over: Record<string, unknown> = {}) => JSON.stringify({ ...READING, ...over });

test("the comparison runs only until the date set, and never when switched off", async () => {
  const { shadowEnabled, shadowDailyCap } = await import("../src/lib/understandingShadow");
  const now = Date.parse("2098-02-01T00:00:00Z");
  assert.equal(shadowEnabled({}, now, {}), false, "never without a date");
  assert.equal(shadowEnabled({ understanding_shadow_until: "2098-02-03T00:00:00Z" }, now, {}), true);
  assert.equal(shadowEnabled({ understanding_shadow_until: "2098-01-31T00:00:00Z" }, now, {}), false, "it ends by itself");
  assert.equal(shadowEnabled({ understanding_shadow_until: "soon" }, now, {}), false);
  assert.equal(shadowEnabled({ understanding_shadow_until: "2098-02-03T00:00:00Z" }, now, { UNDERSTANDING_SHADOW: "off" }), false);
  assert.equal(shadowDailyCap({}), 150);
  assert.equal(shadowDailyCap({ UNDERSTANDING_SHADOW_DAILY_CAP: "40" }), 40);
  assert.equal(shadowDailyCap({ UNDERSTANDING_SHADOW_DAILY_CAP: "100000" }), 300, "a typo cannot remove the limit");
});

test("two readings agree when every field that steers the bot is the same, whatever the order or spelling of the rest", async () => {
  const { compareUnderstanding, DECISION_FIELDS } = await import("../src/lib/understandingShadow");
  assert.deepEqual(compareUnderstanding(json(), json()), { agree: true, differs: [] });
  // Order of lists, the free-text place, a code fence and a default unit are not differences.
  const same = "```json\n" + json({ trips: ["T1", "T2"], topics: ["dates", "price"], place: "Norvel",
    passengers: [{ kind: "child", count: 1, age: 6 }, { kind: "adult", count: 2, age: null }] }) + "\n```";
  assert.deepEqual(compareUnderstanding(json(), same), { agree: true, differs: [] });
  assert.deepEqual(compareUnderstanding(json(), json({ trips: ["T1"], certainty: "one" })).differs, ["trips", "certainty"]);
  assert.deepEqual(compareUnderstanding(json(), json({ month: 4 })).differs, ["month"]);
  assert.deepEqual(compareUnderstanding(json(), json({ need: "business_group" })).differs, ["need"]);
  assert.deepEqual(compareUnderstanding(json(), json({ passengers: [{ kind: "adult", count: 2, age: null }] })).differs, ["passengers"]);
  assert.deepEqual(compareUnderstanding(json(), json({ passengers: [{ kind: "adult", count: 2, age: null }, { kind: "child", count: 1, age: 6, ageUnit: "month" }] })).differs, ["passengers"],
    "six months is not six years");
  assert.deepEqual(compareUnderstanding(json(), json({ unknown_destination: "Zorvak" })).differs, ["unknown_destination"]);
  assert.deepEqual(compareUnderstanding(json({ unknown_destination: "Zorvak" }), json({ unknown_destination: "zorvaak" })).differs, [], "only whether one was named");
  assert.deepEqual(compareUnderstanding(json(), "I think the customer means trip T1.").differs, ["invalid_json"]);
  assert.deepEqual(compareUnderstanding("REFER", json()).differs, ["primary_invalid_json"]);
  assert.ok(DECISION_FIELDS.has("trips") && DECISION_FIELDS.has("need") && !DECISION_FIELDS.has("topics"));
});

test("the customer's message is read from the prompt; another company's model is asked only when all three settings exist", async () => {
  const { customerMessageOf, altCandidateConfig, altRequestBody } = await import("../src/lib/understandingShadow");
  assert.equal(customerMessageOf("Today: 2098-02-01\n\nCatalog:\nT1 | Норвел\n\nConversation so far:\n(none)\n\nCustomer's new message: норвел үнэ"), "норвел үнэ");
  assert.equal(customerMessageOf("no such line"), "");
  assert.equal(altCandidateConfig({}), null);
  assert.equal(altCandidateConfig({ UNDERSTANDING_SHADOW_ALT_URL: "https://api.example.test/v1/", UNDERSTANDING_SHADOW_ALT_MODEL: "cheap-1" }), null, "no key, no call");
  assert.equal(altCandidateConfig({ UNDERSTANDING_SHADOW_ALT_URL: "http://api.example.test", UNDERSTANDING_SHADOW_ALT_MODEL: "cheap-1", UNDERSTANDING_SHADOW_ALT_KEY: "k" }), null, "https only");
  assert.deepEqual(altCandidateConfig({ UNDERSTANDING_SHADOW_ALT_URL: "https://api.example.test/v1/", UNDERSTANDING_SHADOW_ALT_MODEL: "cheap-1", UNDERSTANDING_SHADOW_ALT_KEY: "k" }),
    { url: "https://api.example.test/v1", model: "cheap-1", key: "k" });
  const body = altRequestBody("cheap-1", { system: "RULES", user: "PROMPT" });
  assert.equal(body.temperature, 0);
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.equal(body.messages[1].content, "PROMPT", "the same prompt, unchanged");
  assert.ok(body.messages[0].content.startsWith("RULES\n\n"));
});

test("the answering model's reading is returned unchanged, and nothing is compared unless the caller asks and a date is set", async () => {
  const { understandingModel } = await import("../src/lib/tripUnderstandingModel");
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (url: unknown) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ choices: [{ message: { content: json() }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 });
  }) as typeof fetch;
  try {
    assert.equal(await understandingModel(undefined, { compare: true })("RULES", "PROMPT"), json());
    assert.equal(await understandingModel()("RULES", "PROMPT"), json());
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(calls, ["https://api.openai.com/v1/chat/completions", "https://api.openai.com/v1/chat/completions"], "one call each: the answering model's own");
  } finally {
    globalThis.fetch = realFetch;
  }
});
