/** Two passports in one photo, photos staff add themselves, and what is settled about a card: an in-memory database, no store, no model. */
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import sharp from "sharp";
import type { Booking } from "../src/lib/register/types";
import { applyTestEnv, TEST_ADMIN_SESSION_SECRET } from "./helpers/env";

applyTestEnv({ NEON_DATABASE_URL: "postgres://nobody:none@127.0.0.1:1/none", ADMIN_SESSION_SECRET: TEST_ADMIN_SESSION_SECRET });
const db = new PGlite();
const run = async (sql: string, params: unknown[] = []) => {
  if (!params.length) { const all = await db.exec(sql); const last = all.at(-1); return { rows: last?.rows ?? [], rowCount: last?.affectedRows || last?.rows.length || 0 }; }
  const result = await db.query(sql, params);
  return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
};
Pool.prototype.query = ((sql: string, params?: unknown[]) => run(sql, params)) as never;
Pool.prototype.connect = (async () => ({ query: run, release() {} })) as never;
globalThis.fetch = (async () => { throw new Error("nothing may be called"); }) as typeof fetch;

const ONE = { surname: "ZENORA", given_name: "ORVEN", passport_number: "E0000001", register_number: "AA60010112", date_of_birth: "2060-01-01", sex: "M" };
const TWO = { surname: "KASTIA", given_name: "MIREL", passport_number: "E 0000002", register_number: "BB61020223", date_of_birth: "2061-02-02", sex: "F" };
const top = [0.05, 0.3, 0.95, 0.58], below = [0.05, 0.6, 0.95, 0.92];
const both = () => ({ category: "passport", passport: { ...ONE, place: top }, more_passports: [{ ...TWO, place: below }] });
/** Red above, blue below. */
const photo = async () => { const half = (background: string) => sharp({ create: { width: 200, height: 200, channels: 3, background } }).png().toBuffer(); return sharp({ create: { width: 200, height: 400, channels: 3, background: "#fff" } }).composite([{ input: await half("#f00"), top: 0, left: 0 }, { input: await half("#00f"), top: 200, left: 0 }]).jpeg().toBuffer(); };
const middle = async (picture: Buffer) => { const { width, height } = await sharp(picture).metadata(); const { channels } = await sharp(picture).extract({ left: width! >> 1, top: height! >> 1, width: 4, height: 4 }).stats(); return { width, height, red: channels[0].mean > 200, blue: channels[2].mean > 200 }; };

test("two pages: each person with their own piece of the photo, cut in the gap between them", async () => {
  const { takeApart, cropPhoto, cutFrom } = await import("../src/lib/passportSplit");
  const [one, two] = takeApart(both());
  assert.deepEqual([one.passport.given_name, two.passport.given_name, "place" in one.passport], ["ORVEN", "MIREL", false]);
  assert.deepEqual([one.cut, two.cut].map((cut) => cut!.map((part) => Math.round(part * 100))), [[0, 0, 100, 59], [0, 59, 100, 100]]);
  const [first, second] = await Promise.all([one, two].map(async (page) => middle(await cropPhoto(await photo(), page.cut))));
  assert.ok(first.red && !first.blue && second.blue && !second.red);
  assert.equal(takeApart(both(), "E0000002")[0].passport.given_name, "MIREL", "the photo stays with the person it already belongs to");
  assert.deepEqual(cutFrom([5, 30, 95, 58]), [0.05, 0.3, 0.95, 0.58], "percent is understood");
  for (const bad of [null, [], [0, 0, 0, 0], [0.5, 0.5, 0.52, 0.9], ["a", 0, 1, 1]]) assert.equal(cutFrom(bad), null);
});

test("one passport stays one: the same again, a cover, or nothing read adds nobody", async () => {
  const { takeApart } = await import("../src/lib/passportSplit");
  for (const more of [undefined, [], [{ ...ONE }], [{ surname: "X", passport_number: "" }], [{ passport_number: "E0000009" }], "x"]) assert.equal(takeApart({ passport: ONE, more_passports: more }).length, 1);
  assert.deepEqual(takeApart({ passport: { ...ONE, place: [] } })[0], { passport: ONE, cut: null });
  assert.deepEqual(takeApart({ passport: ONE, more_passports: [TWO] }).map((page) => page.cut), [null, null], "no places: both keep the whole photo");
});

