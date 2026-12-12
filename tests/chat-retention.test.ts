import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { applyTestEnv } from "./helpers/env";

applyTestEnv({});

const NOW = new Date("2098-03-20T04:00:00Z");

async function database() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE travel_conversations (id BIGSERIAL PRIMARY KEY, sender_id TEXT, platform TEXT DEFAULT 'facebook', role TEXT, text TEXT, attachments JSONB DEFAULT '[]', created_at TIMESTAMPTZ);
    CREATE TABLE travel_chat_daily (sender_id TEXT, platform TEXT, role TEXT, day DATE, n INTEGER, PRIMARY KEY (sender_id, platform, role, day));
    CREATE TABLE travel_senders (sender_id TEXT PRIMARY KEY, last_staff_reply_at TIMESTAMPTZ);
    CREATE TABLE travel_customer_documents (id BIGSERIAL PRIMARY KEY, category TEXT, status TEXT DEFAULT 'needs_review', confidence REAL DEFAULT 0, mime_type TEXT DEFAULT 'image/jpeg',
      extracted_json JSONB DEFAULT '{}', matched_payment_id BIGINT, duplicate_of_id BIGINT, received_at TIMESTAMPTZ, created_at TIMESTAMPTZ, purged_at TIMESTAMPTZ);
    CREATE TABLE trip_card_images (brand TEXT, trip_id TEXT, version TEXT, idx INT, created_at TIMESTAMPTZ);`);
  return db;
}

test("the cutoff is a whole Ulaanbaatar day, 15 days back", async () => {
  const { chatCutoff } = await import("../src/lib/chatRetention");
  assert.equal(chatCutoff(NOW), "2098-03-04T16:00:00.000Z");
  assert.equal(chatCutoff(new Date("2098-03-19T16:00:00Z")), "2098-03-04T16:00:00.000Z");
});

test("old chats go; their counts and the consultant's last reply time stay; recent chats and test sessions' counts do not mix in", async () => {
  const { DELETE_OLD_CHATS_SQL, chatCutoff } = await import("../src/lib/chatRetention");
  const db = await database();
  await db.exec(`
    INSERT INTO travel_senders VALUES ('a', NULL), ('b', '2098-03-18T00:00:00Z');
    INSERT INTO travel_conversations (sender_id, role, text, created_at) VALUES
      ('a','user','old 1','2098-03-01T02:00:00Z'), ('a','user','old 2','2098-03-01T03:00:00Z'), ('a','staff','old staff','2098-03-01T04:00:00Z'),
      ('b','staff','old staff','2098-02-01T04:00:00Z'), ('demo:x','user','test','2098-02-01T04:00:00Z'),
      ('a','user','edge, deleted','2098-03-04T15:59:59Z'), ('a','user','edge, kept','2098-03-04T16:00:00Z'), ('a','assistant','new','2098-03-19T00:00:00Z');`);
  let total = 0;
  for (let n = 1; n;) { n = (await db.query<{ n: number }>(DELETE_OLD_CHATS_SQL, [chatCutoff(NOW), 2])).rows[0].n; total += n; }
  assert.equal(total, 6);
  assert.deepEqual((await db.query<{ text: string }>("SELECT text FROM travel_conversations ORDER BY id")).rows.map((r) => r.text), ["edge, kept", "new"]);
  // Two batches of the same day add up.
  assert.deepEqual((await db.query("SELECT sender_id s, role, day::text d, n FROM travel_chat_daily ORDER BY 1, 2, 3")).rows, [
    { s: "a", role: "staff", d: "2098-03-01", n: 1 }, { s: "a", role: "user", d: "2098-03-01", n: 2 }, { s: "a", role: "user", d: "2098-03-04", n: 1 },
    { s: "b", role: "staff", d: "2098-02-01", n: 1 }]);
  const senders = (await db.query<{ at: Date }>("SELECT last_staff_reply_at AS at FROM travel_senders ORDER BY sender_id")).rows.map((r) => r.at.toISOString());
  assert.deepEqual(senders, ["2098-03-01T04:00:00.000Z", "2098-03-18T00:00:00.000Z"], "an older reply never moves the time back");
});

test("only useless files are chosen: never a passport, a payment slip, a checked file or an image nobody read", async () => {
  const { USELESS_FILES_SQL, chatCutoff } = await import("../src/lib/chatRetention");
  const db = await database();
  const old = "2098-02-01T00:00:00Z";
  const add = async (row: Record<string, unknown>) => {
    const keys = Object.keys(row);
    return (await db.query<{ id: number }>(`INSERT INTO travel_customer_documents (${keys.join(",")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`, Object.values(row))).rows[0].id;
  };
  const screenshot = await add({ category: "trip_screenshot", confidence: 0.9, created_at: old });
  const voice = await add({ category: "other", mime_type: "audio/ogg", created_at: old });
  const clip = await add({ category: "other", extracted_json: JSON.stringify({ file: { attachment_type: "video" } }), created_at: old });
  await add({ category: "other", created_at: old }); // an image the model never read: it may be a passport
  await add({ category: "trip_screenshot", confidence: 0, created_at: old });
  await add({ category: "passport", confidence: 0.95, created_at: old });
  await add({ category: "payment_screenshot", confidence: 0.95, created_at: old });
  await add({ category: "trip_screenshot", confidence: 0.9, matched_payment_id: 7, created_at: old });
  await add({ category: "trip_screenshot", confidence: 0.9, status: "verified", created_at: old });
  await add({ category: "trip_screenshot", confidence: 0.9, created_at: "2098-03-19T00:00:00Z" });
  const chosen = (await db.query<{ id: number }>(USELESS_FILES_SQL, [chatCutoff(NOW), 50])).rows.map((r) => Number(r.id));
  assert.deepEqual(chosen, [screenshot, voice, clip].map(Number));
});

test("replaced trip pictures go; the newest set, a set a chat still shows and another brand's set stay", async () => {
  const { REPLACED_PICTURES_SQL } = await import("../src/lib/chatRetention");
  const db = await database();
  await db.exec(`
    INSERT INTO trip_card_images VALUES
      ('uudam','t1','aaaaaaaaaa-1',1,'2098-03-01'), ('uudam','t1','aaaaaaaaaa-1',2,'2098-03-01'),
      ('uudam','t1','bbbbbbbbbb-2',1,'2098-03-05'), ('uudam','t1','cccccccccc-3',1,'2098-03-10'),
      ('uudam','t2','dddddddddd-4',1,'2098-01-01'), ('magnai','t1','eeeeeeeeee-5',1,'2098-01-01'),
      ('uudam','t3','ffffffffff-6',1,'2098-03-19T20:00:00Z'), ('uudam','t3','gggggggggg-7',1,'2098-03-19T21:00:00Z');
    INSERT INTO travel_conversations (sender_id, role, text, attachments, created_at) VALUES
      ('a','assistant','','[{"type":"image","url":"https://bot.invalid/api/trip-cards?list=2&id=t1&v=bbbbbbbbbb-2"}]','2098-03-06');`);
  await db.query(REPLACED_PICTURES_SQL, [new Date(NOW.getTime() - 86_400_000).toISOString()]);
  assert.deepEqual((await db.query<{ version: string }>("SELECT version FROM trip_card_images ORDER BY version")).rows.map((r) => r.version),
    ["bbbbbbbbbb-2", "cccccccccc-3", "dddddddddd-4", "eeeeeeeeee-5", "ffffffffff-6", "gggggggggg-7"]);
});
