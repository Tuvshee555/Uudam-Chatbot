import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test, { type TestContext } from "node:test";
import { applyTestEnv } from "./helpers/env";

// UUDAM's Instagram account behind the Ursgal hub (src/lib/ursgalHub.ts): the hub forwards the
// Instagram events signed with the route's own secret and lends the Page token for the replies.
// Invented ids, secrets and trips only.
const HUB_ENV = {
  URSGAL_HUB_ROUTE_ID: "0123456789abcdef",
  URSGAL_HUB_SECRET: "test-route-secret-5d2c8e1a9f7b3d6c-0a4e8c2f6b1d9a3e",
  URSGAL_HUB_URL: "https://hub.example.test",
};
const IG_ACCOUNT = "ig-account-test";
const LENT_TOKEN = "lent-page-token-test";
const LENT_PROOF = "ab".repeat(32);
const TRIP_QUESTION = "3 сарын эхний 7 хоногт гарах аялал байна уу";

type Captured = { url: string; body: Record<string, unknown> };

const PICTURE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

let setups = 0;
async function setup(context: TestContext, options: { env?: Record<string, string>; tokenStatus?: number; instagramId?: string;
  /** Answers a query itself (rows), or undefined for the fixture's own answer. */
  sql?: (sql: string, params: unknown[]) => unknown[] | undefined;
  /** What the Graph API says about an address other than a send (a post's text, a profile). */
  graph?: (url: URL) => object | undefined | Promise<object | undefined>;
  /** A picture on Meta's own servers. */
  file?: (url: URL) => Buffer | undefined;
  /** Meta's answer to a send: a status other than 200 is a refusal. */
  sendStatus?: (body: Record<string, unknown>) => number;
  /** Meta's code for that refusal; 10900 = the comment already has an answer. */
  sendError?: number } = {}) {
  applyTestEnv({ NEON_DATABASE_URL: "postgres://test:test@127.0.0.1:1/ursgal-hub-fixture", TRIP_UNDERSTANDING: "off", ...(options.env ?? HUB_ENV) });
  // A minute later each time: the settings kept from the test before (5 seconds) have expired.
  context.mock.timers.enable({ apis: ["Date"], now: new Date(Date.UTC(2098, 1, 1, 4, setups++)) });
  const { Pool } = await import("pg");
  const rows = [7, 14].map((day) => ({
    id: `hub-week-${day}`, route_name: `ХАЙРХАН ${day} АЯЛАЛ`, currency: "MNT", status: "active", duration_text: "8 өдөр",
    departure_dates: [`2098-03-${String(day).padStart(2, "0")}`], photo_urls: [], extra: {},
  }));
  const query = async (sql: string, params: unknown[] = []) => {
    const own = options.sql?.(sql, params);
    if (own) return { rows: own, rowCount: own.length };
    if (/SELECT[\s\S]*FROM travel_trip_entries/i.test(sql)) return { rows, rowCount: rows.length };
    return { rows: [], rowCount: 0 };
  };
  context.mock.method(Pool.prototype, "query", query as unknown as typeof Pool.prototype.query);
  context.mock.method(Pool.prototype, "connect", (async () => ({ query, release() {} })) as unknown as typeof Pool.prototype.connect);
  const sends: Captured[] = [];
  const typing: Captured[] = [];
  const tokenRequests: Array<{ headers: Record<string, string>; body: string }> = [];
  context.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url === `${HUB_ENV.URSGAL_HUB_URL}/api/meta/page-token`) {
      tokenRequests.push({ headers: init?.headers as Record<string, string>, body: String(init?.body ?? "") });
      if (options.tokenStatus && options.tokenStatus !== 200) return new Response(JSON.stringify({ error: "unauthorized" }), { status: options.tokenStatus });
      return new Response(JSON.stringify({ token: LENT_TOKEN, instagramId: options.instagramId ?? IG_ACCOUNT, appsecretProof: LENT_PROOF }), { status: 200 });
    }
    if (url.includes("api.openai.com")) return new Response(JSON.stringify({ choices: [{ message: { content: "REFER" } }] }), { status: 200 });
    const picture = options.file?.(new URL(url));
    if (picture) return new Response(new Uint8Array(picture), { status: 200, headers: { "content-type": "image/png" } });
    const known = await options.graph?.(new URL(url));
    if (known) return new Response(JSON.stringify(known), { status: 200 });
    if (url.includes("/messages") || url.includes("/replies")) {
      const body = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
      // «Typing…» is no message: counted apart, so a test still counts what the person receives.
      if (body.sender_action) { typing.push({ url, body }); return new Response(JSON.stringify({ recipient_id: "x" }), { status: 200 }); }
      sends.push({ url, body });
      const status = options.sendStatus?.(body) ?? 200;
      if (status !== 200) return new Response(JSON.stringify({ error: { message: "refused", code: options.sendError ?? 10900 } }), { status });
      return new Response(JSON.stringify({ recipient_id: "x", message_id: `m-${sends.length}` }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  });
  const env = await import("../src/lib/env");
  env.resetEnvCacheForTests();
  const { clearPageTokenCache } = await import("../src/lib/ursgalHubClient");
  const { forgetLentTokens } = await import("../src/lib/lentPageTokens");
  clearPageTokenCache();
  forgetLentTokens();
  const webhook = await import("../src/pages/api/webhook");
  webhook.resetWebhookStateForTests();
  const { closeNeonPool } = await import("../src/lib/neonDb");
  context.after(async () => {
    clearPageTokenCache();
    forgetLentTokens();
    await closeNeonPool();
  });
  return { webhook, sends, typing, tokenRequests };
}

async function post(webhook: { default: (req: never, res: never) => Promise<unknown> }, raw: Buffer, headers: Record<string, string>) {
  const req = {
    method: "POST", url: "/api/webhook", query: {},
    headers: { "content-type": "application/json", "content-length": String(raw.length), ...headers },
    async *[Symbol.asyncIterator]() { yield raw; },
  };
  let status = 200;
  const res = { status(code: number) { status = code; return res; }, json() { return res; }, send() { return res; }, end() { return res; }, setHeader() {}, get statusCode() { return status; } };
  await webhook.default(req as never, res as never);
  return status;
}

