/** Reading the boss's Excel into the register (src/lib/register/sheet*.ts, /api/admin/register-sheet). Invented people. */
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import ExcelJS from "exceljs";
import type { NextApiRequest, NextApiResponse } from "next";
import { Pool } from "pg";
import { applyTestEnv, TEST_ADMIN_EMAILS, TEST_ADMIN_SESSION_SECRET } from "./helpers/env";
import { arrivalCards, expectOf, packPeople } from "../src/lib/register/arrivalPack";
import type { Booking, Traveller } from "../src/lib/register/types";
import { colourOf, nameKey, readBlocks, sheetDay, type Cell, type Colour, type Grid } from "../src/lib/register/sheet";

applyTestEnv({ NEON_DATABASE_URL: "postgres://nobody:none@127.0.0.1:1/none", ADMIN_AUTH_RATE_LIMIT: "1000" });
const db = new PGlite();
const run = async (sql: string, params: unknown[] = []) => {
  if (!params.length) { const all = await db.exec(sql); const last = all.at(-1); return { rows: last?.rows ?? [], rowCount: last?.affectedRows || last?.rows.length || 0 }; }
  const result = await db.query(sql, params);
  return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
};
Pool.prototype.query = ((sql: string, params?: unknown[]) => run(sql, params)) as never;
let turn = Promise.resolve();
Pool.prototype.connect = (async () => {
  const before = turn;
  let release = () => {};
  turn = new Promise((resolve) => { release = resolve; });
  await before;
  return { query: run, release };
}) as never;

const [OWNER, STAFF] = TEST_ADMIN_EMAILS;
const TODAY = "2098-12-20";
type Line = Record<string, Cell["value"] | [Cell["value"], Colour]>;
const day = (text: string) => new Date(`${text}T00:00:00Z`);
const gridFrom = (lines: Line[]): Grid => new Map(lines.map((line, at) => [at + 1, Object.fromEntries(Object.entries(line).map(([name, cell]) => [name, Array.isArray(cell) ? { value: cell[0], colour: cell[1] } : { value: cell, colour: "" as const }]))]));
const one = (lines: Line[]) => { const blocks = readBlocks(gridFrom(lines), TODAY); assert.equal(blocks.length, 1); return blocks[0]; };
const HEAD: Line = { N: "Зенора Орвен", O: "Зенора", P: day("2098-12-27"), Q: "2т1х", S: 99000001 };

test("a day keeps its month and day, and takes the year nearest today", () => {
  assert.equal(sheetDay(day("2098-01-03"), TODAY), "2099-01-03");
  assert.equal(sheetDay(day("2098-12-27"), TODAY), "2098-12-27");
  assert.equal(sheetDay("12/27/2098 - 1/3 гт", TODAY), "2098-12-27");
  assert.equal(sheetDay("12 /28", TODAY), "2098-12-28");
  assert.equal(sheetDay("1 САРД", TODAY), null);
  assert.equal(sheetDay("2/31", TODAY), null);
});

test("her colours and the spellings of one name", () => {
  assert.deepEqual(["FFD9EAD3", "FFB6D7A8", "FFEAD1DC", "FFD5A6BD", "FFFFF2CC", "FFFFFFFF", undefined].map(colourOf), ["green", "green", "pink", "pink", "other", "", ""]);
  assert.equal(nameKey("Зенхорд Орвенхүү"), nameKey("Orvenkhuu Zenkhord"));
  assert.notEqual(nameKey("Болд Дорж"), nameKey("Болд Доржпүрэв"));
});

test("paid and left prove the total, and the colour says whether the rest came in", () => {
  const lines = (colour: Colour): Line[] => [{ ...HEAD, T: 1_000_000, U: [500_000, "green"], V: [2_300_000, colour] }, { T: 1_000_000 }, { T: 800_000 }, { T: 2_800_000 }];
  const block = one(lines("green"));
  assert.deepEqual([block.total, block.paid, block.rest, block.doubt], [2_800_000, [500_000], { amount: 2_300_000, state: "paid" }, ""]);
  assert.deepEqual(block.fares, [{ label: "том хүн", count: 2, price: 1_000_000 }, { label: "том хүүхэд", count: 1, price: 800_000 }]);
  assert.equal(one(lines("pink")).rest?.state, "owed");
  assert.equal(one(lines("other")).rest?.state, "unknown");
  assert.match(one([{ ...HEAD, T: 1_000_000, U: 500_000, V: 2_000_000 }, { T: 1_000_000 }, { T: 800_000 }, { T: 2_800_000 }]).doubt, /болохгүй/);
});

