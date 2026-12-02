import test from "node:test";
import assert from "node:assert/strict";
import { checkMessengerPage, checkMessengerPages, metaErrorOf } from "../src/lib/messengerPageHealth";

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