async function setup() {
  const [split, upload, store, marks, leaving, people, documents, schema, reread] = await Promise.all([import("../src/lib/passportSplit"), import("../src/lib/register/arrivalUpload"), import("../src/lib/register/store"), import("../src/lib/register/arrivalMarks"), import("../src/lib/register/leaving"), import("../src/lib/register/peopleRead"), import("../src/lib/customerDocuments"), import("../src/lib/travelSchema"), import("../src/lib/passportReread")]);
  await schema.ensureTravelSchema(); await store.ensureRegisterSchema();
  for (const table of ["travel_register_people", "travel_register", "travel_customer_documents"]) await db.query(`DELETE FROM ${table}`);
  const stored: Buffer[] = [], put = async (buffer: Buffer) => { stored.push(buffer); return `https://store.test/${stored.length}`; };
  split.setPassportSplitDepsForTests({ store: put }); upload.setArrivalUploadDepsForTests({ store: put });
  const booking = async (senderId: string | null) => { const id = crypto.randomUUID(); await db.query("INSERT INTO travel_register (id, facts, sender_id) VALUES ($1, $2::jsonb, $3)", [id, JSON.stringify({ customer: "Туршилт Болд", phone: "", trip: "Зенора", startDate: "2099-01-05", adults: 2, children: 0, infants: 0, fares: [], adjustments: [], total: 100000 }), senderId]); return id; };
  return { ...split, ...upload, ...store, ...marks, ...leaving, ...people, ...documents, ...reread, stored, booking };
}
const docs = async () => (await db.query<{ id: number; sender_id: string; j: Record<string, never> }>("SELECT id, sender_id, extracted_json AS j FROM travel_customer_documents ORDER BY id")).rows;

test("an old photo read again: the second person is added once, on the same day and in the same chat", async () => {
  const { rereadPassport, saveOtherPassports, updateCustomerDocument, readBookings, booking, stored } = await setup();
  const id = await booking("buyer-1");
  await db.query("INSERT INTO travel_customer_documents (id, sender_id, stored_url, mime_type, category, status, extracted_json, received_at) VALUES (50, 'buyer-1', 'https://store.test/0', 'image/jpeg', 'passport', 'needs_review', $1::jsonb, '2098-12-14T04:00:00Z')", [JSON.stringify({ passport: ONE, visible_text: "E0000001; E0000002" })]);
  const load = async () => (await db.query("SELECT * FROM travel_customer_documents WHERE id = 50")).rows[0] as never;
  let strong = 0;
  const deps = { load, claim: async () => "claimed" as const, readImage: async () => ({ buffer: await photo(), mimeType: "image/jpeg" }), readFast: async () => ({ passport: ONE }), readFields: async () => { strong += 1; return both(); }, save: (doc: number, extractedJson: Record<string, unknown>) => updateCustomerDocument({ id: doc, extractedJson }), saveOthers: saveOtherPassports };
  const result = await rereadPassport(50, deps);
  assert.deepEqual([result.outcome, "added" in result && result.added, strong], ["updated", 1, 1], "the first words named two numbers, so the cheap reader's one is not enough");
  assert.equal(await saveOtherPassports({ id: 50 }, await photo(), [{ passport: TWO, cut: null }]), 0, "nobody twice");
  assert.ok((await middle(stored[0])).blue);
  const [second, first] = await docs(); // the added one has the first number of this new table
  assert.ok(Array.isArray(first.j.photo_cut) && String(second.j.split_from) === "50" && second.sender_id === "buyer-1");
  const people = (await readBookings(false)).find((one) => one.id === id)!.people;
  assert.deepEqual(people.map((person) => [person.givenName, person.status, person.photoUrl !== ""]).sort(), [["MIREL", "going", true], ["ORVEN", "going", true]]);
});