async function hubHeaders(raw: Buffer, secret = HUB_ENV.URSGAL_HUB_SECRET, routeId = HUB_ENV.URSGAL_HUB_ROUTE_ID, now = Date.now()) {
  const { signHubRequest } = await import("../src/lib/ursgalHubClient");
  return signHubRequest(routeId, secret, raw, now);
}

const instagramMessage = (id: string, text = TRIP_QUESTION) =>
  Buffer.from(JSON.stringify({ object: "instagram", entry: [{ id: IG_ACCOUNT, messaging: [{ sender: { id: `ig-customer-${id}` }, recipient: { id: IG_ACCOUNT }, message: { mid: `ig-mid-${id}`, text } }] }] }));

async function settle(check: () => boolean, ms = 4000) {
  const until = performance.now() + ms;
  while (!check() && performance.now() < until) await new Promise((resolve) => setImmediate(resolve));
}

test("a hub-signed Instagram message is answered with the Page token the hub lends, and the hub's proof", async (context) => {
  const { webhook, sends, typing, tokenRequests } = await setup(context);
  const status = await post(webhook, instagramMessage("1"), await hubHeaders(instagramMessage("1")));
  assert.equal(status, 200, "the hub is answered at once");
  await settle(() => sends.length > 0);
  assert.equal(tokenRequests.length, 1, "the token is asked for once");
  assert.deepEqual(JSON.parse(tokenRequests[0].body), { pageId: "1234567890" }, "the UUDAM Page connected at the hub");
  assert.equal(sends.length, 1);
  const sent = new URL(sends[0].url);
  assert.equal(sent.pathname.endsWith(`/${IG_ACCOUNT}/messages`), true, "sent as the Instagram account");
  assert.equal(sent.searchParams.get("access_token"), LENT_TOKEN, "never the UUDAM app's Messenger token");
  assert.equal(sent.searchParams.get("appsecret_proof"), LENT_PROOF, "the hub's proof, not one from this deployment's secret");
  assert.match(String((sends[0].body.message as { text?: string })?.text), /ХАЙРХАН 7 АЯЛАЛ/i);
  assert.deepEqual(typing.map(({ url, body }) => [new URL(url).pathname.endsWith("/me/messages"), body]), [[true, { recipient: { id: "ig-customer-1" }, sender_action: "typing_on" }]],
    "«typing…» once, and never «seen»");
});

test("hub-signed Messenger events are acknowledged and dropped: the UUDAM app already delivers them", async (context) => {
  const { webhook, sends, tokenRequests } = await setup(context);
  const raw = Buffer.from(JSON.stringify({ object: "page", entry: [{ id: "1234567890", messaging: [{ sender: { id: "fb-customer" }, recipient: { id: "1234567890" }, message: { mid: "fb-mid-1", text: TRIP_QUESTION } }] }] }));
  assert.equal(await post(webhook, raw, await hubHeaders(raw)), 200);
  await settle(() => false, 200);
  assert.deepEqual(sends, []);
  assert.equal(tokenRequests.length, 0);
});

test("a hub delivery with another secret, another route, a changed body or an old signature is refused", async (context) => {
  const { webhook, sends } = await setup(context);
  const raw = instagramMessage("2");
  assert.equal(await post(webhook, raw, await hubHeaders(raw, "another-route-secret-0000000000000000000000")), 401);
  assert.equal(await post(webhook, raw, await hubHeaders(raw, HUB_ENV.URSGAL_HUB_SECRET, "fedcba9876543210")), 401);
  assert.equal(await post(webhook, instagramMessage("3"), await hubHeaders(raw)), 401);
  assert.equal(await post(webhook, raw, await hubHeaders(raw, HUB_ENV.URSGAL_HUB_SECRET, HUB_ENV.URSGAL_HUB_ROUTE_ID, Date.now() - 10 * 60 * 1000)), 401);
  await settle(() => false, 200);
  assert.deepEqual(sends, []);
});

test("without the route id and secret every hub delivery is refused; Meta's own deliveries are unchanged", async (context) => {
  const { webhook } = await setup(context, { env: {} });
  const raw = instagramMessage("4");
  assert.equal(await post(webhook, raw, await hubHeaders(raw)), 401);
  const metaSigned = { "x-hub-signature-256": `sha256=${createHmac("sha256", "test-meta-secret").update(raw).digest("hex")}` };
  assert.equal(await post(webhook, raw, metaSigned), 200);
});

test("no lent token, no reply: a refused token or one for another Instagram account sends nothing", async (context) => {
  for (const options of [{ tokenStatus: 401 }, { tokenStatus: 503 }, { instagramId: "another-ig-account" }]) {
    await context.test(JSON.stringify(options), async (inner) => {
      const { webhook, sends, tokenRequests } = await setup(inner, options);
      const raw = instagramMessage(`refused-${JSON.stringify(options).length}`);
      assert.equal(await post(webhook, raw, await hubHeaders(raw)), 200);
      await settle(() => tokenRequests.length > 0);
      await settle(() => false, 200);
      assert.deepEqual(sends, [], "never the Messenger token instead");
    });
  }
});

test("a lent token answers only for its Instagram account, with the hub's proof", async () => {
  applyTestEnv({});
  const env = await import("../src/lib/env");
  env.resetEnvCacheForTests();
  const lent = await import("../src/lib/lentPageTokens");
  lent.forgetLentTokens();
  const now = Date.now();
  lent.rememberLentToken(IG_ACCOUNT, LENT_TOKEN, LENT_PROOF, now);
  assert.equal(env.pageTokenForRecipient(IG_ACCOUNT, "someone"), LENT_TOKEN);
  assert.equal(env.pageTokenForRecipient("1234567890", "someone"), "test-page-token", "the Messenger Page keeps its own token");
  assert.equal(env.appsecretProofFor(LENT_TOKEN), LENT_PROOF);
  assert.equal(env.appsecretProofFor("test-page-token"), createHmac("sha256", "test-meta-secret").update("test-page-token").digest("hex"));
  assert.equal(lent.lentTokenFor(IG_ACCOUNT, now + lent.LENT_TOKEN_TTL_MS + 1), undefined, "a lent token expires with the hub client's cache");
  lent.forgetLentTokens();
});

