/** «Чатыг устгах» (src/lib/deletePerson.ts, /api/admin/customer-person): a real database, invented people. */
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { NextApiRequest, NextApiResponse } from "next";
import { Pool } from "pg";
import { adminBearerHeaders, adminCookieHeaders } from "./helpers/adminAuth";
import { applyTestEnv } from "./helpers/env";

applyTestEnv({ NEON_DATABASE_URL: "postgres://nobody:none@127.0.0.1:1/none", ADMIN_AUTH_RATE_LIMIT: "1000" });
const db = new PGlite();
let failOn: RegExp | null = null;
const run = async (sql: string, params: unknown[] = []) => {
  if (failOn?.test(sql)) throw new Error("fixture_failure");
  if (!params.length) { const all = await db.exec(sql); const last = all.at(-1); return { rows: last?.rows ?? [], rowCount: last?.affectedRows || last?.rows.length || 0 }; }
  const result = await db.query(sql, params);
  return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
};
Pool.prototype.query = ((sql: string, params?: unknown[]) => run(sql, params)) as never;
Pool.prototype.connect = (async () => ({ query: run, release: () => {} })) as never;

const BLOB = (key: string) => `https://fixture.private.blob.vercel-storage.com/customer-documents/${key}`;
const count = async (table: string, where = "TRUE") => Number(((await db.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE ${where}`)).rows[0] as { n: number }).n);
const deletedFiles: string[] = [];
let refuse = "";

async function deps() {
  const purge = await import("../src/lib/customerDocumentPurge");
  const del = async (url: string) => { if (refuse && url.includes(refuse)) throw new Error("storage_down"); deletedFiles.push(url); };
  const none = async () => { throw new Error("not expected"); };
  return {
    purge: (id: number, actor?: string) => purge.purgeCustomerDocument(id, actor, { del, destroy: none, references: none, list: none } as never),
    removeCopy: (url: string) => purge.removeUnusedCopy(url, { del }),
  };
}

/** One person with words, a request, a passport sent twice, a transfer and a voice message. */
async function person(id: string) {
  const { ensureTravelSchema } = await import("../src/lib/travelSchema");
  await ensureTravelSchema();
  const q = (sql: string, params: unknown[]) => db.query(sql, params);
  await q("INSERT INTO travel_senders (sender_id, platform, display_name) VALUES ($1, 'facebook', 'Зенора')", [id]);
  for (const role of ["user", "assistant", "staff"]) await q("INSERT INTO travel_conversations (sender_id, role, text) VALUES ($1, $2, 'үг')", [id, role]);
  await q("INSERT INTO travel_leads (kind, platform, sender_id, customer_message) VALUES ('handoff', 'facebook', $1, 'үг')", [id]);
  await q("INSERT INTO travel_customer_memories (sender_id, memory_text) VALUES ($1, 'үг')", [id]);
  await q(`INSERT INTO travel_conversation_attachments (conversation_id, idx, status, blob_url) SELECT MIN(id), 0, 'private', $2 FROM travel_conversations WHERE sender_id = $1`, [id, BLOB(`${id}-inbox`)]);
  const file = async (key: string, category: string) => ((await q(
    "INSERT INTO travel_customer_documents (platform, sender_id, stored_url, image_sha256, category, extracted_json) VALUES ('facebook', $1, $2, $3, $4, '{\"passport\":{}}') RETURNING id",
    [id, BLOB(`${id}-${key}`), `${id}-${key}-${Math.random()}`, category])).rows[0] as { id: number }).id;
  const ids = { passport: await file("passport", "passport"), again: await file("passport", "passport"), slip: await file("slip", "payment_screenshot"), voice: await file("voice", "other") };
  await q("INSERT INTO travel_customer_document_audit (document_id, action, before_json) VALUES ($1, 'updated', '{\"passport_number\":\"FIXTURE0\"}')", [ids.passport]);
  return ids;
}
const left = async (id: string) => ({
  words: await count("travel_conversations", `sender_id = '${id}'`), leads: await count("travel_leads", `sender_id = '${id}'`),
  memories: await count("travel_customer_memories", `sender_id = '${id}'`), files: await count("travel_customer_documents", `sender_id = '${id}'`), name: await count("travel_senders", `sender_id = '${id}'`),
});

test("everything of one person goes, their files too, and nobody else's", async () => {
  const { deletePerson, planPersonDelete } = await import("../src/lib/deletePerson");
  const ids = await person("p1");
  await person("p2");
  assert.deepEqual(await planPersonDelete("p1"), { messages: 3, files: 4, keptFiles: 0, bookings: 0 });
  assert.deepEqual(await left("p1"), { words: 3, leads: 1, memories: 1, files: 4, name: 1 }, "looking deletes nothing");
  assert.deepEqual(await deletePerson("p1", "admin", await deps()), { messages: 3, files: 4, keptFiles: 0, bookings: 0, failedFiles: 0 });
  assert.deepEqual(await left("p1"), { words: 0, leads: 0, memories: 0, files: 0, name: 0 });
  assert.deepEqual([...deletedFiles].sort(), ["inbox", "passport", "slip", "voice"].map((key) => BLOB(`p1-${key}`)), "a file sent twice is deleted once");
  assert.equal(await count("travel_customer_document_audit", `document_id = ${ids.passport}`), 0);
  assert.deepEqual(await left("p2"), { words: 3, leads: 1, memories: 1, files: 4, name: 1 });
  assert.equal(await count("travel_conversation_attachments"), 1);
});

test("somebody with a booking keeps the booking, its passports and transfers, and their name", async () => {
  const { deletePerson, planPersonDelete } = await import("../src/lib/deletePerson");
  await person("booked");
  await db.query("INSERT INTO travel_register (id, sender_id, facts) VALUES (gen_random_uuid(), 'booked', '{\"name\":\"Зенора\"}')");
  const plan = { messages: 3, files: 1, keptFiles: 3, bookings: 1 };
  assert.deepEqual(await planPersonDelete("booked"), plan);
  assert.deepEqual(await deletePerson("booked", "admin", await deps()), { ...plan, failedFiles: 0 });
  assert.deepEqual(await left("booked"), { words: 0, leads: 0, memories: 0, files: 3, name: 1 });
  assert.equal(await count("travel_customer_documents", "sender_id = 'booked' AND retention_hidden_at IS NULL"), 3, "still shown");
  assert.equal(await count("travel_register", "sender_id = 'booked'"), 1);
  assert.ok(!deletedFiles.some((url) => /booked-(?:passport|slip)/.test(url)));
});

test("a transfer entered for somebody else's booking stays", async () => {
  const { planPersonDelete } = await import("../src/lib/deletePerson");
  const ids = await person("payer");
  await db.query("INSERT INTO travel_register_entries (id, booking_id, kind, amount, document_id, created_by) VALUES (gen_random_uuid(), gen_random_uuid(), 'payment', 1000, $1, 'x')", [ids.slip]);
  assert.deepEqual(await planPersonDelete("payer"), { messages: 3, files: 3, keptFiles: 1, bookings: 0 });
});

test("a file the storage refuses is hidden and left for the daily retry", async () => {
  const { deletePerson } = await import("../src/lib/deletePerson");
  await person("refused");
  refuse = "refused-voice";
  const result = await deletePerson("refused", "admin", await deps());
  refuse = "";
  assert.deepEqual([result.files, result.failedFiles], [3, 1]);
  assert.equal(await count("travel_customer_documents", "sender_id = 'refused' AND storage_delete_status = 'failed' AND retention_hidden_at IS NOT NULL"), 1);
});

test("a failure half way leaves the words, and the second press finishes", async () => {
  const { deletePerson } = await import("../src/lib/deletePerson");
  await person("half");
  failOn = /DELETE FROM travel_leads/;
  await assert.rejects(deletePerson("half", "admin", await deps()));
  failOn = null;
  assert.equal((await left("half")).words, 3);
  await deletePerson("half", "admin", await deps());
  assert.deepEqual(await left("half"), { words: 0, leads: 0, memories: 0, files: 0, name: 0 });
  failOn = /FROM travel_register /;
  await assert.rejects(deletePerson("p2", "admin", await deps()), "not known whether there is a booking: nothing is deleted");
  failOn = null;
  assert.equal((await left("p2")).files, 4);
});

test("the route: staff only, a script may not delete, and a person must be named", async () => {
  const { default: handler } = await import("../src/pages/api/admin/customer-person");
  const call = async (method: string, input: Record<string, unknown>, headers: Record<string, string> = {}) => {
    let [status, body]: [number, unknown] = [200, null];
    const res = { setHeader() {}, getHeader() {}, get statusCode() { return status; }, status(code: number) { status = code; return this; }, json(value: unknown) { body = value; return this; }, end() { return this; } };
    await handler({ method, url: "/", headers, query: input, body: input, cookies: {}, socket: { remoteAddress: "127.0.0.1" } } as unknown as NextApiRequest, res as unknown as NextApiResponse);
    return { status, body };
  };
  assert.equal((await call("DELETE", { sender_id: "p2" })).status, 401);
  assert.equal((await call("DELETE", { sender_id: "p2" }, adminBearerHeaders())).status, 401);
  assert.equal((await call("DELETE", {}, adminCookieHeaders())).status, 400);
  assert.deepEqual(await call("GET", { sender_id: "p2" }, adminCookieHeaders()), { status: 200, body: { ok: true, plan: { messages: 3, files: 4, keptFiles: 0, bookings: 0 } } });
  assert.deepEqual(await left("p2"), { words: 3, leads: 1, memories: 1, files: 4, name: 1 });
});
