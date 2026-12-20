/** «Чатаар илгээх» (src/lib/contracts/send.ts): an in-memory database and a pretend Facebook. Nothing here can reach a real person. */
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PDFDocument } from "pdf-lib";
import { Pool } from "pg";
import { applyTestEnv } from "./helpers/env";

applyTestEnv({ NEON_DATABASE_URL: "postgres://nobody:none@127.0.0.1:1/none" });

const db = new PGlite();
const run = async (sql: string, params: unknown[] = []) => {
  if (!params.length) { const all = await db.exec(sql); const last = all.at(-1); return { rows: last?.rows ?? [], rowCount: last?.affectedRows || last?.rows.length || 0 }; }
  const result = await db.query(sql, params);
  return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
};
Pool.prototype.query = ((sql: string, params?: unknown[]) => run(sql, params)) as never;
Pool.prototype.connect = (async () => ({ query: run, release() {} })) as never;

type Sent = { edge: string; body: string; file?: string };
let sent: Sent[] = [];
/** What Facebook answers to the n-th call; {} is success. */
let answers: Array<{ status?: number; code?: number; subcode?: number; hang?: boolean }> = [];
let mids = 0;
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = new URL(String(input));
  assert.equal(url.hostname, "graph.facebook.com", `only Facebook is called: ${url.hostname}`);
  const form = init?.body instanceof FormData ? init.body : null;
  sent.push({ edge: url.pathname.split("/").pop()!, body: form ? String(form.get("message")) : String(init?.body), ...(form && { file: (form.get("filedata") as File).name }) });
  const answer = answers.shift() ?? {};
  if (answer.hang) throw new TypeError("fetch failed");
  if (answer.code) return new Response(JSON.stringify({ error: { message: "refused", code: answer.code, error_subcode: answer.subcode } }), { status: answer.status ?? 400 });
  return Response.json(form ? { attachment_id: "att-1" } : { message_id: `m_${(mids += 1)}`, recipient_id: "buyer-1" });
}) as typeof fetch;

const SETTINGS = { companyName: "Туршилт ХХК", signerName: "Туршилт Бат", bankAccount: "Туршилт банк 000" };
const NOTE = "Гүйлгээний утган дээр ФБ нэр утасны дугаараа бичээд хуулгаа явуулаарай. Гүйлгээ орсны дараа аяллын суудал баталгаажна. Баярлалаа";

async function setup() {
  const [store, send, types, form, schema] = await Promise.all([import("../src/lib/contracts/store"), import("../src/lib/contracts/send"), import("../src/lib/contracts/types"), import("../src/lib/contracts/form"), import("../src/lib/travelSchema")]);
  await schema.ensureTravelSchema();
  await store.ensureContractSchema();
  for (const table of ["travel_contract_sends", "travel_contracts", "travel_conversations", "travel_senders", "travel_outbound_messages"]) await db.query(`DELETE FROM ${table}`);
  await db.query("INSERT INTO travel_senders (sender_id, platform, display_name, paused, pause_reason) VALUES ('buyer-1','facebook','Туршилт Худалдан авагч', true, 'operator_reply'), ('demo:1','facebook','Туршилт', false, ''), ('insta','instagram','Туршилт', false, '')");
  await db.query("INSERT INTO travel_conversations (sender_id, role, text) VALUES ('buyer-1','user','за явъя')");
  await store.saveContractSettings(store.contractSettingsFrom({ organizer: SETTINGS }));
  const saved = await store.saveContract({ title: "Туршилт - Зенора", data: types.contractDataFrom({ contractNumberPrefix: "Х-98-1-", contractNumberSuffix: "7", touristName: "Туршилт Болд", adultCount: "2", adultPrice: "1,000,000", totalPrice: "2,000,000", socialConsent: "yes" }) });
  assert.ok(saved.outcome === "saved");
  sent = []; answers = [];
  let rendered = 0;
  send.setContractSendDepsForTests({ renderPdf: async () => { rendered += 1; return Buffer.from("%PDF-1.4 test"); } });
  const press = (more = {}) => send.sendContract({ contractId: saved.contract.id, senderId: "buyer-1", ...more });
  const rows = async () => (await db.query<{ status: string; reason: string }>("SELECT status, reason FROM travel_contract_sends ORDER BY created_at")).rows;
  return { ...store, ...send, ...types, ...form, id: saved.contract.id, press, rows, rendered: () => rendered };
}