test("two people at one price and their sum are not four people", () => {
  const block = one([{ ...HEAD, Q: "2т", T: [990_000, "green"] }, { T: [990_000, "pink"] }, { T: 1_980_000 }]);
  assert.deepEqual([block.total, block.paid, block.rest], [1_980_000, [990_000], { amount: 990_000, state: "owed" }]);
  assert.equal(one([{ ...HEAD, Q: "10т", T: 1_000_000, U: 9_000_000, V: 1_000_000 }, { T: 10_000_000 }]).total, 10_000_000);
  assert.ok(one([{ ...HEAD, Q: "2т", T: [1_890_000, "green"] }]).doubt, "one fare for two people is a question");
});

test("a sum of payments, a second price per person, a discount, and paid without what is left", () => {
  assert.deepEqual(one([{ ...HEAD, Q: "2т", T: 3_000_000, U: 2_000_000 }, { T: 3_000_000, U: 2_000_000 }, { U: 2_000_000 }, { U: 6_000_000 }, { T: 6_000_000 }]).paid, [2_000_000, 2_000_000, 2_000_000]);
  const medical = one([{ ...HEAD, Q: "2т", T: 1_390_000, U: 330_000, V: [1_000_000, "green"], W: [2_440_000, "green"] }, { T: 1_390_000, U: 330_000 }, { T: 2_780_000, U: 660_000 }]);
  assert.deepEqual([medical.total, medical.paid, medical.rest], [3_440_000, [1_000_000], { amount: 2_440_000, state: "paid" }]);
  const cheaper = one([{ ...HEAD, Q: "2т", T: 4_000_000, U: 3_000_000, V: [4_500_000, "pink"] }, { T: 4_000_000 }, { T: 8_000_000, U: 400_000, V: 100_000, W: 7_500_000 }]);
  assert.deepEqual([cheaper.total, cheaper.paid, cheaper.rest?.amount], [7_500_000, [3_000_000], 4_500_000]);
  const only = one([{ ...HEAD, Q: "2т", T: 3_000_000, U: 2_000_000 }, { T: 3_000_000 }, { T: 6_000_000 }]);
  assert.deepEqual([only.unproven, only.paid], [true, [2_000_000]]);
});

test("the land price must multiply out and be for everybody; border and insurance are known by the price of one person", () => {
  const block = one([{ ...HEAD, E: 1150, F: 2, G: 2300, H: 1_265_000, K: 75_000, L: 60_000, T: 1_000_000 }, { E: 1000, H: 550_000, T: 1_000_000 }, { T: 800_000 }, { T: 2_800_000 }]);
  assert.deepEqual(block.land, { rate: 550, lines: [{ unit: 1150, count: 2, currency: "CNY" }, { unit: 1000, count: 1, currency: "CNY" }] });
  assert.deepEqual(block.costs, [{ name: "Хил", amount: 75_000 }, { name: "Даатгал", amount: 60_000 }]);
  const few = one([{ ...HEAD, E: 4_200_000, F: 2, G: 8_400_000, T: 5_000_000 }, { T: 5_000_000 }, { T: 5_000_000 }, { T: 15_000_000 }]);
  assert.deepEqual([few.land, /Ланд 2/.test(few.landDoubt)], [null, true]);
  assert.match(one([{ ...HEAD, F: 3890, G: 3, H: 11_670, T: 5_000_000 }, { T: 5_000_000 }, { T: 5_000_000 }, { T: 15_000_000 }]).landDoubt, /ханш/);
});

