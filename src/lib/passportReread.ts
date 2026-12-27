/**
 * Reading a stored passport photo once more (admin «Ирсэн зургууд»): for the fields staff copy, which photos
 * read before 2026-12-19 were never asked for, and for the bottom lines whose check digits prove the numbers
 * and dates (passportFields.ts, readMrz). The old reader wrote some names in Cyrillic and some years wrong.
 *
 * Spend: started only by a signed-in admin, for one card or for the incomplete ones on screen (the owner asked
 * for that on 2026-12-19, "fix all of them"); the screen says the count and cost first. Limits in the database,
 * so they hold for both bots and every server: one finished re-read per passport, REREAD_MAX_TRIES tries if the
 * model fails, DAILY_TRIES tries in 24 hours.
 *
 * Cost (owner, 2026-12-19: "im all about the reducing the cost"): the cheap model reads first, at about a twentieth
 * of the price. Its answer is kept only when the passport proves it (passportReadingProven); otherwise the stronger
 * model reads the same photo once. So one try is at most two calls, at most one of them on the stronger model.
 *
 * The new reading replaces the old one where it found something; a field it could not read keeps its old value.
 * Another person's passport found in the same photo becomes a document of its own (passportSplit.ts).
 * A passport staff typed into in «Засах» is never re-read. The audit table keeps the values from before.
 */
import { claudeEnabled, claudeFastModel } from "./anthropicChat";
import { extractImageData, updateCustomerDocument, type CustomerDocument } from "./customerDocuments";
import { readCustomerImage } from "./customerImageStorage";
import { queryNeon } from "./neonDb";
import { mentionsSeveral, passportReadingProven, REREAD_MAX_TRIES } from "./passportFields";
import { cropPhoto, cutFrom, saveOtherPassports, takeApart, type Page } from "./passportSplit";

export type RereadOutcome =
  | { outcome: "updated" | "nothing_new"; document: CustomerDocument; /** People found in the same photo and added. */ added?: number }
  | { outcome: "not_found" | "not_a_passport" | "already_reread" | "too_soon" | "daily_limit" | "image_unavailable" | "read_failed" };

export const DAILY_TRIES = 150;

const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const READ_FIELDS = ["surname", "given_name", "full_name", "register_number", "passport_number", "date_of_birth", "expiry_date", "nationality", "sex", "mrz"] as const;

/** The stored passport data with every field the new reading found; `changed` lists those that differ. */
export function mergeRereadPassport(
  stored: Record<string, unknown>,
  read: Record<string, unknown>,
  at: string,
): { passport: Record<string, unknown>; changed: string[] } {
  const passport: Record<string, unknown> = { ...stored, reread_at: at };
  const changed: string[] = [];
  for (const key of READ_FIELDS) {
    const value = text(read[key]);
    if (!value || value === text(stored[key])) continue;
    passport[key] = value;
    changed.push(key);
  }
  return { passport, changed };
}

type Image = { buffer: Buffer; mimeType: string };
export type RereadDeps = {
  load: (id: number) => Promise<CustomerDocument | null>;
  /** Counts this try against the limits; "claimed" only when the model may be called. */
  claim: (id: number) => Promise<"claimed" | "too_soon" | "daily_limit">;
  readImage: (url: string) => Promise<Image | null>;
  /** The cheap first reading; null when there is no cheap model to ask. */
  readFast: (image: Image & { hash: string }) => Promise<Record<string, unknown> | null>;
  readFields: (image: Image & { hash: string }) => Promise<Record<string, unknown>>;
  save: (id: number, extracted: Record<string, unknown>) => Promise<CustomerDocument | null>;
  saveOthers: (doc: CustomerDocument, photo: Buffer, others: Page[]) => Promise<number>;
};

async function storedImage(url: string): Promise<Image | null> {
  const blob = await readCustomerImage(url);
  if (!blob || blob.statusCode !== 200 || !blob.stream) return null;
  const buffer = Buffer.from(await new Response(blob.stream as ReadableStream).arrayBuffer());
  return buffer.length ? { buffer, mimeType: blob.blob.contentType || "" } : null;
}

const TRIES = `COALESCE((extracted_json->'passport'->>'reread_tries')::int, 0)`;
const TRIED_AT = `(extracted_json->'passport'->>'reread_tried_at')::timestamptz`;

