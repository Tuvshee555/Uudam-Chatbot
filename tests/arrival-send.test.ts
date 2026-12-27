/** The QR pictures of the China arrival card, and the third reading of a passport (arrivalSend.ts, arrivalRead.ts): an in-memory database, a pretend Facebook, no model. */
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { NextApiRequest, NextApiResponse } from "next";
import { Pool } from "pg";
import { applyTestEnv, TEST_ADMIN_EMAILS, TEST_ADMIN_SESSION_SECRET } from "./helpers/env";

applyTestEnv({ NEON_DATABASE_URL: "postgres://nobody:none@127.0.0.1:1/none", ADMIN_AUTH_RATE_LIMIT: "1000" });
const db = new PGlite();
const run = async (sql: string, params: unknown[] = []) => {
  if (!params.length) { const all = await db.exec(sql); const last = all.at(-1); return { rows: last?.rows ?? [], rowCount: last?.affectedRows || last?.rows.length || 0 }; }
  const result = await db.query(sql, params);
  return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
};
Pool.prototype.query = ((sql: string, params?: unknown[]) => run(sql, params)) as never;
Pool.prototype.connect = (async () => ({ query: run, release() {} })) as never;

type Sent = { edge: string; body: string; type?: string };
let sent: Sent[] = [], answers: Array<{ code?: number; subcode?: number; hang?: boolean }> = [], mids = 0;
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = new URL(String(input));
  assert.equal(url.hostname, "graph.facebook.com", `only Facebook is called: ${url.hostname}`);
  const form = init?.body instanceof FormData ? init.body : null;
  sent.push({ edge: url.pathname.split("/").pop()!, body: form ? String(form.get("message")) : String(init?.body), ...(form && { type: (form.get("filedata") as File).type }) });
  const answer = answers.shift() ?? {};
  if (answer.hang) throw new TypeError("fetch failed");
  if (answer.code) return new Response(JSON.stringify({ error: { message: "refused", code: answer.code, error_subcode: answer.subcode } }), { status: 400 });
  return Response.json(form ? { attachment_id: "att-1" } : { message_id: `m_${(mids += 1)}`, recipient_id: "buyer-1" });
}) as typeof fetch;

const PASSPORT = { surname: "ZENORA", given_name: "ORVEN", passport_number: "E0000001", date_of_birth: "1990-01-02", sex: "M" };
const jpeg = (n: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, n]);
async function setup() {
  const [send, read, store, contracts, types, schema] = await Promise.all([import("../src/lib/register/arrivalSend"), import("../src/lib/register/arrivalRead"), import("../src/lib/register/store"), import("../src/lib/contracts/store"), import("../src/lib/contracts/types"), import("../src/lib/travelSchema")]);
  await schema.ensureTravelSchema();
  await store.ensureRegisterSchema();
  for (const table of ["travel_register_people", "travel_register", "travel_contracts", "travel_conversations", "travel_customer_documents", "travel_senders", "travel_outbound_messages"]) await db.query(`DELETE FROM ${table}`);
  await db.query("INSERT INTO travel_senders (sender_id, platform, display_name) VALUES ('buyer-1','facebook','Туршилт Чат'), ('insta','instagram','Туршилт')");
  await db.query("INSERT INTO travel_conversations (sender_id, role, text) VALUES ('buyer-1','user','за явъя')");
  const booking = async (suffix: string, senderId: string | null) => {
    const saved = await contracts.saveContract({ title: `Туршилт ${suffix}`, data: types.contractDataFrom({ contractNumberPrefix: "Т-99-1-", contractNumberSuffix: suffix, touristName: "Туршилт Болд", tripDestination: "Зенора", tripYear: "2098", tripMonth: "4", tripDay: "1", adultCount: "2", adultPrice: "1,000,000", totalPrice: "2,000,000" }) });
    assert.ok(saved.outcome === "saved");
    if (senderId) await db.query("UPDATE travel_contracts SET sender_id = $2 WHERE id = $1", [saved.contract.id, senderId]);
    return saved.contract.id;
  };
  sent = []; answers = [];
  return { ...send, ...read, ...store, booking };
}
const bodies = () => sent.filter((call) => call.edge === "messages").map((call) => JSON.parse(call.body) as { recipient: { id: string }; message: { text?: string; attachment?: { type: string; payload: { attachment_id: string } } } });

