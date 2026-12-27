/** What is already settled about a family's China arrival card, the same on every staff computer. One word for a booking and its departure day; a moved trip asks again. */
import { queryNeon } from "../neonDb";

/** «filed»: the card is signed and sent to China. «sent»: the family has its QR codes, given by hand. «own»: they made the card themselves. */
export const ARRIVAL_MARKS = ["filed", "sent", "own"] as const;
export type ArrivalMark = (typeof ARRIVAL_MARKS)[number];

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS travel_arrival_marks (
    booking_id UUID NOT NULL,
    start_day DATE NOT NULL,
    mark TEXT NOT NULL CHECK (mark IN ('filed', 'sent', 'own')),
    marked_by TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (booking_id, start_day)
  );`;
let ready: Promise<unknown> | null = null;
const ensureSchema = () => (ready ??= queryNeon(SCHEMA).catch((error) => { ready = null; throw error; }));

export async function setArrivalMark(bookingId: string, startDay: string, mark: ArrivalMark | null, who: string): Promise<boolean> {
  await ensureSchema();
  const saved = mark === null
    ? await queryNeon("DELETE FROM travel_arrival_marks WHERE booking_id = $1 AND start_day = $2", [bookingId, startDay])
    // «filed» comes by itself after signing and never takes back what a person said.
    : await queryNeon(`INSERT INTO travel_arrival_marks (booking_id, start_day, mark, marked_by) VALUES ($1, $2, $3, $4)
        ON CONFLICT (booking_id, start_day) DO UPDATE SET mark = CASE WHEN EXCLUDED.mark = 'filed' THEN travel_arrival_marks.mark ELSE EXCLUDED.mark END, marked_by = EXCLUDED.marked_by, updated_at = NOW()`, [bookingId, startDay, mark, who]);
  return saved !== null;
}

/** By booking and day: «<booking> <YYYY-MM-DD>». */
export async function arrivalMarks(bookingIds: string[]): Promise<Map<string, ArrivalMark>> {
  await ensureSchema();
  const found = bookingIds.length ? await queryNeon<{ booking_id: string; day: string; mark: ArrivalMark }>("SELECT booking_id, to_char(start_day, 'YYYY-MM-DD') AS day, mark FROM travel_arrival_marks WHERE booking_id = ANY($1::uuid[])", [bookingIds]) : null;
  return new Map(found?.rows.map((row) => [`${row.booking_id} ${row.day}`, row.mark]));
}
