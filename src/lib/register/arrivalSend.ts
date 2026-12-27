/**
 * The QR pictures of a signed China arrival card, put into the family's own Messenger chat. Started only by a signed-in
 * admin's press in the arrival-card panel; the chat is looked up here from the booking, never taken from the browser.
 * One picture is one row, and the same picture never goes to the same booking twice.
 */
import { createHash, randomUUID } from "node:crypto";
import { contractRecipient, remember, tokenFor } from "../contracts/send";
import { classifyFbFailure, sendFbImageAttachmentDetailed, sendFbTextDetailed, uploadImageDetailed, type FbCallDetail, type FbFailureClass } from "../fbAttachmentUpload";
import { queryNeon } from "../neonDb";
import { logInfo, logWarn } from "../observability";
import type { ArrivalCards, ArrivalFamily } from "./arrivalPack";
import { line } from "./base";
import { chatOfBooking } from "./leaving";
import { readPassportDocs } from "./peopleRead";
import { readBookings } from "./store";
import type { Booking } from "./types";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS travel_arrival_sends (
    id UUID PRIMARY KEY,
    booking_id UUID NOT NULL,
    sender_id TEXT NOT NULL,
    person TEXT NOT NULL DEFAULT '',
    picture TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed', 'unknown')),
    reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_travel_arrival_sends_picture ON travel_arrival_sends (booking_id, picture) WHERE status IN ('sending', 'sent');`;
let ready: Promise<unknown> | null = null;
const ensureSchema = () => (ready ??= queryNeon(SCHEMA).catch((error) => { ready = null; throw error; }));

export const ARRIVAL_NOTE = "Хятадын хилээр орох QR код бэлэн боллоо. Зураг бүр дээр хэнийх болох нь бичигдсэн байгаа. Хүн бүр өөрийнхөө зургийг утсандаа хадгалаад хил дээр үзүүлээрэй.";
export const MAX_PICTURE_BYTES = 2_500_000;

const BY_HAND = "Зургууд Downloads хавтаст байгаа, Messenger-ээс өөрөө илгээнэ үү.";
const WHY: Record<FbFailureClass, string> = {
  window_closed: `Хэрэглэгч сүүлийн 24 цагт бичээгүй тул Facebook зөвшөөрсөнгүй. ${BY_HAND}`,
  permission: `Facebook хуудасны эрх хүчингүй байна. ${BY_HAND}`,
  rate_limited: "Facebook түр хязгаарлалаа. Хэдэн минутын дараа дахин дарна уу.",
  transient: "Facebook хариу өгсөнгүй. Дахин дарна уу.",
  suppressed: "Энэ орчноос Messenger рүү илгээх хаалттай байна.",
  attachment_rejected: `Facebook зургийг хүлээж авсангүй. ${BY_HAND}`,
  other: `Facebook илгээж чадсангүй. ${BY_HAND}`,
};
const MAYBE_SENT = "Facebook хариу өгсөнгүй, зураг очсон эсэх тодорхойгүй. Чатаа шалгаад, очоогүй бол Messenger-ээс өөрөө илгээнэ үү.";

export type ArrivalSendResult = { ok: true; status: "sent" | "already" } | { ok: false; code: number; error: string; /** The rest of this family would be refused as well. */ stop: boolean };

const isJpeg = (picture: Buffer) => picture.length > 3 && picture[0] === 0xff && picture[1] === 0xd8 && picture[2] === 0xff;

export async function sendArrivalPicture({ bookingId, person, picture, intro }: { bookingId: string; person: string; picture: Buffer; /** The message that goes before the first picture. */ intro: boolean }): Promise<ArrivalSendResult> {
  if (!isJpeg(picture) || picture.length > MAX_PICTURE_BYTES) return { ok: false, code: 400, error: "Зураг буруу байна.", stop: false };
  await ensureSchema();
  const [bookings, docs] = await Promise.all([readBookings(false), readPassportDocs()]);
  const booking = bookings.find((one) => one.id === bookingId);
  if (!booking || booking.cancelled || booking.contractDeleted) return { ok: false, code: 404, error: "Энэ айл «Бүртгэл»-д алга.", stop: true };
  const senderId = chatOfBooking(booking, new Map(docs.map((doc) => [doc.id, doc.senderId])));
  const recipient = senderId ? await contractRecipient(senderId) : null;
  if (!senderId || !recipient) return { ok: false, code: 404, error: `Энэ айлын Messenger чат холбогдоогүй байна. ${BY_HAND}`, stop: true };
  const token = await tokenFor(senderId);
  if (!token) return { ok: false, code: 503, error: WHY.permission, stop: true };

  const key = createHash("sha256").update(picture).digest("hex"), id = randomUUID();
  await queryNeon("UPDATE travel_arrival_sends SET status = 'unknown', reason = 'interrupted', updated_at = NOW() WHERE booking_id = $1 AND status = 'sending' AND created_at < NOW() - INTERVAL '3 minutes'", [bookingId]);
  const claimed = await queryNeon<{ id: string }>("INSERT INTO travel_arrival_sends (id, booking_id, sender_id, person, picture) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (booking_id, picture) WHERE status IN ('sending', 'sent') DO NOTHING RETURNING id", [id, bookingId, senderId, line(person, 20), key]);
  if (!claimed) return { ok: false, code: 503, error: "Бүртгэл түр хариу өгсөнгүй. Дахин дарна уу.", stop: true };
  if (!claimed.rows.length) return { ok: true, status: "already" };
  const finish = (status: "sent" | "failed" | "unknown", reason = "") => queryNeon("UPDATE travel_arrival_sends SET status = $2, reason = $3, updated_at = NOW() WHERE id = $1", [id, status, reason.slice(0, 200)])
    .catch((error) => { logWarn("arrival_send.record_failed", { message: error instanceof Error ? error.name : "unknown" }); });
  const failed = async (detail: FbCallDetail, step: string, unsure: boolean): Promise<ArrivalSendResult> => {
    const why = classifyFbFailure(detail), maybe = unsure && why === "transient";
    await finish(maybe ? "unknown" : "failed", `${step}:${why}:${detail.errorCode ?? detail.status ?? "-"}`);
    logWarn("arrival_send.failed", { bookingId, step, why, errorCode: detail.errorCode, errorSubcode: detail.errorSubcode });
    return { ok: false, code: 502, error: maybe ? MAYBE_SENT : WHY[why], stop: why !== "attachment_rejected" };
  };
  try {
    const upload = await uploadImageDetailed(picture, token);
    if (!upload.ok || !upload.attachmentId) return await failed(upload, "upload", false);
    if (intro) {
      const note = await sendFbTextDetailed(senderId, ARRIVAL_NOTE, token);
      if (!note.ok) return await failed(note, "note", false);
      await remember(senderId, note.messageId, ARRIVAL_NOTE);
    }
    const sent = await sendFbImageAttachmentDetailed(senderId, upload.attachmentId, token);
    if (!sent.ok) return await failed(sent, "picture", true);
    await finish("sent");
    await remember(senderId, sent.messageId, "🖼 Хятадын хилийн QR кодын зураг илгээсэн");
    logInfo("arrival_send.sent", { bookingId });
    return { ok: true, status: "sent" };
  } catch (error) {
    await finish("failed", `error:${error instanceof Error ? error.name : "unknown"}`);
    throw error;
  }
}

/** The Messenger chat of a booking, or null. Looked up here, never taken from the browser. */
export async function chatForBooking(bookingId: string): Promise<string | null> {
  const [bookings, docs] = await Promise.all([readBookings(false), readPassportDocs()]);
  const booking = bookings.find((one) => one.id === bookingId);
  return booking ? chatOfBooking(booking, new Map(docs.map((doc) => [doc.id, doc.senderId]))) : null;
}

/** Whose chat each family has and what was sent already, for the panel's list. The list works without it. */
export async function withChats(cards: ArrivalCards, bookings: Booking[]): Promise<ArrivalCards & { families: Array<ArrivalFamily & { chat: { name: string; lastWroteAt: string | null; /** They wrote to the Магнай page: another inbox, and this bot cannot write there. */ magnai: boolean } | null; sent: number }> }> {
  await ensureSchema();
  const docs = await readPassportDocs(), chatOf = new Map(docs.map((doc) => [doc.id, doc.senderId]));
  const mine = new Map(cards.families.map((family) => [family.id, chatOfBooking(bookings.find((one) => one.id === family.id)!, chatOf)]));
  const ids = [...new Set([...mine.values()].filter((id): id is string => !!id))];
  const [people, sent] = await Promise.all([
    queryNeon<{ sender_id: string; name: string | null; brand: string | null; last: Date | string | null }>(
      `SELECT s.sender_id, s.display_name AS name, s.brand, (SELECT MAX(c.created_at) FROM travel_conversations c WHERE c.sender_id = s.sender_id AND c.role = 'user') AS last
         FROM travel_senders s WHERE s.sender_id = ANY($1::text[]) AND s.platform = 'facebook'`, [ids]),
    queryNeon<{ booking_id: string; n: string }>(`SELECT booking_id, COUNT(DISTINCT person)::text AS n FROM travel_arrival_sends WHERE status = 'sent' AND booking_id = ANY($1::uuid[]) GROUP BY booking_id`, [cards.families.map((family) => family.id)]),
  ]);
  const chats = new Map(people?.rows.map((row) => [row.sender_id, { name: line(row.name, 120), lastWroteAt: row.last ? new Date(row.last).toISOString() : null, magnai: row.brand === "magnai" }]));
  const counts = new Map(sent?.rows.map((row) => [row.booking_id, Number(row.n)]));
  return { ...cards, families: cards.families.map((family) => ({ ...family, chat: chats.get(mine.get(family.id) ?? "") ?? null, sent: counts.get(family.id) ?? 0 })) };
}