test("a photo from Viber: on the booking at once, both people of it, and nothing is paid for the same photo again", async () => {
  const { uploadPassport, setArrivalUploadDepsForTests, readBookings, readPassportDocs, chatOfBooking, booking } = await setup();
  let calls = 0; setArrivalUploadDepsForTests({ read: async () => { calls += 1; return both(); } });
  const id = await booking(null), picture = await photo();
  assert.equal(await uploadPassport(id, picture, "staff@test"), 2);
  assert.equal(await uploadPassport(id, picture, "staff@test"), 2);
  assert.equal(calls, 1);
  const saved = (await readBookings(false)).find((one) => one.id === id)!, all = await readPassportDocs();
  assert.deepEqual(saved.people.map((person) => [person.givenName, person.status]).sort(), [["MIREL", "going"], ["ORVEN", "going"]]);
  assert.equal(chatOfBooking(saved, new Map(all.map((doc) => [doc.id, doc.senderId]))), null, "a photo from staff is no chat to write to");
  await assert.rejects(uploadPassport(id, Buffer.from("not a photo"), ""), /Зураг буруу/);
  await assert.rejects(uploadPassport(crypto.randomUUID(), picture, ""), /алга/);
  setArrivalUploadDepsForTests({ read: async () => ({ category: "other", passport: {} }) });
  await assert.rejects(uploadPassport(id, await sharp(picture).negate().jpeg().toBuffer(), ""), /паспорт уншигдсангүй/);
  setArrivalUploadDepsForTests({ read: async () => { throw new Error("no credit"); } });
  assert.equal(await uploadPassport(id, await sharp(picture).flip().jpeg().toBuffer(), ""), 1, "the photo is kept also when the model does not answer");
});

test("a traveller of another company: read for the card, two of one photo, and nothing kept", async () => {
  const { lookAtPassport, setArrivalUploadDepsForTests, DAILY_LOOKS, LOOK_TRIES } = await setup(), before = (await docs()).length, picture = await photo();
  setArrivalUploadDepsForTests({ read: async () => both() });
  const people = await lookAtPassport(picture, "staff@test");
  assert.deepEqual(people.map((one) => [one.name, Array.isArray(one.cut)]), [["ZENORA ORVEN", true], ["KASTIA MIREL", true]]);
  assert.equal((await docs()).length, before);
  assert.ok(!JSON.stringify((await db.query("SELECT * FROM travel_arrival_looks")).rows).includes("ZENORA"));
  for (let i = 1; i < LOOK_TRIES; i += 1) await lookAtPassport(picture, "");
  await assert.rejects(lookAtPassport(picture, ""), /хэд хэдэн удаа/);
  await db.query("INSERT INTO travel_arrival_looks (image_sha256, tries) VALUES ('many', $1)", [DAILY_LOOKS]);
  await assert.rejects(lookAtPassport(await sharp(picture).negate().jpeg().toBuffer(), ""), /Маргааш/);
});

test("a passport saved from the browser is called by its owner", async () => {
  const { serveAdminFile } = await import("../src/lib/adminFileProxy"), headers: Record<string, string> = {};
  const { Writable } = await import("node:stream");
  const res = Object.assign(new Writable({ write(_chunk, _encoding, done) { done(); } }), { setHeader(key: string, value: string) { headers[key] = value; } });
  await serveAdminFile(res as never, { url: "https://x.blob.vercel-storage.com/a", mimeType: "image/jpeg", name: 'ZENORA "ORVEN"\r\n' }, async () => ({ statusCode: 200, stream: new Blob(["x"]).stream(), blob: { contentType: "image/jpeg" } }) as never);
  assert.equal(headers["Content-Disposition"], "inline; filename*=UTF-8''ZENORA%20ORVEN.jpg");
});