test("half a hub setting stops the build preflight; none, or a complete one, passes", async () => {
  const { ursgalHubSettingsIssues } = await import("../src/lib/ursgalHub");
  assert.deepEqual(ursgalHubSettingsIssues({}), []);
  assert.deepEqual(ursgalHubSettingsIssues({ ...HUB_ENV }), []);
  assert.match(ursgalHubSettingsIssues({ URSGAL_HUB_ROUTE_ID: HUB_ENV.URSGAL_HUB_ROUTE_ID }).join(), /set together/);
  assert.match(ursgalHubSettingsIssues({ URSGAL_HUB_SECRET: HUB_ENV.URSGAL_HUB_SECRET }).join(), /set together/);
  assert.match(ursgalHubSettingsIssues({ ...HUB_ENV, URSGAL_HUB_ROUTE_ID: "route-1" }).join(), /16-character/);
  assert.match(ursgalHubSettingsIssues({ ...HUB_ENV, URSGAL_HUB_SECRET: "short" }).join(), /whole secret/);
  assert.match(ursgalHubSettingsIssues({ ...HUB_ENV, URSGAL_HUB_URL: "http://hub.example.test" }).join(), /https origin/);
  assert.match(ursgalHubSettingsIssues({ ...HUB_ENV, URSGAL_HUB_PAGE_ID: "uudam" }).join(), /numeric/);
});

/** Redis in memory; `fail` says which commands time out. */
async function slowRedis(context: TestContext, fail: (command: string) => boolean) {
  const { default: Redis } = await import("ioredis");
  const { getEnv } = await import("../src/lib/env");
  const { resetRedisStateForTests } = await import("../src/lib/redisState");
  const dedup = await import("../src/lib/webhookDedup");
  const values = new Map<string, string>();
  const run = <T>(command: string, value: () => T): T => {
    if (fail(command)) throw new Error("Command timed out");
    return value();
  };
  context.mock.method(Redis.prototype, "connect", async function (this: InstanceType<typeof Redis>) { this.status = "ready"; });
  context.mock.method(Redis.prototype, "disconnect", () => {});
  context.mock.method(Redis.prototype, "exists", async (key: string) => run("exists", () => values.has(key) ? 1 : 0));
  context.mock.method(Redis.prototype, "get", async (key: string) => run("get", () => values.get(key) ?? null));
  context.mock.method(Redis.prototype, "set", async (key: string, value: string, ...rest: unknown[]) => run("set", () => {
    if (rest.includes("NX") && values.has(key)) return null;
    values.set(key, value);
    return "OK";
  }));
  context.mock.method(Redis.prototype, "lindex", async () => run("lindex", () => null));
  context.mock.method(Redis.prototype, "eval", async (_script: string, _count: number, key: string, token: string, ttl?: string) => run("eval", () => {
    if (values.get(key) !== token) return 0;
    if (ttl === undefined) values.delete(key);
    return 1;
  }));
  context.mock.method(Redis.prototype, "pipeline", () => {
    const steps: Array<() => void> = [];
    const pipe = {
      set(key: string, value: string) { steps.push(() => values.set(key, value)); return pipe; },
      eval(_script: string, _count: number, key: string, token: string) { steps.push(() => { if (values.get(key) === token) values.delete(key); }); return pipe; },
      async exec() { return steps.map((step) => { step(); return [null, 1]; }); },
    };
    return pipe;
  });
  for (const env of new Set([getEnv(), dedup.webhookEnvForTests()])) Object.assign(env, { redisStateEnabled: true, redisReplayEnabled: true, redisConversationEnabled: true, redisUrl: "redis://127.0.0.1:6379" });
  resetRedisStateForTests();
  context.after(() => {
    for (const env of new Set([getEnv(), dedup.webhookEnvForTests()])) Object.assign(env, { redisStateEnabled: false, redisReplayEnabled: false, redisConversationEnabled: false });
    resetRedisStateForTests();
  });
}

test("one slow Redis answer costs an Instagram customer nothing", async (context) => {
  const { webhook, sends } = await setup(context);
  let left = 1;
  await slowRedis(context, (command) => command === "lindex" && left-- > 0);
  const raw = instagramMessage("slow-once");
  assert.equal(await post(webhook, raw, await hubHeaders(raw)), 200);
  await settle(() => sends.length > 0, 1200);
  assert.equal(sends.length, 1, "answered on the first try, without waiting for a retry");
});

test("a delivery that failed is tried again by the bot itself, and answered once: the hub was already told yes", async (context) => {
  const { webhook, sends } = await setup(context);
  let left = 2;
  await slowRedis(context, (command) => command === "lindex" && left-- > 0);
  const raw = instagramMessage("slow-twice");
  assert.equal(await post(webhook, raw, await hubHeaders(raw)), 200);
  await settle(() => sends.length > 0, 6000);
  await settle(() => false, 300);
  assert.equal(sends.length, 1);
  assert.match(String((sends[0].body.message as { text?: string })?.text), /ХАЙРХАН 7 АЯЛАЛ/i);
});

test("a delivery that keeps failing stays in the chat's history and becomes a lead for staff", async (context) => {
  const leads: unknown[][] = [];
  const kept: unknown[][] = [];
  const { sends, webhook } = await setup(context, { sql: (sql, params) => {
    if (/INSERT INTO travel_conversations/i.test(sql)) { kept.push(params); return [{ id: kept.length }]; }
    if (!/INSERT INTO travel_leads/i.test(sql)) return undefined;
    leads.push(params);
    return [{ id: 1, platform: "instagram", sender_id: "ig-customer-down", kind: "handoff" }];
  } });
  await slowRedis(context, (command) => command === "lindex");
  const raw = instagramMessage("down");
  assert.equal(await post(webhook, raw, await hubHeaders(raw)), 200);
  await settle(() => leads.length > 0, 12_000);
  assert.deepEqual(sends, []);
  assert.equal(leads.length, 1);
  assert.ok(leads[0].includes("ig-customer-down") && leads[0].includes("instagram") && leads[0].includes(TRIP_QUESTION));
  assert.deepEqual(kept.map((row) => row.slice(0, 3)), [["ig-customer-down", "user", TRIP_QUESTION]], "a chat nobody could answer is still in our list, once");
});

