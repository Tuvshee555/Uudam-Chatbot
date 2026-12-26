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
  for (const table of ["travel_register_insurance", "travel_register_expenses", "travel_register_people", "travel_register_entries", "travel_register", "travel_register_skipped", "travel_register_settings", "travel_contracts", "travel_customer_documents", "travel_senders"]) await db.query(`DELETE FROM ${table}`);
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

test("the day of an amount is put in later; the amount stays, and an owner's amount is out of reach for the others", async () => {
  const { contract, api, entry } = await setup();
  const id = await contract("1");
  const paid = (await api(STAFF, entry(id, "payment", 500_000, { day: null }))).json.bookings[0].entries[0];
  assert.equal(paid.day, null);
  const dated = await api(STAFF, { body: { action: "entryDay", id: paid.id, day: "2098-02-03" } });
  assert.deepEqual(dated.json.bookings[0].entries.map((item) => [item.id, item.amount, item.day]), [[paid.id, 500_000, "2098-02-03"]]);
  assert.equal((await api(STAFF, { body: { action: "entryDay", id: paid.id, day: "2098-02-31" } })).status, 400);
  const land = (await api(OWNER, entry(id, "land", 100_000))).json.bookings[0].entries.find((item) => item.kind === "land")!;
  assert.equal((await api(STAFF, { body: { action: "entryDay", id: land.id, day: "2098-02-04" } })).status, 404);
  assert.equal((await api(OWNER, { body: { action: "entryDay", id: land.id, day: "2098-02-04" } })).status, 200);
  await api(STAFF, { body: { action: "removeEntry", id: paid.id } });
  assert.equal((await api(STAFF, { body: { action: "entryDay", id: paid.id, day: "2098-02-05" } })).status, 404, "one taken out is not changed");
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

test("taking a wrong merge apart gives the chat back too; half a land price is refused", async () => {
  const { contract, api } = await setup();
  const [one, two] = [await contract("1", { touristName: "" }), await contract("2")];
  await db.query("UPDATE travel_contracts SET sender_id = 'chat-one' WHERE id = $1", [one]);
  const sender = async (id: string) => (await api(OWNER)).json.bookings.find((item) => item.id === id)?.senderId ?? null;
  const act = (body: Record<string, unknown>) => api(OWNER, { body });
  const before = await sender(two);
  await act({ action: "merge", from: one, into: two });
  await act({ action: "unmerge", from: one });
  assert.deepEqual([await sender(one), await sender(two)], ["chat-one", before]);
  const line = (unit: number, count: number, currency = "CNY") => ({ unit, count, currency });
  const save = async (lines: unknown[], rate = 550) => (await act({ action: "land", bookingId: one, land: { company: "", rate, people: 3, lines } })).status;
  assert.deepEqual([await save([line(5000, 2), line(0, 1)]), await save([line(5000, 2), line(1_000_000, 1, "MNT")], 0), await save([line(0, 2), line(0, 1)]), await save([line(5000, 2)])], [400, 400, 200, 200]);
});

test("a passport is kept past 180 days while its trip is still ahead, and hidden after it", async () => {
  const { contract, api } = await setup();
  const { listCustomerDocuments } = await import("../src/lib/customerDocuments");
  await api(OWNER);
  const photo = async (sender: string) => Number((await db.query<{ id: string }>("INSERT INTO travel_customer_documents (sender_id, category, extracted_json, received_at) VALUES ($1, 'passport', '{}'::jsonb, NOW() - INTERVAL '200 days') RETURNING id", [sender])).rows[0].id);
  const [ahead, gone, nobody] = [await photo("trip-ahead"), await photo("trip-gone"), await photo("no-trip")];
  await db.query("UPDATE travel_contracts SET sender_id = 'trip-ahead' WHERE id = $1", [await contract("1")]);
  await db.query("UPDATE travel_contracts SET sender_id = 'trip-gone' WHERE id = $1", [await contract("2", { tripYear: "2020" })]);
  const read = async (sender: string, register: string) => { const id = await photo(sender); await db.query("UPDATE travel_customer_documents SET extracted_json = $2::jsonb WHERE id = $1", [id, JSON.stringify({ passport: { register_number: register } })]); return id; };
  const [wife, past, noDay] = [await read("wife-chat", "BB90010112"), await read("wife-chat", "BB80010112"), await photo("no-day")];
  await contract("3", { touristName: "Туршилт Дорж Бб90010112" });
  await contract("4", { touristName: "Туршилт Туяа Бб80010112", tripYear: "2020" });
  await db.query("UPDATE travel_contracts SET sender_id = 'no-day' WHERE id = $1", [await contract("5", { tripMonth: "", tripDay: "" })]);
  // The sweep runs at most once in six hours of one process: this must be its first call here.
  await listCustomerDocuments({});
  const hidden = (await db.query<{ id: string }>("SELECT id FROM travel_customer_documents WHERE retention_hidden_at IS NOT NULL")).rows.map((item) => Number(item.id));
  assert.deepEqual([hidden.includes(ahead), hidden.includes(gone), hidden.includes(nobody)], [false, true, true]);
  assert.deepEqual([wife, past, noDay].map((id) => hidden.includes(id)), [false, true, false], "named in a contract from another chat; the same for a past trip; a trip without a day yet");
});

test("office expenses: only an owner sees, writes or takes them out, and a resend is one expense", async () => {
  const { api } = await setup();
  const id = randomUUID();
  const act = (who: string, body: Record<string, unknown>) => api(who, { body });
  const rent = { amount: 2_300_000, name: " Оффис  түрээс ", group: "Түрээс", day: "2098-01-05", month: "" };
  assert.equal((await act(STAFF, { action: "expense", id, expense: rent })).status, 403);
  await act(OWNER, { action: "expense", id, expense: rent });
  let reply = await act(OWNER, { action: "expense", id, expense: { ...rent, month: "2098-02" } });
  assert.deepEqual((reply.json.expenses as Array<Record<string, unknown>>).map((item) => [item.name, item.amount, item.day, item.month, item.group]), [["Оффис түрээс", 2_300_000, "2098-01-05", "2098-02", "Түрээс"]]);
  assert.deepEqual((await api(STAFF)).json.expenses, []);
  assert.deepEqual([(await act(STAFF, { action: "removeExpense", id })).status, (await act(OWNER, { action: "removeExpense", id })).json.expenses], [403, []]);
  assert.equal((await act(OWNER, { action: "expense", id, expense: rent })).status, 409, "a removed one is not quietly written again");
  reply = await act(OWNER, { action: "restoreExpense", id });
  assert.equal((reply.json.expenses as unknown[]).length, 1);
  for (const wrong of [{ amount: 0 }, { name: " " }, { group: "Өөр" }, { day: "2098-02-31" }, { day: null, month: "" }]) assert.equal((await act(OWNER, { action: "expense", id: randomUUID(), expense: { ...rent, ...wrong } })).status, 400, JSON.stringify(wrong));
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await api(OWNER, { query: { excel: "admin" } })).file as never);
  assert.deepEqual(book.worksheets.map((sheet) => sheet.name), ["Бүртгэл (ланд, ашиг)", "Сарын дүн", "Оффисын зардал"]);
  const company = new ExcelJS.Workbook();
  await company.xlsx.load((await api(OWNER, { query: { excel: "company" } })).file as never);
  assert.equal(company.worksheets.length, 1);
});

