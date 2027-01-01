import test from "node:test";
import assert from "node:assert/strict";
import { appWebhookOf, checkLentInstagram, checkMessengerPage, checkMessengerPages, inboxActivity, metaErrorOf } from "../src/lib/messengerPageHealth";

test("the app's webhook report says what is switched on and where, without its query string", () => {
  assert.deepEqual(appWebhookOf({ data: [{ object: "page", active: false, callback_url: "https://bot.example/api/webhook?x=1", fields: [{ name: "messages", version: "v1" }] }] }),
    [{ object: "page", active: false, callback: "https://bot.example/api/webhook", fields: ["messages"] }]);
  assert.deepEqual(appWebhookOf({ error: { message: "no" } }), []);
});

test("the inbox report counts threads since a moment and the ones nobody answered", () => {
  const thread = (updated_time: string, from: string) => ({ updated_time, messages: { data: [{ from: { id: from } }] } });
  const report = inboxActivity({ data: [
    thread("2099-01-05T10:00:00+0000", "customer-1"), thread("2099-01-05T11:00:00+0000", "page-1"), thread("2098-12-01T10:00:00+0000", "customer-2"),
  ] }, "page-1", "2099-01-05T00:00:00Z");
  assert.deepEqual(report, { newestActivity: "2099-01-05T11:00:00+0000", threadsSince: 2, waitingForAnswer: 1, newestWaiting: "2099-01-05T10:00:00+0000" });
  assert.deepEqual(inboxActivity({}, "page-1", "2099-01-05T00:00:00Z"), { newestActivity: null, threadsSince: 0, waitingForAnswer: 0, newestWaiting: null });
});

// Invented page ids and tokens; Meta is never called.
const page = { pageId: "900000000001234", token: "invented-token" };
const answer = (status: number, body: unknown) => async () => ({ status, json: async () => body });

test("a page whose app receives messages is healthy", async () => {
  const health = await checkMessengerPage(page, answer(200, { data: [{ name: "Bot", subscribed_fields: ["messages", "message_echoes"] }] }));
  assert.deepEqual(health, { page: "…1234", ok: true, tokenAccepted: true, messagesSubscribed: true, error: null });
});

test("a refused token is an outage and keeps Meta's own reason", async () => {
  const health = await checkMessengerPage(page, answer(400, { error: { code: 190, error_subcode: 460, type: "OAuthException", message: "The session has been invalidated" } }));
  assert.equal(health.ok, false);
  assert.equal(health.tokenAccepted, false);
  assert.deepEqual(health.error, { code: 190, subcode: 460, type: "OAuthException", message: "The session has been invalidated" });
});

test("a good token with no message subscription is an outage too", async () => {
  const health = await checkMessengerPage(page, answer(200, { data: [] }));
  assert.equal(health.ok, false);
  assert.equal(health.tokenAccepted, true);
});

test("a token that may not read the subscription is alive: no outage, and the page says it could not be read", async () => {
  const health = await checkMessengerPage(page, answer(403, { error: { code: 200, type: "OAuthException", message: "(#200) Requires pages_manage_metadata permission to manage the object" } }));
  assert.equal(health.ok, true);
  assert.equal(health.tokenAccepted, true);
  assert.equal(health.messagesSubscribed, null);
  assert.equal(health.error?.code, 200, "Meta's reason is kept");
  assert.equal((await checkMessengerPage(page, answer(400, { error: { code: 100, message: "Unsupported get request" } }))).ok, false, "any other refusal is still an outage");
});

test("an unreachable Meta is reported, never thrown", async () => {
  const health = await checkMessengerPage(page, async () => { throw new TypeError("network down"); });
  assert.equal(health.ok, false);
  assert.equal(health.error?.type, "network");
});

test("an old dead page beside a working one is not an outage; no working page is", async () => {
  const pages = [page, { pageId: "900000000005678", token: "other" }];
  const oneWorks = await checkMessengerPages(pages, async (url) => url.includes("5678")
    ? { status: 200, json: async () => ({ data: [{ subscribed_fields: ["messages"] }] }) }
    : { status: 400, json: async () => ({ error: { code: 190, message: "dead" } }) });
  assert.equal(oneWorks.ok, true);
  assert.equal((await checkMessengerPages(pages, answer(400, {}))).ok, false);
  assert.equal((await checkMessengerPages([], answer(200, {}))).ok, false, "a bot with no page configured cannot answer anyone");
});

test("a token inside Meta's message is never repeated", () => {
  const token = `EAA${"b".repeat(40)}`;
  assert.equal(metaErrorOf({ error: { message: `Bad token ${token} here` } })?.message, "Bad token [token] here");
  assert.equal(metaErrorOf({ data: [] }), null);
});

test("an Instagram login Meta refuses is told as refused; anything unclear is not", async () => {
  const lent = { instagramId: "17840000000001234", token: "lent-token", appsecretProof: "a".repeat(64) };
  const refused = await checkLentInstagram(lent, answer(400, { error: { code: 190, error_subcode: 460, type: "OAuthException", message: "The session has been invalidated because the user changed their password" } }));
  assert.equal(refused?.ok, false);
  assert.equal(refused?.error?.subcode, 460);
  assert.equal(JSON.stringify(refused).includes("lent-token"), false, "never the token");
  assert.equal((await checkLentInstagram(lent, answer(200, { id: lent.instagramId })))?.ok, true);
  assert.equal(await checkLentInstagram(lent, answer(400, { error: { code: 100, message: "Unsupported get request" } })), null);
  assert.equal(await checkLentInstagram(lent, async () => { throw new TypeError("network down"); }), null);
  assert.equal(await checkLentInstagram(null), null);
});

test("the health check fails when Meta refuses the Instagram login, and not when the answer is unclear", async (context) => {
  const { applyTestEnv } = await import("./helpers/env");
  applyTestEnv({ CRON_SECRET: "test-cron-secret-0123456789", URSGAL_HUB_ROUTE_ID: "0123456789abcdef", URSGAL_HUB_SECRET: "test-route-secret-5d2c8e1a9f7b3d6c-0a4e8c2f6b1d9a3e", URSGAL_HUB_URL: "https://hub.example.test" });
  (await import("../src/lib/env")).resetEnvCacheForTests();
  const handler = (await import("../src/pages/api/cron/messenger-health")).default;
  let instagram: [number, object] = [200, { id: "17840000000001234" }];
  context.mock.method(globalThis, "fetch", async (input: unknown) => {
    const url = String(input);
    const [status, body] = url.includes("/page-token") ? [200, { token: "lent-token", instagramId: "17840000000001234", appsecretProof: "a".repeat(64) }]
      : url.includes("/subscribed_apps") ? [200, { data: [{ subscribed_fields: ["messages"] }] }] : instagram;
    return new Response(JSON.stringify(body), { status });
  });
  const ask = async () => {
    let status = 0;
    let body: { ok?: boolean } = {};
    const res = { status(code: number) { status = code; return res; }, json(value: object) { body = value; return res; }, end() { return res; }, setHeader() {} };
    await handler({ method: "GET", headers: { authorization: "Bearer test-cron-secret-0123456789" } } as never, res as never);
    return [status, body.ok];
  };
  assert.deepEqual(await ask(), [200, true]);
  instagram = [400, { error: { code: 190, error_subcode: 460, message: "The session has been invalidated" } }];
  assert.deepEqual(await ask(), [503, false]);
  instagram = [400, { error: { code: 100, message: "Unsupported get request" } }];
  assert.deepEqual(await ask(), [200, true]);
});
