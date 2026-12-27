/**
 * Several passports in one photo: two booklets held together, or a screenshot with a few pictures. The reader gives every
 * page and where it lies; the photo stays with the first person and is shown cut to their page (`photo_cut`), and everybody
 * else becomes a document of their own with their own piece of the photo. So the register, the insurance list and the
 * arrival card see one person for one document, as with any other photo. No model call here.
 */
import { randomUUID, createHash } from "node:crypto";
import type { CustomerDocument } from "./customerDocuments";
import { storeCustomerImage } from "./customerImageStorage";
import { queryNeon } from "./neonDb";
import { logInfo, logWarn } from "./observability";

/** Left, top, right, bottom, as parts of the whole photo between 0 and 1. */
export type Cut = [number, number, number, number];
type Fields = Record<string, unknown>;
export type Page = { passport: Fields; cut: Cut | null };

const MOST = 8, SMALLEST = 0.1;
const record = (value: unknown): Fields => (value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {});
const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
const numberOf = (passport: Fields) => text(passport.passport_number).replace(/\s+/g, "").toUpperCase();

export function cutFrom(value: unknown): Cut | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const read = value.map(Number);
  if (read.some((part) => !Number.isFinite(part) || part < 0)) return null;
  // Some readers answer in percent or thousandths.
  const most = Math.max(...read), scale = most <= 1.05 ? 1 : most <= 100 ? 100 : 1000;
  const [left, top, right, bottom] = read.map((part) => Math.min(1, part / scale));
  return right - left >= SMALLEST && bottom - top >= SMALLEST ? [left, top, right, bottom] : null;
}

/** Each page's piece reaches to the middle of the gap beside its neighbour and otherwise to the edge: a place read a little wrong cuts nobody's page. */
export function cutsFor(places: Cut[]): Array<Cut | null> {
  return places.map((me, at) => {
    const cut: Cut = [0, 0, 1, 1];
    places.forEach((other, i) => {
      if (i === at) return;
      const over = (a: number) => Math.min(me[a + 2], other[a + 2]) - Math.max(me[a], other[a]);
      const axis = over(1) <= over(0) ? 1 : 0;
      if (other[axis] + other[axis + 2] < me[axis] + me[axis + 2]) cut[axis] = Math.max(cut[axis], (other[axis + 2] + me[axis]) / 2);
      else cut[axis + 2] = Math.min(cut[axis + 2], (me[axis + 2] + other[axis]) / 2);
    });
    return cutFrom(cut);
  });
}

/** What one reading holds, a page for each passport. `keep`: the number the document has already, whose page then comes first. */
export function takeApart(extracted: Fields | null | undefined, keep = ""): Page[] {
  const source = record(extracted), pages: Page[] = [];
  for (const value of [source.passport, ...(Array.isArray(source.more_passports) ? source.more_passports : [])]) {
    const { place, ...passport } = record(value), number = numberOf(passport);
    // A second page without its number or name is a cover, a visa page or the same passport once more.
    if (pages.length && (!/\d{6}/.test(number) || !(text(passport.surname) || text(passport.full_name)) || pages.some((page) => numberOf(page.passport) === number))) continue;
    if (pages.length < MOST) pages.push({ passport, cut: cutFrom(place) });
  }
  const cuts = pages.length > 1 && pages.every((page) => page.cut) ? cutsFor(pages.map((page) => page.cut!)) : [];
  pages.forEach((page, i) => { page.cut = cuts[i] ?? null; });
  const mine = keep ? pages.findIndex((page) => numberOf(page.passport) === keep.replace(/\s+/g, "").toUpperCase()) : 0;
  return mine > 0 ? [pages[mine], ...pages.filter((_, i) => i !== mine)] : pages;
}

export async function cropPhoto(photo: Buffer, cut: Cut | null): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  if (!cut) return sharp(photo).jpeg({ quality: 92 }).toBuffer();
  const { width = 0, height = 0 } = await sharp(photo).metadata();
  const [left, top] = [Math.floor(cut[0] * width), Math.floor(cut[1] * height)];
  return sharp(photo).extract({ left, top, width: Math.max(1, Math.min(width - left, Math.ceil((cut[2] - cut[0]) * width))), height: Math.max(1, Math.min(height - top, Math.ceil((cut[3] - cut[1]) * height))) }).jpeg({ quality: 92 }).toBuffer();
}

const deps = { store: storeCustomerImage };
export const setPassportSplitDepsForTests = (next: Partial<typeof deps>) => Object.assign(deps, next);

/** The others of the photo, a document for each. Safe to run again: whoever is there already is left alone. Returns how many were added. */
export async function saveOtherPassports(doc: Pick<CustomerDocument, "id">, photo: Buffer, others: Page[]): Promise<number> {
  let added = 0;
  for (const { passport, cut } of others) {
    try {
      const name = [text(passport.surname), text(passport.given_name)].filter(Boolean).join(" ") || text(passport.full_name);
      const known = await queryNeon("SELECT 1 FROM travel_customer_documents WHERE extracted_json->>'split_from' = $1 AND extracted_json->'passport'->>'passport_number' = $2 LIMIT 1", [String(doc.id), text(passport.passport_number)]);
      if (!known || known.rows.length) continue;
      const piece = await cropPhoto(photo, cut), hash = createHash("sha256").update(piece).update(cut ? "" : numberOf(passport)).digest("hex");
      const url = await deps.store(piece, "image/jpeg", randomUUID());
      const extracted = { category: "passport", summary: `Нэг зураг дээр байсан өөр хүний паспорт: ${name}, ${text(passport.passport_number)}.`, passport, split_from: doc.id, needs_human_review: true };
      const saved = await queryNeon(
        `INSERT INTO travel_customer_documents (platform, sender_id, page_id, source_url, stored_url, image_sha256, mime_type, category, extracted_json, confidence, auto_action, status, received_at, updated_at)
         SELECT platform, sender_id, page_id, '', $2, $3, 'image/jpeg', 'passport', $4::jsonb, confidence, 'passport_split', 'needs_review', COALESCE(received_at, created_at), NOW() FROM travel_customer_documents WHERE id = $1
         ON CONFLICT (sender_id, image_sha256) WHERE image_sha256 <> '' DO NOTHING RETURNING id`, [doc.id, url, hash, JSON.stringify(extracted)]);
      if (saved?.rows.length) added += 1;
    } catch (error) {
      logWarn("passport_split.failed", { documentId: doc.id, message: error instanceof Error ? error.name : "unknown" });
    }
  }
  if (added) logInfo("passport_split.added", { documentId: doc.id, added });
  return added;
}
