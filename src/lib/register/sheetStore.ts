/**
 * Her Excel in Google Drive, brought into the register: from the file somebody chooses, or sent by a small script beside
 * the file each time it changes (`sheetLinkScript`). One direction only, nothing goes back to her file.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { customerImagePreviewUrl } from "../customerImageAccess";
import { queryNeon } from "../neonDb";
import { record, line, RegisterRefusal } from "./base";
import { readBlocks, type Block } from "./sheet";
import { gridOf } from "./sheetFile";
import { planSheet, SHEET_WRITER, type Doubt, type SheetBooking, type SheetPlan } from "./sheetPlan";
import { inTransaction, mergeBookings, readBookings, readShots } from "./store";

const uuid = (key: string) => { const hash = createHash("sha256").update(`uudam-register-sheet:${key}`).digest("hex"); return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`; };
export const newBookingId = (key: string) => uuid(`booking:${key}`);

export type SheetResult = { at: string; by: string; tab: string; blocks: number; created: number; payments: number; paid: number; other: number; doubts: Doubt[] };

/** Everything of one plan, or nothing. The ids follow from what is written, so the same file twice adds nothing. */
export async function applySheetPlan(client: PoolClient, plan: SheetPlan, bookings: SheetBooking[]): Promise<Pick<SheetResult, "created" | "payments" | "paid" | "other"> & { refused: Array<{ bookingId: string; amount: number }> }> {
  const out = { created: 0, payments: 0, paid: 0, other: 0, refused: [] as Array<{ bookingId: string; amount: number }> };
  const ids = plan.created.map((item) => newBookingId(item.key));
  const idOf = (id: string) => (id.startsWith("new:") ? ids[Number(id.slice(4))] : id);
  for (const [index, { facts }] of plan.created.entries()) {
    out.created += (await client.query("INSERT INTO travel_register (id, facts, created_by, updated_by) VALUES ($1, $2::jsonb, $3, $3) ON CONFLICT (id) DO NOTHING", [ids[index], JSON.stringify(facts), SHEET_WRITER])).rowCount ?? 0;
  }
  // Only while nobody has touched it since it was read.
  for (const { id, facts } of plan.facts) out.other += (await client.query("UPDATE travel_register SET facts = $2::jsonb, updated_by = $3, updated_at = NOW() WHERE id = $1 AND contract_id IS NULL AND merged_into IS NULL AND updated_by IN ('Excel', $3)", [id, JSON.stringify(facts), SHEET_WRITER])).rowCount ?? 0;
  const contracts = [...new Set([...plan.money.map((item) => item.bookingId), ...plan.land.map((item) => item.id)])].filter((id) => bookings.some((booking) => booking.id === id && booking.contractId));
  for (const id of contracts) await client.query("INSERT INTO travel_register (id, contract_id, created_by, updated_by) VALUES ($1, $1, $2, $2) ON CONFLICT (id) DO NOTHING", [id, SHEET_WRITER]);
  for (const { id } of plan.removed) out.other += (await client.query("UPDATE travel_register_entries SET removed_at = NOW(), removed_by = $2 WHERE id = $1 AND removed_at IS NULL AND created_by = $2", [id, SHEET_WRITER])).rowCount ?? 0;
  const seen = new Map<string, number>();
  for (const item of plan.money) {
    const id = idOf(item.bookingId);
    const key = `${id}:${item.kind}:${item.amount}:${item.documentId ?? item.name}`;
    // The second 2,000,000 of one customer is another payment.
    const nth = seen.get(key) ?? (bookings.find((booking) => booking.id === id)?.entries.filter((entry) => entry.kind === item.kind && entry.amount === item.amount && entry.documentId === null && entry.name === item.name).length ?? 0);
    seen.set(key, nth + 1);
    const done = await client.query(
      `INSERT INTO travel_register_entries (id, booking_id, kind, amount, day, name, document_id, created_by) VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET removed_at = NULL, removed_by = NULL WHERE travel_register_entries.removed_by = $8 RETURNING id`,
      [uuid(`${key}:${item.documentId ? 0 : nth}`), id, item.kind, item.amount, item.day, item.name, item.documentId, SHEET_WRITER]);
    if (!done.rows.length) { out.refused.push({ bookingId: item.bookingId, amount: item.amount }); continue; }
    if (item.kind === "payment") { out.payments += 1; out.paid += item.amount; } else out.other += 1;
    if (item.documentId !== null) await client.query("UPDATE travel_register SET sender_id = (SELECT sender_id FROM travel_customer_documents WHERE id = $2), details = details || jsonb_build_object('chatFrom', $2::bigint) WHERE id = $1 AND sender_id IS NULL AND NOT EXISTS (SELECT 1 FROM travel_contracts c WHERE c.id = $1 AND c.sender_id IS NOT NULL)", [id, item.documentId]);
  }
  for (const { id, land } of plan.land) out.other += (await client.query("UPDATE travel_register SET land = $2::jsonb, updated_by = CASE WHEN updated_by IN ('', 'Excel') THEN $3 ELSE updated_by END, updated_at = NOW() WHERE id = $1", [idOf(id), JSON.stringify(land), SHEET_WRITER])).rowCount ?? 0;
  return out;
}

async function bookingsNow(): Promise<SheetBooking[]> {
  const [bookings, rows] = await Promise.all([readBookings(true), queryNeon<{ id: string; updated_by: string }>("SELECT id, updated_by FROM travel_register")]);
  const writer = new Map(rows?.rows.map((row) => [row.id, row.updated_by]));
  return bookings.map((booking) => ({ ...booking, updatedBy: writer.get(booking.id) ?? "" }));
}

