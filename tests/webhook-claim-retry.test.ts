/**
 * A claim that Redis stored but answered too late was given up on, and Facebook's redelivery then met it as somebody
 * else's: 28 customer messages got silence (2026-12-19 .. 12-23).
 */
import assert from "node:assert/strict";
import test from "node:test";
import Redis from "ioredis";
import { applyTestEnv } from "./helpers/env";

applyTestEnv();

test("a claim stored but answered late is still ours, and a lost one leaves the redelivery free", async (t) => {
  const { getEnv } = await import("../src/lib/env");
  const { resetRedisStateForTests } = await import("../src/lib/redisState");
  const webhook = await import("../src/lib/webhookDedup");
  Object.assign(getEnv(), { redisStateEnabled: true, redisReplayEnabled: true, redisConversationEnabled: false, redisUrl: "redis://127.0.0.1:6379" });
  webhook.resetWebhookStateForTests();
  const values = new Map<string, string>();
  let late = 0;
  let down = false;
  const answer = <T>(value: T): T => {
    if (late > 0) { late--; throw new Error("Command timed out"); }
    return value;
  };
  t.mock.method(Redis.prototype, "connect", async function (this: Redis) { this.status = "ready"; });
  t.mock.method(Redis.prototype, "disconnect", () => {});
  t.mock.method(Redis.prototype, "exists", async (key: string) => values.has(key) ? 1 : 0);
  t.mock.method(Redis.prototype, "get", async (key: string) => { if (down) throw new Error("Command timed out"); return values.get(key) ?? null; });
  t.mock.method(Redis.prototype, "set", async (key: string, value: string) => {
    const free = !values.has(key);
    if (free) values.set(key, value);
    return answer(free ? "OK" : null);
  });
  t.mock.method(Redis.prototype, "eval", async (_script: string, _count: number, key: string, token: string) => {
    if (values.get(key) !== token) return answer(0);
    values.delete(key);
    return answer(1);
  });
  try {
    late = 1;
    const claim = await webhook.claimEventForProcessingConsistent("late");
    assert.equal(claim.state, "acquired");
    assert.equal((await webhook.claimEventForProcessingConsistent("late")).state, "in_progress", "another delivery is still a duplicate");
    late = 1;
    await claim.release();
    assert.equal(values.size, 0);

    late = 1;
    down = true;
    await assert.rejects(webhook.claimEventForProcessingConsistent("lost"), webhook.RetryableWebhookError);
    down = false;
    assert.equal((await webhook.claimEventForProcessingConsistent("lost")).state, "acquired", "the redelivery is processed");
  } finally {
    Object.assign(getEnv(), { redisStateEnabled: false, redisReplayEnabled: false });
    resetRedisStateForTests();
  }
});

test("the last reply cannot be read or kept: the customer's message still goes on", async (t) => {
  const { getEnv } = await import("../src/lib/env");
  const { resetRedisStateForTests } = await import("../src/lib/redisState");
  const webhook = await import("../src/lib/webhookDedup");
  resetRedisStateForTests();
  Object.assign(getEnv(), { redisStateEnabled: true, redisReplayEnabled: true, redisConversationEnabled: true, redisUrl: "redis://127.0.0.1:6379" });
  webhook.resetWebhookStateForTests();
  const slow = async () => { throw new Error("Command timed out"); };
  t.mock.method(Redis.prototype, "connect", async function (this: Redis) { this.status = "ready"; });
  t.mock.method(Redis.prototype, "disconnect", () => {});
  t.mock.method(Redis.prototype, "get", slow);
  t.mock.method(Redis.prototype, "set", slow);
  try {
    assert.equal(await webhook.getLastReplyConsistent("a"), null);
    await webhook.setLastReplyConsistent("a", "Сайн байна уу");
    assert.equal((await webhook.getLastReplyConsistent("a"))?.text, "Сайн байна уу");
  } finally {
    Object.assign(getEnv(), { redisStateEnabled: false, redisReplayEnabled: false, redisConversationEnabled: false });
    resetRedisStateForTests();
  }
});

test("the conversation's lock and queue survive one slow answer", async (t) => {
  const { getEnv } = await import("../src/lib/env");
  const { resetRedisStateForTests } = await import("../src/lib/redisState");
  const webhook = await import("../src/lib/webhookDedup");
  resetRedisStateForTests();
  Object.assign(getEnv(), { redisStateEnabled: true, redisReplayEnabled: true, redisConversationEnabled: true, redisUrl: "redis://127.0.0.1:6379" });
  webhook.resetWebhookStateForTests();
  const values = new Map<string, string>();
  let late = 0;
  // Stored (or read), and only answered too late.
  const answer = <T>(value: T): T => { if (late > 0) { late--; throw new Error("Command timed out"); } return value; };
  t.mock.method(Redis.prototype, "connect", async function (this: Redis) { this.status = "ready"; });
  t.mock.method(Redis.prototype, "disconnect", () => {});
  t.mock.method(Redis.prototype, "exists", async (key: string) => answer(values.has(key) ? 1 : 0));
  t.mock.method(Redis.prototype, "get", async (key: string) => answer(values.get(key) ?? null));
  t.mock.method(Redis.prototype, "set", async (key: string, value: string) => { const free = !values.has(key); if (free) values.set(key, value); return answer(free ? "OK" : null); });
  const queue = [JSON.stringify({ payload: { platform: "instagram", senderId: "a", text: "x", pageId: "p", token: null }, receipt: "r1" })];
  t.mock.method(Redis.prototype, "lindex", async () => answer(queue[0] ?? null));
  t.mock.method(Redis.prototype, "eval", async (_script: string, _count: number, _key: string, receipt: string) => {
    const head = queue[0] === receipt;
    if (head) queue.shift();
    return answer(head ? 1 : 0);
  });
  try {
    late = 1;
    assert.equal(await webhook.hasConversationLockConsistent("c"), false);
    late = 1;
    assert.ok(await webhook.acquireConversationLockConsistent("c"), "the lock stored by the first try is ours");
    assert.equal(await webhook.acquireConversationLockConsistent("c"), "", "somebody else still finds it taken");
    late = 1;
    const head = await webhook.peekPendingConversationConsistent("c");
    assert.equal(head?.payload.text, "x");
    late = 1;
    assert.equal(await webhook.acknowledgePendingConversationConsistent("c", head!), true, "taken off by the first try");
    assert.equal(await webhook.acknowledgePendingConversationConsistent("c", head!), false, "a receipt that is not at the head is still refused");
  } finally {
    Object.assign(getEnv(), { redisStateEnabled: false, redisReplayEnabled: false, redisConversationEnabled: false });
    resetRedisStateForTests();
  }
});
