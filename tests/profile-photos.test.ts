/** Profile pictures in «Чатын түүх» (src/lib/profilePhotos.ts) and the page that calls our numbers: a real database, invented people. */
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { adminCookieHeaders } from "./helpers/adminAuth";
import { applyTestEnv } from "./helpers/env";

applyTestEnv({ NEON_DATABASE_URL: "postgres://nobody:none@127.0.0.1:1/none", URSGAL_HUB_ROUTE_ID: "0123456789abcdef",
  URSGAL_HUB_SECRET: "test-route-secret-5d2c8e1a9f7b3d6c-0a4e8c2f6b1d9a3e", URSGAL_HUB_URL: "https://hub.example.test" });
const db = new PGlite();
const run = async (sql: string, params: unknown[] = []) => {
  if (!params.length) { const all = await db.exec(sql); const last = all.at(-1); return { rows: last?.rows ?? [], rowCount: last?.affectedRows || last?.rows.length || 0 }; }
  const result = await db.query(sql, params);
  return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
};
Pool.prototype.query = ((sql: string, params?: unknown[]) => run(sql, params)) as never;
Pool.prototype.connect = (async () => ({ query: run, release: () => {} })) as never;

const PICTURE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const asked: string[] = [];
let messengerAllowed = false;
let pictureStatus = 200;
test.before(async () => {
  assert.equal(await (await import("../src/lib/travelSchema")).ensureTravelSchema(), true);
  for (const [id, platform, name] of [["100001", "instagram", ""], ["100002", "instagram", "Захиалагч Нэг"], ["100003", "instagram", "@huuchin"], ["200001", "facebook", "Сараана"], ["200002", "facebook", ""], ["200003", "facebook", ""]]) {
    await db.query("INSERT INTO travel_senders (sender_id, platform, display_name, brand) VALUES ($1, $2, $3, '')", [id, platform, name]);
    await db.query("INSERT INTO travel_conversations (sender_id, role, text, created_at) VALUES ($1, 'user', 'Сайн уу', NOW())", [id]);
  }
  await db.query("INSERT INTO travel_senders (sender_id, platform, display_name, brand) VALUES ('900001', 'instagram', '', 'magnai')");
  globalThis.fetch = (async (input: unknown) => {
    const url = new URL(String(input));
    const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.pathname.endsWith("/page-token")) return json({ token: "lent-token", instagramId: "17840000000001234", appsecretProof: "a".repeat(64) });
    if (url.hostname === "scontent.cdninstagram.com") return new Response(new Uint8Array(PICTURE), { status: pictureStatus, headers: { "content-type": "image/png" } });
    const id = url.pathname.split("/").at(-1)!;
    asked.push(id);
    if (id === "100003") return json({ error: { code: 100, message: "no consent" } }, 400);
    if (id.startsWith("1")) return json({ name: "Нэг Хүн", username: `hun.${id}`, follower_count: 7, profile_pic: "https://scontent.cdninstagram.com/a.jpg" });
    return messengerAllowed ? json({ name: "Мессенжер Нэр", profile_pic: "https://scontent.cdninstagram.com/b.jpg" }) : json({ id });
  }) as never;
});
const senders = async () => Object.fromEntries((await db.query<{ sender_id: string; display_name: string; photo: boolean }>(
  "SELECT sender_id, display_name, profile->>'photo' LIKE 'data:image/webp;base64,%' AS photo FROM travel_senders")).rows.map((row) => [row.sender_id, row]));

test("people who wrote before get their picture; a name staff gave stays; Meta is asked once a week", async () => {
  const { fillProfiles } = await import("../src/lib/profilePhotos");
  assert.deepEqual((await fillProfiles(["100001", "100002", "100003", "900001"])).sort(), ["100001", "100002"], "never the other brand's people");
  const stored = await senders();
  assert.equal(stored["100001"].display_name, "Нэг Хүн (@hun.100001)");
  assert.equal(stored["100002"].display_name, "Захиалагч Нэг");
  assert.equal(stored["100002"].photo, true);
  asked.length = 0;
  await fillProfiles(["100001", "100002", "100003"]);
  assert.deepEqual(asked, []);
});

test("a renamed profile gives the new name; a renamed chat keeps the staff's", async () => {
  const { dbStoreSenderProfile } = await import("../src/lib/travelSessionDb");
  await dbStoreSenderProfile("100001", "instagram", "Шинэ Нэр (@hun.100001)", { name: "Шинэ Нэр", username: "hun.100001" });
  assert.equal((await senders())["100001"].display_name, "Шинэ Нэр (@hun.100001)");
  await db.query("UPDATE travel_senders SET display_name = 'Ажилтны нэр' WHERE sender_id = '100001'");
  await dbStoreSenderProfile("100001", "instagram", "Дахин (@hun.100001)", { name: "Дахин", username: "hun.100001", photo: "data:image/webp;base64,AAAA" });
  assert.equal((await senders())["100001"].display_name, "Ажилтны нэр");
});