/** Reads the file and writes what is new in it. The answer says what was added and what a person must look at. */
export async function syncSheet(file: Buffer, by: string, today: string): Promise<SheetResult> {
  const { name, grid } = await gridOf(file, today);
  return syncBlocks(readBlocks(grid, today), name, by, today);
}

export async function syncBlocks(blocks: Block[], tab: string, by: string, today: string): Promise<SheetResult> {
  let bookings = await bookingsNow();
  const shots = await readShots(customerImagePreviewUrl);
  let plan = planSheet(blocks, bookings, shots, today);
  const failed: Doubt[] = [];
  if (plan.merge.length) {
    for (const { from, into, name } of plan.merge) {
      await mergeBookings(from, into, SHEET_WRITER).catch((error: unknown) => { if (!(error instanceof RegisterRefusal)) throw error; failed.push({ row: 0, name, text: `Гэрээтэй нь нэгтгэж чадсангүй. ${error.message}`, bookingId: into }); });
    }
    bookings = await bookingsNow();
    plan = planSheet(blocks, bookings, shots, today);
  }
  const { refused, ...done } = await inTransaction((client) => applySheetPlan(client, plan, bookings));
  const idOf = (id: string | null) => (id?.startsWith("new:") ? newBookingId(plan.created[Number(id.slice(4))].key) : id);
  const taken = refused.map(({ bookingId, amount }): Doubt => ({ row: 0, name: bookings.find((booking) => booking.id === bookingId)?.facts.customer ?? "", text: `${amount.toLocaleString("en-US")}₮-ийг бүртгэлээс хассан, Excel-д байсаар байна.`, bookingId: idOf(bookingId) }));
  const result: SheetResult = { at: new Date().toISOString(), by, tab, blocks: plan.blocks, ...done, doubts: [...plan.doubts.map((doubt) => ({ ...doubt, bookingId: idOf(doubt.bookingId) })), ...failed, ...taken].slice(0, 200) };
  await save("sheet_last", result, by);
  return result;
}

const save = (key: string, value: unknown, by: string) => queryNeon("INSERT INTO travel_register_settings (key, value, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()", [key, JSON.stringify(value), by]);
const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

/** How it went last time, and whether the file is linked. */
export async function readSheetStatus(): Promise<{ last: SheetResult | null; linked: boolean }> {
  const rows = (await queryNeon<{ key: string; value: unknown }>("SELECT key, value FROM travel_register_settings WHERE key IN ('sheet_last', 'sheet_link')"))?.rows ?? [];
  const last = rows.find((row) => row.key === "sheet_last")?.value;
  return { last: last ? (last as SheetResult) : null, linked: rows.some((row) => row.key === "sheet_link") };
}

/** The script for script.google.com, with a new key in it: an older script stops working. The key itself is not kept. */
export async function linkSheet(address: unknown, origin: string, by: string): Promise<string> {
  const fileId = line(address, 400).match(/[-\w]{25,}/)?.[0];
  if (!fileId) throw new RegisterRefusal("Drive файлын холбоосыг бүтнээр нь хуулж тавина уу.");
  const key = randomBytes(32).toString("base64url");
  await save("sheet_link", { hash: hashOf(key) }, by);
  return sheetLinkScript(fileId, `${origin}/api/admin/register-sheet`, key);
}

export async function isSheetKey(given: string): Promise<boolean> {
  if (!/^[\w-]{43}$/.test(given)) return false;
  const hash = record((await queryNeon<{ value: unknown }>("SELECT value FROM travel_register_settings WHERE key = 'sheet_link'"))?.rows[0]?.value).hash;
  return typeof hash === "string" && hash.length === 64 && timingSafeEqual(Buffer.from(hash), Buffer.from(hashOf(given)));
}

export const sheetLinkScript = (fileId: string, address: string, key: string): string => `// Бүртгэлийн Excel өөрчлөгдөхөд Uudam-ын «Бүртгэл» рүү илгээнэ. Файлыг өөрчлөхгүй.
// 1. Хадгална. 2. Дээрээс нь «start» сонгоод Run дарна. 3. Зөвшөөрнө. Дахин нээх шаардлагагүй.
const FILE = "${fileId}";
const TO = "${address}";
const KEY = "${key}";

function start() {
  ScriptApp.getProjectTriggers().forEach((trigger) => ScriptApp.deleteTrigger(trigger));
  PropertiesService.getScriptProperties().deleteProperty("sent");
  sync();
  ScriptApp.newTrigger("sync").timeBased().everyMinutes(15).create();
}

function sync() {
  const file = DriveApp.getFileById(FILE);
  const changed = String(file.getLastUpdated().getTime());
  const kept = PropertiesService.getScriptProperties();
  if (kept.getProperty("sent") === changed) return;
  const answer = UrlFetchApp.fetch(TO, { method: "post", contentType: "application/octet-stream", headers: { Authorization: "Bearer " + KEY }, payload: excelOf(file).getBytes(), muteHttpExceptions: true });
  if (answer.getResponseCode() !== 200) throw new Error(answer.getContentText());
  kept.setProperty("sent", changed);
  console.log(answer.getContentText());
}

function excelOf(file) {
  if (file.getMimeType() !== MimeType.GOOGLE_SHEETS) return file.getBlob();
  return UrlFetchApp.fetch("https://docs.google.com/spreadsheets/d/" + FILE + "/export?format=xlsx", { headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() } }).getBlob();
}
`;
