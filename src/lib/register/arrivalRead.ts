/**
 * A third reading of a passport photo for the China arrival card: only when our stored reading and the Chinese site's
 * reading differ, or one of them has nothing. The strong model reads the photo turned upright, enlarged and sharpened.
 *
 * Spend: one model call per try, started by a signed-in admin's card. The answer is kept with the photo and given again
 * for nothing; at most READ_TRIES tries for a photo and DAILY_READS a day for everybody, both counted in the database.
 */
import { extractImageData } from "../customerDocuments";
import { readCustomerImage } from "../customerImageStorage";
import { queryNeon } from "../neonDb";
import { logWarn } from "../observability";
import { passportFields } from "../passportFields";
import { cropPhoto, cutFrom, type Cut } from "../passportSplit";
import { expectOf, type Expect } from "./arrivalPack";
import { dayFrom } from "./money";

export const READ_TRIES = 2, DAILY_READS = 60;
export type ArrivalReadResult = { outcome: "read"; expect: Expect; cached: boolean } | { outcome: "not_found" | "daily_limit" | "tried" | "unread" };

const PLACE = `(extracted_json->'arrival_read')`, TRIES = `COALESCE((${PLACE}->>'tries')::int, 0)`, AT = `(${PLACE}->>'at')::timestamptz`;
/** What the card needs from a reading, or null when anything in it is missing or in doubt. `doubtful`: a whole reading with a doubt counts too, where it is only compared and staff decide. */
export function expectFromReading(passport: unknown, doubtful = false): Expect | null {
  const fields = passportFields({ passport: passport as Record<string, unknown> });
  return expectOf({ surname: fields.surname, givenName: fields.givenName, passportNumber: fields.passportNumber, birthDate: dayFrom(fields.birthDate, 1900) ?? "", sex: fields.sex, unsure: doubtful ? [] : fields.doubts.filter((doubt) => doubt !== "register") });
}

async function clearPhoto(url: string, cut: Cut | null): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const blob = await readCustomerImage(url);
  if (!blob || blob.statusCode !== 200 || !blob.stream) return null;
  const whole = Buffer.from(await new Response(blob.stream as ReadableStream).arrayBuffer()), buffer = cut ? await cropPhoto(whole, cut) : whole;
  const sharp = (await import("sharp")).default;
  return { buffer: await sharp(buffer).rotate().resize(1568, 1568, { fit: "inside" }).normalise().sharpen().jpeg({ quality: 92 }).toBuffer(), mimeType: "image/jpeg" };
}
const deps = { photo: clearPhoto, read: async (image: { buffer: Buffer; mimeType: string }) => (await extractImageData({ ...image, hash: "" }, undefined, "arrival_card.read")).extracted.passport as unknown };
export const setArrivalReadDepsForTests = (next: Partial<typeof deps>) => Object.assign(deps, next);

export async function readForArrival(documentId: number): Promise<ArrivalReadResult> {
  const doc = (await queryNeon<{ stored_url: string; cut: unknown; kept: { expect?: Expect; tries?: number } | null }>(
    `SELECT stored_url, extracted_json->'photo_cut' AS cut, ${PLACE} AS kept FROM travel_customer_documents WHERE id = $1 AND category = 'passport' AND retention_hidden_at IS NULL AND mime_type LIKE 'image/%'`, [documentId]))?.rows[0];
  if (!doc?.stored_url) return { outcome: "not_found" };
  if (doc.kept?.expect) return { outcome: "read", expect: doc.kept.expect, cached: true };
  const image = await deps.photo(doc.stored_url, cutFrom(doc.cut)).catch(() => null);
  if (!image) return { outcome: "not_found" };
  const used = (await queryNeon<{ n: string }>(`SELECT COALESCE(SUM(${TRIES}), 0)::text AS n FROM travel_customer_documents WHERE category = 'passport' AND ${AT} > NOW() - INTERVAL '24 hours'`))?.rows[0];
  // No answer from the database: the limit cannot be checked, so nothing is spent.
  if (!used || Number(used.n) >= DAILY_READS) return { outcome: "daily_limit" };
  const claimed = await queryNeon<{ id: string }>(
    `UPDATE travel_customer_documents SET extracted_json = extracted_json || jsonb_build_object('arrival_read', jsonb_build_object('tries', ${TRIES} + 1, 'at', NOW()::text))
      WHERE id = $1 AND ${TRIES} < $2 AND (${AT} IS NULL OR ${AT} < NOW() - INTERVAL '40 seconds') RETURNING id`, [documentId, READ_TRIES]);
  if (!claimed?.rows.length) return { outcome: "tried" };
  const expect = expectFromReading(await deps.read(image).catch((error) => { logWarn("arrival_read.failed", { message: error instanceof Error ? error.name : "unknown" }); return null; }));
  if (!expect) return { outcome: "unread" };
  await queryNeon(`UPDATE travel_customer_documents SET extracted_json = jsonb_set(extracted_json, '{arrival_read,expect}', $2::jsonb) WHERE id = $1 AND ${PLACE} IS NOT NULL`, [documentId, JSON.stringify(expect)]);
  return { outcome: "read", expect, cached: false };
}

/** Of these photos, those whose stored reading the passport's own check digits prove, or staff corrected by the photo. */
export async function provenDocuments(ids: number[]): Promise<Set<number>> {
  const { cardReadingProven, passportReadingProven } = await import("../passportFields");
  const rows = ids.length ? (await queryNeon<{ id: string; passport: Record<string, unknown> | null }>("SELECT id, extracted_json->'passport' AS passport FROM travel_customer_documents WHERE id = ANY($1::bigint[])", [ids]))?.rows ?? [] : [];
  return new Set(rows.filter(({ passport }) => passport && (passport.staff_edited === true || passportReadingProven(passport) || cardReadingProven(passport))).map((row) => Number(row.id)));
}
