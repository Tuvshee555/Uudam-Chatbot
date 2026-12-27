/**
 * A passport photo that did not come through the bot (Viber, the office), added to a booking from the arrival-card panel.
 * It becomes an ordinary customer document, so the register, the insurance list and the card all have it. Read once by the
 * image model; at most DAILY_UPLOADS a day for everybody, counted in the database. The same photo again costs nothing.
 *
 * `lookAtPassport` is for travellers of another company, who are in no booking here: the photo is read for the card and
 * nothing about it is kept but its fingerprint, for the limit.
 */
import { createHash, randomUUID } from "node:crypto";
import { claudeEnabled, claudeFastModel } from "../anthropicChat";
import { extractImageData } from "../customerDocuments";
import { storeCustomerImage } from "../customerImageStorage";
import { queryNeon } from "../neonDb";
import { logInfo, logWarn } from "../observability";
import { cardReadingProven, mentionsSeveral, passportReadingProven } from "../passportFields";
import { saveOtherPassports, takeApart, type Cut } from "../passportSplit";
import type { Expect } from "./arrivalPack";
import { expectFromReading } from "./arrivalRead";
import { MAX_PICTURE_BYTES } from "./arrivalSend";
import { RegisterRefusal, RegisterStoreError } from "./base";
import { STAFF_SENDER } from "./leaving";
import { placePassport } from "./peopleStore";
import { readBookings } from "./store";

export const DAILY_UPLOADS = 100, DAILY_LOOKS = 120, LOOK_TRIES = 3;
type Reading = Record<string, unknown>;
/**
 * The cheap model reads first, at about a twentieth of the price. Its answer counts only when the passport's own check
 * digits prove every page of it; otherwise the strong model reads the photo once.
 */
export async function readCheapFirst(cheap: () => Promise<Reading | null>, strong: () => Promise<Reading>): Promise<Reading> {
  const quick = await cheap().catch(() => null);
  return quick && !(takeApart(quick).length < 2 && mentionsSeveral(quick)) && takeApart(quick).every((page) => passportReadingProven(page.passport)) ? quick : strong();
}
const deps = {
  store: storeCustomerImage,
  read: (buffer: Buffer, hash: string) => {
    const read = async (model?: string) => (await extractImageData({ buffer, mimeType: "image/jpeg", hash }, undefined, "arrival_card.upload", model)).extracted as Reading;
    return readCheapFirst(async () => (claudeEnabled() ? read(claudeFastModel()) : null), () => read());
  },
};
export const setArrivalUploadDepsForTests = (next: Partial<typeof deps>) => Object.assign(deps, next);

const isJpeg = (picture: Buffer) => picture.length >= 4 && picture[0] === 0xff && picture[1] === 0xd8 && picture.length <= MAX_PICTURE_BYTES;

const LOOKS = `
  CREATE TABLE IF NOT EXISTS travel_arrival_looks (
    image_sha256 TEXT PRIMARY KEY, tries INT NOT NULL DEFAULT 1, looked_by TEXT NOT NULL DEFAULT '', at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`;
let looksReady: Promise<unknown> | null = null;

export type Looked = { name: string; expect: Expect | null; /** The passport's check digits agree, so a site that read otherwise is wrong. */ proven: boolean; cut: Cut | null };
/** Everybody whose passport is in the photo. `expect` is empty when a field is missing; the site reads the photo as well and staff settle a difference. */
export async function lookAtPassport(picture: Buffer, who: string): Promise<Looked[]> {
  if (!isJpeg(picture)) throw new RegisterRefusal("Зураг буруу байна.");
  await (looksReady ??= queryNeon(LOOKS).catch((error) => { looksReady = null; throw error; }));
  const hash = createHash("sha256").update(picture).digest("hex");
  const used = (await queryNeon<{ n: string }>("SELECT COALESCE(SUM(tries), 0)::text AS n FROM travel_arrival_looks WHERE at > NOW() - INTERVAL '24 hours'"))?.rows[0];
  if (!used || Number(used.n) >= DAILY_LOOKS) throw new RegisterRefusal("Өнөөдөр хэт олон зураг уншууллаа. Маргааш үргэлжлүүлнэ үү.", 429);
  const claimed = await queryNeon(`INSERT INTO travel_arrival_looks (image_sha256, looked_by) VALUES ($1, $2)
    ON CONFLICT (image_sha256) DO UPDATE SET tries = travel_arrival_looks.tries + 1, at = NOW(), looked_by = EXCLUDED.looked_by WHERE travel_arrival_looks.tries < $3 RETURNING image_sha256`, [hash, who, LOOK_TRIES]);
  if (!claimed?.rows.length) throw new RegisterRefusal("Энэ зургийг хэд хэдэн удаа уншуулсан байна.", 429);
  const read = await deps.read(picture, hash).catch((error) => { logWarn("arrival_look.read_failed", { message: error instanceof Error ? error.name : "unknown" }); throw new RegisterRefusal("AI одоо хариу өгөхгүй байна.", 503); });
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  return takeApart(read).filter(({ passport }) => /\d{6}/.test(text(passport.passport_number)))
    .map(({ passport, cut }) => ({ name: [text(passport.surname), text(passport.given_name)].filter(Boolean).join(" ").toUpperCase(), expect: expectFromReading(passport, true), proven: cardReadingProven(passport), cut }));
}