test("«Ээжтэйгээ яваа» is said on the passport, comes back off it, and changes nothing else", async () => {
  const { contract, api } = await setup();
  const read = { passport: { surname: "BOLD", given_name: "ORNO", full_name: "BOLD ORNO", passport_number: "E3333333", date_of_birth: "2015-05-01" } };
  const photo = Number((await db.query<{ id: string }>("INSERT INTO travel_customer_documents (sender_id, category, status, extracted_json) VALUES ('buyer-9', 'passport', 'needs_review', $1::jsonb) RETURNING id", [JSON.stringify(read)])).rows[0].id);
  await contract("1");
  const stored = async () => (await db.query<{ extracted_json: { passport: Record<string, unknown> } }>("SELECT extracted_json FROM travel_customer_documents WHERE id = $1", [photo])).rows[0].extracted_json.passport;
  assert.equal((await api(STAFF, { body: { action: "withMother", documentIds: [photo], on: true } })).status, 200);
  const { childrenToAskAbout } = await import("../src/lib/passportWithMother");
  assert.deepEqual([...await childrenToAskAbout(["buyer-9", "nobody"])], [], "settled: no pink on the customer's card");
  const { with_mother_on: day, ...rest } = await stored();
  assert.match(String(day), /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(rest, read.passport);
  await api(STAFF, { body: { action: "withMother", documentIds: [photo], on: false } });
  assert.deepEqual(await stored(), read.passport);
  assert.deepEqual([...await childrenToAskAbout(["buyer-9"])], [["buyer-9", ["BOLD ORNO"]]]);
  assert.equal((await api(STAFF, { body: { action: "withMother", documentIds: [999_999], on: true } })).status, 404);
});

test("passports: placed, noted, corrected and typed by staff; they move with a merge and come back", async () => {
  const { contract, api, ...store } = await setup();
  await db.query("INSERT INTO travel_senders (sender_id, platform, display_name) VALUES ('buyer-1', 'facebook', 'Туршилт Ахлагч') ON CONFLICT DO NOTHING");
  const photo = async (surname: string, given: string, register: string, number: string, status = "needs_review") => Number((await db.query<{ id: string }>("INSERT INTO travel_customer_documents (sender_id, category, status, extracted_json) VALUES ('buyer-1', 'passport', $1, $2::jsonb) RETURNING id", [status, JSON.stringify({ summary: "x", passport: { surname, given_name: given, full_name: `${surname} ${given}`, register_number: register, passport_number: number, expiry_date: "2099-01-01", nationality: "MNG", mrz: "x" } })])).rows[0].id);
  const [bold, tuya] = [await photo("TURSHILT", "BOLD", "AB90010112", "E1111111"), await photo("TURSHILT", "TUYA", "AB92020213", "E2222222")];
  await photo("TURSHILT", "HASAGDSAN", "AB80010112", "E7", "ignored");
  const id = await contract("1", { touristName: "Туршилт Болд Аб90010112" });
  const act = (body: Record<string, unknown>, who = STAFF) => api(who, { body });
  const people = (reply: Reply, at = id) => reply.json.bookings.find((item) => item.id === at)!.people.map((person) => [person.name, person.status, person.note]);
  assert.deepEqual(people(await api(STAFF)), [["TURSHILT BOLD", "going", ""]], "named in the contract, from any chat");
  const search = await api(STAFF, { query: { passports: "ахлагч" } });
  assert.deepEqual((search.json.found as Array<{ name: string }>).map((item) => item.name), ["TURSHILT TUYA", "TURSHILT BOLD"]);
  assert.deepEqual(people(await act({ action: "passportPlace", bookingId: id, documentIds: [tuya], away: false })), [["TURSHILT BOLD", "going", ""], ["TURSHILT TUYA", "going", ""]]);
  assert.deepEqual(people(await act({ action: "personNote", bookingId: id, documentIds: [tuya], note: " купе " }))[1], ["TURSHILT TUYA", "going", "купе"]);
  assert.deepEqual(people(await act({ action: "passportPlace", bookingId: id, documentIds: [bold], away: true })).map((person) => person[1]), ["away", "going"]);

  const person = { surname: "Туршилт", givenName: "Сараа", register: "аб 95030314", birthDate: "", expiryDate: "" };
  const newId = randomUUID();
  for (let press = 0; press < 2; press += 1) assert.equal((await act({ action: "person", id: newId, bookingId: id, person, note: "" })).status, 200);
  let list = (await api(STAFF)).json.bookings[0].people;
  assert.deepEqual([list.length, list[2].register, list[2].birthDate], [3, "АБ95030314", "1995-03-03"], "a resend is the same person");
  assert.equal((await act({ action: "person", id: randomUUID(), bookingId: id, person: { surname: " " } })).status, 400);
  assert.equal((await act({ action: "person", id: randomUUID(), bookingId: id, person: { ...person, birthDate: "1995-13-40" } })).status, 400);
  assert.equal((await act({ action: "removePerson", ids: [newId] })).json.bookings[0].people.length, 2);
  assert.equal((await act({ action: "restorePerson", ids: [newId] })).json.bookings[0].people.length, 3);

  await act({ action: "person", id: newId, bookingId: id, person: { ...person, passportNumber: "e777" }, away: true });
  await act({ action: "personNote", bookingId: id, documentIds: [], personIds: [newId], note: "вагон 5" });
  let sara = (await act({ action: "person", id: newId, bookingId: id, person: { ...person, passportNumber: "e777" } })).json.bookings[0].people[2];
  assert.deepEqual([sara.passportNumber, sara.note, sara.status], ["E777", "вагон 5", "away"], "a note touches nothing else, and a correction keeps the note and who travels");
  await act({ action: "passportPlace", bookingId: id, documentIds: [], personIds: [newId], away: false });
  await act({ action: "removePerson", ids: [newId] });
  assert.equal((await act({ action: "person", id: newId, bookingId: id, person })).status, 409, "somebody a colleague removed is not saved into nothing");
  assert.equal((await act({ action: "personNote", bookingId: id, documentIds: [], personIds: [newId], note: "x" })).status, 409);
  await act({ action: "restorePerson", ids: [newId] });
  sara = (await act({ action: "person", id: newId, bookingId: id, person, note: "" })).json.bookings[0].people[2];
  assert.deepEqual([sara.note, sara.status], ["", "going"]);

  const fixed = await act({ action: "passportFix", documentId: tuya, person: { surname: "TURSHILT", givenName: "TUYAA", register: "AB92020213", passportNumber: "e2222223", birthDate: "1992-02-02", expiryDate: "2099-01-01" } });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.json.error));
  const saved = (await db.query<{ extracted_json: { summary: string; passport: Record<string, unknown> } }>("SELECT extracted_json FROM travel_customer_documents WHERE id = $1", [tuya])).rows[0].extracted_json;
  assert.deepEqual([saved.summary, saved.passport.full_name, saved.passport.passport_number, saved.passport.nationality, saved.passport.staff_edited], ["x", "TURSHILT TUYAA", "E2222223", "MNG", true], "written to the photo itself, the rest of it kept");
  assert.equal((await act({ action: "passportFix", documentId: 999_999, person })).status, 404);
  assert.equal((await act({ action: "passportPlace", bookingId: id, documentIds: [999_999], away: false })).status, 404);
  assert.equal((await act({ action: "passportPlace", bookingId: randomUUID(), documentIds: [tuya], away: false })).status, 404);

  const other = (await act({ action: "facts", facts: { customer: "Туршилт гэрээгүй", startDate: "2098-04-01", adults: 1, total: 1_000_000 } })).json.savedId as string;
  await act({ action: "person", id: randomUUID(), bookingId: other, person: { givenName: "Дорж", surname: "Туршилт" } });
  await act({ action: "passportPlace", bookingId: other, documentIds: [tuya], away: true });
  await store.mergeBookings(other, id, STAFF);
  list = (await api(STAFF)).json.bookings[0].people;
  assert.deepEqual(list.map((item) => [item.givenName, item.status]), [["BOLD", "away"], ["TUYAA", "going"], ["Сараа", "going"], ["Дорж", "going"]], "the answer already given on the booking that stays is kept");
  await store.unmergeBooking(other, STAFF);
  assert.deepEqual(people(await api(STAFF), other), [["TURSHILT TUYAA", "away", ""], ["Туршилт Дорж", "going", ""]]);

  const file = await api(STAFF, { query: { people: "2098-04-01" } });
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(file.file as never);
  const rows = book.worksheets[0].getSheetValues().slice(1).map((cells) => (cells as unknown[]).slice(1));
  assert.deepEqual(rows.slice(1).map((cells) => [cells[1], cells[3]]).sort((one, two) => String(one).localeCompare(String(two))), [["Туршилт 1", "Сараа"], ["Туршилт 1", "TUYAA"], ["Туршилт гэрээгүй", "Дорж"]].sort((one, two) => String(one).localeCompare(String(two))));
  assert.ok(rows.flat().includes("E2222223") && !JSON.stringify(rows).includes("BOLD"), "somebody not travelling is not on the list");
  assert.equal((await api(STAFF, { query: { people: "2097-01-01" } })).status, 404);
  assert.equal((await api(null, { query: { people: "2098-04-01" } })).status, 401);
  assert.equal((await api(null, { query: { passports: "TURSHILT" } })).status, 401);
});