test("the PDF goes first, then exactly the owner's message, also in a chat a consultant has taken over", async () => {
  const { press, rows, listContracts } = await setup();
  assert.deepEqual(await press(), { ok: true, status: "sent" });
  assert.deepEqual(sent.map((call) => call.edge), ["message_attachments", "messages", "messages"]);
  assert.equal(sent[0].file, "Turshilt - Zenora.pdf");
  const [file, note] = sent.slice(1).map((call) => JSON.parse(call.body));
  assert.deepEqual([file.recipient.id, file.message.attachment.payload.attachment_id], ["buyer-1", "att-1"]);
  assert.deepEqual([note.recipient.id, note.message.text], ["buyer-1", NOTE]);
  assert.deepEqual(await rows(), [{ status: "sent", reason: "" }]);
  const [contract] = await listContracts();
  assert.deepEqual([contract.sent?.status, contract.sent?.senderId, contract.senderId], ["sent", "buyer-1", "buyer-1"]);
  assert.ok(contract.updatedAt <= contract.sent!.at, "sending is not a change of the contract");
  const history = (await db.query<{ role: string; text: string }>("SELECT role, text FROM travel_conversations WHERE role <> 'user' ORDER BY created_at, id")).rows;
  assert.deepEqual(history, [{ role: "staff", text: "📄 Аяллын гэрээ илгээсэн: № Х-98-1-7" }, { role: "staff", text: NOTE }]);
  assert.equal((await db.query("SELECT 1 FROM travel_outbound_messages")).rows.length, 2, "known as ours, so the bot is not paused by them");
});

test("it is never sent twice by accident", async () => {
  const { press, rendered } = await setup();
  const both = await Promise.all([press(), press()]);
  assert.deepEqual(both.map((result) => result.ok).sort(), [false, true]);
  const again = await press();
  assert.ok(!again.ok && again.alreadySent);
  assert.equal(rendered(), 1);
  assert.deepEqual(await press({ again: true }), { ok: true, status: "sent" }, "staff may, when they say so");
  assert.equal(sent.length, 6);
});

test("every refusal says why, and nothing follows a contract that did not arrive", async () => {
  const cases: Array<[typeof answers, RegExp, string, number]> = [
    [[{}, { code: 10, subcode: 2018278 }], /24 цагт бичээгүй/, "failed", 2],
    [[{ code: 190, status: 401 }], /эрх хүчингүй/, "failed", 1],
    [[{ hang: true }], /хариу өгсөнгүй\. Дахин/, "failed", 1],
    [[{}, { hang: true }], /очсон эсэх тодорхойгүй/, "unknown", 2],
  ];
  for (const [given, why, status, calls] of cases) {
    const { press, rows } = await setup();
    answers = given;
    const result = await press();
    assert.ok(!result.ok);
    assert.match(result.error, why);
    assert.equal((await rows())[0].status, status);
    assert.equal(sent.length, calls, "the payment message is not sent alone");
  }
});

test("a lost payment message is sent by itself, without a second contract", async () => {
  const { press, listContracts } = await setup();
  answers = [{}, {}, { code: 4, status: 400 }];
  const first = await press();
  assert.ok(first.ok && first.status === "file_only" && first.warning);
  assert.equal((await listContracts())[0].sent?.status, "file_only");
  sent = [];
  assert.deepEqual(await press({ noteOnly: true }), { ok: true, status: "sent" });
  assert.deepEqual(sent.map((call) => JSON.parse(call.body).message.text), [NOTE]);
});

test("only to a Facebook customer of ours, and only a contract that exists with our side filled in", async () => {
  const { sendContract, id, saveContractSettings, contractSettingsFrom, setContractDeleted, press } = await setup();
  for (const senderId of ["nobody", "demo:1", "insta"]) assert.equal((await sendContract({ contractId: id, senderId })).ok, false, senderId);
  await saveContractSettings(contractSettingsFrom({}));
  assert.match(((await press()) as { error: string }).error, /Манай талын мэдээлэл/);
  await setContractDeleted(id, true);
  assert.equal(((await press()) as { code: number }).code, 404);
  assert.equal(sent.length, 0);
});

test("an interrupted send does not lock the contract for ever, and staff are warned before a second one", async () => {
  const { press, id, listContracts } = await setup();
  await db.query("INSERT INTO travel_contract_sends (id, contract_id, sender_id, created_at) VALUES ('00000000-0000-4000-8000-000000000001', $1, 'buyer-1', NOW())", [id]);
  assert.match(((await press()) as { error: string }).error, /яг одоо илгээж байна/);
  await db.query("UPDATE travel_contract_sends SET created_at = NOW() - INTERVAL '4 minutes'");
  assert.equal((await listContracts())[0].sent?.status, "unknown");
  const warned = await press();
  assert.ok(!warned.ok && warned.alreadySent);
  assert.ok((await press({ again: true })).ok);
});