/** Returns how many people the photo held. */
export async function uploadPassport(bookingId: string, picture: Buffer, who: string): Promise<number> {
  if (!isJpeg(picture)) throw new RegisterRefusal("Зураг буруу байна.");
  const booking = (await readBookings(false)).find((one) => one.id === bookingId);
  if (!booking || booking.cancelled || booking.contractDeleted) throw new RegisterRefusal("Энэ айл «Бүртгэл»-д алга.", 404);
  const sender = booking.senderId ?? `${STAFF_SENDER}${bookingId}`, hash = createHash("sha256").update(picture).digest("hex");
  let id = Number((await queryNeon<{ id: string }>("SELECT id FROM travel_customer_documents WHERE sender_id = $1 AND image_sha256 = $2 AND category = 'passport' AND retention_hidden_at IS NULL LIMIT 1", [sender, hash]))?.rows[0]?.id ?? 0);
  if (!id) {
    const used = (await queryNeon<{ n: string }>("SELECT COUNT(*)::text AS n FROM travel_customer_documents WHERE auto_action = 'staff_upload' AND created_at > NOW() - INTERVAL '24 hours'"))?.rows[0];
    if (!used || Number(used.n) >= DAILY_UPLOADS) throw new RegisterRefusal("Өнөөдөр хэт олон зураг орууллаа. Маргааш үргэлжлүүлнэ үү.", 429);
    // Without an answer from the model the photo is kept all the same: the Chinese site reads it too.
    const read = await deps.read(picture, hash).catch((error) => { logWarn("arrival_upload.read_failed", { message: error instanceof Error ? error.name : "unknown" }); return null; });
    const [mine, ...others] = takeApart(read);
    if (read && !/\d{6}/.test(String(mine.passport.passport_number ?? ""))) throw new RegisterRefusal("Энэ зураг дээр паспорт уншигдсангүй. Илүү тод зураг оруулна уу.", 422);
    const url = await deps.store(picture, "image/jpeg", randomUUID());
    const { more_passports: _others, ...rest } = read ?? {}; void _others;
    const saved = await queryNeon<{ id: string }>(
      `INSERT INTO travel_customer_documents (platform, sender_id, stored_url, image_sha256, mime_type, category, extracted_json, auto_action, status, received_at)
       VALUES ($1, $2, $3, $4, 'image/jpeg', 'passport', $5::jsonb, 'staff_upload', 'needs_review', NOW())
       ON CONFLICT (sender_id, image_sha256) WHERE image_sha256 <> '' DO UPDATE SET category = 'passport', stored_url = EXCLUDED.stored_url, extracted_json = EXCLUDED.extracted_json, status = 'needs_review', retention_hidden_at = NULL, updated_at = NOW() RETURNING id`,
      [booking.senderId ? "facebook" : "staff", sender, url, hash, JSON.stringify({ ...rest, passport: mine.passport, ...(mine.cut && { photo_cut: mine.cut }), ...(!booking.senderId && { booked_as: booking.facts.customer }), needs_human_review: true })]);
    if (!saved?.rows.length) throw new RegisterStoreError("no_database");
    id = Number(saved.rows[0].id);
    if (others.length) await saveOtherPassports({ id }, picture, others);
    logInfo("arrival_upload.saved", { bookingId, documentId: id, people: 1 + others.length });
  }
  const ids = [id, ...((await queryNeon<{ id: string }>("SELECT id FROM travel_customer_documents WHERE extracted_json->>'split_from' = $1 AND retention_hidden_at IS NULL", [String(id)]))?.rows.map((row) => Number(row.id)) ?? [])];
  await placePassport(bookingId, ids, [], false, who);
  return ids.length;
}