async function claimTry(id: number): Promise<"claimed" | "too_soon" | "daily_limit"> {
  const used = await queryNeon<{ tries: string }>(
    `SELECT COALESCE(SUM(${TRIES}), 0)::text AS tries FROM travel_customer_documents
     WHERE category = 'passport' AND ${TRIED_AT} > NOW() - INTERVAL '24 hours'`,
  );
  // No answer from the database: the limit cannot be checked, so nothing is spent.
  if (!used?.rows?.[0] || Number(used.rows[0].tries) >= DAILY_TRIES) return "daily_limit";
  const claimed = await queryNeon<{ id: number }>(
    `UPDATE travel_customer_documents
     SET extracted_json = jsonb_set(extracted_json, '{passport}', COALESCE(extracted_json->'passport', '{}'::jsonb)
       || jsonb_build_object('reread_tries', ${TRIES} + 1, 'reread_tried_at', NOW()::text))
     WHERE id = $1 AND category = 'passport' AND ${TRIES} < $2
       AND (${TRIED_AT} IS NULL OR ${TRIED_AT} < NOW() - INTERVAL '60 seconds')
     RETURNING id`,
    [id, REREAD_MAX_TRIES],
  );
  return claimed?.rows?.length ? "claimed" : "too_soon";
}

async function loadDocument(id: number): Promise<CustomerDocument | null> {
  const found = await queryNeon<CustomerDocument>(
    `SELECT * FROM travel_customer_documents WHERE id = $1 AND retention_hidden_at IS NULL LIMIT 1`,
    [id],
  );
  return found?.rows?.[0] ?? null;
}

const liveDeps: RereadDeps = {
  load: loadDocument,
  claim: claimTry,
  readImage: storedImage,
  readFast: async (image) => (claudeEnabled()
    ? (await extractImageData(image, undefined, "customer_documents.reread", claudeFastModel())).extracted : null),
  readFields: async (image) => (await extractImageData(image, undefined, "customer_documents.reread")).extracted,
  save: (id, extractedJson) => updateCustomerDocument({ id, extractedJson, actor: "admin_reread" }),
  saveOthers: saveOtherPassports,
};

export async function rereadPassport(id: number, deps: RereadDeps = liveDeps): Promise<RereadOutcome> {
  const doc = await deps.load(id);
  if (!doc) return { outcome: "not_found" };
  if (doc.category !== "passport") return { outcome: "not_a_passport" };
  const before = record(record(doc.extracted_json).passport);
  if (text(before.reread_at) || before.staff_edited === true || Number(before.reread_tries || 0) >= REREAD_MAX_TRIES) return { outcome: "already_reread" };
  if (!doc.stored_url || !(doc.mime_type || "").toLowerCase().startsWith("image/")) return { outcome: "image_unavailable" };
  const stored_cut = cutFrom(record(doc.extracted_json).photo_cut);
  const image = await deps.readImage(doc.stored_url).then(async (whole) => (whole && stored_cut ? { buffer: await cropPhoto(whole.buffer, stored_cut), mimeType: "image/jpeg" } : whole)).catch(() => null);
  if (!image) return { outcome: "image_unavailable" };

  const claim = await deps.claim(id);
  if (claim !== "claimed") return { outcome: claim };
  // No answer, or one without passport data (no credit, timeout, refusal): not marked as done, so it can be tried again.
  const photo = { ...image, mimeType: image.mimeType || doc.mime_type, hash: doc.image_sha256 };
  const number = text(before.passport_number), quick = takeApart(await deps.readFast(photo).catch(() => null), number);
  // The cheap reader may see one person where the first reading named two.
  const enough = (quick.length > 1 || !mentionsSeveral(doc.extracted_json)) && quick.every((page, i) => passportReadingProven(page.passport, i ? {} : before));
  const [mine, ...others] = enough ? quick : takeApart(await deps.readFields(photo).catch(() => null), number);
  const read = mine.passport;
  if (!Object.keys(read).length) return { outcome: "read_failed" };

  // Loaded again: the claim wrote to it, and staff may have saved «Засах» while the model was reading.
  const current = await deps.load(id);
  if (!current) return { outcome: "not_found" };
  const extracted = record(current.extracted_json);
  const stored = record(extracted.passport);
  if (stored.staff_edited === true) return { outcome: "nothing_new", document: current };
  const { passport, changed } = mergeRereadPassport(stored, read, new Date().toISOString());
  const updated = await deps.save(id, { ...extracted, passport, ...(mine.cut && !stored_cut && { photo_cut: mine.cut }) });
  if (!updated) return { outcome: "not_found" };
  const added = others.length ? await deps.saveOthers(updated, image.buffer, others) : 0;
  return { outcome: changed.length || added ? "updated" : "nothing_new", document: updated, ...(added && { added }) };
}