test("a consultant's Instagram reply stops the bot; Meta's greeting and the bot's own message do not", async (context) => {
  for (const [name, customerAgo, mid, pauses] of [
    ["a consultant, ten minutes later", 600_000, "staff", true],
    ["Meta's greeting, two seconds after the customer", 2_000, "greeting", false],
    ["the bot's own message", 600_000, "bot-own", false],
    ["a customer whose message was never seen", null, "unknown", false],
  ] as const) {
    await context.test(name, async (inner) => {
      const paused: string[] = [];
      let recorded = false;
      const { webhook } = await setup(inner, { env: { ...HUB_ENV, ECHO_TAKEOVER_MODE: "enforce" }, sql: (sql, params) => {
        if (/instagram_echo:last_customer/.test(sql)) assert.match(sql, /webhook\.comment_received/, "Meta's own reply to a comment comes seconds after the comment");
        if (/instagram_echo:last_customer/.test(sql)) return [{ at: customerAgo === null ? null : new Date(Date.now() - customerAgo).toISOString() }];
        if (/SELECT mid FROM travel_outbound_messages/i.test(sql)) return [{ mid: "bot-own" }];
        if (/min\(created_at\) AS since FROM travel_outbound_messages/i.test(sql)) return [{ since: "2097-01-01T00:00:00.000Z" }];
        if (/INSERT INTO travel_echo_events/i.test(sql)) { recorded = true; return []; }
        if (/INSERT INTO travel_senders[\s\S]*TRUE, \$2/i.test(sql)) { paused.push(`${params[0]}:${params[1]}`); return []; }
        return undefined;
      } });
      const raw = Buffer.from(JSON.stringify({ object: "instagram", entry: [{ id: IG_ACCOUNT, messaging: [{ sender: { id: IG_ACCOUNT }, recipient: { id: "ig-customer-echo" },
        message: { mid, is_echo: true, text: "Сайн байна уу, суудал байгаа" } }] }] }));
      assert.equal(await post(webhook, raw, await hubHeaders(raw)), 200);
      await settle(() => recorded, 5000);
      assert.equal(recorded, true);
      assert.deepEqual(paused, pauses ? ["ig-customer-echo:operator_reply"] : []);
    });
  }
});

const COMMENT_SETTINGS = { comment_trigger_patterns: ["une", "үнэ", "info", "мэдээлэл", "+"], comment_public_reply: "Чатаар тань бичлээ.", comment_dm_reply: "Аль аяллыг сонирхож байна вэ?" };
const settingsSql = (more?: (sql: string, params: unknown[]) => unknown[] | undefined) => (sql: string, params: unknown[]) =>
  more?.(sql, params) ?? (/FROM travel_bot_settings/i.test(sql) ? [COMMENT_SETTINGS] : undefined);
const messageOf = (sent: Captured) => (sent.body.message as { text?: string })?.text ?? "";
const instagramComment = (id: string, text: string, from = `ig-commenter-${id}`) => Buffer.from(JSON.stringify({ object: "instagram", entry: [{ id: IG_ACCOUNT, time: 1,
  changes: [{ field: "comments", value: { id: `ig-comment-${id}`, text, from: { id: from, username: "somebody" }, media: { id: `ig-media-${id}` } } }] }] }));
const pageComment = (id: string, message: string, extra: object = {}) => Buffer.from(JSON.stringify({ object: "page", entry: [{ id: "1234567890", time: 1,
  changes: [{ field: "feed", value: { item: "comment", verb: "add", comment_id: `fb-comment-${id}`, post_id: `fb-post-${id}`, from: { id: `fb-commenter-${id}`, name: "Нэг Хүн" }, message } }], ...extra }] }));

test("«une hed ve» under an Instagram post is answered in the person's inbox once, and under the comment", async (context) => {
  const kept: unknown[][] = [];
  const { webhook, sends } = await setup(context, { sql: settingsSql((sql, params) => { if (/INSERT INTO travel_conversations/i.test(sql)) { kept.push(params); return [{ id: kept.length }]; } return undefined; }) });
  const raw = instagramComment("1", "une hed ve");
  assert.equal(await post(webhook, raw, await hubHeaders(raw)), 200);
  await settle(() => sends.length > 1);
  assert.equal(sends.length, 2);
  assert.equal(new URL(sends[0].url).pathname.endsWith(`/${IG_ACCOUNT}/messages`), true);
  assert.deepEqual(sends[0].body.recipient, { comment_id: "ig-comment-1" });
  assert.equal(messageOf(sends[0]), COMMENT_SETTINGS.comment_dm_reply);
  assert.equal(new URL(sends[0].url).searchParams.get("appsecret_proof"), LENT_PROOF);
  assert.equal(new URL(sends[1].url).pathname.endsWith("/ig-comment-1/replies"), true);
  assert.equal(sends[1].body.message, COMMENT_SETTINGS.comment_public_reply);
  assert.deepEqual(kept.map((row) => row.slice(0, 3)), [["ig-commenter-1", "user", "[Коммент] une hed ve"], ["ig-commenter-1", "assistant", COMMENT_SETTINGS.comment_dm_reply]]);
  assert.equal(await post(webhook, raw, await hubHeaders(raw)), 200);
  await settle(() => false, 200);
  assert.equal(sends.length, 2, "Meta's second delivery sends nothing");
});

const POST_TRIP = { id: "hub-post-trip", route_name: "САРУУЛ ТАЛЫН АЯЛАЛ", currency: "MNT", status: "active", duration_text: "5 өдөр", departure_dates: ["2098-04-10"], photo_urls: [], adult_price: 1_230_000,
  extra: { website_slug: "saruul-tal", website_published: true } };
type Template = { attachment?: { payload: { text: string; buttons: Array<Record<string, string>> } } };
const cardOf = (sent: Captured) => (sent.body.message as Template).attachment!.payload;
const tripSql = (trips: unknown[], more?: (sql: string, params: unknown[]) => unknown[] | undefined) =>
  settingsSql((sql, params) => more?.(sql, params) ?? (/SELECT[\s\S]*FROM travel_trip_entries/i.test(sql) ? trips : undefined));

test("a comment on a trip's own post gets that trip's page, and the trip is remembered for the chat", async (context) => {
  const trip = POST_TRIP;
  const { webhook, sends } = await setup(context, {
    sql: settingsSql((sql) => (/SELECT[\s\S]*FROM travel_trip_entries/i.test(sql) ? [trip] : undefined)),
    graph: (url) => (url.pathname.endsWith("/ig-media-2") ? { caption: "САРУУЛ ТАЛЫН АЯЛАЛ\nСуудал цөөн үлдлээ" } : undefined),
  });
  const raw = instagramComment("2", "info");
  await post(webhook, raw, await hubHeaders(raw));
  await settle(() => sends.length > 0);
  // The page is a button now, beside the trip's price and days (owner, 2027-01-01).
  const card = cardOf(sends[0]);
  assert.match(card.text, /саруул талын аялал/iu);
  assert.match(card.text, /1,230,000₮/u);
  assert.match(card.text, /4\/10/u);
  assert.equal(card.buttons[0].title, "Хөтөлбөр, үнэ");
  assert.match(card.buttons[0].url, /\/trips\/saruul-tal/);
  const { getTripSelection } = await import("../src/lib/tripSelectionState");
  await settle(() => false, 50);
  assert.equal((await getTripSelection("ig-commenter-2"))?.tripId, trip.id);
});

