/**
 * The register in the shared database. Its own tables are created on first use: what staff add to a booking, its money,
 * one row per amount, what staff decided about its people (peopleStore.ts) and who was sent to the insurer (insuranceStore.ts). A contract is only read. Nothing here deletes a row: a removed amount keeps who
 * removed it and when, and can be brought back.
 *
 * What the land costs and what is earned leave this file only for an owner (`readRegister(owner)`), and only an owner
 * can write them. The list of owners is in the database; while it is empty nobody sees them.
 */
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { ensureContractSchema } from "../contracts/store";
import { toNumber } from "../contracts/form";
import { contractDataFrom } from "../contracts/types";
import { customerImagePreviewUrl } from "../customerImageAccess";
import { queryNeon, withNeonClient } from "../neonDb";
import { dayFrom, factsOfContract, faresTotal, isDateDoubtful, isRate, landGap, MAX_AMOUNT } from "./money";
import { line, record, RegisterRefusal, RegisterStoreError, UB_DAY } from "./base";
import { travellers, type ContractPeople } from "./people";
import { readMarks, readPassportDocs, readPersonRows } from "./peopleRead";
import { OWNER_KINDS, type Booking, type BookingFacts, type EntryKind, type Land, type LandLine, type RegisterEntry, type TransferShot } from "./types";

