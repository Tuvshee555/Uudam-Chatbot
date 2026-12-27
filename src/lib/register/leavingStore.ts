/** Everybody who is going, for «Ирсэн зургууд» (leaving.ts). Only reads; nothing about land or profit is in it. */
import { todayParts } from "../contracts/form";
import { customerPhonesIn, phonesForSenders } from "../documentSenderPhones";
import { queryNeon } from "../neonDb";
import { leavingRows, looseChats, type LeavingPayload } from "./leaving";
import { readPassportDocs } from "./peopleRead";
import { readBookings } from "./store";

export async function readLeaving(): Promise<LeavingPayload> {
  const { year, month, day } = todayParts();
  const today = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const [bookings, docs] = await Promise.all([readBookings(false), readPassportDocs()]);
  const [rows, loose] = [leavingRows(bookings, docs, today), looseChats(bookings, docs, today)];
  const phoneOf = (written: string) => customerPhonesIn(written)[0] ?? "";
  // The list opens also when names or numbers cannot be looked up.
  const [phones, names] = await Promise.all([
    phonesForSenders([...rows.filter((row) => !phoneOf(row.phone)).map((row) => row.senderId ?? ""), ...loose.map((chat) => chat.senderId)]).catch(() => new Map<string, string[]>()),
    queryNeon<{ sender_id: string; name: string | null }>("SELECT sender_id, display_name AS name FROM travel_senders WHERE sender_id = ANY($1::text[])", [loose.map((chat) => chat.senderId)]).catch(() => null),
  ]);
  const nameOf = new Map(names?.rows.map((row) => [row.sender_id, row.name ?? ""]));
  return {
    today,
    rows: rows.map((row) => ({ ...row, phone: phoneOf(row.phone) || phones.get(row.senderId ?? "")?.[0] || row.phone })),
    loose: loose.map((chat) => ({ ...chat, name: nameOf.get(chat.senderId) ?? "", phone: phones.get(chat.senderId)?.[0] ?? "" })),
  };
}
