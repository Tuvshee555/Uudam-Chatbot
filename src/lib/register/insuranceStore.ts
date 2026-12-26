/** Who was sent to the insurer, and the return days it needs. Nothing is sent from here: staff copy the list into their own chat. Nothing is deleted either. */
import { line, record, RegisterRefusal } from "./base";
import { dayFrom, isReturn } from "./money";
import { claimBooking, inTransaction, uuidFrom } from "./store";

const MOST = 400;
type Sent = { id: string; bookingId: string; personKey: string; name: string; passport: string; birthDate: string; start: string | null; back: string | null };
/** What the screen showed when the button was pressed: that is what the insurer was given, also when somebody corrects a passport in the same minute. */
function sentFrom(value: unknown): Sent[] {
  const list = Array.isArray(value) ? value.map(record) : [];
  if (!list.length || list.length > MOST) throw new RegisterRefusal("Хүнээ сонгоно уу.");
  return list.map((item) => {
    const [id, bookingId] = [uuidFrom(item.id), uuidFrom(item.bookingId)];
    const personKey = line(item.key, 80);
    if (!id || !bookingId || !personKey) throw new RegisterRefusal("Хүсэлт буруу байна. Хуудсыг шинэчилнэ үү.");
    const start = dayFrom(item.start), back = dayFrom(item.back);
    if (start && back && !isReturn(start, back)) throw new RegisterRefusal("Ирэх өдөр буруу байна.");
    return { id, bookingId, personKey, name: line(item.name, 160), passport: line(item.passport, 20).toUpperCase(), birthDate: dayFrom(item.birthDate, 1900) ?? "", start, back };
  });
}

/** «Илгээсэн», or already insured (`done`). The same press sent twice is one mark; an older mark of the same person gives way to this one. */
export async function markInsurance(value: unknown, done: boolean, who: string): Promise<void> {
  const people = sentFrom(value);
  await inTransaction(async (client) => {
    for (const bookingId of new Set(people.map((person) => person.bookingId))) await claimBooking(client, bookingId, who);
    for (const person of people) {
      if ((await client.query("SELECT 1 FROM travel_register_insurance WHERE id = $1", [person.id])).rows.length) continue;
      await client.query("UPDATE travel_register_insurance SET removed_at = NOW(), removed_by = $4 WHERE booking_id = $1 AND removed_at IS NULL AND (person_key = $2 OR (passport <> '' AND passport = $3))", [person.bookingId, person.personKey, person.passport, who]);
      await client.query(
        `INSERT INTO travel_register_insurance (id, booking_id, person_key, name, passport, birth_date, start_day, back_day, sent_by, done_by, done_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8::date, $9, CASE WHEN $10 THEN $9 END, CASE WHEN $10 THEN NOW() END)`,
        [person.id, person.bookingId, person.personKey, person.name, person.passport, person.birthDate, person.start, person.back, who, done]);
    }
  });
}

const idsOf = (value: unknown): string[] => {
  const ids = (Array.isArray(value) ? value : []).map(uuidFrom);
  if (!ids.length || ids.length > MOST * 2 || ids.includes(null)) throw new RegisterRefusal("Хүсэлт буруу байна. Хуудсыг шинэчилнэ үү.");
  return ids as string[];
};
/** The insurance came back made, or that was pressed by mistake. */
export async function setInsured(value: unknown, done: boolean, who: string): Promise<void> {
  const ids = idsOf(value);
  await inTransaction(async (client) => {
    const saved = await client.query(`UPDATE travel_register_insurance SET done_at = ${done ? "COALESCE(done_at, NOW())" : "NULL"}, done_by = $2 WHERE id = ANY($1::uuid[]) AND removed_at IS NULL RETURNING id`, [ids, done ? who : null]);
    if (!saved.rows.length) throw new RegisterRefusal("Энэ хүний даатгал өөрчлөгдсөн байна. Шинэчилж харна уу.", 409);
  });
}
/** It was not sent after all, or the insurer knows that this person is not going. */
export async function removeMarks(value: unknown, who: string): Promise<void> {
  const ids = idsOf(value);
  await inTransaction(async (client) => { await client.query("UPDATE travel_register_insurance SET removed_at = NOW(), removed_by = $2 WHERE id = ANY($1::uuid[]) AND removed_at IS NULL", [ids, who]); });
}

/** The day a trip is back, for all of its bookings at once. `start`: the departure on the screen; a booking moved to another day is asked again. */
export async function saveReturnDay(bookings: unknown, start: unknown, day: unknown, who: string): Promise<void> {
  const ids = idsOf(bookings), from = dayFrom(start), back = day === null ? null : dayFrom(day);
  if (!from || (day !== null && (!back || !isReturn(from, back)))) throw new RegisterRefusal("Ирэх өдөр буруу байна.");
  await inTransaction(async (client) => {
    for (const id of ids) {
      await claimBooking(client, id, who);
      await client.query("UPDATE travel_register SET details = details || $2::jsonb, updated_by = $3, updated_at = NOW() WHERE id = $1", [id, JSON.stringify({ returnDate: back, returnFor: back && from }), who]);
    }
  });
}