test("the strong model is asked only when the check digits do not prove the cheap one", async () => {
  const { readCheapFirst } = await setup(), asked: string[] = [];
  const mrz = "PEMNGZENORA<<ORVEN<<<<<<<<<<<<<<<<<<<<<<<<<<\nE<00000017MNG6001015M3301017AA<<60010112<<00";
  const run = async (cheap: () => Promise<Record<string, unknown> | null>) => { asked.length = 0; const read = await readCheapFirst(async () => { asked.push("cheap"); return cheap(); }, async () => { asked.push("strong"); return { passport: ONE }; }); return { read, asked: asked.join() }; };
  assert.equal((await run(async () => ({ passport: { ...ONE, mrz } }))).asked, "cheap,strong", "wrong check digits");
  assert.equal((await run(async () => null)).asked, "cheap,strong");
  assert.equal((await run(async () => { throw new Error("busy"); })).asked, "cheap,strong");
});

test("for the card the number, the birthday and the names are enough, and only with their check digits", async () => {
  const { cardReadingProven } = await import("../src/lib/passportFields");
  const digit = (value: string) => [...value].reduce((sum, char, i) => sum + (char === "<" ? 0 : /\d/.test(char) ? Number(char) : char.charCodeAt(0) - 55) * [7, 3, 1][i % 3], 0) % 10;
  const read = (place: (number: string) => string, more = {}) => { const number = "PE0000012", birth = "600101"; return { surname: "ZENORA", given_name: "ORVEN", passport_number: number, date_of_birth: "1960-01-01", sex: "M", mrz: `PEMNGZENORA<<ORVEN<<<<<<\n${place(number)}MNG${birth}${digit(birth)}M3301017<<<<`, ...more }; };
  const right = (number: string) => `${number}${digit(number)}`;
  assert.equal(cardReadingProven(read(right)), true);
  assert.equal(cardReadingProven(read((number) => `${number}<${digit(number)}`)), true, "a filler that does not belong there");
  assert.equal(cardReadingProven(read((number) => `${number}${(digit(number) + 1) % 10}`)), false);
  for (const more of [{ given_name: "ORVIN" }, { date_of_birth: "1960-01-02" }, { passport_number: "PE0000013" }, { mrz: "" }]) assert.equal(cardReadingProven(read(right, more)), false, JSON.stringify(more));
});

test("what is settled: one word for a booking and its day; signing never takes back what a person said", async () => {
  const { setArrivalMark, arrivalMarks } = await setup(), id = crypto.randomUUID(), day = "2099-01-05";
  const now = async () => (await arrivalMarks([id])).get(`${id} ${day}`);
  await setArrivalMark(id, day, "filed", ""); assert.equal(await now(), "filed");
  await setArrivalMark(id, day, "own", "a"); await setArrivalMark(id, day, "filed", ""); assert.equal(await now(), "own");
  assert.equal((await arrivalMarks([id])).get(`${id} 2099-01-06`), undefined, "a moved trip is asked about again");
  await setArrivalMark(id, day, null, "a"); assert.equal(await now(), undefined);
});

test("a contract without a payment is not yet somebody who travels", async () => {
  const { arrivalCards } = await import("../src/lib/register/arrivalPack");
  const entry = (amount: number) => ({ id: "e", bookingId: "b", kind: "payment", amount, day: null, name: "", documentId: null, createdBy: "" });
  const booking = (more: object) => ({ id: "b", facts: { customer: "Орвен", phone: "", trip: "Зенора", startDate: "2099-01-05", adults: 1, children: 0, infants: 0, fares: [], adjustments: [], total: 100000 }, dateDoubt: false, cancelled: false, contractDeleted: false, returnDate: null, returnFor: null, createdOn: "2098-12-01", dueDate: null, confirmed: null, land: null, entries: [], people: [], ...more }) as unknown as Booking;
  const confirmed = (more: object) => arrivalCards([booking(more)], [], "2099-01-01").families[0].confirmed;
  assert.deepEqual([confirmed({}), confirmed({ entries: [entry(50000)] }), confirmed({ confirmed: true }), confirmed({ entries: [entry(50000)], confirmed: false })], [false, true, true, false]);
});