test("one person with two notes after a merge: what is decided is decided for both, and a merge loses no answer", async () => {
  const { contract, api, ...store } = await setup();
  const act = (body: Record<string, unknown>) => api(STAFF, { body });
  const id = await contract("1", { touristName: "Туршилт Дорж Вв91010112" });
  const dorj = { surname: "Туршилт", givenName: "Дорж", register: "ВВ91010112" };
  const hand = (await act({ action: "facts", facts: { customer: "Туршилт гараар", startDate: "2098-04-01", adults: 1, total: 1_000_000 } })).json.savedId as string;
  const photo = async (given: string, number: string) => Number((await db.query<{ id: string }>("INSERT INTO travel_customer_documents (sender_id, category, extracted_json) VALUES ('merge-chat', 'passport', $1::jsonb) RETURNING id", [JSON.stringify({ passport: { surname: "TURSHILT", given_name: given, full_name: `TURSHILT ${given}`, passport_number: number, expiry_date: "2099-01-01" } })])).rows[0].id);
  const [saraa, naraa] = [await photo("SARAA", "E31"), await photo("NARAA", "E32")];
  await act({ action: "person", id: randomUUID(), bookingId: hand, person: dorj, note: "купе" });
  await act({ action: "person", id: randomUUID(), bookingId: id, person: dorj, note: "1 өрөө" });
  await act({ action: "passportPlace", bookingId: hand, documentIds: [saraa], away: true });
  await act({ action: "passportPlace", bookingId: hand, documentIds: [naraa], away: false });
  await act({ action: "personNote", bookingId: hand, documentIds: [naraa], note: "2 ортой өрөө" });
  await act({ action: "personNote", bookingId: id, documentIds: [saraa], note: "утасдах" });
  await act({ action: "passportPlace", bookingId: id, documentIds: [naraa], away: false });
  await store.mergeBookings(hand, id, STAFF);
  const list = async (at = id) => (await api(STAFF)).json.bookings.find((item) => item.id === at)!.people;
  const seen = async (at = id) => (await list(at)).map((person) => [person.givenName, person.status, person.note]).sort((a, b) => a[0].localeCompare(b[0]));
  const merged = await list();
  const both = merged.find((person) => person.givenName === "Дорж")!;
  assert.deepEqual([both.rowIds.length, both.note.split("; ").sort()], [2, ["1 өрөө", "купе"]]);
  assert.deepEqual((await seen()).slice(0, 2), [["NARAA", "going", "2 ортой өрөө"], ["SARAA", "away", "утасдах"]]);
  await act({ action: "personNote", bookingId: id, documentIds: [], personIds: both.rowIds, note: "шинэ" });
  await act({ action: "passportPlace", bookingId: id, documentIds: [], personIds: both.rowIds, away: true });
  assert.deepEqual((await seen())[2], ["Дорж", "away", "шинэ"]);
  await store.unmergeBooking(hand, STAFF);
  assert.deepEqual((await seen()).find(([name]) => name === "NARAA"), ["NARAA", "going", ""]);
  assert.deepEqual((await seen(hand)).slice(0, 2), [["NARAA", "going", "2 ортой өрөө"], ["SARAA", "away", ""]]);
});