test("praise, our own comment and a comment Meta refuses: nothing more is sent, and a refusal is not repeated", async (context) => {
  const { webhook, sends } = await setup(context, { sql: settingsSql(), sendStatus: () => 400 });
  for (const raw of [instagramComment("3", "үнэхээр гоё юмаа"), instagramComment("4", "үнэ 100", IG_ACCOUNT)]) await post(webhook, raw, await hubHeaders(raw));
  await settle(() => false, 200);
  assert.deepEqual(sends, []);
  const raw = instagramComment("5", "үнэ?");
  await post(webhook, raw, await hubHeaders(raw));
  await settle(() => sends.length > 0);
  await settle(() => false, 2000);
  assert.equal(sends.length, 1, "no second try and no public «we wrote to you»");
});

test("a comment under a Facebook post comes through the hub and is answered with the hub's token; the message beside it is not", async (context) => {
  const { webhook, sends } = await setup(context, { sql: settingsSql() });
  const raw = pageComment("1", "үнэ?", { messaging: [{ sender: { id: "fb-customer" }, recipient: { id: "1234567890" }, message: { mid: "fb-mid-9", text: TRIP_QUESTION } }] });
  assert.equal(await post(webhook, raw, await hubHeaders(raw)), 200);
  await settle(() => sends.length > 0);
  await settle(() => false, 200);
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0].body.recipient, { comment_id: "fb-comment-1" });
  assert.equal(new URL(sends[0].url).searchParams.get("access_token"), LENT_TOKEN);
  assert.equal((sends[0].body.message as { metadata?: string }).metadata, "uudam-bot-message", "its echo is the bot's, not a consultant's");
  const { pageTokenForRecipient } = await import("../src/lib/env");
  assert.equal(pageTokenForRecipient("1234567890", "x"), "test-page-token", "Messenger replies keep leaving through the UUDAM app");
});

test("a person whose chat a consultant has gets no comment message", async (context) => {
  const { webhook, sends } = await setup(context, { sql: settingsSql((sql) => (/SELECT paused, expires_at, pause_reason/i.test(sql) ? [{ pause_reason: "operator_reply", paused: true, expires_at: "2099-01-01T00:00:00Z" }] : undefined)) });
  const raw = instagramComment("6", "үнэ?");
  await post(webhook, raw, await hubHeaders(raw));
  await settle(() => false, 400);
  assert.deepEqual(sends, []);
});

test("asked for a phone number, Instagram gets a button that calls each number and Messenger its real ones", async (context) => {
  const settings = [{ ...COMMENT_SETTINGS, extra: { contact_phones: "7713 6633 / 8913 6633" } }];
  const { webhook, sends } = await setup(context, { sql: (sql) => (/FROM travel_bot_settings/i.test(sql) ? settings : undefined) });
  const raw = instagramMessage("phone", "Утасны дугаар");
  await post(webhook, raw, await hubHeaders(raw));
  await settle(() => sends.length > 0);
  const onInstagram = cardOf(sends[0]);
  assert.match(onInstagram.text, /7713 6633 \/ 8913 6633/);
  // One button per number, each opening the phone's call screen (owner, 2027-01-01); before, one button opened the contact page.
  assert.deepEqual(onInstagram.buttons.map(({ type, title, url }) => [type, title, new URL(url).pathname]),
    [["web_url", "📞 7713-6633", "/call/77136633"], ["web_url", "📞 8913-6633", "/call/89136633"]]);
  const { sendWithCallButtons } = await import("../src/lib/callButtons");
  sends.length = 0;
  assert.equal(await sendWithCallButtons({ platform: "facebook", senderId: "fb-1", text: "Утас: 7713 6633 / 8913-6633, 9999 0000", token: "test-page-token" }), true);
  assert.deepEqual(cardOf(sends[0]).buttons.map(({ type, payload }) => [type, payload]), [["phone_number", "+97677136633"], ["phone_number", "+97689136633"]]);
  assert.equal(await sendWithCallButtons({ platform: "facebook", senderId: "fb-1", text: "Залгаарай: 9999 0000", token: "test-page-token" }), false, "never a button for somebody else's number");
});

test("the Instagram customer's public profile is stored; tap questions are set only where there are none", async (context) => {
  const profiles: unknown[][] = [];
  const { webhook } = await setup(context, {
    sql: (sql, params) => { if (/INSERT INTO travel_senders[\s\S]*display_name, profile/i.test(sql)) { profiles.push(params); return []; } return undefined; },
    graph: (url) => (url.pathname.endsWith("/ig-customer-profile") ? { name: "Нэг Хүн", username: "neg.hun", follower_count: 12, is_user_follow_business: true, profile_pic: "https://scontent.cdninstagram.com/face.jpg" } : undefined),
    file: (url) => (url.hostname === "scontent.cdninstagram.com" ? PICTURE : undefined),
  });
  const raw = instagramMessage("profile");
  await post(webhook, raw, await hubHeaders(raw));
  await settle(() => profiles.length > 0);
  assert.equal(profiles[0][1], "Нэг Хүн (@neg.hun)");
  // With the time it was read: a profile is read again after a week (profilePhotos.ts).
  const { checkedAt, photo, ...shown } = JSON.parse(String(profiles[0][2])) as Record<string, unknown>;
  assert.deepEqual(shown, { name: "Нэг Хүн", username: "neg.hun", followers: 12, followsUs: true });
  assert.ok(checkedAt);
  assert.match(String(photo), /^data:image\/webp;base64,/, "our own small copy, never Meta's link");

  const { ensureInstagramMenu, resetInstagramMenuForTests } = await import("../src/lib/instagramMenu");
  resetInstagramMenuForTests();
  const written: string[] = [];
  context.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") written.push(Object.keys(JSON.parse(String(init.body))).join());
    return new Response(JSON.stringify({ data: [{ ice_breakers: [{ locale: "default" }] }] }), { status: 200 });
  });
  await ensureInstagramMenu(IG_ACCOUNT, LENT_TOKEN);
  await ensureInstagramMenu(IG_ACCOUNT, LENT_TOKEN);
  assert.deepEqual(written, ["platform,persistent_menu"], "staff's own questions stay; the menu is added once");
  // Our own menu from before the call line is renewed; any other menu stays.
  const { INSTAGRAM_PROFILE } = await import("../src/lib/instagramMenu");
  const lines = INSTAGRAM_PROFILE.persistent_menu[0].call_to_actions;
  for (const [titles, renewed] of [[lines.filter((line) => line.title !== "📞 Залгах"), 1], [lines, 0], [lines.slice(0, 2), 0]] as const) {
    resetInstagramMenuForTests();
    written.length = 0;
    context.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
      if (init?.method === "POST") written.push("menu");
      return new Response(JSON.stringify({ data: [{ ice_breakers: [{ locale: "default" }], persistent_menu: [{ locale: "default", call_to_actions: titles }] }] }), { status: 200 });
    });
    await ensureInstagramMenu(IG_ACCOUNT, LENT_TOKEN);
    assert.equal(written.length, renewed, titles.map((line) => line.title).join(" | "));
  }
});

