/** Saving the register, and who may see what (src/lib/register/store.ts, /api/admin/register), against an in-memory Postgres. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import ExcelJS from "exceljs";
import type { NextApiRequest, NextApiResponse } from "next";
import { Pool } from "pg";
import { applyTestEnv, TEST_ADMIN_API_TOKEN, TEST_ADMIN_EMAILS, TEST_ADMIN_SESSION_SECRET } from "./helpers/env";

applyTestEnv({ NEON_DATABASE_URL: "postgres://nobody:none@127.0.0.1:1/none", ADMIN_AUTH_RATE_LIMIT: "1000" });
const db = new PGlite();
const run = async (sql: string, params: unknown[] = []) => {
  if (!params.length) { const all = await db.exec(sql); const last = all.at(-1); return { rows: last?.rows ?? [], rowCount: last?.affectedRows || last?.rows.length || 0 }; }
  const result = await db.query(sql, params);
  return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
};
Pool.prototype.query = ((sql: string, params?: unknown[]) => run(sql, params)) as never;
// One connection here, so clients take turns on it as separate connections would on the advisory lock.
let turn = Promise.resolve();
Pool.prototype.connect = (async () => {
  const before = turn;
  let release = () => {};
  turn = new Promise((resolve) => { release = resolve; });
  await before;
  return { query: run, release };
}) as never;

const [OWNER, STAFF] = TEST_ADMIN_EMAILS;
type Reply = { status: number; json: Record<string, unknown> & { bookings: import("../src/lib/register/types").Booking[]; shots: import("../src/lib/register/types").TransferShot[] }; file: Buffer | null };

async function setup() {
  const [store, contracts, types, schema, session, route] = await Promise.all([import("../src/lib/register/store"), import("../src/lib/contracts/store"), import("../src/lib/contracts/types"), import("../src/lib/travelSchema"), import("../src/lib/adminSession"), import("../src/pages/api/admin/register")]);
  await schema.ensureTravelSchema();
  await store.ensureRegisterSchema();
  for (const table of ["travel_register_entries", "travel_register", "travel_register_skipped", "travel_register_settings", "travel_contracts", "travel_customer_documents", "travel_senders"]) await db.query(`DELETE FROM ${table}`);
  await db.query("INSERT INTO travel_register_settings (key, value) VALUES ('owners', $1::jsonb)", [JSON.stringify([OWNER])]);
  const contract = async (suffix: string, patch = {}, title = `Туршилт ${suffix} - Зенора`) => {
    const saved = await contracts.saveContract({ title, data: types.contractDataFrom({ contractNumberPrefix: "Т-99-1-", contractNumberSuffix: suffix, touristName: "Туршилт Болд", tripDestination: "Зенора", tripYear: "2098", tripMonth: "4", tripDay: "1", adultCount: "2", adultPrice: "1,000,000", totalPrice: "2,000,000", ...patch }) });
    assert.ok(saved.outcome === "saved");
    return saved.contract.id;
  };
  const api = async (who: string | null, input: { body?: unknown; query?: Record<string, string>; method?: string; bearer?: string } = {}): Promise<Reply> => {
    const method = input.method ?? (input.body ? "POST" : "GET");
    const token = who ? session.createAdminSessionToken(TEST_ADMIN_SESSION_SECRET, who)!.token : "";
    const headers: Record<string, string> = { host: "admin.test", origin: "http://admin.test", "sec-fetch-site": "same-origin", ...(token && { cookie: `${session.ADMIN_SESSION_COOKIE}=${token}` }), ...(input.bearer && { authorization: `Bearer ${input.bearer}` }) };
    const out: Reply = { status: 200, json: {} as Reply["json"], file: null };
    const res = { statusCode: 200, setHeader() { return res; }, status(code: number) { out.status = code; res.statusCode = code; return res; }, json(value: never) { out.json = value; return res; }, send(value: Buffer) { out.file = value; return res; }, end() { return res; } };
    await route.default({ method, headers, cookies: token ? { [session.ADMIN_SESSION_COOKIE]: token } : {}, query: input.query ?? {}, body: input.body, socket: { remoteAddress: "127.0.0.1" }, url: "/api/admin/register" } as unknown as NextApiRequest, res as unknown as NextApiResponse);
    return out;
  };
  const entry = (bookingId: string, kind: string, amount: number, more = {}) => ({ body: { action: "entry", id: randomUUID(), bookingId, kind, amount, day: "2098-02-01", name: "", documentId: null, ...more } });
  return { ...store, contract, api, entry, setContractDeleted: contracts.setContractDeleted, saveContract: contracts.saveContract, contractDataFrom: types.contractDataFrom };
}

test("every contract is in the register by itself, follows its corrections, and an empty one is not", async () => {
  const { contract, api, entry, saveContract, contractDataFrom, setContractDeleted } = await setup();
  const id = await contract("1");
  await contract("2", { tripMonth: "", tripDay: "", adultCount: "", adultPrice: "", totalPrice: "" });
  let { json } = await api(STAFF);
  assert.deepEqual(json.bookings.map((item) => [item.id, item.facts.customer, item.facts.startDate, item.facts.total]), [[id, "Туршилт 1", "2098-04-01", 2_000_000]]);
  assert.equal((await db.query("SELECT 1 FROM travel_register")).rows.length, 0, "looking writes nothing");
  await saveContract({ id, title: "Туршилт 1 - Зенора", data: contractDataFrom({ tripDestination: "Орвена", tripYear: "2098", tripMonth: "5", tripDay: "2", totalPrice: "3,000,000", contractNumberSuffix: "1" }) });
  ({ json } = await api(STAFF));
  assert.deepEqual([json.bookings[0].facts.trip, json.bookings[0].facts.startDate, json.bookings[0].facts.total], ["Орвена", "2098-05-02", 3_000_000]);
  await api(STAFF, entry(id, "payment", 500_000));
  await setContractDeleted(id, true);
  ({ json } = await api(STAFF));
  assert.deepEqual(json.bookings.map((item) => [item.contractDeleted, item.entries[0].amount]), [[true, 500_000]], "money that came in does not vanish with the contract");
});

test("a payment is written once: a resend, a repeat and two people at the same moment", async () => {
  const { contract, api, entry } = await setup();
  const id = await contract("1");
  const press = entry(id, "payment", 1_000_000);
  const both = await Promise.all([api(STAFF, press), api(STAFF, press)]);
  assert.deepEqual(both.map((reply) => reply.status), [200, 200]);
  const repeat = await api(OWNER, entry(id, "payment", 1_000_000));
  assert.deepEqual([repeat.status, repeat.json.code], [409, "same_entry"]);
  assert.equal((await api(OWNER, entry(id, "payment", 1_000_000, { again: true }))).status, 200);
  assert.equal((await api(OWNER, entry(id, "payment", 1_000_000, { day: "2098-02-02" }))).status, 200, "another day is another payment");
  const { json } = await api(STAFF);
  assert.deepEqual(json.bookings[0].entries.map((item) => [item.amount, item.day, item.createdBy]), [[1_000_000, "2098-02-01", STAFF], [1_000_000, "2098-02-01", OWNER], [1_000_000, "2098-02-02", OWNER]]);
  const first = json.bookings[0].entries[0].id;
  assert.equal((await api(STAFF, { body: { action: "removeEntry", id: first } })).json.bookings[0].entries.length, 2);
  assert.equal((await db.query("SELECT removed_by FROM travel_register_entries WHERE id = $1", [first])).rows[0] !== undefined, true, "kept, with who removed it");
  assert.equal((await api(STAFF, { body: { action: "restoreEntry", id: first } })).json.bookings[0].entries.length, 3);
});

test("land prices, other costs and profit never leave the server for anybody but an owner", async () => {
  const { contract, api, entry, setContractDeleted } = await setup();
  const id = await contract("1");
  const land = { company: "Нууц ланд", rate: 550, lines: [{ unit: 1234, count: 2, currency: "CNY" }] };
  for (const press of [entry(id, "land", 100_000), entry(id, "cost", 70_000, { name: "Нууц зардал" }), { body: { action: "land", bookingId: id, land } }]) assert.equal((await api(STAFF, press)).status, 403);
  assert.equal((await api(OWNER, { body: { action: "land", bookingId: id, land } })).status, 200);
  await api(OWNER, entry(id, "land", 100_000));
  const cost = await api(OWNER, entry(id, "cost", 70_000, { name: "Нууц зардал" }));
  assert.deepEqual([cost.json.owner, cost.json.bookings[0].land?.company, cost.json.bookings[0].entries.length], [true, "Нууц ланд", 2]);

  for (const seen of [await api(STAFF), await api(null, { bearer: TEST_ADMIN_API_TOKEN }), await api(STAFF, entry(id, "payment", 200_000))]) {
    assert.equal(seen.status, 200);
    assert.deepEqual([seen.json.owner, seen.json.owners, seen.json.bookings[0].land], [false, [], null]);
    assert.doesNotMatch(JSON.stringify(seen.json), /Нууц|1234|"land":\{|"kind":"(?:land|cost)"/);
  }
  const hidden = cost.json.bookings[0].entries[0].id;
  assert.equal((await api(STAFF, { body: { action: "removeEntry", id: hidden } })).status, 404);
  assert.equal((await api(STAFF, { query: { excel: "admin" } })).status, 403);
  assert.equal((await api(STAFF, { body: { action: "owners", owners: [STAFF], was: [OWNER] } })).status, 403);
  assert.equal((await api(null)).status, 401);
  assert.equal((await api(OWNER, { body: { action: "owners", owners: [STAFF], was: [OWNER, "gone@example.com"] } })).status, 409, "an old screen does not bring somebody back");
  const kept = await api(OWNER, { body: { action: "owners", owners: [STAFF], was: [OWNER] } });
  assert.deepEqual(kept.json.owners, [OWNER, STAFF], "an owner cannot leave the list by mistake");
  assert.equal((await api(STAFF)).json.bookings[0].land?.company, "Нууц ланд");
  await db.query("UPDATE travel_register_settings SET value = $1::jsonb", [JSON.stringify([OWNER])]);
  await setContractDeleted(id, true);
  await db.query("UPDATE travel_register_entries SET removed_at = NOW() WHERE kind IN ('payment', 'extra')");
  assert.deepEqual([(await api(OWNER)).json.bookings.length, (await api(STAFF)).json.bookings.length], [1, 0], "staff are not even told that something hidden is written on it");
  await db.query("DELETE FROM travel_register_settings");
  assert.equal((await api(OWNER)).json.owner, false, "no list: nobody");
});

test("the Excel file has her colours, real numbers, and the owner's columns only in the owner's file", async () => {
  const { contract, api, entry } = await setup();
  const id = await contract("1", {}, "=HYPERLINK(1) - Зенора");
  await api(STAFF, entry(id, "payment", 500_000));
  await api(OWNER, { body: { action: "land", bookingId: id, land: { company: "Нууц ланд", rate: 0, lines: [{ unit: 600_000, count: 2, currency: "MNT" }] } } });
  const read = async (who: string, excel: string) => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await api(who, { query: { excel } })).file as never);
    const sheet = workbook.worksheets[0];
    const heads = (sheet.getRow(1).values as string[]).slice(1);
    return { heads, cell: (head: string) => sheet.getRow(2).getCell(heads.indexOf(head) + 1) };
  };
  const company = await read(OWNER, "company");
  assert.equal(company.heads.some((head) => /Ланд|зардал|Ашиг/i.test(head)), false);
  assert.deepEqual([company.cell("Нийт төлөх").value, company.cell("Төлсөн дүн").value, company.cell("Үлдэгдэл").value], [2_000_000, 500_000, 1_500_000]);
  assert.deepEqual(["Төлсөн дүн", "Үлдэгдэл"].map((head) => (company.cell(head).fill as ExcelJS.FillPattern).fgColor?.argb), ["FFB6D7A8", "FFF4CCDC"]);
  assert.equal(company.cell("Нэр").type, ExcelJS.ValueType.String, "a name is text, never a formula");
  const owner = await read(OWNER, "admin");
  assert.deepEqual([owner.cell("Ланд компани").value, owner.cell("Ланд үнэ").value, owner.cell("Ашиг").value], ["Нууц ланд", 1_200_000, 800_000]);
});

test("due day, note, confirmed and cancelled change one at a time; somebody without a contract is typed once and merged later", async () => {
  const { contract, api, entry } = await setup();
  const id = await contract("1");
  await api(STAFF, { body: { action: "details", bookingId: id, patch: { note: " өрөөний хань \n хэрэгтэй ", dueDate: "2098-03-10" } } });
  const second = (await api(STAFF, { body: { action: "details", bookingId: id, patch: { confirmed: true } } })).json.bookings[0];
  assert.deepEqual([second.note, second.dueDate, second.confirmed, second.cancelled], ["өрөөний хань \n хэрэгтэй", "2098-03-10", true, false]);
  assert.equal((await api(STAFF, { body: { action: "details", bookingId: id, patch: { dueDate: "2098-02-31" } } })).status, 400);
  assert.equal((await api(STAFF, { body: { action: "details", bookingId: id, patch: { dueDate: null } } })).json.bookings[0].dueDate, null);
  assert.equal((await api(STAFF, { body: { action: "facts", bookingId: id, facts: { customer: "Өөр" } } })).status, 400, "a contract's facts are changed on the contract");

  assert.equal((await api(STAFF, { body: { action: "facts", facts: { customer: " " } } })).status, 400);
  const facts = { customer: "Гэрээгүй Хүн", phone: "88000000", trip: "Зенора", startDate: "2098-04-01", adults: 2, fares: [{ label: "том хүн", count: 2, price: "1,000,000" }] };
  const typed = await api(STAFF, { body: { action: "facts", facts } });
  const hand = String(typed.json.savedId);
  assert.equal(typed.json.bookings.find((item) => item.id === hand)?.facts.total, 2_000_000);
  await api(STAFF, entry(hand, "payment", 700_000));
  await api(STAFF, { body: { action: "details", bookingId: hand, patch: { channel: "Viber" } } });
  const merged = await api(STAFF, { body: { action: "merge", from: hand, into: id } });
  assert.deepEqual(merged.json.bookings.map((item) => [item.id, item.channel, item.entries.map((money) => money.amount), item.confirmed]), [[id, "Viber", [700_000], true]]);
  assert.equal((await api(STAFF, entry(hand, "payment", 1_000))).status, 409, "nothing more goes to the one that was merged");
  assert.equal((await api(STAFF, { body: { action: "merge", from: id, into: id } })).status, 400);
  assert.deepEqual(merged.json.bookings[0].merged.map((item) => item.name), ["Гэрээгүй Хүн"]);
  const apart = await api(STAFF, { body: { action: "unmerge", from: hand } });
  assert.deepEqual(apart.json.bookings.map((item) => [item.id, item.channel, item.entries.length]).sort(), [[id, "", 0], [hand, "Viber", 1]].sort(), "taken apart, everything is where it was");
  assert.equal((await api(STAFF, { body: { action: "unmerge", from: hand } })).status, 409);
});

test("merging never loses a contract, a land price or the same money twice", async () => {
  const { contract, api, entry } = await setup();
  const id = await contract("1");
  const facts = { customer: "Гэрээгүй Хүн", trip: "Зенора", startDate: "2098-04-01", total: 1_000_000 };
  const newId = randomUUID();
  await api(STAFF, { body: { action: "facts", facts, newId } });
  const again = await api(STAFF, { body: { action: "facts", facts: { ...facts, phone: "88000000" }, newId } });
  assert.deepEqual([again.json.savedId, again.json.bookings.length, again.json.bookings.find((item) => item.id === newId)?.facts.phone], [newId, 2, "88000000"], "the form sent twice is one customer");
  assert.equal((await api(STAFF, { body: { action: "merge", from: id, into: newId } })).status, 400, "the contract is the one that stays");
  const land = { company: "Ланд", rate: 550, lines: [{ unit: 4321.5, count: 2, currency: "CNY" }], people: 2 };
  await api(OWNER, { body: { action: "land", bookingId: newId, land } });
  await api(OWNER, { body: { action: "land", bookingId: id, land: { company: "Нэр төдий", rate: 550, lines: [] } } });
  await api(STAFF, entry(id, "payment", 500_000));
  await api(STAFF, entry(newId, "payment", 500_000));
  const stopped = await api(STAFF, { body: { action: "merge", from: newId, into: id } });
  assert.deepEqual([stopped.status, stopped.json.code], [409, "same_money"]);
  await api(STAFF, { body: { action: "merge", from: newId, into: id, again: true } });
  const { bookings } = (await api(OWNER)).json;
  assert.deepEqual([bookings.length, bookings[0].land?.company, bookings[0].land?.lines[0].unit, bookings[0].entries.length], [1, "Нэр төдий", 4321.5, 2]);
  for (const bad of [{ ...land, lines: [{ unit: 100, count: 0, currency: "CNY" }] }, { ...land, rate: 5505 }]) assert.equal((await api(OWNER, { body: { action: "land", bookingId: id, land: bad } })).status, 400);
});

test("a note is not written over by somebody who had not seen it", async () => {
  const { contract, api } = await setup();
  const id = await contract("1");
  const write = (note: string, noteWas?: string) => api(STAFF, { body: { action: "details", bookingId: id, patch: { note, noteWas } } });
  assert.equal((await write("паспорт дутуу", "")).status, 200);
  assert.deepEqual([(await write("", "")).status, (await write("өөр", "")).status], [409, 409]);
  assert.equal((await write("паспорт бүрэн", "паспорт дутуу")).json.bookings[0].note, "паспорт бүрэн");
});

test("a transfer screenshot waits until it is entered or put aside, and is entered only once", async () => {
  const { contract, api, entry } = await setup();
  const id = await contract("1");
  await db.query("INSERT INTO travel_senders (sender_id, platform, display_name) VALUES ('buyer-1', 'facebook', 'Туршилт Худалдан авагч')");
  const shot = async (sender: string, payment: object, status = "needs_review") => Number((await db.query<{ id: string }>("INSERT INTO travel_customer_documents (sender_id, category, status, extracted_json) VALUES ($1, 'payment_screenshot', $2, $3::jsonb) RETURNING id", [sender, status, JSON.stringify({ payment })])).rows[0].id);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ulaanbaatar" }).format(new Date());
  const first = await shot("buyer-1", { amount: "1,600,000.00", currency: "MNT", date: `${today} 10:11:12`, description: "zenora 99001122" });
  const second = await shot("buyer-1", { amount: "", date: "2001-01-01" });
  await shot("buyer-1", { amount: "5" }, "ignored");
  await shot("demo:1", { amount: "5" });
  const { json } = await api(STAFF);
  assert.deepEqual(json.shots.map((item) => [item.id, item.senderName, item.amount, item.day]).sort(), [[first, "Туршилт Худалдан авагч", 1_600_000, today], [second, "Туршилт Худалдан авагч", 0, today]].sort());
  assert.match(json.shots[0].previewUrl, /^\/api\/admin\/customer-image\?id=\d+&expires=\d+&signature=[a-f0-9]{64}$/);
  const entered = await api(STAFF, entry(id, "payment", 1_600_000, { documentId: first }));
  assert.deepEqual(entered.json.shots.map((item) => item.id), [second]);
  assert.equal((await api(STAFF, entry(id, "payment", 1_600_000, { documentId: first, again: true }))).status, 409);
  assert.deepEqual((await api(STAFF, { body: { action: "skipShot", documentId: second } })).json.shots, []);
  assert.deepEqual((await api(STAFF, { body: { action: "unskipShot", documentId: second } })).json.shots.map((item) => item.id), [second]);
  await api(STAFF, { body: { action: "skipShot", documentId: second } });
  assert.equal(entered.json.bookings[0].senderId, "buyer-1", "the chat the picture came from is now this customer's");
  const back = await api(STAFF, { body: { action: "removeEntry", id: entered.json.bookings[0].entries[0].id } });
  assert.deepEqual(back.json.shots.map((item) => item.id), [first], "taken out again, it waits again");
  // Typed by hand the day before the picture is looked at: the same money, joined instead of added.
  await api(STAFF, entry(id, "payment", 1_600_000, { day: null }));
  const asked = await api(STAFF, entry(id, "payment", 1_600_000, { day: today, documentId: first }));
  const existing = asked.json.existing as { id: string };
  assert.deepEqual([asked.status, asked.json.code], [409, "same_entry"]);
  const joined = await api(STAFF, { body: { action: "attachShot", id: existing.id, documentId: first, day: today } });
  assert.deepEqual([joined.json.shots.length, joined.json.bookings[0].entries.map((item) => [item.amount, item.day, item.documentId])], [0, [[1_600_000, today, first]]]);
});

test("a bad request changes nothing", async () => {
  const { contract, api, entry } = await setup();
  const id = await contract("1");
  const bad = [entry(id, "payment", 0), entry(id, "payment", 1.5), entry(id, "payment", 9e12), entry(id, "tip", 1000), entry(id, "payment", 1000, { day: "2098-02-31" }), entry(id, "payment", 1000, { id: "x" }), { body: { action: "nothing" } }, { body: { action: "land", bookingId: id, land: { rate: 0, lines: [{ unit: 5, count: 1, currency: "CNY" }] } } }];
  for (const press of bad) assert.equal((await api(OWNER, press)).status, 400, JSON.stringify(press.body));
  assert.equal((await api(OWNER, entry(randomUUID(), "payment", 1000))).status, 404);
  assert.equal((await api(OWNER, { method: "DELETE" })).status, 405);
  assert.deepEqual((await db.query("SELECT 1 FROM travel_register_entries UNION ALL SELECT 1 FROM travel_register")).rows, []);
});