test("the message goes once, then each picture, into the chat the register knows; the same picture never twice", async () => {
  const { sendArrivalPicture, ARRIVAL_NOTE, booking } = await setup();
  const id = await booking("1", "buyer-1");
  assert.deepEqual(await sendArrivalPicture({ bookingId: id, person: "E0000001", picture: jpeg(1), intro: true }), { ok: true, status: "sent" });
  assert.deepEqual(await sendArrivalPicture({ bookingId: id, person: "E0000002", picture: jpeg(2), intro: false }), { ok: true, status: "sent" });
  assert.deepEqual(await sendArrivalPicture({ bookingId: id, person: "E0000001", picture: jpeg(1), intro: true }), { ok: true, status: "already" });
  assert.deepEqual(bodies().map((body) => [body.recipient.id, body.message.text ?? body.message.attachment?.type]), [["buyer-1", ARRIVAL_NOTE], ["buyer-1", "image"], ["buyer-1", "image"]]);
  assert.deepEqual(sent.filter((call) => call.type).map((call) => call.type), ["image/jpeg", "image/jpeg"]);
  assert.equal((await db.query("SELECT 1 FROM travel_outbound_messages")).rows.length, 3, "known as ours, so the bot is not paused by them");
});

test("no chat, another platform or an unknown booking: nothing is sent, and it says why", async () => {
  const { sendArrivalPicture, booking } = await setup();
  for (const bookingId of [await booking("2", null), await booking("3", "insta"), crypto.randomUUID()]) {
    const result = await sendArrivalPicture({ bookingId, person: "", picture: jpeg(3), intro: true });
    assert.ok(!result.ok && result.stop, bookingId);
  }
  const wrong = await sendArrivalPicture({ bookingId: await booking("4", "buyer-1"), person: "", picture: Buffer.from("<svg/>"), intro: true });
  assert.ok(!wrong.ok && wrong.code === 400);
  assert.equal(sent.length, 0);
});

test("outside Facebook's 24 hours it stops before the picture; a lost answer is not called sent; both can be tried again", async () => {
  const { sendArrivalPicture, booking } = await setup();
  const id = await booking("5", "buyer-1"), press = () => sendArrivalPicture({ bookingId: id, person: "E0000001", picture: jpeg(5), intro: true });
  answers = [{}, { code: 10, subcode: 2018278 }];
  const closed = await press();
  assert.ok(!closed.ok && closed.stop && /24 цагт бичээгүй/.test(closed.error) && /Downloads/.test(closed.error));
  assert.equal(sent.length, 2);
  answers = [{}, {}, { hang: true }];
  const lost = await press();
  assert.ok(!lost.ok && /очсон эсэх тодорхойгүй/.test(lost.error));
  assert.deepEqual(await press(), { ok: true, status: "sent" });
  assert.deepEqual((await db.query<{ status: string }>("SELECT status FROM travel_arrival_sends WHERE booking_id = $1 ORDER BY created_at", [id])).rows.map((row) => row.status), ["failed", "unknown", "sent"]);
});

test("the list says whose chat it is and how many pictures went", async () => {
  const { sendArrivalPicture, withChats, readBookings, booking } = await setup();
  const [with1, without] = [await booking("6", "buyer-1"), await booking("7", null)];
  await sendArrivalPicture({ bookingId: with1, person: "E0000001", picture: jpeg(6), intro: true });
  const family = (id: string) => ({ id, name: "", trip: "", channel: "", start: "", back: "", program: "", people: [], missing: 0, booked: 2, confirmed: true });
  const cards = { families: [family(with1), family(without)], programs: {} }, bookings = await readBookings(false);
  const { families } = await withChats(cards, bookings);
  assert.deepEqual([families[0].chat?.name, families[0].sent, typeof families[0].chat?.lastWroteAt, families[1].chat, families[1].sent], ["Туршилт Чат", 1, "string", null, 0]);
  assert.equal(families[0].chat?.magnai, false);
  await db.query("UPDATE travel_senders SET brand = 'magnai'");
  assert.equal((await withChats(cards, bookings)).families[0].chat?.magnai, true, "their chat is in the other page's inbox");
});

