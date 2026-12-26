/** The passports customers sent and what staff decided about them, as the register reads them. No model call. */
import { queryNeon } from "../neonDb";
import { passportFields, passportNeedsReread } from "../passportFields";
import { line, record, RegisterStoreError, UB_DAY } from "./base";
import { dayFrom } from "./money";
import type { PassportDoc, PersonRow } from "./people";
import type { InsuranceMark, PersonFields } from "./types";

export const DOCUMENTS = `FROM travel_customer_documents d WHERE d.category = 'passport' AND d.retention_hidden_at IS NULL AND d.status NOT IN ('ignored', 'wrong_extraction') AND d.sender_id NOT LIKE 'demo:%'`;
const FIELDS = `d.id, d.sender_id, ${UB_DAY("COALESCE(d.received_at, d.created_at)")} AS received, jsonb_build_object('passport', d.extracted_json->'passport', 'visible_text', d.extracted_json->'visible_text', 'summary', d.extracted_json->'summary') AS read`;
type DocRow = { id: string; sender_id: string; received: string; read: Record<string, unknown> };

export async function readPassportDocs(): Promise<PassportDoc[]> {
  const result = await queryNeon<DocRow>(`SELECT ${FIELDS} ${DOCUMENTS} ORDER BY d.id DESC LIMIT 5000`);
  if (!result) throw new RegisterStoreError("no_database");
  return result.rows.map((row) => ({ id: Number(row.id), senderId: row.sender_id, receivedOn: row.received, fields: passportFields(row.read), canReread: passportNeedsReread(row.read), edited: record(row.read.passport).staff_edited === true })).reverse();
}

export async function readPersonRows(): Promise<PersonRow[]> {
  const result = await queryNeon<{ id: string; booking_id: string; document_id: string | null; away: boolean | null; person: unknown; note: string }>(
    "SELECT id, booking_id, document_id, away, person, note FROM travel_register_people WHERE removed_at IS NULL ORDER BY created_at, id");
  if (!result) throw new RegisterStoreError("no_database");
  return result.rows.map((row) => ({ id: row.id, bookingId: row.booking_id, documentId: row.document_id === null ? null : Number(row.document_id), away: row.away, person: row.person ? personFrom(row.person) : null, note: row.note }));
}

/** Known fields only, tidied; a day that is no day is left out. */
export function personFrom(value: unknown): PersonFields {
  const source = record(value);
  return {
    surname: line(source.surname, 80), givenName: line(source.givenName, 80), register: line(source.register, 20).replace(/\s+/g, "").toUpperCase(), passportNumber: line(source.passportNumber, 20).replace(/\s+/g, "").toUpperCase(),
    birthDate: dayFrom(source.birthDate, 1900) ?? "", expiryDate: dayFrom(source.expiryDate) ?? "", sex: line(source.sex, 10),
  };
}

type MarkRow = { id: string; booking_id: string; person_key: string; name: string; passport: string; birth_date: string; start_day: string | null; back_day: string | null; done_at: string | null; sent_on: string; sent_by: string };
/** Who was sent to the insurer, by booking. */
export async function readMarks(): Promise<Map<string, InsuranceMark[]>> {
  const result = await queryNeon<MarkRow>(
    `SELECT id, booking_id, person_key, name, passport, birth_date, to_char(start_day, 'YYYY-MM-DD') AS start_day, to_char(back_day, 'YYYY-MM-DD') AS back_day, done_at, ${UB_DAY("created_at")} AS sent_on, sent_by
     FROM travel_register_insurance WHERE removed_at IS NULL ORDER BY created_at, id`);
  if (!result) throw new RegisterStoreError("no_database");
  const out = new Map<string, InsuranceMark[]>();
  for (const row of result.rows) {
    out.set(row.booking_id, [...(out.get(row.booking_id) ?? []), {
      id: row.id, personKey: row.person_key, name: row.name, passport: row.passport, birthDate: row.birth_date, start: row.start_day ?? "", back: row.back_day ?? "", done: row.done_at !== null, sentOn: row.sent_on, sentBy: row.sent_by,
    }]);
  }
  return out;
}