test("a private reply to an Instagram comment is remembered under the id its echo carries", async () => {
  const { midForms } = await import("../src/lib/instagramMid");
  const encode = (plain: string) => Buffer.from(plain).toString("base64").replace(/[Z+/=]/g, (char) => ({ Z: "ZA", "+": "ZB", "/": "ZC", "=": "ZD" })[char]!);
  assert.deepEqual(midForms(encode("new_ig_dm_item:1:IGMessageID:1:2:3")), [encode("new_ig_dm_item:1:IGMessageID:1:2:3"), encode("ig_dm_item:1:IGMessageID:1:2:3")]);
  assert.deepEqual(midForms("m_abc"), ["m_abc"]);
});

test("which comments ask for something: short words count whole, a sign only alone", async () => {
  const { isCommentTriggerMatch } = await import("../src/lib/webhookMedia");
  const asks = (comment: string) => isCommentTriggerMatch(comment, COMMENT_SETTINGS.comment_trigger_patterns);
  for (const comment of ["une hed ve", "ҮНЭ?", "Info", "+", "+++", "+1", "мэдээлэлээ өгөөч"]) assert.equal(asks(comment), true, comment);
  for (const comment of ["үнэхээр гоё", "Баярлалаа", "❤️", "Тусдаа 2+1 өрөө гоё байсан", ""]) assert.equal(asks(comment), false, comment);
  assert.equal(isCommentTriggerMatch("???", ["????"]), false, "an unreadable list matches nothing");
});

test("a trip's page on Instagram: as a picture through /me, and on a card when Meta refuses the picture", async (context) => {
  const { sends } = await setup(context, { sendStatus: (body) => ((body.message as { attachment?: { type?: string } }).attachment?.type === "image" ? 400 : 200) });
  const instagram = await import("../src/lib/instagram");
  await assert.rejects(instagram.sendImageMessage(IG_ACCOUNT, "ig-c", "https://example.test/a.jpg", LENT_TOKEN));
  await instagram.sendPictureCard(IG_ACCOUNT, "ig-c", { imageUrl: "https://example.test/a.jpg", title: "САРУУЛ ТАЛ", link: "https://example.test/t" }, LENT_TOKEN);
  assert.equal(new URL(sends[0].url).pathname.endsWith("/me/messages"), true);
  assert.equal(new URL(sends[1].url).pathname.endsWith(`/${IG_ACCOUNT}/messages`), true);
  assert.equal((sends[1].body.message as { attachment: { payload: { elements: Array<{ image_url: string }> } } }).attachment.payload.elements[0].image_url, "https://example.test/a.jpg");
});

const ADS_READ = /FROM travel_ads WHERE ad_id = \$1 OR post_id/i;

test("a comment under a boosted post whose words name no trip: the ad's own trip answers", async (context) => {
  const other = { ...POST_TRIP, id: "hub-other", route_name: "ХӨХ НУУРЫН АЯЛАЛ", extra: { website_slug: "khukh-nuur", website_published: true } };
  const { webhook, sends } = await setup(context, {
    sql: tripSql([POST_TRIP, other], (sql, params) => (ADS_READ.test(sql)
      ? ((params[1] as string[]).includes("fb-post-9") ? [{ ad_id: "70001", title: "", image_text: null, staff_trip_ids: ["hub-other"] }] : []) : undefined)),
    graph: (url) => (url.pathname.endsWith("/fb-post-9") ? { message: "Суудал цөөн үлдлээ 🔥" } : undefined),
  });
  const raw = pageComment("9", "үнэ?");
  await post(webhook, raw, await hubHeaders(raw));
  await settle(() => sends.length > 0);
  assert.match(cardOf(sends[0]).text, /хөх нуурын аялал/iu);
  assert.equal(cardOf(sends[0]).buttons[0].type, "web_url");
});

test("Meta refuses the buttons under a comment: the same answer goes as plain text with the page's address", async (context) => {
  const { webhook, sends } = await setup(context, { sql: tripSql([POST_TRIP]), sendStatus: (body) => ((body.message as Template)?.attachment ? 400 : 200),
    sendError: 100, graph: (url) => (url.pathname.endsWith("/ig-media-21") ? { caption: "САРУУЛ ТАЛЫН АЯЛАЛ" } : undefined) });
  const raw = instagramComment("21", "үнэ?");
  await post(webhook, raw, await hubHeaders(raw));
  await settle(() => sends.length > 2);
  assert.match(messageOf(sends[1]), /\/trips\/saruul-tal/);
  assert.match(messageOf(sends[1]), /1,230,000₮/u);
});