test("a picture that does not arrive leaves the stored one and is tried again the next day; no answer too", async () => {
  const { fillProfiles, PROFILE_FRESH_MS } = await import("../src/lib/profilePhotos");
  const daysLeft = async (id: string) => {
    const { rows } = await db.query<{ at: string }>("SELECT profile->>'checkedAt' AS at FROM travel_senders WHERE sender_id = $1", [id]);
    return Math.round((Date.parse(rows[0].at) + PROFILE_FRESH_MS - Date.now()) / 86_400_000);
  };
  assert.equal(await daysLeft("100002"), 7);
  assert.equal(await daysLeft("100003"), 1, "Meta gave no answer");
  await db.query(`UPDATE travel_senders SET profile = profile || '{"checkedAt":"2020-01-01T00:00:00Z"}' WHERE sender_id = '100002'`);
  pictureStatus = 403;
  assert.deepEqual(await fillProfiles(["100002"]), []);
  pictureStatus = 200;
  assert.equal((await senders())["100002"].photo, true);
  assert.equal(await daysLeft("100002"), 1);
});

test("a person deleted while their profile is being read is not made again", async () => {
  const { dbStoreSenderProfile } = await import("../src/lib/travelSessionDb");
  await dbStoreSenderProfile("100777", "instagram", "Устгасан Хүн", { username: "gone" }, { onlyExisting: true });
  assert.equal((await senders())["100777"], undefined);
});

test("Messenger pictures come when Meta allows them", async () => {
  const { fillProfiles } = await import("../src/lib/profilePhotos");
  assert.deepEqual(await fillProfiles(["200001", "200002", "200003"]), []);
  messengerAllowed = true;
  assert.equal((await fillProfiles(["200001", "200002", "200003"])).length, 3, "a refusal by Meta marks nobody as read");
  const stored = await senders();
  assert.deepEqual([stored["200001"].display_name, stored["200002"].display_name], ["Сараана", "Мессенжер Нэр"]);
});

test("the list carries an address, not the picture; only the admin can open it", async () => {
  const { listChats } = await import("../src/lib/chatList");
  const { chats } = await listChats({});
  const person = chats.find((chat) => chat.senderId === "100002")!;
  assert.match(person.photo, /^\/api\/admin\/chat-photo\?sender_id=100002&v=/);
  assert.equal(JSON.stringify(chats).includes("base64"), false);
  assert.equal(person.profileDue, false);
  assert.equal((await listChats({ q: "hun.100002" })).chats.length, 1, "found by the Instagram username too");
  const handler = (await import("../src/pages/api/admin/chat-photo")).default;
  const get = async (headers: Record<string, string>) => {
    let status = 200; let sent: unknown = null; const set: Record<string, string> = {};
    const res = { status(code: number) { status = code; return res; }, json() { return res; }, end() { return res; }, send(value: unknown) { sent = value; return res; }, setHeader(name: string, value: string) { set[name] = value; } };
    await handler({ method: "GET", url: "/", headers, query: { sender_id: "100002" }, socket: {} } as never, res as never);
    return { status, sent, type: set["Content-Type"] };
  };
  const shown = await get(adminCookieHeaders());
  assert.deepEqual([shown.status, shown.type, Buffer.isBuffer(shown.sent)], [200, "image/webp", true]);
  assert.equal((await get({})).status, 401);
});

test("the call page opens only our own numbers", async () => {
  const { getServerSideProps } = await import("../src/pages/call/[[...phone]]");
  await db.query(`INSERT INTO travel_bot_settings (id, extra) VALUES (TRUE, $1) ON CONFLICT (id) DO UPDATE SET extra = EXCLUDED.extra`, [JSON.stringify({ contact_phones: "7700 1234 / 8800-5678" })]);
  const open = async (phone?: string) => await getServerSideProps({ params: phone ? { phone: [phone] } : {}, res: { setHeader() {} } } as never) as { props?: { phones: Array<{ digits: string }>; callNow: boolean } };
  const ours = await open("77001234");
  assert.deepEqual([ours.props?.phones.map((phone) => phone.digits), ours.props?.callNow], [["77001234"], true], "a number staff typed in the settings");
  const all = await open();
  assert.deepEqual([all.props?.phones.map((phone) => phone.digits), all.props?.callNow], [["77001234", "88005678"], false]);
  const stranger = await open("99990000");
  assert.equal(stranger.props?.callNow ?? false, false);
  assert.equal(JSON.stringify(stranger).includes("99990000"), false);
});
