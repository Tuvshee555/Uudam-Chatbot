import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { applyTestEnv } from "./helpers/env";

/**
 * 2026-12-12: the database was awake (and billed) 7–12 hours a day because "seen" receipts, open admin
 * tabs and website visits each asked it a question that had not changed. These tests hold the answers
 * that now come from the shared notepad. Invented data only.
 */
const store = new Map<string, string>();
let down = false;
let commandsSent: string[][] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  applyTestEnv({ UPSTASH_REDIS_REST_URL: "https://notes.example.test", UPSTASH_REDIS_REST_TOKEN: "test-token",
    NEON_DATABASE_URL: "postgres://fixture:fixture@127.0.0.1:1/sleep" });
  store.clear();
  down = false;
  commandsSent = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(String(url), "https://notes.example.test/pipeline");
    if (down) return new Response("no", { status: 500 });
    const commands = (JSON.parse(String(init?.body)) as Array<Array<string | number>>).map((command) => command.map(String));
    commandsSent.push(...commands);
    return Response.json(commands.map(([name, key, value, ...rest]) => {
      if (name === "GET") return { result: store.get(key) ?? null };
      if (name === "MGET") return { result: [key, value, ...rest].filter(Boolean).map((each) => store.get(each) ?? null) };
      if (name === "DEL") return { result: store.delete(key) ? 1 : 0 };
      if (name === "SET") {
        if (rest.includes("NX") && store.has(key)) return { result: null };
        store.set(key, value);
        return { result: "OK" };
      }
      return { error: `unknown ${name}` };
    }));
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

test("only writes another reader keeps a copy of are watched", async () => {
  const { watchedChanges } = await import("../src/lib/writeWatch");
  assert.deepEqual(watchedChanges(`UPDATE "Departure" SET status=$2 WHERE id=$1`), ["trips"]);
  assert.deepEqual(watchedChanges(`INSERT INTO "Trip" ("id") VALUES ($1)`), ["trips"]);
  assert.deepEqual(watchedChanges(`WITH x AS (UPDATE "Departure" d SET price=1 RETURNING 1) SELECT * FROM x`), ["trips"]);
  assert.deepEqual(watchedChanges(`UPDATE travel_leads SET status='seen' WHERE id=$1`), ["leads"]);
  assert.deepEqual(watchedChanges(`UPDATE travel_senders SET paused = FALSE, pause_reason = '' WHERE sender_id = $1`), ["leads"]);
  assert.deepEqual(watchedChanges(`DELETE FROM travel_senders WHERE sender_id = $1`), ["leads"]);
  assert.deepEqual(watchedChanges(`UPDATE travel_senders SET last_msg_at = NOW() WHERE sender_id = $1`), [], "every message does this");
  assert.deepEqual(watchedChanges(`SELECT * FROM "Trip" WHERE id=$1 FOR UPDATE`), []);
  assert.deepEqual(watchedChanges(`SELECT 'UPDATE "Trip" SET x' AS text`), []);
});

function fakeClient(rowCount: number | null = 1) {
  return {
    failing: false,
    query(text: string, _values?: unknown, callback?: (error: Error | null, result: unknown) => void): unknown {
      const error = this.failing ? new Error("refused") : null;
      const result = { command: text.split(" ")[0], rowCount, rows: [] };
      if (callback) { callback(error, result); return undefined; }
      return error ? Promise.reject(error) : Promise.resolve(result);
    },
  };
}

test("a change is noted after it is committed, never before and never when it was undone", async () => {
  const { __watchClientForTests } = await import("../src/lib/writeWatch");
  const noted: string[][] = [];
  const client = fakeClient();
  __watchClientForTests(client as never, (changes) => noted.push([...changes]));
  await client.query("BEGIN");
  await client.query(`UPDATE "Departure" SET status=$1`, ["FULL"]);
  await client.query(`UPDATE "Trip" SET price=$1`, [1]);
  assert.equal(noted.length, 0, "not while others still see the old row");
  await client.query("COMMIT");
  assert.deepEqual(noted, [["trips"]], "once for the whole transaction");

  await client.query("BEGIN");
  await client.query(`UPDATE "Trip" SET price=$1`, [2]);
  await client.query("SAVEPOINT a");
  await client.query("ROLLBACK TO SAVEPOINT a");
  await client.query("COMMIT");
  assert.equal(noted.length, 2, "going back to a savepoint keeps the earlier write");

  await client.query("BEGIN");
  await client.query(`UPDATE "Trip" SET price=$1`, [3]);
  await client.query("ROLLBACK");
  await client.query("SELECT 1");
  assert.equal(noted.length, 2, "an undone write is not a change");

  // The pool's own calls use a callback.
  await new Promise((resolve) => { client.query(`INSERT INTO travel_leads (kind) VALUES ($1)`, ["booking"], resolve); });
  assert.deepEqual(noted[2], ["leads"]);
  client.failing = true;
  await assert.rejects(client.query(`UPDATE travel_leads SET status=$1`, ["seen"]) as Promise<unknown>);
  assert.equal(noted.length, 3, "a refused write is not a change");

  const nothing = fakeClient(0);
  __watchClientForTests(nothing as never, (changes) => noted.push([...changes]));
  await nothing.query(`UPDATE "Departure" SET status=$1 WHERE id=$2`, ["FULL", "x"]);
  assert.equal(noted.length, 3, "a write that matched no row changed nothing");
});

