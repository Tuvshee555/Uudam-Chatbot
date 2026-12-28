/**
 * «Явах өдрөөр» in «Ирсэн зургууд»: everybody who is going, the nearest departure first. Read from the register, so the
 * day, the money and the passports are the same as in «Бүртгэл». Pure: the route, the screen and the tests use it.
 */
import { addDays, inOrder, listDay, moneyOf, partyText } from "./money";
import { consentOf, peopleState, type PassportDoc } from "./people";
import type { Booking, RegisterEntry } from "./types";

/** One amount the customer paid, as it stands in the register. */
export type LeavingPayment = Pick<RegisterEntry, "id" | "amount" | "day" | "name">;
/** How a payment can be marked besides a bank transfer: written as the payment's own note, so «Бүртгэл» shows it too. */
export const PAY_WAYS = ["Pocket", "Бэлэн"] as const;
const WAY_WORDS: Record<(typeof PAY_WAYS)[number], RegExp> = { Pocket: /pocket|покет/iu, "Бэлэн": /бэлэн|бэлнээр/iu };
/** «Pocket», also when it was typed by hand in «Бүртгэл». */
export const paidBy = (payments: LeavingPayment[]): string => PAY_WAYS.filter((way) => payments.some((payment) => payment.amount > 0 && WAY_WORDS[way].test(payment.name))).join(", ");

export type LeavingRow = {
  id: string;
  /** Null: nobody knows their chat, so there is nothing to open. */
  senderId: string | null;
  name: string;
  /** Their Facebook name, when it says something else. */
  chatName: string;
  trip: string;
  /** Empty: the day is not written, or cannot be right. */
  day: string;
  daysLeft: number | null;
  party: string;
  people: number;
  passports: number;
  missing: number;
  /** Passports that run out or cannot be read, and photos staff have to place. */
  check: number;
  total: number;
  paid: number;
  /** Still to be paid; null when the price is not known. */
  owed: number | null;
  payments: LeavingPayment[];
  /** Children to ask about «итгэмжлэл». */
  consent: string[];
  phone: string;
};
/** Sent passports lately and is on no booking: probably going, but nobody has written them down. */
export type LooseChat = { senderId: string; name: string; passports: number; lastOn: string; phone: string };
export type LeavingPayload = { today: string; rows: LeavingRow[]; loose: LooseChat[] };

const LOOSE_DAYS = 30;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Photos staff added themselves to a booking without a chat (arrivalUpload.ts): kept under this name, which is nobody to write to. */
export const STAFF_SENDER = "staff:";
/** Their Messenger chat. Typed by hand without one: when every passport on it came from one chat, that chat is theirs. */
export function chatOfBooking(booking: Booking, chatOf: Map<number, string>): string | null {
  const chats = new Set(booking.people.filter((person) => person.status === "going").flatMap((person) => person.documentIds).map((id) => chatOf.get(id)).filter((id) => id && !id.startsWith(STAFF_SENDER)));
  return booking.senderId ?? (chats.size === 1 ? [...chats][0]! : null);
}

function rowOf(booking: Booking, today: string, chatOf: Map<number, string>): LeavingRow {
  const [money, state] = [moneyOf(booking, today), peopleState(booking)];
  return {
    id: booking.id, senderId: chatOfBooking(booking, chatOf),
    name: booking.facts.customer, chatName: same(booking.chatName, booking.facts.customer) ? "" : booking.chatName,
    trip: booking.facts.trip, day: listDay(booking), daysLeft: money.daysLeft, party: partyText(booking.facts), people: state.need,
    passports: state.passports, missing: state.missing, check: state.grave + state.ask,
    total: money.total, paid: money.paid, owed: money.problem ? null : money.owed,
    payments: booking.entries.filter((entry) => entry.kind === "payment").map(({ id, amount, day, name }) => ({ id, amount, day, name })),
    consent: booking.people.flatMap((person) => { const note = consentOf(person, booking); return note && !note.settled ? [person.name] : []; }),
    phone: booking.facts.phone,
  };
}

export function leavingRows(bookings: Booking[], docs: PassportDoc[], today: string): LeavingRow[] {
  const chatOf = new Map(docs.map((doc) => [doc.id, doc.senderId]));
  const going = bookings.filter((booking) => {
    const money = moneyOf(booking, today);
    // Without a certain day and written before the register began, it may have left long ago: «Бүртгэл» asks about those.
    return money.phase === "coming" && !booking.contractDeleted && money.problem !== "no_day" && money.problem !== "wrong_day";
  });
  const rows = inOrder(going).map((booking) => rowOf(booking, today, chatOf));
  return [...rows.filter((row) => row.day).sort((a, b) => a.day.localeCompare(b.day)), ...rows.filter((row) => !row.day)];
}

export function looseChats(bookings: Booking[], docs: PassportDoc[], today: string): Array<Pick<LooseChat, "senderId" | "passports" | "lastOn">> {
  const since = addDays(today, -LOOSE_DAYS);
  const placed = new Set(bookings.flatMap((booking) => booking.people.flatMap((person) => person.documentIds)));
  const chats = new Map<string, PassportDoc[]>();
  for (const doc of docs) if (doc.receivedOn >= since) chats.set(doc.senderId, [...(chats.get(doc.senderId) ?? []), doc]);
  return [...chats].flatMap(([senderId, sent]) => {
    const booked = bookings.some((booking) => booking.senderId === senderId && (!listDay(booking) || listDay(booking) >= sent[0].receivedOn));
    if (booked || sent.some((doc) => placed.has(doc.id))) return [];
    const passports = new Set(sent.map((doc) => doc.fields.passportNumber.toUpperCase() || `${doc.id}`)).size;
    return [{ senderId, passports, lastOn: sent.map((doc) => doc.receivedOn).sort().at(-1)! }];
  }).sort((a, b) => b.lastOn.localeCompare(a.lastOn));
}

/** What is typed in the search box: a name, the trip or a phone number. */
export function leavingMatches(row: Pick<LeavingRow, "name" | "phone"> & Partial<LeavingRow>, search: string): boolean {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const text = [row.name, row.chatName, row.trip, row.phone, row.senderId].join(" ").toLowerCase();
  const digits = text.replace(/(?<=\d)[\s-]+(?=\d)/g, "");
  return words.every((word) => text.includes(word) || digits.includes(word));
}
