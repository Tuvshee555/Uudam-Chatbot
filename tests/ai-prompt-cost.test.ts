/**
 * What the Claude calls cost (2026-12-13: $20 of credit gone in three weeks, most of it the same catalogue and rules
 * paid for again on every message). Same model, same effort, nothing left out: the fixed part of a prompt comes first
 * and identical for every customer of both bots, facts are said once, and the cached text is kept from expiring.
 * Invented trips only.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { applyTestEnv } from "./helpers/env";

applyTestEnv();

const INFANT = "Infant price: not given — when fares are listed or the infant price is asked, write «X»; never guess one.";
const KB = [
  "Trip categories:",
  "- Аялал: Вэлмор аялал; Лумиа аялал",
  "",
  "Modules:",
  `- Вэлмор аялал | duration: 6 өдөр | price: 1111111 | Departure dates: 2098 оны 12 сарын 13 (2098-12-13), 12/20 (2098-12-20), Лхагва гараг (2098-12-24) | ${INFANT} | description: урт тайлбар`,
  `- Лумиа аялал | duration: 8 өдөр | price: 999999 | Departure dates: 2098-12-30 | ${INFANT} | description: өөр тайлбар`,
  "",
  "FAQ:",
].join("\n");

const prompt = async (name: string, userText: string, relevantTripNames: string[] = []) => {
  const { buildPromptParts } = await import("../src/lib/conversation");
  return buildPromptParts({ systemPrompt: `You are the assistant for ${name}. Reply in Mongolian.`, business: { name, knowledgeBase: KB }, history: [], userText, relevantTripNames } as never);
};

test("the trip index says each fact once: one date, the infant rule above the list, no second list of names", async () => {
  const { focusKnowledgeBase } = await import("../src/lib/aiTripContext");
  const index = focusKnowledgeBase(KB, []);
  assert.match(index, /Departure dates: 2098-12-13, 2098-12-20, Лхагва гараг \(2098-12-24\)/, "a weekday is not the same fact as its date");
  assert.equal(index.split("never guess one").length - 1, 1);
  assert.equal(index.match(/\| Infant price: not given \|/g)?.length, 2);
  assert.equal(index.split("Лумиа аялал").length - 1, 1);
  assert.match(index, /^- Аялал$/m);
  // A trip the question is about still comes whole, rule and all.
  const focused = focusKnowledgeBase(KB, ["Лумиа аялал"]);
  assert.ok(focused.startsWith(index));
  assert.match(focused.slice(index.length), /Лумиа аялал .*never guess one.*өөр тайлбар/);
});

test("everything before the business name is the same for every customer of both bots", async () => {
  const { AFTER_CATALOGUE } = await import("../src/lib/conversation");
  const one = await prompt("Alpha Tours", "Вэлмор хэд вэ", ["Вэлмор аялал"]);
  const two = await prompt("Beta Tours", "сайн уу");
  const head = (text: string) => { const at = text.indexOf(AFTER_CATALOGUE); assert.ok(at > 0); return text.slice(0, at); };
  assert.equal(one.system, two.system);
  assert.equal(head(one.user), head(two.user));
  assert.match(head(one.user), /Вэлмор аялал[\s\S]*Лумиа аялал/);
  assert.match(one.system, /the company in «Business name»/);
  assert.match(one.user, /Business name: Alpha Tours/);
  assert.match(one.user.slice(head(one.user).length), /Вэлмор аялал \| .*урт тайлбар/, "the asked trip in full, after the shared part");
});

test("what is cached and for how long: the shared head for an hour, a file reader's guide for five minutes", async () => {
  const { toClaudeContent } = await import("../src/lib/anthropicChat");
  const { AFTER_CATALOGUE } = await import("../src/lib/conversation");
  assert.deepEqual(toClaudeContent([{ text: `CATALOGUE${AFTER_CATALOGUE}X` }], AFTER_CATALOGUE, { ttl: "1h" }), [
    { type: "text", text: "CATALOGUE", cache_control: { type: "ephemeral", ttl: "1h" } },
    { type: "text", text: `${AFTER_CATALOGUE}X` },
  ]);
  assert.deepEqual(toClaudeContent([{ text: "GUIDE" }, { text: "file one" }], undefined, { firstPart: true }), [
    { type: "text", text: "GUIDE", cache_control: { type: "ephemeral" } },
    { type: "text", text: "file one" },
  ]);
});

test("cache writes are counted at what they cost: 2x for an hour, 1.25x for five minutes", async () => {
  const { estimateCostUsd } = await import("../src/lib/aiUsage");
  const cost = (usage: object) => estimateCostUsd("claude-sonnet-5-5", { prompt_tokens: 1_000_000, completion_tokens: 0, ...usage });
  assert.equal(cost({}), 2);
  assert.equal(cost({ cache_write_tokens: 1_000_000, cache_write_1h_tokens: 1_000_000 }), 4);
  assert.equal(cost({ cache_write_tokens: 1_000_000 }), 2.5);
  assert.equal(cost({ cached_tokens: 1_000_000 }), 0.1);
});

test("the file reader's trip list: no empty fields, no passed dates, everything else kept", async () => {
  const { condensedTrip } = await import("../src/lib/travelAI");
  const trip = { id: "t1", category: "", operator_name: null, route_name: "Вэлмор аялал", status: "active", seats_left: 0, seats_total: null, has_food: false, adult_price: 1111111, child_price: null, currency: "MNT", duration_text: "6 өдөр", departure_dates: ["2098-01-01", "2098-12-13", "Лхагва гараг бүр"], created_at: "2097-01-01" };
  const now = new Date("2098-06-01T00:00:00Z");
  assert.deepEqual(condensedTrip(trip as never, undefined, now), { id: "t1", route_name: "Вэлмор аялал", status: "active", seats_left: 0, has_food: false, adult_price: 1111111, duration_text: "6 өдөр", departure_dates: ["2098-12-13", "Лхагва гараг бүр"] });
  const unnamed = condensedTrip({ ...trip, currency: "CNY" } as never, 2, now);
  assert.equal(unnamed.currency, "CNY");
  assert.equal(unnamed.created_order, 2);
  assert.equal(unnamed.created_at, "2097-01-01");
});

// --- the cached text kept from expiring -------------------------------------------------------------------------
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.UPSTASH_REDIS_REST_TOKEN; });

function fakeNotepad() {
  const store = new Map<string, string>();
  Object.assign(process.env, { UPSTASH_REDIS_REST_URL: "https://notes.example.test", UPSTASH_REDIS_REST_TOKEN: "test-token" });
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const rows = (JSON.parse(String(init?.body)) as Array<Array<string | number>>).map(([verb, name, value, flag]) => {
      const at = String(name); const had = store.get(at) ?? null;
      if (verb === "GET") return had;
      if (verb === "GETDEL") { store.delete(at); return had; }
      if (verb === "DEL") { store.delete(at); return had === null ? 0 : 1; }
      if (verb === "INCRBY") { store.set(at, String(Number(had ?? 0) + Number(value))); return Number(store.get(at)); }
      if (verb === "SET") { if (flag === "NX" && had !== null) return null; store.set(at, String(value)); return "OK"; }
      return 1;
    });
    return new Response(JSON.stringify(rows.map((result) => ({ result }))), { status: 200 });
  }) as typeof fetch;
  return store;
}

const MINUTE = 60_000;
const START = Date.UTC(2098, 5, 1, 2);
const PREFIX = { model: "claude-sonnet-5-5", system: "RULES", messages: [{ role: "user" as const, content: "CATALOGUE" }] };

test("a cached prompt is touched shortly before its hour is up, by one instance, and the cost is recorded with the next answer", async () => {
  const warm = await import("../src/lib/promptKeepWarm");
  fakeNotepad();
  warm.resetKeepWarmForTests();
  const sent: unknown[] = [];
  const send = async (prefix: unknown) => { sent.push(prefix); return { cacheRead: 16_000, cacheWrite: 0 }; };
  assert.equal(await warm.rememberWarmPrefix("api.webhook", PREFIX, START), 0);
  assert.equal(await warm.touchWarmPrefixes(send, START + 20 * MINUTE), 0, "still fresh");
  warm.resetKeepWarmForTests();
  assert.equal(await warm.touchWarmPrefixes(send, START + 34 * MINUTE), 0, "not before 35 minutes");
  warm.resetKeepWarmForTests();
  assert.equal(await warm.touchWarmPrefixes(send, START + 45 * MINUTE), 1);
  assert.deepEqual(sent, [PREFIX], "exactly the cached text, nothing of a customer's");
  warm.resetKeepWarmForTests();
  assert.equal(await warm.touchWarmPrefixes(send, START + 46 * MINUTE), 0, "the hour started again");
  assert.equal(await warm.touchWarmPrefixes(send, START + 90 * MINUTE), 1);
  assert.equal(await warm.rememberWarmPrefix("api.webhook", PREFIX, START + 95 * MINUTE), 32_000, "both touches, recorded once");
  assert.equal(await warm.rememberWarmPrefix("api.webhook", PREFIX, START + 96 * MINUTE), 0);
});

test("each bot keeps its own prompts warm: the reply prompt and the which-trip prompt", async () => {
  const warm = await import("../src/lib/promptKeepWarm");
  fakeNotepad();
  warm.resetKeepWarmForTests();
  const sent: unknown[] = [];
  const send = async (prefix: unknown) => { sent.push(prefix); return { cacheRead: 16_000, cacheWrite: 0 }; };
  // The second brand's catalogue carries its own prices: its prompt is another text.
  const OTHER = { ...PREFIX, messages: [{ role: "user" as const, content: "CATALOGUE WITH OTHER PRICES" }] };
  try {
    assert.equal(await warm.rememberWarmPrefix("api.webhook", PREFIX, START), 0);
    process.env.BRAND = "magnai";
    assert.equal(await warm.rememberWarmPrefix("api.webhook", OTHER, START + 30 * MINUTE), 0);
    delete process.env.BRAND;
    // 45 minutes after the first bot's answer, 15 after the second's: the first bot's text is the one about to expire.
    assert.equal(await warm.touchWarmPrefixes(send, START + 45 * MINUTE), 1);
    assert.deepEqual(sent, [PREFIX], "the first bot's own text, although the other bot answered after it");
    process.env.BRAND = "magnai";
    warm.resetKeepWarmForTests();
    assert.equal(await warm.touchWarmPrefixes(send, START + 75 * MINUTE), 1);
    assert.deepEqual(sent, [PREFIX, OTHER]);
    delete process.env.BRAND;

    // The which-trip prompt is kept warm too, and a call nobody listed is not.
    warm.resetKeepWarmForTests();
    sent.length = 0;
    assert.equal(await warm.rememberWarmPrefix("trip_understanding", OTHER, START + 100 * MINUTE), 0);
    assert.equal(await warm.rememberWarmPrefix("customer_documents.extract", PREFIX, START + 100 * MINUTE), 0);
    assert.equal(await warm.touchWarmPrefixes(send, START + 145 * MINUTE), 1);
    assert.deepEqual(sent, [OTHER], "only the which-trip text; the reply text of 45 was touched too long ago");
  } finally {
    delete process.env.BRAND;
  }
});

test("the which-trip text opens with the date: it is not kept warm past midnight in Ulaanbaatar; the reply text is", async () => {
  const warm = await import("../src/lib/promptKeepWarm");
  fakeNotepad();
  warm.resetKeepWarmForTests();
  const sent: unknown[] = [];
  const send = async (prefix: unknown) => { sent.push(prefix); return { cacheRead: 8_000, cacheWrite: 0 }; };
  const DATED = { ...PREFIX, messages: [{ role: "user" as const, content: "Today: 2098-06-01 …" }] };
  // 23:30 in Ulaanbaatar (15:30 UTC).
  const evening = Date.UTC(2098, 5, 1, 15, 30);
  await warm.rememberWarmPrefix("api.webhook", PREFIX, evening);
  await warm.rememberWarmPrefix("trip_understanding", DATED, evening);
  assert.equal(await warm.touchWarmPrefixes(send, evening + 45 * MINUTE), 1, "00:15 the next day");
  assert.deepEqual(sent, [PREFIX], "yesterday's date is no longer asked about; the reply text carries on through the night");
});

test("a touch that wrote the text anew is not repeated until a real answer comes", async () => {
  const warm = await import("../src/lib/promptKeepWarm");
  fakeNotepad();
  warm.resetKeepWarmForTests();
  let calls = 0;
  const wrote = async () => { calls += 1; return { cacheRead: 0, cacheWrite: 16_000 }; };
  await warm.rememberWarmPrefix("api.webhook", PREFIX, START);
  assert.equal(await warm.touchWarmPrefixes(wrote, START + 45 * MINUTE), 1);
  warm.resetKeepWarmForTests();
  assert.equal(await warm.touchWarmPrefixes(wrote, START + 90 * MINUTE), 0, "no chain of writes");
  assert.equal(calls, 1);
  // The next real answer starts the hour again.
  assert.equal(await warm.rememberWarmPrefix("api.webhook", PREFIX, START + 100 * MINUTE), 16_000, "the write is still counted as spend");
  warm.resetKeepWarmForTests();
  assert.equal(await warm.touchWarmPrefixes(wrote, START + 145 * MINUTE), 1);
});

test("never touched: an expired text (it would be a full-price write), and one nobody asked for in twelve hours", async () => {
  const warm = await import("../src/lib/promptKeepWarm");
  const last = { hash: "h", at: START, used: START };
  assert.equal(warm.touchIsDue(last, START + 50 * MINUTE), true);
  assert.equal(warm.touchIsDue(last, START + 59 * MINUTE), false);
  assert.equal(warm.touchIsDue({ ...last, used: START - 9 * 60 * MINUTE }, START + 50 * MINUTE), true, "through the night: the morning's full write costs three times the touches");
  assert.equal(warm.touchIsDue({ ...last, used: START - 13 * 60 * MINUTE }, START + 50 * MINUTE), false);
});

test("no notepad, or the API refuses: nothing breaks", async () => {
  const warm = await import("../src/lib/promptKeepWarm");
  const refuse = async () => { throw new Error("refused"); };
  warm.resetKeepWarmForTests();
  assert.equal(await warm.rememberWarmPrefix("api.webhook", PREFIX, START), 0);
  assert.equal(await warm.touchWarmPrefixes(refuse, START + 45 * MINUTE), 0);
  fakeNotepad();
  await warm.rememberWarmPrefix("api.webhook", PREFIX, START);
  assert.equal(await warm.touchWarmPrefixes(refuse, START + 45 * MINUTE), 0);
});