test("a trip change reaches the live and the local notes with a value never used before", async () => {
  const { noteChanges, changesNoted } = await import("../src/lib/writeWatch");
  noteChanges(["trips"]);
  await changesNoted();
  const first = store.get("shared:trips-rev");
  assert.ok(first && store.get("shared-dev:trips-rev"));
  noteChanges(["trips", "leads"]);
  await changesNoted();
  assert.notEqual(store.get("shared:trips-rev"), first);
  assert.ok([...store.keys()].some((key) => /^shared:\w+:leads-rev$/.test(key)), "the lead note is per brand");
});

const lead = (over: Record<string, unknown> = {}) => ({
  id: 1, kind: "booking", platform: "facebook", sender_id: "s1", customer_message: "", contact_phone: "", context: "", status: "new",
  lead_status: "new_lead", created_at: "2098-02-01T00:00:00.000Z", seen_at: null, last_activity_at: null, ...over,
}) as never;

test("the lead count is read from the database once, then again only after a lead changed or lapsed", async () => {
  const { leadAttentionSummary } = await import("../src/lib/leadSummaryCache");
  const { noteChanges, changesNoted } = await import("../src/lib/writeWatch");
  let reads = 0;
  let leads = [lead()];
  const load = async () => { reads += 1; return leads; };
  const now = new Date("2098-02-01T01:00:00Z");
  const first = await leadAttentionSummary(load, now);
  assert.equal(first.booking, 1);
  for (let i = 0; i < 5; i++) assert.deepEqual(await leadAttentionSummary(load, now), first);
  assert.equal(reads, 1, "an open dashboard asks every 20 seconds: no database");

  leads = [lead(), lead({ id: 2, sender_id: "s2" })];
  noteChanges(["leads"]);
  await changesNoted();
  assert.equal((await leadAttentionSummary(load, now)).booking, 2, "a new lead is counted at the next check");
  assert.equal(reads, 2);

  const lapsed = new Date("2098-02-08T00:30:00Z");
  assert.equal((await leadAttentionSummary(load, lapsed)).needsAttention, 0, "seven quiet days: no longer counted");
  assert.equal(reads, 3);
});

test("a seen receipt sets off a waiting message when it is due, and nothing before", async () => {
  const { nudgeIsDue, setNudgeDue, clearNudgeDue } = await import("../src/lib/nudgeDue");
  const now = Date.now();
  assert.equal(await nudgeIsDue(now), false, "nobody is waiting");
  await setNudgeDue(now + 30 * 60_000);
  assert.equal(await nudgeIsDue(now + 29 * 60_000), false);
  assert.equal(await nudgeIsDue(now + 30 * 60_000), true);
  await clearNudgeDue();
  assert.equal(await nudgeIsDue(now + 60 * 60_000), false);
});

test("a message due at night is noted for 09:00 in Ulaanbaatar", async () => {
  const { afterQuietHours } = await import("../src/lib/trafficSweep");
  const at = (iso: string) => new Date(afterQuietHours(Date.parse(iso))).toISOString();
  assert.equal(at("2098-02-01T14:20:00.000Z"), "2098-02-02T01:00:00.000Z", "22:20 → 09:00");
  assert.equal(at("2098-02-01T00:59:00.000Z"), "2098-02-01T01:00:00.000Z", "08:59 → 09:00");
  assert.equal(at("2098-02-01T13:59:00.000Z"), "2098-02-01T13:59:00.000Z", "21:59 stays");
});

test("trip rows are read again only after a trip changed, and a caller cannot change the kept ones", async (context) => {
  const { Pool } = await import("pg");
  let version: string | null = "2:a";
  context.mock.method(Pool.prototype, "query", async () => ({ rows: version ? [{ version }] : [] }));
  const { cachedTripRows } = await import("../src/lib/tripRowsCache");
  let loads = 0;
  const load = async () => { loads += 1; return [{ id: "norvel", extra: { price: loads } }]; };
  const first = await cachedTripRows("test", load);
  (first![0].extra as { price: number }).price = 999;
  assert.deepEqual(await cachedTripRows("test", load), [{ id: "norvel", extra: { price: 1 } }]);
  assert.equal(loads, 1);
  version = "2:b";
  assert.deepEqual(await cachedTripRows("test", load), [{ id: "norvel", extra: { price: 2 } }], "a saved trip is seen at once");
  version = null;
  await cachedTripRows("test", load);
  await cachedTripRows("test", load);
  assert.equal(loads, 4, "no fingerprint: always read");
});

// Last: after a failure the notepad rests for 30 seconds.
test("the notepad down: everything asks the database, as before", async () => {
  down = true;
  const { leadAttentionSummary } = await import("../src/lib/leadSummaryCache");
  const { nudgeIsDue } = await import("../src/lib/nudgeDue");
  let reads = 0;
  for (let i = 0; i < 3; i++) await leadAttentionSummary(async () => { reads += 1; return []; });
  assert.equal(reads, 3);
  assert.equal(await nudgeIsDue(), true, "a due message is never held back by the notepad");
});
