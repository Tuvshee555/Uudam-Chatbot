import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { applyTestEnv } from "./helpers/env";

/**
 * 2026-12-12: every "seen" receipt read the bot settings and ran the follow-up sweep, so the database
 * stayed awake all day. A receipt needs nothing from it, unless a waiting message is due. Invented ids.
 */
test("a seen receipt leaves the database asleep until a waiting message is due", async (context) => {
  applyTestEnv({ NEON_DATABASE_URL: "postgres://test:test@127.0.0.1:1/seen-receipts", BOOKING_DATABASE_URL: undefined,
    UPSTASH_REDIS_REST_URL: "https://notes.example.test", UPSTASH_REDIS_REST_TOKEN: "test-token" });
  process.env.TRAFFIC_SWEEP = "on";
  const { Pool } = await import("pg");
  const queries: string[] = [];
  const query = async (sql: string) => { queries.push(sql); return { rows: [], rowCount: 0 }; };
  context.mock.method(Pool.prototype, "query", query as unknown as typeof Pool.prototype.query);
  context.mock.method(Pool.prototype, "connect", (async () => ({ query, release() {} })) as unknown as typeof Pool.prototype.connect);
  let due: string | null = null;
  context.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    assert.equal(String(input), "https://notes.example.test/pipeline", "nothing else is called");
    const commands = JSON.parse(String(init?.body)) as string[][];
    return Response.json(commands.map(([name, key]) => ({ result: name === "GET" && key.endsWith(":nudge-due") ? due : null })));
  });
  const webhook = await import("../src/pages/api/webhook");
  const { closeNeonPool } = await import("../src/lib/neonDb");
  const call = async (entry: Record<string, unknown>) => {
    const raw = Buffer.from(JSON.stringify({ object: "page", entry: [{ id: "1234567890", ...entry }] }));
    const req = { method: "POST", url: "/api/webhook", query: {}, headers: { "content-type": "application/json",
      "content-length": String(raw.length), "x-hub-signature-256": `sha256=${createHmac("sha256", "test-meta-secret").update(raw).digest("hex")}` },
      async *[Symbol.asyncIterator]() { yield raw; } };
    let status = 200;
    const res = { status(code: number) { status = code; return res; }, json() { return res; }, send() { return res; },
      end() { return res; }, setHeader() {}, get statusCode() { return status; } };
    await webhook.default(req as never, res as never);
    await new Promise((resolve) => setTimeout(resolve, 50));
    return status;
  };
  const seen = { messaging: [{ sender: { id: "c1" }, recipient: { id: "1234567890" }, timestamp: 1, read: { watermark: 1 } }] };
  try {
    assert.equal(await call(seen), 200);
    assert.equal(await call({ messaging: [{ sender: { id: "c1" }, recipient: { id: "1234567890" }, reaction: { reaction: "love" } }] }), 200);
    assert.equal(await call({ changes: [{ field: "feed", value: { item: "reaction", verb: "add", from: { id: "c2" } } }] }), 200);
    assert.deepEqual(queries, [], "receipts and reactions ask the database nothing");

    due = String(Date.now() - 1000);
    assert.equal(await call(seen), 200);
    assert.ok(queries.some((sql) => /INSERT INTO travel_sweep_lock/i.test(sql)), "a message is due: the receipt sets off the sweep");

    queries.length = 0;
    due = null;
    assert.equal(await call({ changes: [{ field: "feed", value: { item: "comment", verb: "add", from: { id: "c2" }, message: "Үнэ?", comment_id: "p_1" } }] }), 200);
    assert.ok(queries.some((sql) => /FROM travel_bot_settings/i.test(sql)), "a customer's comment is still checked against the settings");
  } finally {
    delete process.env.TRAFFIC_SWEEP;
    await closeNeonPool();
  }
});