export const REGISTER_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS travel_register (
    id UUID PRIMARY KEY,
    contract_id UUID NULL,
    facts JSONB NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    land JSONB NULL,
    import_ref TEXT NULL,
    sender_id TEXT NULL,
    merged_into UUID NULL,
    merge_backup JSONB NULL,
    created_by TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_travel_register_import ON travel_register (import_ref) WHERE import_ref IS NOT NULL;
  CREATE TABLE IF NOT EXISTS travel_register_entries (
    id UUID PRIMARY KEY,
    booking_id UUID NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('payment', 'extra', 'land', 'cost')),
    amount BIGINT NOT NULL,
    day DATE NULL,
    name TEXT NOT NULL DEFAULT '',
    document_id BIGINT NULL,
    import_ref TEXT NULL,
    moved_from UUID NULL,
    created_by TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    removed_by TEXT NULL,
    removed_at TIMESTAMPTZ NULL
  );
  CREATE INDEX IF NOT EXISTS idx_travel_register_entries_booking ON travel_register_entries (booking_id);
  CREATE UNIQUE INDEX IF NOT EXISTS uq_travel_register_entries_document ON travel_register_entries (document_id) WHERE document_id IS NOT NULL AND removed_at IS NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS uq_travel_register_entries_import ON travel_register_entries (import_ref) WHERE import_ref IS NOT NULL;
  CREATE TABLE IF NOT EXISTS travel_register_people (
    id UUID PRIMARY KEY,
    booking_id UUID NOT NULL,
    document_id BIGINT NULL,
    away BOOLEAN NULL,
    person JSONB NULL,
    note TEXT NOT NULL DEFAULT '',
    import_ref TEXT NULL,
    moved_from UUID NULL,
    created_by TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    removed_by TEXT NULL,
    removed_at TIMESTAMPTZ NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_travel_register_people_document ON travel_register_people (booking_id, document_id) WHERE document_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS uq_travel_register_people_import ON travel_register_people (import_ref) WHERE import_ref IS NOT NULL;
  CREATE TABLE IF NOT EXISTS travel_register_insurance (
    id UUID PRIMARY KEY,
    booking_id UUID NOT NULL,
    person_key TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    passport TEXT NOT NULL DEFAULT '',
    birth_date TEXT NOT NULL DEFAULT '',
    start_day DATE NULL,
    back_day DATE NULL,
    moved_from UUID NULL,
    sent_by TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    done_by TEXT NULL,
    done_at TIMESTAMPTZ NULL,
    removed_by TEXT NULL,
    removed_at TIMESTAMPTZ NULL
  );
  CREATE INDEX IF NOT EXISTS idx_travel_register_insurance_booking ON travel_register_insurance (booking_id);
  CREATE TABLE IF NOT EXISTS travel_register_expenses (
    id UUID PRIMARY KEY,
    amount BIGINT NOT NULL,
    name TEXT NOT NULL,
    grp TEXT NOT NULL,
    day DATE NULL,
    month TEXT NULL,
    import_ref TEXT NULL,
    created_by TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    removed_by TEXT NULL,
    removed_at TIMESTAMPTZ NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_travel_register_expenses_import ON travel_register_expenses (import_ref) WHERE import_ref IS NOT NULL;
  CREATE TABLE IF NOT EXISTS travel_register_skipped (
    document_id BIGINT PRIMARY KEY,
    skipped_by TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS travel_register_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`;

export { RegisterRefusal, RegisterStoreError };

let schemaReady: Promise<void> | null = null;
export function ensureRegisterSchema(): Promise<void> {
  schemaReady ||= (async () => {
    await ensureContractSchema();
    for (const statement of REGISTER_SCHEMA_SQL.split(";").map((part) => part.trim()).filter(Boolean)) {
      if (!(await queryNeon(statement))) throw new RegisterStoreError("no_database");
    }
  })().catch((error) => { schemaReady = null; throw error; });
  return schemaReady;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const uuidFrom = (value: unknown): string | null => (typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null);
const whole = (value: unknown, max: number): number => {
  const number = Math.round(typeof value === "string" ? toNumber(value) : Number(value));
  return Number.isFinite(number) && number > 0 ? Math.min(number, max) : 0;
};

/** A booking typed by hand, from the browser or the database: known fields, sane numbers. */
export function factsFrom(value: unknown): BookingFacts {
  const source = record(value);
  const fares = (Array.isArray(source.fares) ? source.fares : []).slice(0, 12).map((item) => {
    const fare = record(item);
    return { label: line(fare.label, 60), count: whole(fare.count, 500), price: whole(fare.price, MAX_AMOUNT) };
  }).filter((fare) => fare.count > 0);
  return {
    customer: line(source.customer, 120), phone: line(source.phone, 60), trip: line(source.trip, 200), startDate: dayFrom(source.startDate),
    adults: whole(source.adults, 500), children: whole(source.children, 500), infants: whole(source.infants, 500),
    fares, adjustments: [], total: whole(source.total, MAX_AMOUNT) || faresTotal(fares),
  };
}

/** Checked again here: the form is not the only thing that can send one. */
export function landMistake(value: unknown): string | null {
  const lines = record(value).lines;
  return landGap({ rate: Number(record(value).rate), lines: (Array.isArray(lines) ? lines : []).map(record).map((item) => ({ unit: Number(item.unit), count: whole(item.count, 500), currency: item.currency === "MNT" ? "MNT" : "CNY" })) });
}

export function landFrom(value: unknown): Land {
  const source = record(value);
  const rate = Number(source.rate);
  const lines = (Array.isArray(source.lines) ? source.lines : []).slice(0, 12).map((item): LandLine => {
    const entry = record(item);
    const unit = Number(entry.unit);
    return { unit: Number.isFinite(unit) && unit > 0 ? Math.min(unit, MAX_AMOUNT) : 0, count: whole(entry.count, 500), currency: entry.currency === "MNT" ? "MNT" : "CNY" };
  }).filter((entry) => entry.unit > 0 && entry.count > 0);
  return { company: line(source.company, 120), rate: isRate(rate) ? rate : 0, lines, people: whole(source.people, 500) };
}

type Details = Pick<Booking, "channel" | "note" | "dueDate" | "returnDate" | "returnFor" | "confirmed" | "cancelled">;
function detailsFrom(value: unknown): Details {
  const source = record(value);
  return {
    channel: line(source.channel, 60),
    note: typeof source.note === "string" ? source.note.trim().slice(0, 2000) : "",
    dueDate: dayFrom(source.dueDate),
    returnDate: dayFrom(source.returnDate),
    returnFor: dayFrom(source.returnFor),
    confirmed: typeof source.confirmed === "boolean" ? source.confirmed : null,
    cancelled: source.cancelled === true,
  };
}

type EntryRow = { id: string; booking_id: string; kind: EntryKind; amount: string | number; day: string | null; name: string; document_id: string | number | null; created_by: string };
const toEntry = (row: EntryRow): RegisterEntry => ({
  id: row.id, bookingId: row.booking_id, kind: row.kind, amount: Number(row.amount), day: row.day, name: row.name,
  documentId: row.document_id === null ? null : Number(row.document_id), createdBy: row.created_by,
});
const ENTRY_COLUMNS = "id, booking_id, kind, amount, to_char(day, 'YYYY-MM-DD') AS day, name, document_id, created_by";

/** Every booking: one per contract, and those typed by hand. The land and other costs are read only for an owner. */
export async function readBookings(owner: boolean): Promise<Booking[]> {
  // The same words in both queries: that a hidden amount exists is not told either.
  const visible = owner ? "" : "AND kind IN ('payment', 'extra')";
  await ensureRegisterSchema();
  const [contracts, rows, entries, docs, people, marks, senders] = await Promise.all([
    queryNeon<{ id: string; title: string; contract_number: string; sender_id: string | null; data: unknown; written: string; deleted: boolean }>(
      `SELECT id, title, contract_number, sender_id, data, ${UB_DAY("created_at")} AS written, deleted_at IS NOT NULL AS deleted FROM travel_contracts
       WHERE deleted_at IS NULL OR id IN (SELECT booking_id FROM travel_register_entries WHERE removed_at IS NULL ${visible}) OR id IN (SELECT booking_id FROM travel_register_insurance WHERE removed_at IS NULL AND COALESCE(back_day, start_day) >= CURRENT_DATE - 1) OR id IN (SELECT merged_into FROM travel_register WHERE merged_into IS NOT NULL)`),
    queryNeon<{ id: string; contract_id: string | null; facts: unknown; details: unknown; land: unknown; sender_id: string | null; merged_into: string | null; written: string; title: string | null }>(
      `SELECT id, contract_id, facts, details, ${owner ? "land" : "NULL AS land"}, sender_id, merged_into, ${UB_DAY("created_at")} AS written,
       (SELECT title FROM travel_contracts c WHERE c.id = travel_register.contract_id) AS title FROM travel_register`),
    queryNeon<EntryRow>(
      `SELECT ${ENTRY_COLUMNS} FROM travel_register_entries WHERE removed_at IS NULL ${visible} ORDER BY day NULLS FIRST, created_at, id`),
    readPassportDocs(),
    readPersonRows(),
    readMarks(),
    queryNeon<{ sender_id: string; name: string | null }>("SELECT sender_id, display_name AS name FROM travel_senders WHERE sender_id IN (SELECT sender_id FROM travel_contracts UNION SELECT sender_id FROM travel_register)"),
  ]);
  if (!contracts || !rows || !entries) throw new RegisterStoreError("no_database");
  const byBooking = new Map<string, RegisterEntry[]>();
  for (const row of entries.rows) byBooking.set(row.booking_id, [...(byBooking.get(row.booking_id) ?? []), toEntry(row)]);
  const own = new Map(rows.rows.map((row) => [row.id, row]));
  const chatNames = new Map(senders?.rows.map((row) => [row.sender_id, line(row.name, 120)]));
  const extras = (id: string) => {
    const row = own.get(id);
    const merged = rows.rows.filter((item) => item.merged_into === id).map((item) => ({ id: item.id, name: item.title ?? factsFrom(item.facts).customer }));
    return { ...detailsFrom(row?.details), people: [], insurance: marks.get(id) ?? [], merged, entries: byBooking.get(id) ?? [], land: owner && row?.land ? landFrom(row.land) : null };
  };
  const out: Booking[] = [];
  const words = new Map<string, ContractPeople>();
  for (const contract of contracts.rows) {
    if (own.get(contract.id)?.merged_into) continue;
    const data = contractDataFrom(contract.data);
    const facts = factsOfContract(contract.title, data);
    words.set(contract.id, { names: data.touristName, notTravelling: data.notTravelling });
    const rest = extras(contract.id);
    // An empty or abandoned contract is nobody's booking.
    if (!facts.startDate && facts.total <= 0 && !rest.entries.length) continue;
    out.push({
      id: contract.id, contractId: contract.id, contractNumber: contract.contract_number, contractDeleted: contract.deleted, senderId: contract.sender_id ?? own.get(contract.id)?.sender_id ?? null, chatName: "",
      facts, dateDoubt: isDateDoubtful(facts.startDate, contract.written), createdOn: contract.written, ...rest,
    });
  }
  for (const row of rows.rows) {
    if (row.contract_id || row.merged_into || !row.facts) continue;
    out.push({ id: row.id, contractId: null, contractNumber: "", contractDeleted: false, senderId: row.sender_id, chatName: "", facts: factsFrom(row.facts), dateDoubt: false, createdOn: row.written, ...extras(row.id) });
  }
  const who = travellers(out, words, docs, people, customerImagePreviewUrl);
  return out.map((booking) => ({ ...booking, chatName: chatNames.get(booking.senderId ?? "") ?? "", people: who.get(booking.id) ?? [] }));
}

export async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  await ensureRegisterSchema();
  const result = await withNeonClient(async (client): Promise<{ value: T }> => {
    await client.query("BEGIN");
    try {
      // Two people writing at the same moment take turns: the checks below then see each other's rows.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('travel_register'))");
      const value = await work(client);
      await client.query("COMMIT");
      return { value };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  });
  if (!result) throw new RegisterStoreError("no_database");
  return result.value;
}

/** The booking's own row; a contract gets one the first time something is added to it. */
export async function claimBooking(client: PoolClient, id: string, who: string): Promise<{ contract: boolean }> {
  const row = (await client.query<{ contract_id: string | null; merged_into: string | null }>("SELECT contract_id, merged_into FROM travel_register WHERE id = $1", [id])).rows[0];
  if (row?.merged_into) throw new RegisterRefusal("Энэ бүртгэлийг өөр бүртгэлтэй нэгтгэсэн байна. Хуудсыг шинэчилнэ үү.", 409);
  if (row) return { contract: row.contract_id !== null };
  if (!(await client.query("SELECT 1 FROM travel_contracts WHERE id = $1", [id])).rows.length) throw new RegisterRefusal("Энэ бүртгэл олдсонгүй. Хуудсыг шинэчилнэ үү.", 404);
  await client.query("INSERT INTO travel_register (id, contract_id, created_by, updated_by) VALUES ($1, $1, $2, $2)", [id, who]);
  return { contract: true };
}

export type NewEntry = { id: string; bookingId: string; kind: EntryKind; amount: number; day: string | null; name: string; documentId: number | null; /** Staff were told the same amount is already there and mean it. */ again?: boolean };

export async function addEntry(input: NewEntry, who: string, owner: boolean): Promise<RegisterEntry> {
  if (OWNER_KINDS.has(input.kind) && !owner) throw new RegisterRefusal("Ланд, зардлыг зөвхөн эрхтэй хүн бичнэ.", 403);
  if (!Number.isSafeInteger(input.amount) || input.amount === 0 || Math.abs(input.amount) > MAX_AMOUNT) throw new RegisterRefusal("Дүн буруу байна.");
  return inTransaction(async (client) => {
    await claimBooking(client, input.bookingId, who);
    // The same press sent twice (a slow phone, a retry) is one payment.
    const already = (await client.query<EntryRow>(`SELECT ${ENTRY_COLUMNS} FROM travel_register_entries WHERE id = $1`, [input.id])).rows[0];
    if (already) return toEntry(already);
    if (input.documentId !== null && (await client.query("SELECT 1 FROM travel_register_entries WHERE document_id = $1 AND removed_at IS NULL", [input.documentId])).rows.length) {
      throw new RegisterRefusal("Энэ шилжүүлгийн зургийг аль хэдийн бүртгэсэн байна.", 409);
    }
    if (!input.again) {
      // The same day, a day nobody knows, or typed by hand near the day of the picture: it may be the same transfer.
      const same = (await client.query<EntryRow>(
        `SELECT ${ENTRY_COLUMNS} FROM travel_register_entries WHERE booking_id = $1 AND kind = $2 AND amount = $3 AND removed_at IS NULL
         AND (day IS NULL OR $4::date IS NULL OR day = $4::date OR ((document_id IS NULL) <> ($5::bigint IS NULL) AND ABS(day - $4::date) <= 14))
         ORDER BY document_id NULLS FIRST, created_at LIMIT 1`, [input.bookingId, input.kind, input.amount, input.day, input.documentId])).rows[0];
      if (same) throw new RegisterRefusal("Яг ийм дүн энэ хүн дээр аль хэдийн бичигдсэн байна.", 409, "same_entry", { existing: toEntry(same) });
    }
    const saved = await client.query<EntryRow>(
      `INSERT INTO travel_register_entries (id, booking_id, kind, amount, day, name, document_id, created_by) VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8) RETURNING ${ENTRY_COLUMNS}`,
      [input.id, input.bookingId, input.kind, input.amount, input.day, input.name, input.documentId, who]);
    if (input.documentId !== null) await learnChat(client, input.bookingId, input.documentId);
    return toEntry(saved.rows[0]);
  });
}

/** Whose chat the picture came from is this customer's: their next transfer then finds its booking by itself. */
const learnChat = (client: PoolClient, bookingId: string, documentId: number) => client.query(
  "UPDATE travel_register SET sender_id = (SELECT sender_id FROM travel_customer_documents WHERE id = $2), details = details || jsonb_build_object('chatFrom', $2::bigint) WHERE id = $1 AND sender_id IS NULL", [bookingId, documentId]);
/** The picture the chat was learnt from was on the wrong booking: that customer's passports must not stay there. Another picture of the same chat keeps it. */
async function forgetChat(client: PoolClient, bookingId: string, documentId: number): Promise<void> {
  const other = (await client.query<{ id: string }>(
    `SELECT e.document_id AS id FROM travel_register_entries e JOIN travel_customer_documents d ON d.id = e.document_id JOIN travel_register r ON r.id = e.booking_id
     WHERE e.booking_id = $1 AND e.removed_at IS NULL AND d.sender_id = r.sender_id ORDER BY e.created_at LIMIT 1`, [bookingId])).rows[0];
  await client.query(
    `UPDATE travel_register SET ${other ? "details = details || jsonb_build_object('chatFrom', $3::bigint)" : "sender_id = NULL, details = details - 'chatFrom'"} WHERE id = $1 AND details->>'chatFrom' = $2::text`,
    [bookingId, String(documentId), ...(other ? [Number(other.id)] : [])]);
}

/** The picture belongs to a payment already typed by hand: joined to it, and its day filled in if nobody knew it. */
export async function attachShot(entryId: string, documentId: number, day: string | null): Promise<void> {
  await inTransaction(async (client) => {
    if ((await client.query("SELECT 1 FROM travel_register_entries WHERE document_id = $1 AND removed_at IS NULL", [documentId])).rows.length) throw new RegisterRefusal("Энэ шилжүүлгийн зургийг аль хэдийн бүртгэсэн байна.", 409);
    const done = await client.query<{ booking_id: string }>("UPDATE travel_register_entries SET document_id = $2, day = COALESCE(day, $3::date) WHERE id = $1 AND kind = 'payment' AND document_id IS NULL AND removed_at IS NULL RETURNING booking_id", [entryId, documentId, day]);
    if (!done.rows.length) throw new RegisterRefusal("Энэ төлбөрт зураг холбож чадсангүй. Хуудсыг шинэчилнэ үү.", 409);
    await learnChat(client, done.rows[0].booking_id, documentId);
  });
}

/** Takes an amount out, or puts it back. */
export async function setEntryRemoved(id: string, removed: boolean, who: string, owner: boolean): Promise<void> {
  await inTransaction(async (client) => {
    const entry = (await client.query<{ kind: EntryKind; document_id: string | null; booking_id: string }>("SELECT kind, document_id, booking_id FROM travel_register_entries WHERE id = $1", [id])).rows[0];
    if (!entry || (OWNER_KINDS.has(entry.kind) && !owner)) throw new RegisterRefusal("Энэ бичилт олдсонгүй. Хуудсыг шинэчилнэ үү.", 404);
    if (!removed && entry.document_id !== null && (await client.query("SELECT 1 FROM travel_register_entries WHERE document_id = $1 AND removed_at IS NULL AND id <> $2", [entry.document_id, id])).rows.length) {
      throw new RegisterRefusal("Энэ шилжүүлгийн зургийг дахин бүртгэсэн тул буцаах боломжгүй.", 409);
    }
    await client.query(`UPDATE travel_register_entries SET removed_at = ${removed ? "NOW()" : "NULL"}, removed_by = $2 WHERE id = $1`, [id, removed ? who : null]);
    if (entry.document_id !== null) await (removed ? forgetChat : learnChat)(client, entry.booking_id, Number(entry.document_id));
  });
}

/** The day an amount came in or went out: most of the old Excel's have none. The amount itself is never changed, only taken out and written again. */
export async function setEntryDay(id: string, day: string, owner: boolean): Promise<void> {
  await inTransaction(async (client) => {
    const done = await client.query(`UPDATE travel_register_entries SET day = $2::date WHERE id = $1 AND removed_at IS NULL AND ($3 OR NOT kind = ANY($4)) RETURNING id`, [id, day, owner, [...OWNER_KINDS]]);
    if (!done.rows.length) throw new RegisterRefusal("Энэ бичилт олдсонгүй. Хуудсыг шинэчилнэ үү.", 404);
  });
}

/** Note, where they came from, due day, confirmed, cancelled: only the ones given are changed. `noteWas`: the note the person started from. */
export async function saveDetails(id: string, patch: Record<string, unknown>, who: string): Promise<void> {
  const clean = detailsFrom(patch);
  if (typeof patch.dueDate === "string" && patch.dueDate && !clean.dueDate) throw new RegisterRefusal("Төлөх өдөр буруу байна.");
  const changed = Object.fromEntries(Object.entries(clean).filter(([key]) => key in patch));
  await inTransaction(async (client) => {
    await claimBooking(client, id, who);
    if ("note" in changed && typeof patch.noteWas === "string") {
      const now = detailsFrom((await client.query<{ details: unknown }>("SELECT details FROM travel_register WHERE id = $1", [id])).rows[0]?.details).note;
      if (now !== patch.noteWas.trim() && now !== changed.note) throw new RegisterRefusal("Тэмдэглэлийг өөр хүн өөрчилсөн байна. Шинэчилж харна уу.", 409, "note_changed");
    }
    await client.query("UPDATE travel_register SET details = details || $2::jsonb, updated_by = $3, updated_at = NOW() WHERE id = $1", [id, JSON.stringify(changed), who]);
  });
}

export async function saveLand(id: string, land: Land, who: string, owner: boolean): Promise<void> {
  if (!owner) throw new RegisterRefusal("Ланд, зардлыг зөвхөн эрхтэй хүн бичнэ.", 403);
  if (land.lines.some((entry) => entry.currency === "CNY") && land.rate <= 0) throw new RegisterRefusal("Юанийн ханшаа зөв бичнэ үү: 550");
  await inTransaction(async (client) => {
    await claimBooking(client, id, who);
    await client.query("UPDATE travel_register SET land = $2::jsonb, updated_by = $3, updated_at = NOW() WHERE id = $1", [id, JSON.stringify(land), who]);
  });
}

/** A booking without a contract: a new one, or a change to one typed by hand. `newId` is made once per form, so a resend is the same customer. */
export async function saveFacts(id: string | null, facts: BookingFacts, who: string, newId: string = randomUUID()): Promise<string> {
  if (!facts.customer) throw new RegisterRefusal("Нэрээ бичнэ үү.");
  return inTransaction(async (client) => {
    if (!id) {
      if ((await client.query("SELECT 1 FROM travel_contracts WHERE id = $1", [newId])).rows.length) throw new RegisterRefusal("Хүсэлт буруу байна.");
      await client.query("INSERT INTO travel_register (id, facts, created_by, updated_by) VALUES ($1, $2::jsonb, $3, $3) ON CONFLICT (id) DO UPDATE SET facts = EXCLUDED.facts, updated_at = NOW() WHERE travel_register.contract_id IS NULL AND travel_register.merged_into IS NULL", [newId, JSON.stringify(facts), who]);
      return newId;
    }
    const { contract } = await claimBooking(client, id, who);
    if (contract) throw new RegisterRefusal("Нэр, өдөр, үнийг гэрээн дээр нь засна.");
    await client.query("UPDATE travel_register SET facts = $2::jsonb, updated_by = $3, updated_at = NOW() WHERE id = $1", [id, JSON.stringify(facts), who]);
    return id;
  });
}

/**
 * The same customer twice (typed by hand before the contract, or a contract written again): the money and whatever the
 * other one lacks move over, and the first is left out of the register. Everything needed to take them apart again is
 * kept on the one that left (`unmergeBooking`).
 */
export async function mergeBookings(from: string, into: string, who: string, again = false): Promise<void> {
  if (from === into) throw new RegisterRefusal("Өөр бүртгэл сонгоно уу.");
  await inTransaction(async (client) => {
    const source = await claimBooking(client, from, who);
    const target = await claimBooking(client, into, who);
    const deleted = source.contract && (await client.query("SELECT 1 FROM travel_contracts WHERE id = $1 AND deleted_at IS NOT NULL", [from])).rows.length > 0;
    if (source.contract && !target.contract && !deleted) throw new RegisterRefusal("Гэрээтэй бүртгэл үлдэх ёстой. Гэрээгүй бүртгэлээ нээгээд гэрээтэй рүү нь нэгтгэнэ үү.");
    if ((await client.query("SELECT 1 FROM travel_register WHERE merged_into = $1", [from])).rows.length) throw new RegisterRefusal("Энэ бүртгэлд өөр бүртгэл нэгтгэсэн байна. Эхлээд түүнийг салгана уу.");
    if (!again) {
      const same = (await client.query<{ amount: string }>(
        `SELECT a.amount FROM travel_register_entries a JOIN travel_register_entries b ON b.booking_id = $2 AND b.kind = a.kind AND b.amount = a.amount AND b.removed_at IS NULL
         WHERE a.booking_id = $1 AND a.kind IN ('payment', 'extra') AND a.removed_at IS NULL LIMIT 1`, [from, into])).rows[0];
      if (same) throw new RegisterRefusal(`${Number(same.amount).toLocaleString("en-US")}₮ хоёуланд нь бичигдсэн байна. Нэг төлбөр бол нэгийг нь эхлээд хасна уу.`, 409, "same_money");
    }
    const rows = (await client.query<{ id: string; details: unknown; land: unknown; sender_id: string | null }>("SELECT id, details, land, sender_id FROM travel_register WHERE id IN ($1, $2)", [from, into])).rows;
    const [oldRow, keptRow] = [from, into].map((id) => rows.find((row) => row.id === id)!);
    const [old, kept] = [detailsFrom(oldRow.details), detailsFrom(keptRow.details)];
    const note = [kept.note, old.note].filter((text, index, all) => text && all.indexOf(text) === index).join("\n").slice(0, 2000);
    const details = { ...kept, note, channel: kept.channel || old.channel, dueDate: kept.dueDate ?? old.dueDate, confirmed: kept.confirmed ?? old.confirmed, ...(!kept.returnDate && { returnDate: old.returnDate, returnFor: old.returnFor }) };
    // A land price that was never filled in does not push out a real one.
    const [oldLand, keptLand] = [landFrom(oldRow.land), landFrom(keptRow.land)];
    const land = keptLand.lines.length || !oldRow.land ? keptRow.land : { ...oldLand, company: keptLand.company || oldLand.company };
    await client.query("UPDATE travel_register SET details = $2::jsonb, land = $3::jsonb, updated_by = $4, updated_at = NOW() WHERE id = $1", [into, JSON.stringify(details), land ? JSON.stringify(land) : null, who]);
    const { sender_id: sender } = (await client.query<{ sender_id: string | null }>("UPDATE travel_register SET sender_id = COALESCE(sender_id, (SELECT COALESCE(c.sender_id, r.sender_id) FROM travel_register r LEFT JOIN travel_contracts c ON c.id = r.contract_id WHERE r.id = $1)) WHERE id = $2 RETURNING sender_id", [from, into])).rows[0];
    // Both have something about the same photo: the answer and the note of the one that stays, and what only the other one has.
    const people = (await client.query<{ id: string; was: unknown; now: unknown }>(
      `UPDATE travel_register_people t SET away = COALESCE(t.away, s.away), note = CASE WHEN s.note = '' OR t.note = s.note THEN t.note WHEN t.note = '' THEN s.note ELSE t.note || '; ' || s.note END, updated_by = $3, updated_at = NOW()
       FROM travel_register_people s, travel_register_people b WHERE b.id = t.id AND t.booking_id = $2 AND s.booking_id = $1 AND s.document_id = t.document_id AND (t.away IS NULL AND s.away IS NOT NULL OR s.note NOT IN ('', t.note))
       RETURNING t.id, jsonb_build_object('away', b.away, 'note', b.note) AS was, jsonb_build_object('away', t.away, 'note', t.note) AS now`, [from, into, who])).rows;
    const backup = { before: { details: keptRow.details, land: keptRow.land, sender: keptRow.sender_id }, after: { details, land, sender }, people };
    await client.query("UPDATE travel_register_entries SET booking_id = $2, moved_from = $1 WHERE booking_id = $1", [from, into]);
    // Their people come along too, except a photo both of them have.
    await client.query("UPDATE travel_register_people SET booking_id = $2, moved_from = $1 WHERE booking_id = $1 AND (document_id IS NULL OR document_id NOT IN (SELECT document_id FROM travel_register_people WHERE booking_id = $2 AND document_id IS NOT NULL))", [from, into]);
    await client.query("UPDATE travel_register_insurance SET booking_id = $2, moved_from = $1 WHERE booking_id = $1", [from, into]);
    await client.query("UPDATE travel_register SET merged_into = $2, merge_backup = $3::jsonb, updated_by = $4, updated_at = NOW() WHERE id = $1", [from, into, JSON.stringify(backup), who]);
  });
}

type Merged = { details: unknown; land: unknown; sender?: string | null };
/** Two bookings again: the money goes back, and so do the note and land unless somebody has changed them since. */
export async function unmergeBooking(from: string, who: string): Promise<void> {
  await inTransaction(async (client) => {
    const row = (await client.query<{ merged_into: string | null; merge_backup: { before: Merged; after: Merged; people?: Array<{ id: string; was: { away: boolean | null; note: string }; now: { away: boolean | null; note: string } }> } | null }>("SELECT merged_into, merge_backup FROM travel_register WHERE id = $1", [from])).rows[0];
    if (!row?.merged_into) throw new RegisterRefusal("Энэ бүртгэл нэгтгэгдээгүй байна. Хуудсыг шинэчилнэ үү.", 409);
    if (row.merge_backup) {
      const { before, after } = row.merge_backup;
      const json = (value: unknown) => (value ? JSON.stringify(value) : null);
      await client.query("UPDATE travel_register SET details = $2::jsonb, updated_by = $4, updated_at = NOW() WHERE id = $1 AND details = $3::jsonb", [row.merged_into, json(before.details) ?? "{}", json(after.details) ?? "{}", who]);
      await client.query("UPDATE travel_register SET land = $2::jsonb, updated_by = $4, updated_at = NOW() WHERE id = $1 AND land IS NOT DISTINCT FROM $3::jsonb", [row.merged_into, json(before.land), json(after.land), who]);
    }
    for (const { id, was, now } of row.merge_backup?.people ?? []) await client.query(
      "UPDATE travel_register_people SET away = $2, note = $3, updated_by = $6, updated_at = NOW() WHERE id = $1 AND away IS NOT DISTINCT FROM $4 AND note = $5", [id, was.away, was.note, now.away, now.note, who]);
    // Their chat goes back with them, or the other customer's passports would stay here. An older merge did not keep it.
    const [was, set] = [row.merge_backup?.before.sender, row.merge_backup?.after.sender];
    if (was !== undefined && set !== undefined && was !== set) await client.query("UPDATE travel_register SET sender_id = $2 WHERE id = $1 AND sender_id IS NOT DISTINCT FROM $3", [row.merged_into, was, set]);
    await client.query("UPDATE travel_register_entries SET booking_id = $1, moved_from = NULL WHERE moved_from = $1", [from]);
    await client.query("UPDATE travel_register_people SET booking_id = $1, moved_from = NULL WHERE moved_from = $1", [from]);
    await client.query("UPDATE travel_register_insurance SET booking_id = $1, moved_from = NULL WHERE moved_from = $1", [from]);
    await client.query("UPDATE travel_register SET merged_into = NULL, merge_backup = NULL, updated_by = $2, updated_at = NOW() WHERE id = $1", [from, who]);
  });
}

const OWNERS_KEY = "owners";
const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
export async function readOwners(): Promise<string[]> {
  await ensureRegisterSchema();
  const result = await queryNeon<{ value: unknown }>("SELECT value FROM travel_register_settings WHERE key = $1", [OWNERS_KEY]);
  if (!result) throw new RegisterStoreError("no_database");
  const value = result.rows[0]?.value;
  return Array.isArray(value) ? value.filter((email): email is string => typeof email === "string" && EMAIL.test(email)).map((email) => email.toLowerCase()) : [];
}

/**
 * Who sees land prices and profit. Only one of them can change the list, and nobody can take themselves off it by
 * mistake. `was` is the list the person was looking at: an old screen must not bring back somebody just removed.
 */
export async function saveOwners(emails: unknown, was: unknown, who: string): Promise<string[]> {
  const tidy = (value: unknown) => [...new Set((Array.isArray(value) ? value : []).map((email) => line(email, 200).toLowerCase()).filter(Boolean))];
  const given = tidy(emails);
  const wrong = given.find((email) => !EMAIL.test(email));
  if (wrong) throw new RegisterRefusal(`«${wrong}» имэйл хаяг биш байна.`);
  return inTransaction(async (client) => {
    const now = tidy((await client.query<{ value: unknown }>("SELECT value FROM travel_register_settings WHERE key = $1", [OWNERS_KEY])).rows[0]?.value);
    if (!now.includes(who)) throw new RegisterRefusal("Энэ тохиргоог зөвхөн эрхтэй хүн өөрчилнө.", 403);
    if (tidy(was).sort().join() !== [...now].sort().join()) throw new RegisterRefusal("Жагсаалтыг өөр хүн өөрчилсөн байна. Хуудсыг шинэчлээд дахин нээнэ үү.", 409);
    const list = [...new Set([who, ...given])].slice(0, 20);
    await client.query("INSERT INTO travel_register_settings (key, value, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()", [OWNERS_KEY, JSON.stringify(list), who]);
    return list;
  });
}

const SHOT_DAYS = 45;
/** Transfer screenshots customers sent lately that nobody has entered or put aside, newest first. */
export async function readShots(preview: (id: number) => string): Promise<TransferShot[]> {
  await ensureRegisterSchema();
  const result = await queryNeon<{ id: string; sender_id: string; name: string | null; received: string; payment: unknown }>(
    `SELECT d.id, d.sender_id, s.display_name AS name, ${UB_DAY("COALESCE(d.received_at, d.created_at)")} AS received, d.extracted_json->'payment' AS payment
     FROM travel_customer_documents d LEFT JOIN travel_senders s ON s.sender_id = d.sender_id
     WHERE d.category = 'payment_screenshot' AND d.retention_hidden_at IS NULL AND d.duplicate_of_id IS NULL AND d.status NOT IN ('duplicate', 'ignored', 'wrong_extraction')
       AND d.sender_id NOT LIKE 'demo:%' AND COALESCE(d.received_at, d.created_at) > NOW() - INTERVAL '${SHOT_DAYS} days'
       AND NOT EXISTS (SELECT 1 FROM travel_register_entries e WHERE e.document_id = d.id AND e.removed_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM travel_register_skipped k WHERE k.document_id = d.id)
     ORDER BY COALESCE(d.received_at, d.created_at) DESC LIMIT 100`);
  return (result?.rows ?? []).map((row) => {
    const payment = record(row.payment);
    // «1,500,000.00»: the cents are not part of the amount.
    const amount = Math.round(toNumber(line(payment.amount, 40)));
    const day = dayFrom(line(payment.date, 40).slice(0, 10).replace(/[./]/g, "-"));
    return {
      id: Number(row.id), receivedAt: row.received, senderId: row.sender_id, senderName: line(row.name, 120),
      amount: amount > 0 && amount <= MAX_AMOUNT ? amount : 0, currency: line(payment.currency, 10) || "MNT",
      // A date misread off the picture is no payment day: the message's own day is close enough to correct.
      day: day && day <= row.received && Date.parse(row.received) - Date.parse(day) < 120 * 86_400_000 ? day : row.received,
      description: line(payment.description, 200), phone: line(payment.phone, 40), previewUrl: preview(Number(row.id)),
    };
  });
}

export async function skipShot(documentId: number, who: string): Promise<void> {
  await ensureRegisterSchema();
  await queryNeon("INSERT INTO travel_register_skipped (document_id, skipped_by) VALUES ($1, $2) ON CONFLICT (document_id) DO NOTHING", [documentId, who]);
}

export async function unskipShot(documentId: number): Promise<void> {
  await ensureRegisterSchema();
  await queryNeon("DELETE FROM travel_register_skipped WHERE document_id = $1", [documentId]);
}
