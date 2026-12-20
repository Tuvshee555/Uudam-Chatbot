/**
 * Contracts and their settings in the shared database. The tables are created on first use, like the other modules'.
 * A deleted contract is only hidden (deleted_at), so it can be brought back; nothing here removes a row.
 */
import { randomUUID } from "node:crypto";
import { queryNeon, withNeonClient } from "../neonDb";
import { nextNumber } from "./form";
import { contractDataFrom, contractNumberOf, DEFAULT_SEND_NOTE, EMPTY_ORGANIZER, type ContractData, type ContractRecord, type ContractSend, type ContractSettings } from "./types";

export const CONTRACT_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS travel_contracts (
    id UUID PRIMARY KEY,
    title TEXT NOT NULL,
    contract_number TEXT NOT NULL DEFAULT '',
    tourist_name TEXT NOT NULL DEFAULT '',
    sender_id TEXT NULL,
    data JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL
  );
  CREATE INDEX IF NOT EXISTS idx_travel_contracts_updated ON travel_contracts (updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_travel_contracts_number ON travel_contracts (contract_number);
  CREATE TABLE IF NOT EXISTS travel_contract_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS travel_contract_fill_days (
    day DATE PRIMARY KEY,
    calls INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS travel_contract_sends (
    id UUID PRIMARY KEY,
    contract_id UUID NOT NULL,
    sender_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'sending',
    reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS idx_travel_contract_sends_contract ON travel_contract_sends (contract_id, created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS uq_travel_contract_sends_running ON travel_contract_sends (contract_id) WHERE status = 'sending';`;

let schemaReady: Promise<void> | null = null;

export class ContractStoreError extends Error {}

export function ensureContractSchema(): Promise<void> {
  schemaReady ||= (async () => {
    for (const statement of CONTRACT_SCHEMA_SQL.split(";").map((part) => part.trim()).filter(Boolean)) {
      if (!(await queryNeon(statement))) throw new ContractStoreError("no_database");
    }
  })().catch((error) => { schemaReady = null; throw error; });
  return schemaReady;
}

type Row = { id: string; title: string; contract_number: string; tourist_name: string; sender_id: string | null; data: unknown; created_at: Date | string; updated_at: Date | string; sent: ContractSend | null };
const iso = (value: Date | string) => new Date(value).toISOString();
const toRecord = (row: Row): ContractRecord => ({
  id: row.id, title: row.title, contractNumber: row.contract_number, touristName: row.tourist_name, senderId: row.sender_id,
  data: contractDataFrom(row.data), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
  sent: row.sent ? { ...row.sent, at: iso(row.sent.at) } : null,
});

// All of them: staff scroll the list, and a cut list looks like lost contracts. A contract is under 1 KB.
const LIST_LIMIT = 1000;
/** A send still «running» after this was cut off: whether it arrived is not known. */
export const SEND_STALE_SQL = "INTERVAL '3 minutes'";
// A failed try is not shown over an earlier one that arrived.
const COLUMNS = `id, title, contract_number, tourist_name, sender_id, data, created_at, updated_at,
  (SELECT json_build_object('at', s.created_at, 'senderId', s.sender_id, 'status', CASE s.status WHEN 'sending' THEN 'unknown' ELSE s.status END) FROM travel_contract_sends s
    WHERE s.contract_id = travel_contracts.id AND (s.status IN ('sent', 'file_only', 'unknown') OR (s.status = 'sending' AND s.created_at < NOW() - ${SEND_STALE_SQL})) ORDER BY s.created_at DESC LIMIT 1) AS sent`;

export async function listContracts(search = ""): Promise<ContractRecord[]> {
  await ensureContractSchema();
  const term = search.trim().slice(0, 120).replace(/[\\%_]/g, "\\$&");
  const result = term
    ? await queryNeon<Row>(`SELECT ${COLUMNS} FROM travel_contracts WHERE deleted_at IS NULL AND (title ILIKE $1 OR contract_number ILIKE $1 OR data::text ILIKE $1) ORDER BY updated_at DESC LIMIT ${LIST_LIMIT}`, [`%${term}%`])
    : await queryNeon<Row>(`SELECT ${COLUMNS} FROM travel_contracts WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT ${LIST_LIMIT}`);
  return (result?.rows ?? []).map(toRecord);
}

const SUFFIXES_SQL = `SELECT data->>'contractNumberSuffix' AS suffix FROM travel_contracts
  WHERE deleted_at IS NULL AND COALESCE(NULLIF(data->>'contractNumberPrefix', ''), $1) = $1 ORDER BY created_at DESC, id LIMIT 3000`;

export async function getContract(id: string): Promise<ContractRecord | null> {
  await ensureContractSchema();
  const row = (await queryNeon<Row>(`SELECT ${COLUMNS} FROM travel_contracts WHERE id = $1 AND deleted_at IS NULL`, [id]))?.rows?.[0];
  return row ? toRecord(row) : null;
}

export async function nextContractNumber(prefix: string): Promise<{ prefix: string; suffix: string }> {
  await ensureContractSchema();
  const rows = (await queryNeon<{ suffix: string | null }>(SUFFIXES_SQL, [prefix]))?.rows ?? [];
  return { prefix, suffix: nextNumber(rows.map((row) => row.suffix ?? "")) };
}

export type SaveInput = { id?: string; title: string; data: ContractData; senderId?: string | null; /** Staff were told the number is taken and keep it. */ keepNumber?: boolean };
export type SaveOutcome =
  | { outcome: "saved"; contract: ContractRecord }
  | { outcome: "number_taken"; number: string; takenBy: string; next: string }
  | { outcome: "not_found" };

/** Saves a contract. A number another contract already has is reported instead of saved, unless staff choose to keep it. */
export async function saveContract(input: SaveInput): Promise<SaveOutcome> {
  await ensureContractSchema();
  const number = contractNumberOf(input.data);
  const result = await withNeonClient(async (client): Promise<SaveOutcome> => {
    await client.query("BEGIN");
    try {
      // Two people saving at the same moment take turns, so they can never be given the same number.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('travel_contracts'))");
      const current = input.id ? (await client.query<Row>(`SELECT ${COLUMNS} FROM travel_contracts WHERE id = $1 AND deleted_at IS NULL`, [input.id])).rows[0] : null;
      if (input.id && !current) { await client.query("ROLLBACK"); return { outcome: "not_found" }; }
      if (input.data.contractNumberSuffix.trim() && !input.keepNumber && current?.contract_number !== number) {
        const taken = (await client.query<{ title: string }>("SELECT title FROM travel_contracts WHERE contract_number = $1 AND deleted_at IS NULL AND id <> COALESCE($2::uuid, '00000000-0000-0000-0000-000000000000'::uuid) ORDER BY created_at DESC LIMIT 1", [number, input.id ?? null])).rows[0];
        if (taken) {
          const used = (await client.query<{ suffix: string | null }>(SUFFIXES_SQL, [input.data.contractNumberPrefix])).rows;
          await client.query("ROLLBACK");
          return { outcome: "number_taken", number, takenBy: taken.title, next: nextNumber(used.map((row) => row.suffix ?? "")) };
        }
      }
      const values = [input.id ?? randomUUID(), input.title, number, input.data.touristName.trim(), JSON.stringify(input.data), input.senderId ?? null];
      const saved = current
        ? await client.query<Row>(`UPDATE travel_contracts SET title = $2, contract_number = $3, tourist_name = $4, data = $5::jsonb, sender_id = COALESCE($6, sender_id), updated_at = NOW() WHERE id = $1 RETURNING ${COLUMNS}`, values)
        : await client.query<Row>(`INSERT INTO travel_contracts (id, title, contract_number, tourist_name, data, sender_id) VALUES ($1, $2, $3, $4, $5::jsonb, $6) RETURNING ${COLUMNS}`, values);
      await client.query("COMMIT");
      return { outcome: "saved", contract: toRecord(saved.rows[0]) };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  });
  if (!result) throw new ContractStoreError("no_database");
  return result;
}

/** Hides a contract, or brings it back. */
export async function setContractDeleted(id: string, deleted: boolean): Promise<boolean> {
  await ensureContractSchema();
  const result = await queryNeon(`UPDATE travel_contracts SET deleted_at = ${deleted ? "NOW()" : "NULL"} WHERE id = $1 AND deleted_at IS ${deleted ? "NULL" : "NOT NULL"}`, [id]);
  return Boolean(result?.rowCount);
}

const SETTINGS_KEY = "contract_defaults";
const IMAGE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
export const MAX_IMAGE_CHARS = 1_400_000;

/** Settings from the browser or the database: known keys, plain text, and only real pictures. */
export function contractSettingsFrom(value: unknown): ContractSettings {
  const record = (input: unknown) => (input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {});
  const source = record(value);
  const given = record(source.organizer);
  const organizer = { ...EMPTY_ORGANIZER };
  for (const key of Object.keys(EMPTY_ORGANIZER) as Array<keyof typeof EMPTY_ORGANIZER>) {
    const text = given[key];
    // The number's prefix keeps its own spacing rules; everything else is one tidy line.
    organizer[key] = typeof text === "string" ? text.replace(/\s+/g, " ").trim().slice(0, 400) : "";
  }
  const image = (input: unknown) => (typeof input === "string" && input.length <= MAX_IMAGE_CHARS && IMAGE.test(input) ? input : "");
  const sendNote = typeof source.sendNote === "string" ? source.sendNote.trim().slice(0, 1500) : DEFAULT_SEND_NOTE;
  return { organizer, signatureImage: image(source.signatureImage), stampImage: image(source.stampImage), sendNote };
}

export async function getContractSettings(): Promise<ContractSettings> {
  await ensureContractSchema();
  const result = await queryNeon<{ value: unknown }>("SELECT value FROM travel_contract_settings WHERE key = $1", [SETTINGS_KEY]);
  return contractSettingsFrom(result?.rows?.[0]?.value);
}

export async function getNumberPrefix(): Promise<string> {
  await ensureContractSchema();
  const result = await queryNeon<{ prefix: string | null }>("SELECT value->'organizer'->>'numberPrefix' AS prefix FROM travel_contract_settings WHERE key = $1", [SETTINGS_KEY]);
  return result?.rows?.[0]?.prefix ?? "";
}

export async function saveContractSettings(settings: ContractSettings): Promise<void> {
  await ensureContractSchema();
  const saved = await queryNeon(
    "INSERT INTO travel_contract_settings (key, value, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()",
    [SETTINGS_KEY, JSON.stringify(settings)],
  );
  if (!saved) throw new ContractStoreError("no_database");
}

/** AI calls the chat reader may make in one Ulaanbaatar day, counted in the database: one limit for both bots and every server. */
export const FILL_CALLS_PER_DAY = 80;
export const CLAIM_FILL_SQL = `INSERT INTO travel_contract_fill_days (day, calls) VALUES ((NOW() AT TIME ZONE 'Asia/Ulaanbaatar')::date, 1)
  ON CONFLICT (day) DO UPDATE SET calls = travel_contract_fill_days.calls + 1 WHERE travel_contract_fill_days.calls < $1 RETURNING calls`;

/** Takes one call from today's allowance; false when it is used up or cannot be checked (nothing is spent then). */
export async function claimFillCall(): Promise<boolean> {
  try {
    await ensureContractSchema();
    return Boolean((await queryNeon(CLAIM_FILL_SQL, [FILL_CALLS_PER_DAY]))?.rows?.length);
  } catch {
    return false;
  }
}

export type ContractCustomer = { senderId: string; name: string; lastSeen: string; passports: number; phones: string[] };

/** Customers to fill a contract from: whoever sent a passport last comes first; a name, an ID or a phone number finds anyone. */
export async function listContractCustomers(search = ""): Promise<ContractCustomer[]> {
  const term = search.trim().slice(0, 80);
  const digits = term.replace(/\D/g, "");
  const phone = digits.length >= 6 && digits.length === term.replace(/[\s-]/g, "").length ? digits : "";
  const like = (value: string) => `%${value.replace(/[\\%_]/g, "\\$&")}%`;
  const params: string[] = term ? [like(term)] : [];
  if (phone) params.push(like(phone));
  const where = !term ? "" : `AND (s.display_name ILIKE $1 OR s.sender_id ILIKE $1${phone ? ` OR EXISTS (SELECT 1 FROM travel_conversations c WHERE c.sender_id = s.sender_id AND c.role = 'user' AND REPLACE(REPLACE(c.text, ' ', ''), '-', '') LIKE $2)
      OR EXISTS (SELECT 1 FROM travel_leads l WHERE l.sender_id = s.sender_id AND l.contact_phone LIKE $2)` : ""})`;
  const result = await queryNeon<{ sender_id: string; display_name: string | null; last_seen: Date | string; passports: string }>(
    `SELECT s.sender_id, s.display_name, s.last_seen, COALESCE(p.n, 0)::text AS passports
     FROM travel_senders s
     LEFT JOIN (SELECT sender_id, COUNT(*) AS n, MAX(COALESCE(received_at, created_at)) AS last_at FROM travel_customer_documents
       WHERE category = 'passport' AND retention_hidden_at IS NULL GROUP BY sender_id) p ON p.sender_id = s.sender_id
     WHERE s.sender_id NOT LIKE 'demo:%' ${where}
     ORDER BY p.last_at DESC NULLS LAST, s.last_seen DESC LIMIT 30`,
    params,
  );
  return (result?.rows ?? []).map((row) => ({ senderId: row.sender_id, name: (row.display_name || "").trim(), lastSeen: iso(row.last_seen), passports: Number(row.passports), phones: [] }));
}