test("the message can be changed or switched off in the settings", async () => {
  const { contractSettingsFrom, saveContractSettings, press } = await setup();
  assert.equal(contractSettingsFrom({}).sendNote, NOTE);
  await saveContractSettings(contractSettingsFrom({ organizer: SETTINGS, sendNote: " " }));
  assert.deepEqual(await press(), { ok: true, status: "sent" });
  assert.equal(sent.length, 2, "only the contract");
});

test("the automatic follow-up messages leave somebody who got a contract alone", async () => {
  const { planSeries } = await import("../src/lib/followUpSeriesRules");
  const now = Date.now();
  const thread = [{ at: now - 3 * 3600_000, from: "customer" as const, text: "Зенора хэдэн өдөр вэ" }, { at: now - 2.9 * 3600_000, from: "bot" as const, text: "7 өдөр 6 шөнө" }];
  const plan = (stored: typeof thread | Array<{ at: number; from: "staff"; text: string }>) => planSeries({ now, thread, stored, spellKey: 1, state: { spellKey: null, step: 0, lastAt: null }, armed: null, pause: null, leads: [], phones: "", isPasted: () => false, senderKey: "x" } as never);
  assert.notEqual(plan([]).action, "stop");
  const after = plan([{ at: now - 2 * 3600_000, from: "staff", text: "📄 Аяллын гэрээ илгээсэн: № Х-98-1-7" }]);
  assert.ok(after.action === "stop" && after.reason === "business_talk", JSON.stringify(after));
});

test("the server's PDF is three A4 sheets with every value, also with a long list of names", { timeout: 120_000 }, async (t) => {
  const { isRenderBrowserAvailable } = await import("../src/lib/catalogue/render/browser");
  if (!(await isRenderBrowserAvailable())) return t.skip("no Chrome here");
  const { renderContractPdf, contractHtml } = await import("../src/lib/contracts/pdf");
  const { contractDataFrom, contractSettingsFrom } = await setup();
  const settings = contractSettingsFrom({ organizer: SETTINGS });
  const people = (count: number) => Array.from({ length: count }, (_, at) => `Туршилтын Өлзийсайхан${at} Уб880101${10 + at}`).join(", ");
  const data = (count: number) => contractDataFrom({ touristName: people(count), adultCount: String(count), adultPrice: "1000000", discount: "50000", discountPer: "person", discountNote: "олуулаа", totalPrice: String(950_000 * count), socialConsent: "yes" });
  for (const count of [1, 18]) {
    const pages = (await PDFDocument.load(await renderContractPdf(data(count), settings))).getPages();
    assert.equal(pages.length, 3, `${count} people`);
    assert.deepEqual(pages.map((page) => [Math.round(page.getWidth()), Math.round(page.getHeight())]), Array(3).fill([595, 842]));
  }
  const html = await contractHtml(data(1), settings);
  for (const part of ["1,000,000", "50,000", "Туршилт ХХК", "Туршилт банк 000", "<svg"]) assert.ok(html.includes(part), part);
  assert.doesNotMatch(html.replace(/<style>[\s\S]*?<\/style>/, ""), /https?:\/\/(?!www\.w3\.org)|contenteditable/i, "nothing to load, nothing to type in");
});

test("the font of the PDF has every Mongolian letter", async () => {
  const { readFileSync } = await import("node:fs");
  for (const file of ["Tinos-Regular.ttf", "Tinos-Bold.ttf"]) {
    const b = readFileSync(`public/fonts/${file}`);
    const table = Array.from({ length: b.readUInt16BE(4) }, (_, i) => 12 + i * 16).find((o) => b.toString("ascii", o, o + 4) === "cmap")!;
    const cmap = b.readUInt32BE(table + 8);
    const covered = new Set<number>();
    for (let i = 0; i < b.readUInt16BE(cmap + 2); i += 1) {
      const sub = cmap + b.readUInt32BE(cmap + 8 + i * 8);
      if (b.readUInt16BE(sub) !== 4) continue;
      const count = b.readUInt16BE(sub + 6) / 2;
      for (let s = 0; s < count; s += 1) for (let code = b.readUInt16BE(sub + 16 + count * 2 + s * 2); code <= b.readUInt16BE(sub + 14 + s * 2) && code < 0xffff; code += 1) covered.add(code);
    }
    assert.deepEqual([..."АБВГДЕЁЖЗИЙКЛМНОӨПРСТУҮФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмноөпрстуүфхцчшщъыьэюя₮№“”×−"].filter((letter) => !covered.has(letter.codePointAt(0)!)), [], file);
  }
});
