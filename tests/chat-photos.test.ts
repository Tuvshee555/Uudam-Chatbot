/** Photos that stayed in the Facebook chat while the bot was cut off (src/lib/chatPhotos.ts): an in-memory database, a pretend Facebook, no model. */
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { applyTestEnv } from "./helpers/env";

applyTestEnv({ NEON_DATABASE_URL: "postgres://nobody:none@127.0.0.1:1/none", ADMIN_API_TOKEN: "machine-token-3d9f0a7c5e1b48d2-9c7e5a3b1d8f6042" });
const db = new PGlite();
const run = async (sql: string, params: unknown[] = []) => {
  if (!params.length) { const all = await db.exec(sql); const last = all.at(-1); return { rows: last?.rows ?? [], rowCount: last?.affectedRows || last?.rows.length || 0 }; }
  const result = await db.query(sql, params);
  return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
};
Pool.prototype.query = ((sql: string, params?: unknown[]) => run(sql, params)) as never;
Pool.prototype.connect = (async () => ({ query: run, release() {} })) as never;

const BUYER = "1000000001", NOW = Date.now(), ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const picture = (id: string, url = `https://scontent.example/${id}.jpg`) => ({ id, mime_type: "image/jpeg", image_data: { url } });
const message = (id: string, hours: number, files: Array<ReturnType<typeof picture>> = [], from = BUYER) => ({ id, from: { id: from }, created_time: ago(hours), ...(files.length && { attachments: { data: files } }) });
let calls: Array<{ url: URL; auth: string }> = [], answer: (url: URL) => unknown = () => ({ data: [] });
globalThis.fetch = (async (input: unknown, init?: RequestInit) => { const url = new URL(String(input)); calls.push({ url, auth: new Headers(init?.headers).get("authorization") ?? "" }); assert.equal(init?.method ?? "GET", "GET", "nothing is ever written to Facebook"); return Response.json(answer(url)); }) as typeof fetch;

async function setup(brand = "") {
  const [lib, schema, ingest] = await Promise.all([import("../src/lib/chatPhotos"), import("../src/lib/travelSchema"), import("../src/lib/customerImageIngest")]);
  await schema.ensureTravelSchema();
  await db.exec("DELETE FROM travel_customer_documents; DELETE FROM travel_senders");
  await lib.recoverChatPhotos("0").catch(() => null);
  await db.exec("DELETE FROM travel_chat_looks; DELETE FROM travel_chat_photos_found");
  await db.query("INSERT INTO travel_senders (sender_id, platform, display_name, brand) VALUES ($1, 'facebook', 'Туршилт', $2)", [BUYER, brand]);
  const read: number[] = [];
  lib.setChatPhotosDepsForTests({ reserve: ingest.reserveCustomerImages, process: async (rows) => { read.push(...rows.map((row) => row.id)); return []; } });
  calls = [];
  return { ...lib, read };
}
const kept = async () => (await db.query<{ event_key: string; attachment_index: number; source_url: string }>("SELECT event_key, attachment_index, source_url FROM travel_customer_documents ORDER BY received_at, attachment_index")).rows.map((row) => `${row.event_key}/${row.attachment_index}`);

test("only the customer's own pictures count: no sticker, nothing of ours, nothing too old", async () => {
  const { photosOf } = await setup();
  const list = photosOf([message("a", 1, [picture("1"), picture("2")]), message("b", 2, [picture("3")], "page"), message("c", 3, [picture("4", "https://scontent.example/v/t39.1997-6/like.png")]), message("d", 99 * 24, [picture("5")]), message("e", 4)], BUYER, NOW - 60 * 86_400_000);
  assert.deepEqual(list.map((photo) => [photo.mid, photo.index]), [["a", 0], ["a", 1]]);
});

test("what never reached us is fetched once, what we have is left alone, also on older pages of the chat", async () => {
  const { recoverChatPhotos, read } = await setup();
  await db.query("INSERT INTO travel_customer_documents (platform, sender_id, event_key, received_at) VALUES ('facebook', $1, 'had', $2), ('facebook', $1, '', $3)", [BUYER, ago(5), ago(20)]);
  answer = (url) => (url.searchParams.get("after") ? { data: [message("lost", 200, [picture("7"), picture("8")])] }
    : { data: [{ messages: { data: [message("had", 5, [picture("1")]), message("old-row", 20, [picture("2")])], paging: { next: "https://graph.facebook.com/v1/t/messages?after=x" } } }] });
  assert.deepEqual(await recoverChatPhotos(BUYER), { found: 2, left: 0 });
  assert.equal(read.length, 2);
  assert.deepEqual((await kept()).filter((key) => key.startsWith("lost")), ["lost/0", "lost/1"]);
  assert.deepEqual(await recoverChatPhotos(BUYER), { found: 0, left: 0 }, "a second press reads nothing again");
  const before = calls.length;
  assert.equal((await recoverChatPhotos(BUYER, true)).skipped, true);
  assert.equal(calls.length, before, "by itself, not again within six hours");
});

test("many photos come in portions of whole messages, and never more than the day's limit", async () => {
  const { recoverChatPhotos, read, DAILY_CHAT_PHOTOS } = await setup();
  answer = () => ({ data: [{ messages: { data: Array.from({ length: 5 }, (_, i) => message(`m${i}`, 10 + i, [1, 2, 3, 4].map((n) => picture(`${i}-${n}`)))) } }] });
  assert.deepEqual(await recoverChatPhotos(BUYER, true), { found: 8, left: 12 });
  assert.deepEqual(await recoverChatPhotos(BUYER, true), { found: 8, left: 4 }, "not finished, so asked again at once");
  await db.query("INSERT INTO travel_chat_photos_found (document_id) SELECT 100000 + n FROM generate_series(1, $1::int) n", [DAILY_CHAT_PHOTOS - 16]);
  assert.deepEqual(await recoverChatPhotos(BUYER), { found: 0, left: 0, limit: true });
  assert.equal(read.length, 16);
});

test("a customer of the other page is asked of the other server, with the read-only token", async () => {
  const { recoverChatPhotos } = await setup("magnai");
  answer = () => ({ chat: { pageId: "77", photos: [{ mid: "m", index: 0, at: ago(3), url: "https://scontent.example/1.jpg", attachmentId: "1" }] } });
  assert.deepEqual(await recoverChatPhotos(BUYER), { found: 1, left: 0 });
  assert.deepEqual(calls.map((call) => [call.url.host, call.url.pathname, call.auth.startsWith("Bearer machine-")]), [["magnai-chatbot.vercel.app", "/api/admin/chat-photos", true]]);
  assert.equal((await db.query<{ page_id: string }>("SELECT page_id FROM travel_customer_documents")).rows[0].page_id, "77");
});

test("a refusal by Facebook is an error, never «no photos»", async () => {
  const { recoverChatPhotos } = await setup();
  const real = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ error: { code: 190 } }, { status: 400 })) as typeof fetch;
  await assert.rejects(recoverChatPhotos(BUYER), /facebook_400_190/);
  globalThis.fetch = real;
  assert.equal((await db.query("SELECT 1 FROM travel_chat_looks")).rows.length, 0);
});
