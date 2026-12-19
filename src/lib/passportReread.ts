/**
 * «Дахин унших» on a passport card in admin «Ирсэн зургууд»: the stored photo is read once more for the
 * fields staff copy (surname, given name, register number), which photos read before 2026-12-19 were
 * never asked for and about half of them cannot be given from their saved text (passportFields.ts).
 *
 * Spend: one photo read per click, by a signed-in admin, and at most ONE re-read per passport ever
 * (`passport.reread_at` marks it, whether or not anything was found). There is no "re-read all": a run
 * over every old passport would be a bulk model run, which the owner's spend rule does not allow.
 *
 * Only empty fields are filled. What staff typed in «Засах», and everything else on the document, stays.
 */
import { extractImageData, updateCustomerDocument, type CustomerDocument } from "./customerDocuments";
import { readCustomerImage } from "./customerImageStorage";
import { queryNeon } from "./neonDb";

export type RereadOutcome =
  | { outcome: "updated" | "nothing_new"; document: CustomerDocument }
  | { outcome: "not_found" | "not_a_passport" | "already_reread" | "image_unavailable" | "read_failed" };

const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const FILLED_WHEN_EMPTY = ["surname", "given_name", "register_number", "passport_number", "date_of_birth", "expiry_date"] as const;

/** The stored passport data with the newly read fields put where the stored ones were empty. */
export function mergeRereadPassport(
  stored: Record<string, unknown>,
  read: Record<string, unknown>,
  at: string,
): { passport: Record<string, unknown>; filled: string[] } {
  const passport: Record<string, unknown> = { ...stored, reread_at: at };
  const filled: string[] = [];
  for (const key of FILLED_WHEN_EMPTY) {
    const value = text(read[key]);
    if (value && !text(stored[key])) {
      passport[key] = value;
      filled.push(key);
    }
  }
  return { passport, filled };
}

type Deps = {
  readImage: (url: string) => Promise<{ buffer: Buffer; mimeType: string } | null>;
  readFields: (image: { buffer: Buffer; mimeType: string; hash: string }) => Promise<Record<string, unknown>>;
};

async function storedImage(url: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const blob = await readCustomerImage(url);
  if (!blob || blob.statusCode !== 200 || !blob.stream) return null;
  const buffer = Buffer.from(await new Response(blob.stream as ReadableStream).arrayBuffer());
  return buffer.length ? { buffer, mimeType: blob.blob.contentType || "" } : null;
}

const liveDeps: Deps = {
  readImage: storedImage,
  readFields: async (image) => (await extractImageData(image)).extracted,
};

export async function rereadPassport(id: number, deps: Deps = liveDeps): Promise<RereadOutcome> {
  const found = await queryNeon<CustomerDocument>(
    `SELECT * FROM travel_customer_documents WHERE id = $1 AND retention_hidden_at IS NULL LIMIT 1`,
    [id],
  );
  const doc = found?.rows?.[0];
  if (!doc) return { outcome: "not_found" };
  if (doc.category !== "passport") return { outcome: "not_a_passport" };
  const extracted = record(doc.extracted_json);
  const stored = record(extracted.passport);
  if (text(stored.reread_at)) return { outcome: "already_reread" };
  if (!doc.stored_url || !(doc.mime_type || "").toLowerCase().startsWith("image/")) return { outcome: "image_unavailable" };

  const image = await deps.readImage(doc.stored_url).catch(() => null);
  if (!image) return { outcome: "image_unavailable" };
  // The model did not answer, or answered without passport data (no credit, timeout, a refusal): nothing
  // is marked, so the button works again later.
  const answer = await deps.readFields({ buffer: image.buffer, mimeType: image.mimeType || doc.mime_type, hash: doc.image_sha256 }).catch(() => null);
  const read = record(answer?.passport);
  if (!Object.keys(read).length) return { outcome: "read_failed" };
  const { passport, filled } = mergeRereadPassport(stored, read, new Date().toISOString());
  const updated = await updateCustomerDocument({ id, extractedJson: { ...extracted, passport }, actor: "admin_reread" });
  if (!updated) return { outcome: "not_found" };
  return { outcome: filled.length ? "updated" : "nothing_new", document: updated };
}
