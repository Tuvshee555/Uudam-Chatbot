/**
 * What staff decide about a booking's people: who is on this trip, who is not, and somebody typed without a photo.
 * The passports themselves stay in the customer's documents; a correction is written there, so «Ирсэн зургууд», the
 * contract and the register always say the same.
 */
import { updateCustomerDocument } from "../customerDocuments";
import { queryNeon } from "../neonDb";
import { setWithMother } from "../passportWithMother";
import { line, record, RegisterRefusal, RegisterStoreError } from "./base";
import { DOCUMENTS, personFrom, readPassportDocs } from "./peopleRead";
import { claimBooking, ensureRegisterSchema, inTransaction } from "./store";
import type { FoundPassport, PersonFields } from "./types";

function checked(value: unknown): PersonFields {
  const source = record(value);
  const person = personFrom(source);
  if (!person.surname && !person.givenName) throw new RegisterRefusal("Нэрийг нь бичнэ үү.");
  for (const key of ["birthDate", "expiryDate"] as const) if (line(source[key], 20) && !person[key]) throw new RegisterRefusal(key === "birthDate" ? "Төрсөн өдөр буруу байна." : "Паспорт дуусах өдөр буруу байна.");
  return person;
}

/** This person is, or is not, on this trip: said for every photo of their passport, and for what was typed about them. */
export async function placePassport(bookingId: string, documentIds: number[], personIds: string[], away: boolean, who: string): Promise<void> {
  if (!documentIds.length && !personIds.length) throw new RegisterRefusal("Хүсэлт буруу байна.");
  await inTransaction(async (client) => {
    await claimBooking(client, bookingId, who);
    const real = await client.query(`SELECT 1 ${DOCUMENTS} AND d.id = ANY($1::bigint[])`, [documentIds]);
    if (real.rows.length !== documentIds.length) throw new RegisterRefusal("Паспортын зураг олдсонгүй. Хуудсыг шинэчилнэ үү.", 404);
    await client.query(
      `INSERT INTO travel_register_people (id, booking_id, document_id, away, created_by, updated_by) SELECT gen_random_uuid(), $1, unnest($2::bigint[]), $3, $4, $4
       ON CONFLICT (booking_id, document_id) WHERE document_id IS NOT NULL DO UPDATE SET away = EXCLUDED.away, removed_at = NULL, removed_by = NULL, updated_by = EXCLUDED.updated_by, updated_at = NOW()`, [bookingId, documentIds, away, who]);
    if (personIds.length) await client.query("UPDATE travel_register_people SET away = $3, updated_by = $4, updated_at = NOW() WHERE id = ANY($1::uuid[]) AND booking_id = $2 AND document_id IS NULL", [personIds, bookingId, away, who]);
  });
}

/** Room, wagon, anything about one person: one note, also when they have several photos. It says nothing about whether they travel. */
export async function notePerson(bookingId: string, documentIds: number[], personIds: string[], note: string, who: string): Promise<void> {
  await inTransaction(async (client) => {
    await claimBooking(client, bookingId, who);
    const [first] = documentIds;
    if (first && !(await client.query(`SELECT 1 ${DOCUMENTS} AND d.id = $1`, [first])).rows.length) throw new RegisterRefusal("Паспортын зураг олдсонгүй. Хуудсыг шинэчилнэ үү.", 404);
    const saved = first
      ? await client.query(
        `INSERT INTO travel_register_people (id, booking_id, document_id, note, created_by, updated_by) VALUES (gen_random_uuid(), $1, $2, $3, $4, $4)
         ON CONFLICT (booking_id, document_id) WHERE document_id IS NOT NULL DO UPDATE SET note = EXCLUDED.note, removed_at = NULL, removed_by = NULL, updated_by = EXCLUDED.updated_by, updated_at = NOW() RETURNING id`, [bookingId, first, note, who])
      : await client.query("UPDATE travel_register_people SET note = $3, updated_by = $4, updated_at = NOW() WHERE id = $1 AND booking_id = $2 AND document_id IS NULL AND removed_at IS NULL RETURNING id", [personIds[0] ?? null, bookingId, note, who]);
    if (!saved.rows.length) throw new RegisterRefusal("Энэ хүн олдсонгүй. Хуудсыг шинэчилнэ үү.", 409);
    await client.query("UPDATE travel_register_people SET note = '', updated_by = $4, updated_at = NOW() WHERE booking_id = $1 AND note <> '' AND (document_id = ANY($2::bigint[]) OR id = ANY($3::uuid[]))", [bookingId, documentIds.slice(1), first ? personIds : personIds.slice(1), who]);
  });
}

/**
 * Somebody without a photo: a new one, or a change. The browser makes `id`, so a resend is the same person. A note or
 * «явахгүй» that is not given stays as it is: another screen may have written it since. Somebody the contract does not
 * name travels because staff say so (`away` false); about one it names, this alone decides nothing.
 */