test("a transfer picture entered on the wrong booking and taken off again takes the customer's chat with it", async () => {
  const { contract, api, entry } = await setup();
  const [wrong, right] = [await contract("1"), await contract("2")];
  const shot = async () => Number((await db.query<{ id: string }>("INSERT INTO travel_customer_documents (sender_id, category, extracted_json) VALUES ('shot-chat', 'payment_screenshot', '{}'::jsonb) RETURNING id")).rows[0].id);
  const sender = async (id: string) => (await api(STAFF)).json.bookings.find((item) => item.id === id)!.senderId;
  const [first, second] = [await shot(), await shot()];
  const [one, two] = [entry(wrong, "payment", 500_000, { documentId: first }), entry(wrong, "payment", 600_000, { documentId: second })];
  for (const press of [one, two]) assert.equal((await api(STAFF, press)).status, 200);
  assert.equal(await sender(wrong), "shot-chat");
  const idOf = (press: typeof one) => (press.body as { id: string }).id;
  await api(STAFF, { body: { action: "removeEntry", id: idOf(one) } });
  assert.equal(await sender(wrong), "shot-chat", "another picture of the same chat still says so");
  await api(STAFF, { body: { action: "removeEntry", id: idOf(two) } });
  assert.equal(await sender(wrong), null);
  await api(STAFF, { body: { action: "restoreEntry", id: idOf(two) } });
  assert.equal(await sender(wrong), "shot-chat");
  await api(STAFF, { body: { action: "removeEntry", id: idOf(two) } });
  assert.equal((await api(STAFF, entry(right, "payment", 600_000, { documentId: second }))).status, 200);
  assert.deepEqual([await sender(wrong), await sender(right)], [null, "shot-chat"]);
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

test("insurance: sent as it was on the screen, once, undone, insured, and it follows a merge", async () => {
  const { contract, api, setContractDeleted } = await setup();
  const [id, other] = [await contract("1", { tripDestination: "Зенора" }), await contract("2", { tripDestination: "Зенора" })];
  const post = (body: Record<string, unknown>) => api(STAFF, { body });
  const find = (reply: Reply, bookingId = id) => reply.json.bookings.find((item) => item.id === bookingId)!;
  assert.deepEqual([(await post({ action: "returnDay", bookingIds: [id], start: "2098-04-01", day: "2098-03-30" })).status, (await post({ action: "returnDay", bookingIds: [id], start: "2098-04-01", day: "2098-02-31" })).status, (await post({ action: "returnDay", bookingIds: [], start: "2098-04-01", day: "2098-04-06" })).status], [400, 400, 400]);
  let reply = await post({ action: "returnDay", bookingIds: [id, other], start: "2098-04-01", day: "2098-04-06" });
  assert.deepEqual([id, other].map((item) => [find(reply, item).returnDate, find(reply, item).returnFor]), [["2098-04-06", "2098-04-01"], ["2098-04-06", "2098-04-01"]]);
  await post({ action: "details", bookingId: id, patch: { note: "тэмдэглэл" } });

  const person = randomUUID();
  await post({ action: "person", id: person, bookingId: id, person: { surname: "TURSHILT", givenName: "BOLD", register: "AB90010112", passportNumber: "E1111111", birthDate: "1990-01-01", expiryDate: "2099-12-01", sex: "M" } });
  const sent = { id: randomUUID(), bookingId: id, key: person, name: "TURSHILT BOLD", passport: "e1111111", birthDate: "1990-01-01", start: "2098-04-01", back: "2098-04-06" };
  await post({ action: "insuranceSent", people: [sent] });
  reply = await post({ action: "insuranceSent", people: [sent] });
  assert.deepEqual([find(reply).insurance.map((mark) => [mark.passport, mark.start, mark.back, mark.done, mark.sentBy]), find(reply).returnDate, find(reply).note], [[["E1111111", "2098-04-01", "2098-04-06", false, STAFF]], "2098-04-06", "тэмдэглэл"], "a resend is one mark");
  reply = await post({ action: "insuranceSent", people: [{ ...sent, id: randomUUID(), back: "2098-04-08" }] });
  assert.deepEqual(find(reply).insurance.map((mark) => mark.back), ["2098-04-08"], "sent again: the new days stand");
  const mark = find(reply).insurance[0].id;
  assert.equal(find(await post({ action: "insuranceDone", ids: [mark], done: true })).insurance[0].done, true);
  assert.equal(find(await post({ action: "insuranceDone", ids: [mark], done: false })).insurance[0].done, false);

  const file = await post({ action: "insuranceExcel", people: [{ bookingId: id, key: person }] });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(file.file as never);
  assert.deepEqual((workbook.worksheets[0].getRow(2).values as unknown[]).slice(1), [1, "TURSHILT", "BOLD", "AB90010112", "E1111111", "1990-01-01", "M", "Зенора", "2098-04-01", "2098-04-06", 6]);
  assert.equal((await post({ action: "insuranceExcel", people: [{ bookingId: id, key: person }, { bookingId: id, key: "nobody" }] })).status, 409, "a file with fewer people than were ticked is refused");
  assert.equal((await post({ action: "insuranceSent", people: [{ ...sent, id: "x" }] })).status, 400);
  assert.equal((await api(null, { body: { action: "insuranceSent", people: [sent] } })).status, 401);

  reply = await post({ action: "merge", from: other, into: id });
  reply = await post({ action: "unmerge", from: other });
  assert.deepEqual([find(reply).insurance.length, find(reply, other).insurance.length], [1, 0]);
  await post({ action: "merge", from: id, into: other });
  reply = await api(STAFF);
  assert.equal(find(reply, other).insurance.length, 1);
  reply = await post({ action: "unmerge", from: id });
  assert.deepEqual([find(reply).insurance.length, find(reply, other).insurance.length], [1, 0]);

  await setContractDeleted(id, true);
  assert.equal(find(await api(STAFF)).insurance.length, 1, "the insurer has to be told, so it does not vanish with its contract");
  await post({ action: "insuranceUndo", ids: [mark] });
  assert.equal((await api(STAFF)).json.bookings.some((item) => item.id === id), false);
  assert.equal((await db.query("SELECT 1 FROM travel_register_insurance WHERE removed_at IS NOT NULL")).rows.length, 2, "nothing is deleted");
});

test("the Facebook name comes with the booking, and finds it", async () => {
  const { contract, api } = await setup();
  const id = await contract("1");
  await db.query("INSERT INTO travel_senders (sender_id, display_name) VALUES ('fb-1', 'Zul Turshilt')");
  await db.query("UPDATE travel_contracts SET sender_id = 'fb-1' WHERE id = $1", [id]);
  const { json } = await api(STAFF);
  const { matches } = await import("../src/lib/register/money");
  assert.deepEqual([json.bookings[0].chatName, json.bookings[0].facts.customer, matches(json.bookings[0], "zul"), matches(json.bookings[0], "nobody")], ["Zul Turshilt", "Туршилт 1", true, false]);
});