async function setup() {
  const [store, contracts, types, schema, session, route, sheet] = await Promise.all([import("../src/lib/register/store"), import("../src/lib/contracts/store"), import("../src/lib/contracts/types"), import("../src/lib/travelSchema"), import("../src/lib/adminSession"), import("../src/pages/api/admin/register-sheet"), import("../src/lib/register/sheetStore")]);
  await schema.ensureTravelSchema();
  await store.ensureRegisterSchema();
  for (const table of ["travel_register_entries", "travel_register", "travel_register_settings", "travel_contracts", "travel_customer_documents", "travel_senders"]) await db.query(`DELETE FROM ${table}`);
  await db.query("INSERT INTO travel_register_settings (key, value) VALUES ('owners', $1::jsonb)", [JSON.stringify([OWNER])]);
  const contract = async (suffix: string, patch = {}) => {
    const saved = await contracts.saveContract({ title: "Зенора Орвен - Зенора", data: types.contractDataFrom({ contractNumberPrefix: "Т-99-1-", contractNumberSuffix: suffix, travelerPhone: "99000001", tripDestination: "Зенора", tripYear: "2098", tripMonth: "12", tripDay: "27", adultCount: "2", adultPrice: "1,000,000", childCount: "1", childPrice: "800,000", totalPrice: "2,800,000", ...patch }) });
    assert.ok(saved.outcome === "saved");
    return saved.contract.id;
  };
  const api = async (who: string | null, input: { body?: Buffer; method?: string; bearer?: string; link?: boolean } = {}) => {
    const token = who ? session.createAdminSessionToken(TEST_ADMIN_SESSION_SECRET, who)!.token : "";
    const headers = { host: "admin.test", origin: "http://admin.test", "sec-fetch-site": "same-origin", ...(token && { cookie: `${session.ADMIN_SESSION_COOKIE}=${token}` }), ...(input.bearer && { authorization: `Bearer ${input.bearer}` }) };
    const out = { status: 200, json: {} as Record<string, unknown> };
    const res = { statusCode: 200, setHeader() { return res; }, status(code: number) { out.status = code; res.statusCode = code; return res; }, json(value: never) { out.json = value; return res; }, end() { return res; } };
    const req = Object.assign(Readable.from(input.body ? [input.body] : []), { method: input.method ?? (input.body ? "POST" : "GET"), headers, cookies: token ? { [session.ADMIN_SESSION_COOKIE]: token } : {}, query: input.link ? { link: "1" } : {}, socket: { remoteAddress: "127.0.0.1" }, url: "/api/admin/register-sheet" });
    await route.default(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
    return out;
  };
  const sync = (lines: Line[]) => sheet.syncBlocks(readBlocks(gridFrom(lines), TODAY), "Таб", "Drive", TODAY);
  const payments = async () => (await db.query<{ amount: string; day: string | null; document_id: string | null }>("SELECT amount::text, to_char(day, 'YYYY-MM-DD') AS day, document_id::text FROM travel_register_entries WHERE kind = 'payment' AND removed_at IS NULL ORDER BY travel_register_entries.amount")).rows.map((row) => [Number(row.amount), row.day, row.document_id]);
  return { ...store, contract, api, sync, payments };
}
const PAID: Line[] = [{ ...HEAD, T: 1_000_000, U: [500_000, "green"], V: [2_300_000, "green"] }, { T: 1_000_000 }, { T: 800_000 }, { T: 2_800_000 }];
const shot = async (id: number, amount: number, name = "Зенора Орвен") => {
  await db.query("INSERT INTO travel_senders (sender_id, display_name) VALUES ('s1', $1) ON CONFLICT DO NOTHING", [name]);
  await db.query("INSERT INTO travel_customer_documents (id, sender_id, category, status, received_at, extracted_json) VALUES ($1, 's1', 'payment_screenshot', 'needs_review', NOW(), jsonb_build_object('payment', jsonb_build_object('amount', $2::text, 'currency', 'MNT')))", [id, String(amount)]);
};

test("payments land on the contract, with the transfer's own day and picture, and the same file adds nothing", async () => {
  const { contract, sync, payments, readBookings } = await setup();
  const id = await contract("1");
  await shot(71, 1_300_000);
  await shot(72, 1_000_000);
  const first = await sync(PAID);
  assert.deepEqual([first.payments, first.paid, first.created, first.doubts], [3, 2_800_000, 0, []]);
  const rows = await payments();
  assert.deepEqual(rows.map(([amount, , document]) => [amount, document]), [[500_000, null], [1_000_000, "72"], [1_300_000, "71"]], "2,300,000 was sent in two parts");
  assert.deepEqual([rows[0][1], typeof rows[1][1]], [null, "string"], "a day is known only from the picture");
  assert.equal((await sync(PAID)).payments, 0);
  assert.deepEqual((await readBookings(true)).map((booking) => [booking.id, booking.senderId]), [[id, "s1"]]);
});

test("what a person typed is not touched, a difference is said, and an amount staff took out stays out", async () => {
  const { contract, sync, payments, addEntry, setEntryRemoved } = await setup();
  const id = await contract("1");
  const typed = await addEntry({ id: crypto.randomUUID(), bookingId: id, kind: "payment", amount: 700_000, day: "2098-12-01", name: "", documentId: null }, STAFF, false);
  const result = await sync(PAID);
  assert.equal(result.payments, 0);
  assert.match(result.doubts[0].text, /Төлбөр зөрж байна/);
  await setEntryRemoved(typed.id, true, STAFF, false);
  assert.equal((await sync(PAID)).payments, 2);
  const [row] = (await db.query<{ id: string }>("SELECT id FROM travel_register_entries WHERE amount = 2300000")).rows;
  await setEntryRemoved(row.id, true, STAFF, false);
  const again = await sync(PAID);
  assert.deepEqual([again.payments, (await payments()).length], [0, 1]);
  assert.match(again.doubts[0].text, /хассан/);
});

test("her own correction replaces what this sync wrote", async () => {
  const { contract, sync, payments } = await setup();
  await contract("1");
  await sync(PAID);
  await sync([{ ...HEAD, T: 1_000_000, U: [600_000, "green"], V: [2_200_000, "pink"] }, { T: 1_000_000 }, { T: 800_000 }, { T: 2_800_000 }]);
  assert.deepEqual((await payments()).map(([amount]) => amount), [600_000]);
});

test("somebody without a contract is written once, and joined to the contract when it is made", async () => {
  const { contract, sync, readBookings } = await setup();
  assert.equal((await sync(PAID)).created, 1);
  assert.equal((await sync(PAID)).created, 0);
  const id = await contract("1");
  await sync(PAID);
  const bookings = await readBookings(true);
  assert.deepEqual(bookings.map((booking) => [booking.id, booking.entries.map((entry) => entry.amount).sort((a, b) => a - b)]), [[id, [500_000, 2_300_000]]]);
});

test("a wrong year, a cancelled booking and somebody missing from her file are said, not doubled", async () => {
  const { contract, sync, readBookings, saveDetails } = await setup();
  const id = await contract("1", { tripYear: "2097" });
  const wrong = await sync(PAID);
  assert.deepEqual([wrong.created, wrong.payments], [0, 2]);
  assert.match(wrong.doubts[0].text, /оныг засна уу/);
  await saveDetails(id, { cancelled: true }, STAFF);
  const cancelled = await sync(PAID);
  assert.deepEqual([cancelled.created, cancelled.payments, (await readBookings(true)).length], [0, 0, 1]);
  assert.match(cancelled.doubts[0].text, /цуцалсан/);
  await contract("2", { travelerPhone: "99000002", tripDay: "26" });
  await db.query("UPDATE travel_contracts SET title = 'Орвена Тал - Орвена' WHERE contract_number LIKE '%-2'");
  assert.ok((await sync(PAID)).doubts.some((doubt) => /Excel-д алга/.test(doubt.text)));
});

test("only an owner or the script's key may send the file, and an old key stops working", async () => {
  const { api } = await setup();
  const { todayParts } = await import("../src/lib/contracts/form");
  const now = todayParts();
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Хуучин").getCell("P5").value = day("2020-01-01");
  const tab = book.addWorksheet("Одоо");
  Object.entries({ N5: "Зенора Орвен", O5: "Зенора", P5: new Date(Date.UTC(Number(now.year), Number(now.month) - 1, Number(now.day) + 5)), Q5: "2т", T5: 990_000, U5: 500_000, V5: 1_480_000, T6: 990_000 }).forEach(([at, value]) => { tab.getCell(at).value = value; });
  tab.getCell("T7").value = { formula: "T5+T6", result: 1_980_000 } as ExcelJS.CellFormulaValue;
  tab.getCell("V5").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9EAD3" } };
  const file = Buffer.from(await book.xlsx.writeBuffer());
  assert.equal((await api(null, { body: file })).status, 401);
  assert.equal((await api(STAFF, { body: file })).status, 403);
  assert.equal((await api(STAFF)).status, 403);
  assert.equal((await api(null, { body: file, bearer: "x".repeat(43) })).status, 401);
  assert.equal((await api(OWNER, { body: Buffer.from("not excel") })).status, 400);
  const link = async () => String((await api(OWNER, { link: true, body: Buffer.from(JSON.stringify({ address: `https://docs.google.com/spreadsheets/d/${"a".repeat(33)}/edit?gid=1` })) })).json.script);
  const keyOf = (script: string) => script.match(/const KEY = "([\w-]{43})"/)![1];
  const old = keyOf(await link()), script = await link();
  assert.match(script, /const FILE = "a{33}"/);
  assert.equal((await api(null, { body: file, bearer: old })).status, 401);
  assert.deepEqual((await api(null, { body: file, bearer: keyOf(script) })).json, { ok: true, payments: 2, created: 1, toCheck: 0 });
  const { last, linked } = (await api(OWNER)).json as { last: { tab: string; payments: number }; linked: boolean };
  assert.deepEqual([last.tab, last.payments, linked], ["Одоо", 2, true]);
});

test("the arrival-card panel: who goes, grown-ups first, and our reading only when nothing in it is in doubt", () => {
  const person = (patch: Partial<Traveller>) => ({ status: "going", surname: "Zenora", givenName: "Orven", passportNumber: "PE 0000001", birthDate: "2060-01-02", sex: "M", photoUrl: "/p", documentIds: [7], ...patch }) as Traveller;
  assert.deepEqual(expectOf(person({})), { ywx: "ZENORA", ywm: "ORVEN", idNumber: "PE0000001", birthDate: "2060-01-02", sex: "1", nation: "MNG" });
  for (const patch of [{ surname: "Зенора" }, { passportNumber: "PEO000001" }, { birthDate: "" }, { sex: "" }, { unsure: ["register"] as unknown as Traveller["unsure"] }]) assert.equal(expectOf(person(patch)), null);
  const booking = { facts: { customer: "Орвен", phone: "утас 99000001, 88000001", startDate: "2098-12-27" }, createdOn: "2098-12-01", people: [person({ givenName: "Kid", birthDate: "2090-01-01" }), person({ status: "away" }), person({ photoUrl: "" }), person({ givenName: "Mother", sex: "F" })] } as unknown as Booking;
  const people = packPeople(booking);
  assert.deepEqual(people.map((item) => item.givenName), ["Mother", "Kid"]);
  const facts = (patch: object, more: Partial<Booking> = {}) => ({ ...booking, id: "x", dateDoubt: false, cancelled: false, contractDeleted: false, returnDate: null, returnFor: null, confirmed: null, entries: [], ...more, facts: { ...booking.facts, trip: "Зенора", adults: 2, children: 1, infants: 1, ...patch } }) as Booking;
  const program = (name: string, title: string) => ({ name, duration: "7 өдөр", dates: [], days: [{ title, hotel: "", text: "" }] });
  const cards = arrivalCards([facts({}, { id: "later" }), facts({ startDate: "2098-12-21" }, { id: "soon", returnDate: "2098-12-27", returnFor: "2098-12-21" }), facts({ startDate: "2098-12-17" }), facts({}, { cancelled: true }), facts({}, { dateDoubt: true }), facts({ startDate: null })], [program("Зенора", "a"), program("Кастия", "b")], TODAY);
  assert.deepEqual(cards.families.map((item) => [item.id, item.back, item.program, item.missing]), [["soon", "2098-12-27", "Зенора", 1], ["later", "", "Зенора", 1]], "who left, was cancelled or has no sure day is not listed");
  assert.deepEqual(cards.families[0].people.map((item) => [item.photo, item.expect?.sex, item.document]), [["/p", "2", 7], ["/p", "1", 7]]);
  assert.deepEqual([cards.families[0].booked, Object.keys(cards.programs)], [4, ["Зенора"]]);
  assert.equal(arrivalCards([facts({})], [program("Зенора", "a"), program("Зенора", "b")], TODAY).families[0].program, "", "two trips that fit alike: neither is taken");
});

test("the arrival-card list is for signed-in staff, also when the trips cannot be read", async () => {
  const { default: handler } = await import("../src/pages/api/admin/arrival-cards"), session = await import("../src/lib/adminSession");
  const ask = async (who: string | null, method = "GET") => {
    const token = who ? session.createAdminSessionToken(TEST_ADMIN_SESSION_SECRET, who)!.token : "", out = { status: 200, json: {} as Record<string, unknown> };
    const res = { statusCode: 200, setHeader() { return res; }, status(code: number) { out.status = code; res.statusCode = code; return res; }, json(value: never) { out.json = value; return res; }, end() { return res; } };
    // The panel is an extension page: its request carries no address of ours.
    await handler({ method, url: "/", headers: { host: "admin.test", "sec-fetch-site": "none", ...(token && { cookie: `${session.ADMIN_SESSION_COOKIE}=${token}` }) }, cookies: token ? { [session.ADMIN_SESSION_COOKIE]: token } : {}, query: {}, socket: {} } as unknown as NextApiRequest, res as unknown as NextApiResponse);
    return out;
  };
  assert.equal((await ask(null)).status, 401);
  assert.equal((await ask(STAFF, "PUT")).status, 405);
  const { status, json } = await ask(STAFF);
  assert.deepEqual([status, Array.isArray(json.families)], [200, true]);
});