test("a post about a few trips: they are listed, and a number picks one", async (context) => {
  const trips = ["a", "b"].map((letter, index) => ({ ...POST_TRIP, id: `hub-few-${letter}`, route_name: `САРУУЛ ТАЛЫН АЯЛАЛ ${index + 4} ӨДӨР`, extra: {} }));
  const { webhook, sends } = await setup(context, { sql: tripSql(trips, (sql) => (ADS_READ.test(sql)
    ? [{ ad_id: "70002", title: "", image_text: null, staff_trip_ids: trips.map((trip) => trip.id) }] : undefined)) });
  const raw = instagramComment("22", "info");
  await post(webhook, raw, await hubHeaders(raw));
  await settle(() => sends.length > 1);
  assert.match(messageOf(sends[0]), /1\. САРУУЛ ТАЛЫН АЯЛАЛ 4 ӨДӨР[\s\S]*2\. САРУУЛ ТАЛЫН АЯЛАЛ 5 ӨДӨР/iu);
  const { getClarificationState } = await import("../src/lib/clarificationState");
  assert.deepEqual((await getClarificationState("ig-commenter-22"))?.candidateTripIds, trips.map((trip) => trip.id));
});

const instagramShare = (id: string, message: object) => Buffer.from(JSON.stringify({ object: "instagram", entry: [{ id: IG_ACCOUNT, messaging: [
  { sender: { id: `ig-customer-${id}` }, recipient: { id: IG_ACCOUNT }, message: { mid: `ig-mid-${id}`, ...message } }] }] }));

test("«үнэ?» on our story is about the story's trip", async (context) => {
  const other = { ...POST_TRIP, id: "hub-other", route_name: "ХӨХ НУУРЫН АЯЛАЛ", adult_price: 3_450_000 };
  const { webhook, sends } = await setup(context, { sql: tripSql([other, POST_TRIP]),
    graph: (url) => (url.pathname.endsWith("/5550001") ? { caption: "Саруул талын аялал" } : undefined) });
  const raw = instagramShare("story", { text: "Үнэ?", reply_to: { story: { id: "5550001", url: "https://scontent.cdninstagram.com/story.jpg" } } });
  await post(webhook, raw, await hubHeaders(raw));
  await settle(() => sends.length > 0);
  const all = JSON.stringify(sends.map(({ body }) => body.message));
  assert.match(all, /1,230,000₮/u);
  assert.doesNotMatch(all, /3,450,000₮/u);
});

const OTHER_TRIPS = ["a", "b"].map((letter, index) => ({ ...POST_TRIP, id: `hub-list-${letter}`, route_name: `ХӨХ НУУРЫН АЯЛАЛ ${index + 4} ӨДӨР`, adult_price: 3_450_000 + index * 10_000, extra: {} }));
const STORY = { reply_to: { story: { id: "5550011", url: "https://scontent.cdninstagram.com/story-11.jpg" } } };
const said = (sends: Array<{ body: Record<string, unknown> }>) => JSON.stringify(sends.map(({ body }) => body.message));

test("a list asked about before never answers for the story; neither does the trip they were on when the story names none", async (context) => {
  const { setClarificationState, getClarificationState } = await import("../src/lib/clarificationState");
  const { setTripSelection, getTripSelection } = await import("../src/lib/tripSelectionState");
  const { appendMessage } = await import("../src/lib/conversation");
  let caption = "Саруул талын аялал";
  const { webhook, sends } = await setup(context, { sql: tripSql([...OTHER_TRIPS, POST_TRIP]), graph: (url) => (url.pathname.endsWith("/5550011") ? { caption } : undefined) });
  const list = `Таны асууж байгаа аялал 2 өөр хувилбартай байна:\n1. ${OTHER_TRIPS[0].route_name}\n2. ${OTHER_TRIPS[1].route_name}\nАль аяллыг сонирхож байна вэ?`;
  await setClarificationState("ig-customer-after-list", [], OTHER_TRIPS.map((own) => own.id));
  await appendMessage("ig-customer-after-list", "assistant", list);
  const first = instagramShare("after-list", { text: "Үнэ?", ...STORY });
  await post(webhook, first, await hubHeaders(first));
  await settle(() => sends.length > 0);
  await settle(() => false, 200);
  assert.match(said(sends), /1,230,000₮/u);
  assert.doesNotMatch(said(sends), /3,4[56]0,000₮/u);

  caption = "Амралтын өдрийн мэнд 🌿";
  sends.length = 0;
  await setTripSelection("ig-customer-unknown-story", { tripId: OTHER_TRIPS[0].id, date: null, hotel: null, package: null, passengers: [] });
  const second = instagramShare("unknown-story", { text: "Үнэ?", ...STORY });
  await post(webhook, second, await hubHeaders(second));
  await settle(() => sends.length > 0, 600);
  assert.doesNotMatch(said(sends), /3,450,000₮/u);
  assert.equal(await getTripSelection("ig-customer-unknown-story"), null);

  await setTripSelection("ig-customer-compliment", { tripId: OTHER_TRIPS[0].id, date: null, hotel: null, package: null, passengers: [] });
  const third = instagramShare("compliment", { text: "❤️", ...STORY });
  await post(webhook, third, await hubHeaders(third));
  await settle(() => false, 300);
  assert.equal((await getTripSelection("ig-customer-compliment"))?.tripId, OTHER_TRIPS[0].id, "a heart asks nothing and changes nothing");
  assert.equal(await getClarificationState("ig-customer-after-list"), null);
});