export async function savePerson(id: string, bookingId: string, value: unknown, note: string | null, away: boolean | null, who: string): Promise<void> {
  const person = checked(value);
  await inTransaction(async (client) => {
    await claimBooking(client, bookingId, who);
    const saved = await client.query(
      `INSERT INTO travel_register_people (id, booking_id, person, note, away, created_by, updated_by) VALUES ($1, $2, $3::jsonb, COALESCE($4, ''),
         COALESCE($5, CASE WHEN $7 <> '' AND EXISTS (SELECT 1 FROM travel_contracts WHERE id = $2 AND strpos(data->>'touristName', $7) > 0) THEN NULL ELSE FALSE END), $6, $6)
       ON CONFLICT (id) DO UPDATE SET person = EXCLUDED.person, note = COALESCE($4, travel_register_people.note), away = COALESCE($5, travel_register_people.away), updated_by = EXCLUDED.updated_by, updated_at = NOW()
       WHERE travel_register_people.booking_id = EXCLUDED.booking_id AND travel_register_people.document_id IS NULL AND travel_register_people.removed_at IS NULL RETURNING id`, [id, bookingId, JSON.stringify(person), note, away, who, /\d{8}$/.exec(person.register)?.[0] ?? ""]);
    if (!saved.rows.length) throw new RegisterRefusal("Энэ хүнийг хассан байна. Хуудсыг шинэчилнэ үү.", 409);
  });
}

export async function setPersonRemoved(ids: string[], removed: boolean, who: string): Promise<void> {
  await inTransaction(async (client) => {
    const done = await client.query(`UPDATE travel_register_people SET removed_at = ${removed ? "NOW()" : "NULL"}, removed_by = $2 WHERE id = ANY($1::uuid[]) AND document_id IS NULL RETURNING id`, [ids, removed ? who : null]);
    if (!done.rows.length) throw new RegisterRefusal("Энэ хүн олдсонгүй. Хуудсыг шинэчилнэ үү.", 404);
  });
}

/** «Ээжтэйгээ яваа» on a child, or taken back: said on the passport, so «Ирсэн зургууд» goes quiet too. */
export async function settleWithMother(documentIds: number[], on: boolean, who: string): Promise<void> {
  const saved = await setWithMother(documentIds, on, who || "admin");
  if (!saved) throw new RegisterStoreError("no_database");
  if (!saved.length) throw new RegisterRefusal("Паспортын зураг олдсонгүй. Хуудсыг шинэчилнэ үү.", 404);
}

/** A misread passport put right against its photo: the same correction as «Засах» in «Ирсэн зургууд». */
export async function correctPassport(documentId: number, value: unknown, who: string): Promise<void> {
  const person = checked(value);
  const row = (await queryNeon<{ extracted_json: unknown }>(`SELECT d.extracted_json ${DOCUMENTS} AND d.id = $1`, [documentId]))?.rows[0];
  if (!row) throw new RegisterRefusal("Паспортын зураг олдсонгүй. Хуудсыг шинэчилнэ үү.", 404);
  const extracted = record(row.extracted_json);
  const saved = await updateCustomerDocument({
    id: documentId, actor: who || "admin", extractedJson: { ...extracted, passport: {
      ...record(extracted.passport), surname: person.surname, given_name: person.givenName, full_name: [person.surname, person.givenName].filter(Boolean).join(" "), register_number: person.register,
      passport_number: person.passportNumber, date_of_birth: person.birthDate, expiry_date: person.expiryDate, ...(person.sex && { sex: person.sex }), staff_edited: true,
    } },
  });
  if (!saved) throw new RegisterStoreError("no_database");
}

/** A passport from any chat, by name, passport or register number or the sender's name: a wife's phone, a group leader's. */
export async function findPassports(search: string, preview: (id: number) => string): Promise<FoundPassport[]> {
  const query = search.replace(/\s+/g, " ").trim().toUpperCase();
  if (query.length < 3) return [];
  await ensureRegisterSchema();
  const names = new Map((await queryNeon<{ sender_id: string; name: string | null }>(
    "SELECT sender_id, display_name AS name FROM travel_senders WHERE sender_id IN (SELECT sender_id FROM travel_customer_documents WHERE category = 'passport')"))?.rows.map((row) => [row.sender_id, line(row.name, 120)]) ?? []);
  const tokens = query.split(" ");
  const seen = new Set<string>();
  return (await readPassportDocs()).reverse().flatMap((doc) => {
    const { fullName, registerNumber, passportNumber, birthDate } = doc.fields;
    const senderName = names.get(doc.senderId) ?? "";
    const words = [fullName, registerNumber, passportNumber, senderName].join(" ").toUpperCase();
    const key = passportNumber || `${doc.id}`;
    if (!tokens.every((token) => words.includes(token)) || seen.has(key)) return [];
    seen.add(key);
    return [{ documentId: doc.id, senderName, receivedOn: doc.receivedOn, photoUrl: preview(doc.id), name: fullName, register: registerNumber, passportNumber, birthDate }];
  }).slice(0, 30);
}
