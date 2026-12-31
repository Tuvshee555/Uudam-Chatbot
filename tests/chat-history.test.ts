/** «Чатын түүх» (src/lib/chatList.ts, /api/admin/chats): a real database, invented people. */
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { NextApiRequest, NextApiResponse } from "next";
import { Pool } from "pg";
import { adminBearerHeaders } from "./helpers/adminAuth";
import { applyTestEnv } from "./helpers/env";

applyTestEnv({ NEON_DATABASE_URL: "postgres://nobody:none@127.0.0.1:1/none", ADMIN_AUTH_RATE_LIMIT: "1000" });
const db = new PGlite();
const run = async (sql: string, params: unknown[] = []) => {
  if (!params.length) { const all = await db.exec(sql); const last = all.at(-1); return { rows: last?.rows ?? [], rowCount: last?.affectedRows || last?.rows.length || 0 }; }
  const result = await db.query(sql, params);
  return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
};
Pool.prototype.query = ((sql: string, params?: unknown[]) => run(sql, params)) as never;
Pool.prototype.connect = (async () => ({ query: run, release: () => {} })) as never;

type Line = [role: "user" | "assistant" | "staff", text: string, minutesAgo: number, file?: "image" | "file"];
async function person(id: string, name: string, lines: Line[], more: { brand?: string; platform?: string; paused?: string; until?: string } = {}) {
  await db.query(
    `INSERT INTO travel_senders (sender_id, platform, display_name, brand, paused, pause_reason, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, more.platform ?? "facebook", name, more.brand ?? "", Boolean(more.paused), more.paused ?? "", more.until ?? null]);
  for (const [role, text, ago, file] of lines) await db.query(
    `INSERT INTO travel_conversations (sender_id, role, text, attachments, created_at) VALUES ($1, $2, $3, $4, NOW() - $5 * INTERVAL '1 minute')`,
    [id, role, text, JSON.stringify(file ? [{ type: file, url: "https://example.test/a" }] : []), ago]);
}
const DAY = 1440;
const list = async (input: { q?: string; view?: "all" | "waiting" | "paused"; offset?: number; limit?: number } = {}) => (await import("../src/lib/chatList")).listChats(input);
const names = (page: { chats: Array<{ name: string }> }) => page.chats.map((chat) => chat.name);

test.before(async () => {
  assert.equal(await (await import("../src/lib/travelSchema")).ensureTravelSchema(), true);
  await person("p-asks", "Зенора", [["assistant", "Сайн байна уу", 9], ["user", "Нарлаг арал\nхэдэн төгрөг вэ?", 5]]);
  await person("p-answered", "Орвил", [["user", "Утас 8811 2233, ланжгар аялал", 40], ["assistant", "100% бэлэн", 39]]);
  await person("p-thanks", "Тэмүр", [["assistant", "Мэдээлэл", 60], ["user", "Баярлалаа", 59]]);
  await person("p-sticker", "Сувдмаа", [["user", "[Хэрэглэгч стикер илгээсэн]", 70, "image"]]);
  await person("p-photo", "", [["user", "[Хэрэглэгч зураг илгээсэн]", 80, "image"]], { platform: "instagram" });
  await person("p-staff", "Жавзан", [["user", "Суудал бий юу", 100], ["staff", "Бий", 90]], { paused: "operator_reply", until: "9999-01-01" });
  await person("p-handoff", "Лувсаа", [["user", "Хүнтэй ярья", 120], ["assistant", "Зөвлөх холбогдоно", 119]], { paused: "handoff", until: "2999-01-01" });
  await person("p-timed", "Мөнхөө", [["user", "Маргааш ярья", 9 * DAY]], { paused: "manual", until: "2001-01-01" });
  await person("p-gone", "Хуучин", [["user", "Ланжгар аялал", 95 * DAY]]);
  await person("p-other", "Нөгөө брэнд", [["user", "Ланжгар аялал", 3]], { brand: "magnai" });
  await person("demo:1", "Туршилт", [["user", "Ланжгар аялал", 2]]);
});

test("everybody with a stored chat, newest first, with the last message on one line", async () => {
  const page = await list();
  assert.deepEqual(page.chats.map((chat) => chat.senderId), ["p-asks", "p-answered", "p-thanks", "p-sticker", "p-photo", "p-staff", "p-handoff", "p-timed"],
    "no test chat, no other brand, nothing older than 90 days");
  const [asks] = page.chats;
  assert.equal(asks.lastText, "Нарлаг арал хэдэн төгрөг вэ?");
  assert.equal(asks.lastRole, "user");
  const photo = page.chats.find((chat) => chat.senderId === "p-photo")!;
  assert.deepEqual([photo.lastText, photo.lastFile, photo.instagram], ["Зураг илгээсэн", "image", true]);
});

test("an Instagram customer's public profile comes with the chat, a Messenger one has none", async () => {
  await db.query("UPDATE travel_senders SET profile = $1 WHERE sender_id = 'p-photo'", [JSON.stringify({ name: "Зохиомол", username: "zohiomol.hun", followers: 1234, followsUs: true })]);
  const { chats } = await list();
  assert.deepEqual(chats.find((chat) => chat.senderId === "p-photo")!.profile, { username: "zohiomol.hun", followers: 1234, followsUs: true });
  assert.equal(chats.find((chat) => chat.senderId === "p-asks")!.profile, null);
  await db.query("UPDATE travel_senders SET profile = NULL WHERE sender_id = 'p-photo'");
});

test("waiting = a question nobody answered; thanks, a sticker, an answered or an old chat is not", async () => {
  const page = await list({ view: "waiting" });
  assert.deepEqual(page.chats.map((chat) => chat.senderId), ["p-asks", "p-photo", "p-handoff"]);
  assert.equal(page.waiting, 3);
  assert.equal((await list()).waiting, 3, "the count is there on the first page of every view");
  assert.equal((await list({ offset: 2 })).waiting, null);
});

test("a pause that has ended is not shown as one", async () => {
  assert.deepEqual(names(await list({ view: "paused" })), ["Жавзан", "Лувсаа"]);
  const staff = (await list({ view: "paused" })).chats[0];
  assert.equal(staff.paused?.reason, "operator_reply");
});

test("the search finds a name, a word in any message and a phone number however it is spaced", async () => {
  assert.deepEqual(names(await list({ q: "зенор" })), ["Зенора"]);
  const word = await list({ q: "ЛАНЖГАР" });
  assert.deepEqual(names(word), ["Орвил"], "an older message of a chat whose last one is different");
  assert.equal(word.chats[0].found?.role, "user");
  assert.match(word.chats[0].found!.text, /ланжгар/);
  assert.ok(word.chats[0].found!.id > 0);
  for (const q of ["88112233", "8811 2233", "8811-2233"]) assert.deepEqual(names(await list({ q })), ["Орвил"], q);
  assert.deepEqual(names(await list({ q: "100%" })), ["Орвил"], "% is a letter here, not a wildcard");
  assert.deepEqual(names(await list({ q: "0%_" })), []);
  assert.deepEqual(names(await list({ q: "арал", view: "waiting" })), ["Зенора"]);
  assert.deepEqual(names(await list({ q: "аялал", view: "waiting" })), []);
});

test("a number on the customer's request finds the chat too", async () => {
  await db.query("INSERT INTO travel_leads (kind, platform, sender_id, contact_phone, customer_message) VALUES ('handoff', 'facebook', 'p-thanks', '9900-1122', 'үг')");
  assert.deepEqual(names(await list({ q: "99001122" })), ["Тэмүр"]);
});

test("a name is found by its sound, in either alphabet and any order, and by the contract or passport", async () => {
  const { nameSoundsLike } = await import("../src/lib/chatList");
  for (const [name, typed] of [["Zenora Orkhon", "Зенора"], ["Zenora Orkhon", "орхон зен"], ["Munkhuu", "Мөнхөө"], ["Мөнхөө", "monhoo"], ["Dawaa", "Даваа"], ["Tsetsgee", "Цэцгээ"], ["Khuslen", "Хүслэн"], ["Huslen", "Хүслэн"], ["Xuslen", "Хүслэн"], ["Yelnara", "Елнара"], ["Эмүлэн", "emulen"]])
    assert.ok(nameSoundsLike(name, typed), `${typed} → ${name}`);
  for (const [name, typed] of [["Zenora", "Орвил"], ["Zenora", "нора"], ["Zenora", "Зенора Бат"], ["Zenora", "?"], ["", "Зенора"]]) assert.equal(nameSoundsLike(name, typed), false, `${typed} ≠ ${name}`);

  assert.deepEqual(names(await list({ q: "Zenora" })), ["Зенора"], "and before there is a contract table at all");
  await db.exec("CREATE TABLE IF NOT EXISTS travel_contracts (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), title TEXT, tourist_name TEXT, sender_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), deleted_at TIMESTAMPTZ)");
  await db.exec("INSERT INTO travel_contracts (title, tourist_name, sender_id) VALUES ('Г', 'Хосбаяр Ундрал', 'p-staff')");
  await db.query("INSERT INTO travel_customer_documents (platform, sender_id, stored_url, image_sha256, category, extracted_json) VALUES ('facebook', 'p-photo', 'https://example.test/p', 'sha-p', 'passport', $1)", [JSON.stringify({ passport: { full_name: "SOLONGO NARLAG" } })]);
  const byContract = await list({ q: "undral" });
  assert.deepEqual(byContract.chats.map((chat) => [chat.senderId, chat.foundBy]), [["p-staff", "Гэрээ: Хосбаяр Ундрал"]]);
  const byPassport = await list({ q: "солонго" });
  assert.deepEqual(byPassport.chats.map((chat) => [chat.senderId, chat.foundBy]), [["p-photo", "Паспорт: SOLONGO NARLAG"]]);
});

test("pages follow one another with nobody twice", async () => {
  const seen: string[] = [];
  for (let offset = 0; ; offset += 3) {
    const page = await list({ offset, limit: 3 });
    seen.push(...page.chats.map((chat) => chat.senderId));
    if (!page.hasMore) break;
  }
  assert.equal(seen.length, 8);
  assert.equal(new Set(seen).size, 8);
});

test("a long message is cut around the searched words", async () => {
  const { snippetAround } = await import("../src/lib/chatList");
  const text = snippetAround(`${"урт үг ".repeat(60)}ЗОРИЛГО энд ${"дараа нь ".repeat(60)}`, "зорилго");
  assert.match(text, /^….*ЗОРИЛГО энд/);
  assert.ok(text.length <= 161);
});

test("the route needs a sign-in and hands over one page", async () => {
  const { default: handler } = await import("../src/pages/api/admin/chats");
  const call = async (query: Record<string, string>, headers: Record<string, string>) => {
    const out = { status: 0, body: null as unknown as { chats: unknown[]; hasMore: boolean } };
    const res = { statusCode: 200, setHeader() {}, getHeader() {}, status(code: number) { out.status = code; return res; }, json(body: never) { out.body = body; return res; }, end() { return res; } };
    await handler({ method: "GET", query, headers, socket: { remoteAddress: "127.0.0.1" } } as unknown as NextApiRequest, res as unknown as NextApiResponse);
    return out;
  };
  assert.equal((await call({}, {})).status, 401);
  const page = await call({ limit: "2", view: "nonsense" }, await adminBearerHeaders() as Record<string, string>);
  assert.equal(page.status, 200);
  assert.equal(page.body.chats.length, 2);
  assert.equal(page.body.hasMore, true);
});

test("one person's line for a chat opened from another tab", async () => {
  const { chatOf } = await import("../src/lib/chatList");
  assert.equal((await chatOf("p-staff"))?.name, "Жавзан");
  assert.equal(await chatOf("p-other"), null);
  assert.equal(await chatOf("nobody"), null);
});

test("a greeting with nothing after it is not a question; under a consultant's hand it still waits", async () => {
  await person("p-hi", "Мэндэе", [["user", "sn bnu", 4]]);
  await person("p-hi-asks", "Асуухан", [["user", "sn bnu une hed ve", 4]]);
  await person("p-hi-held", "Хүлээгч", [["staff", "Бий", 30], ["user", "Сайн байна уу", 4]], { paused: "operator_reply", until: "9999-01-01" });
  try {
    const waiting = names(await list({ view: "waiting" }));
    assert.ok(waiting.includes("Асуухан") && waiting.includes("Хүлээгч"), waiting.join());
    assert.ok(!waiting.includes("Мэндэе"), waiting.join());
  } finally {
    for (const table of ["travel_conversations", "travel_senders"]) await db.query(`DELETE FROM ${table} WHERE sender_id LIKE 'p-hi%'`);
  }
});