test("a post and the words typed with it, sent as two messages, are both answered about the post's trip, in order", async (context) => {
  const { setTripSelection } = await import("../src/lib/tripSelectionState");
  await setTripSelection("ig-customer-pair", { tripId: OTHER_TRIPS[0].id, date: null, hotel: null, package: null, passengers: [] });
  const { webhook, sends } = await setup(context, { sql: tripSql([...OTHER_TRIPS, POST_TRIP]),
    graph: async (url) => { if (!url.pathname.endsWith("/5550012")) return undefined; await new Promise((done) => setTimeout(done, 250)); return { caption: "Саруул талын аялал" }; } });
  const share = instagramShare("pair", { attachments: [{ type: "ig_reel", payload: { reel_video_id: "5550012", url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=5550012" } }] });
  const words = Buffer.from(JSON.stringify(JSON.parse(instagramShare("pair", { text: "Үнэ?" }).toString()), (key, value) => (key === "mid" ? "ig-mid-pair-words" : value)));
  await post(webhook, share, await hubHeaders(share));
  await new Promise((done) => setTimeout(done, 60));
  await post(webhook, words, await hubHeaders(words));
  await settle(() => sends.length > 0);
  await settle(() => false, 400);
  assert.match(said(sends), /1,230,000₮/u);
  assert.doesNotMatch(said(sends), /3,4[56]0,000₮/u, "never the trip of before");
  assert.match(said(sends.slice(0, 1)), /САРУУЛ ТАЛЫН АЯЛАЛ/iu, "the post first");
});

test("a post sent while another question is being answered waits its turn; the words after it are about the post", async (context) => {
  const { webhook, sends } = await setup(context, { sql: tripSql([...OTHER_TRIPS, POST_TRIP]),
    graph: async (url) => { if (!/555001[34]$/.test(url.pathname)) return undefined; await new Promise((done) => setTimeout(done, 150)); return { caption: url.pathname.endsWith("3") ? OTHER_TRIPS[0].route_name : "Саруул талын аялал" }; } });
  const message = (mid: string, content: object) => Buffer.from(instagramShare("busy", content).toString().replace("ig-mid-busy", `ig-mid-busy-${mid}`));
  for (const raw of [message("1", { text: "Үнэ?", reply_to: { story: { id: "5550013", url: "https://scontent.cdninstagram.com/story-13.jpg" } } }),
    message("2", { attachments: [{ type: "ig_post", payload: { ig_post_media_id: "5550014", url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=5550014" } }] }),
    message("3", { text: "❤️" }), message("4", { text: "Энэ хэд вэ?" })]) {
    await post(webhook, raw, await hubHeaders(raw));
    await new Promise((done) => setTimeout(done, 20));
  }
  await settle(() => said(sends).includes("1,230,000₮"));
  await settle(() => false, 300);
  const all = said(sends);
  assert.match(all, /3,450,000₮[\s\S]*САРУУЛ ТАЛЫН АЯЛАЛ[\s\S]*1,230,000₮/iu);
  assert.doesNotMatch(all.slice(all.search(/САРУУЛ ТАЛЫН АЯЛАЛ/iu)), /3,450,000₮/u);
  const state = webhook.getWebhookRuntimeDiagnostics();
  assert.deepEqual([state.pendingMessages, state.activeConversations], [0, 0]);
});

test("the answer about a post that Meta refuses once is sent again, and the post is kept once", async (context) => {
  const kept: unknown[][] = [];
  let refused = 0;
  const removed: unknown[][] = [];
  const { webhook, sends } = await setup(context, { sendError: 2, sendStatus: () => (refused++ < 1 ? 500 : 200),
    sql: tripSql([POST_TRIP], (sql, params) => {
      if (/DELETE FROM travel_conversations/i.test(sql)) { removed.push(params); return []; }
      if (/INSERT INTO travel_conversations/i.test(sql) && JSON.stringify(params).includes("пост илгээсэн")) { kept.push(params); return [{ id: 40 + kept.length }]; }
      return undefined;
    }),
    graph: (url) => (url.pathname.endsWith("/5550015") ? { caption: "Саруул талын аялал" } : undefined) });
  const raw = instagramShare("refused", { attachments: [{ type: "ig_post", payload: { ig_post_media_id: "5550015", url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=5550015" } }] });
  await post(webhook, raw, await hubHeaders(raw));
  await settle(() => sends.length > 1, 4000);
  assert.ok(sends.length > 1, "tried again");
  assert.equal(kept.length - removed.length, 1, "one line in the history");
});

test("the same story answer delivered again does not undo what the customer chose since", async (context) => {
  const { setTripSelection, getTripSelection } = await import("../src/lib/tripSelectionState");
  const { webhook, sends } = await setup(context, { sql: tripSql([...OTHER_TRIPS, POST_TRIP]), graph: (url) => (url.pathname.endsWith("/5550011") ? { caption: "Саруул талын аялал" } : undefined) });
  const raw = instagramShare("again", { text: "Үнэ?", ...STORY });
  await post(webhook, raw, await hubHeaders(raw));
  await settle(() => sends.length > 0);
  await settle(() => false, 200);
  await setTripSelection("ig-customer-again", { tripId: OTHER_TRIPS[1].id, date: null, hotel: null, package: null, passengers: [] });
  await post(webhook, raw, await hubHeaders(raw));
  await settle(() => false, 300);
  assert.equal((await getTripSelection("ig-customer-again"))?.tripId, OTHER_TRIPS[1].id);
});

test("only an answer to a story is surely ours; a story sent to us is read like any other post", async () => {
  const { sharedPostIn } = await import("../src/lib/sharedPost");
  assert.equal(sharedPostIn({ attachments: [{ type: "ig_story", payload: { id: "9", title: "Саруул талын аялал", url: "https://scontent.cdninstagram.com/x.jpg" } }] })?.kind, "post");
  assert.equal(sharedPostIn({ text: "Үнэ?", ...STORY })?.kind, "story");
});

test("one of our posts sent with no words is answered about its trip; somebody else's goes to staff", async (context) => {
  const leads: unknown[][] = [];
  const { webhook, sends } = await setup(context, {
    sql: tripSql([POST_TRIP], (sql, params) => { if (/INSERT INTO travel_leads/i.test(sql)) { leads.push(params); return [{ id: 1 }]; } return undefined; }),
    graph: (url) => (url.pathname.endsWith("/5550002") ? { caption: "Саруул талын аялал" } : undefined) });
  const ours = instagramShare("ours", { attachments: [{ type: "ig_post", payload: { ig_post_media_id: "5550002", title: "Саруул талын аялал", url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=5550002" } }] });
  await post(webhook, ours, await hubHeaders(ours));
  await settle(() => sends.length > 0);
  assert.match(JSON.stringify(sends[0]?.body.message), /САРУУЛ ТАЛЫН АЯЛАЛ/iu);
  assert.equal(leads.length, 0);
  await settle(() => false, 300);
  sends.length = 0;
  const theirs = instagramShare("theirs", { attachments: [{ type: "ig_reel", payload: { reel_video_id: "5550003", title: "Саруул талын аялал", url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=5550003" } }] });
  await post(webhook, theirs, await hubHeaders(theirs));
  await settle(() => leads.length > 0);
  assert.equal(leads.length, 1);
  assert.deepEqual(sends, [], "another page's post is never answered with our trip");
  const { withoutSharedPosts } = await import("../src/lib/sharedPost");
  assert.deepEqual(withoutSharedPosts([{ type: "image" }, { type: "ig_post" }, { type: "story_mention" }, { type: "file" }]).map(({ type }) => type), ["image", "file"], "a photo beside a post is still read");
});
