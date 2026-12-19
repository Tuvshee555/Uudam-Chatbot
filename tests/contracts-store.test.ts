/** Saving contracts (src/lib/contracts/store.ts) against an in-memory Postgres: nothing here can reach a real database. */
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { applyTestEnv } from "./helpers/env";

applyTestEnv({ NEON_DATABASE_URL: "postgres://nobody:none@127.0.0.1:1/none" });

const db = new PGlite();
const run = async (sql: string, params: unknown[] = []) => {
  const result = await db.query(sql, params);
  return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
};
Pool.prototype.query = ((sql: string, params?: unknown[]) => run(sql, params)) as never;
Pool.prototype.connect = (async () => ({ query: run, release() {} })) as never;

const PREFIX = "Т-98-1-";
async function lib() {
  const [store, types, form] = await Promise.all([import("../src/lib/contracts/store"), import("../src/lib/contracts/types"), import("../src/lib/contracts/form")]);
  const contract = (suffix: string, patch = {}) => types.contractDataFrom({ contractNumberPrefix: PREFIX, contractNumberSuffix: suffix, touristName: "Туршилт Болд", ...patch });
  return { ...store, ...types, ...form, contract };
}

test("save, find, change, hide and bring back", async () => {
  const { saveContract, listContracts, setContractDeleted, contract } = await lib();
  const first = await saveContract({ title: "Нэгдүгээр", data: contract("10", { travelerPhone: "99001122" }), senderId: "sender-1" });
  assert.ok(first.outcome === "saved");
  assert.equal(first.contract.contractNumber, "Т-98-1-10");
  assert.equal((await listContracts("99001122"))[0].title, "Нэгдүгээр");
  assert.deepEqual(await listContracts("100%"), [], "a percent sign is a percent sign");

  const { id } = first.contract;
  const changed = await saveContract({ id, title: "Шинэ нэр", data: contract("10") });
  assert.ok(changed.outcome === "saved" && changed.contract.senderId === "sender-1", "the customer it came from stays");
  assert.equal((await listContracts()).length, 1);

  assert.equal(await setContractDeleted(id, true), true);
  assert.equal(await setContractDeleted(id, true), false);
  assert.deepEqual(await listContracts(), []);
  assert.deepEqual(await saveContract({ id, title: "x", data: contract("10") }), { outcome: "not_found" });
  assert.equal(await setContractDeleted(id, false), true);
  assert.equal((await listContracts())[0].title, "Шинэ нэр");
});

test("the list shows every contract, not the first page of them", async () => {
  const { saveContract, listContracts, setContractDeleted, contract } = await lib();
  const ids: string[] = [];
  for (let n = 1; n <= 95; n += 1) {
    const saved = await saveContract({ title: `Олон ${n}`, data: contract(`9${n}`) });
    assert.ok(saved.outcome === "saved");
    ids.push(saved.contract.id);
  }
  assert.equal((await listContracts()).length, 96);
  for (const id of ids) await setContractDeleted(id, true);
});

test("a number in use is refused with the next free one, unless staff keep it", async () => {
  const { saveContract, nextContractNumber, contract } = await lib();
  assert.deepEqual(await nextContractNumber(PREFIX), { prefix: PREFIX, suffix: "11" });
  const clash = await saveContract({ title: "Хоёрдугаар", data: contract("10") });
  assert.deepEqual(clash, { outcome: "number_taken", number: "Т-98-1-10", takenBy: "Шинэ нэр", next: "11" });
  const kept = await saveContract({ title: "Хоёрдугаар", data: contract("10"), keepNumber: true });
  assert.ok(kept.outcome === "saved");
  const again = await saveContract({ id: kept.contract.id, title: "Хоёрдугаар", data: contract("10", { adultCount: "2" }) });
  assert.equal(again.outcome, "saved", "saving it again does not ask again");
  assert.equal((await nextContractNumber("Т-99-1-")).suffix, "1", "a new year's prefix starts over");
});

test("settings keep known text and real pictures only", async () => {
  const { saveContractSettings, getContractSettings, contractSettingsFrom, getNumberPrefix } = await lib();
  assert.equal(await getNumberPrefix(), "");
  const picture = "data:image/png;base64,iVBORw0KGgo=";
  await saveContractSettings(contractSettingsFrom({ organizer: { companyName: "  Туршилт   ХХК ", numberPrefix: PREFIX, other: "x" }, signatureImage: picture, stampImage: "javascript:alert(1)" }));
  const saved = await getContractSettings();
  assert.deepEqual([saved.organizer.companyName, saved.signatureImage, saved.stampImage, "other" in saved.organizer], ["Туршилт ХХК", picture, "", false]);
  assert.equal(await getNumberPrefix(), PREFIX);
});

test("the day's AI allowance is counted in the database and stops at the limit", async () => {
  const { claimFillCall, FILL_CALLS_PER_DAY } = await lib();
  let allowed = 0;
  for (let call = 0; call < FILL_CALLS_PER_DAY + 5; call += 1) if (await claimFillCall()) allowed += 1;
  assert.equal(allowed, FILL_CALLS_PER_DAY);
});

test("customers: passports first, found by name or phone, test sessions left out", async () => {
  const { listContractCustomers } = await lib();
  await db.exec(`
    CREATE TABLE travel_senders (sender_id TEXT PRIMARY KEY, display_name TEXT, last_seen TIMESTAMPTZ);
    CREATE TABLE travel_customer_documents (sender_id TEXT, category TEXT, received_at TIMESTAMPTZ, created_at TIMESTAMPTZ, retention_hidden_at TIMESTAMPTZ);
    CREATE TABLE travel_conversations (sender_id TEXT, role TEXT, text TEXT);
    CREATE TABLE travel_leads (sender_id TEXT, contact_phone TEXT);
    INSERT INTO travel_senders VALUES ('a', 'Bold Test', '2098-11-01'), ('b', 'Saraa Test', '2098-11-19'), ('c', 'Nomi Test', '2098-11-10'), ('demo:x', 'Bold Demo', '2098-11-19');
    INSERT INTO travel_customer_documents VALUES ('a', 'passport', '2098-11-01', '2098-11-01', NULL), ('b', 'passport', '2098-11-19', '2098-11-19', '2098-11-19');
    INSERT INTO travel_conversations VALUES ('c', 'user', 'утас 9900-1122'), ('b', 'assistant', '99001122');
    INSERT INTO travel_leads VALUES ('b', '88001122');`);
  const ids = async (search?: string) => (await listContractCustomers(search)).map((customer) => customer.senderId);
  assert.deepEqual(await ids(), ["a", "b", "c"]);
  assert.deepEqual(await ids("bold"), ["a"]);
  assert.deepEqual(await ids("9900 1122"), ["c"]);
  assert.deepEqual(await ids("88001122"), ["b"]);
  assert.equal((await listContractCustomers("bold"))[0].passports, 1);
});