test("the third reading: one call for a photo, kept, limited per photo and per day", async () => {
  const { readForArrival, setArrivalReadDepsForTests, READ_TRIES, DAILY_READS } = await setup();
  let calls = 0, answer: unknown = PASSPORT;
  setArrivalReadDepsForTests({ photo: async () => ({ buffer: Buffer.from("x"), mimeType: "image/jpeg" }), read: async () => { calls += 1; return answer; } });
  const add = async (id: number, extra = {}) => { await db.query("INSERT INTO travel_customer_documents (id, sender_id, category, status, stored_url, mime_type, extracted_json) VALUES ($1, 'buyer-1', 'passport', 'needs_review', 'x', 'image/jpeg', $2::jsonb)", [id, JSON.stringify({ passport: { surname: "OLD" }, ...extra })]); };
  await add(901); await add(902);
  const expect = { ywx: "ZENORA", ywm: "ORVEN", idNumber: "E0000001", birthDate: "1990-01-02", sex: "1", nation: "MNG" };
  assert.deepEqual(await readForArrival(901), { outcome: "read", expect, cached: false });
  assert.deepEqual(await readForArrival(901), { outcome: "read", expect, cached: true });
  assert.equal(calls, 1);
  assert.equal((await db.query<{ s: string }>("SELECT extracted_json->'passport'->>'surname' AS s FROM travel_customer_documents WHERE id = 901")).rows[0].s, "OLD", "what the register shows is not changed");
  answer = null;
  for (let i = 0; i < READ_TRIES + 2; i += 1) { await readForArrival(902); await db.query("UPDATE travel_customer_documents SET extracted_json = jsonb_set(extracted_json, '{arrival_read,at}', to_jsonb((NOW() - INTERVAL '1 hour')::text)) WHERE id = 902"); }
  assert.equal(calls, 1 + READ_TRIES);
  await add(903, { arrival_read: { tries: DAILY_READS, at: new Date().toISOString() } }); await add(904);
  assert.deepEqual(await readForArrival(904), { outcome: "daily_limit" });
  assert.deepEqual(await readForArrival(999), { outcome: "not_found" });
  assert.equal(calls, 1 + READ_TRIES);
});

test("a proven or staff-corrected photo needs no third reading", async () => {
  const { provenDocuments } = await setup();
  await db.query("INSERT INTO travel_customer_documents (id, sender_id, category, status, extracted_json) VALUES (911, 'buyer-1', 'passport', 'needs_review', $1::jsonb), (912, 'buyer-1', 'passport', 'needs_review', $2::jsonb)", [JSON.stringify({ passport: { ...PASSPORT, staff_edited: true } }), JSON.stringify({ passport: PASSPORT })]);
  assert.deepEqual([...await provenDocuments([911, 912])], [911]);
});

test("the route: a signed-in person from our own page only", async () => {
  const { booking } = await setup();
  const [{ default: handler }, session] = await Promise.all([import("../src/pages/api/admin/arrival-cards"), import("../src/lib/adminSession")]);
  const id = await booking("8", "buyer-1"), token = session.createAdminSessionToken(TEST_ADMIN_SESSION_SECRET, TEST_ADMIN_EMAILS[0])!.token;
  const call = async (headers: Record<string, string>, body: unknown) => {
    let status = 200, json: Record<string, unknown> = {};
    const res = { statusCode: 200, setHeader() {}, status(code: number) { status = code; this.statusCode = code; return this; }, json(value: Record<string, unknown>) { json = value; return this; }, end() { return this; } };
    await handler({ method: "POST", url: "/api/admin/arrival-cards", query: {}, headers: { host: "admin.test", ...headers }, socket: { remoteAddress: "127.0.0.1" }, body, cookies: {} } as unknown as NextApiRequest, res as unknown as NextApiResponse);
    return { status, json };
  };
  const cookie = `${session.ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`, body = { action: "send", booking: id, person: "e0000001", picture: jpeg(8).toString("base64"), intro: false };
  assert.equal((await call({}, body)).status, 401);
  assert.equal((await call({ cookie, origin: "https://evil.test" }, body)).status, 401);
  assert.equal(sent.length, 0);
  assert.deepEqual(await call({ cookie, origin: "https://admin.test" }, body), { status: 200, json: { status: "sent" } });
  assert.equal((await call({ cookie, origin: "https://admin.test" }, { ...body, booking: "1" })).status, 400);
  assert.equal((await call({ cookie, origin: "https://admin.test" }, { action: "other" })).status, 400);
});
