/** Whose transfer a screenshot is. Only a suggestion: staff check the bank and press the button. Pure. */
import { inLatin } from "../contracts/form";
import { moneyOf } from "./money";
import type { Booking, TransferShot } from "./types";

const words = (text: string): string[] => inLatin(text).toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 2);
const phones = (text: string): string[] => text.match(/(?<!\d)[6-9]\d{7}(?!\d)/g) ?? [];

/** Every word of a full name is in the text. A first name alone is shared by too many people, so it must be the whole of both. */
function named(name: string, text: string): boolean {
  const [wanted, given] = [words(name), words(text)];
  return wanted.length > 1 ? wanted.every((word) => given.includes(word)) : wanted.length === 1 && given.length === 1 && wanted[0] === given[0];
}

/** How sure it is: 3 the same chat, 2 the phone, 1 only the name, 0 not theirs. */
function pointsFor(shot: TransferShot, booking: Booking): number {
  const text = `${shot.description} ${shot.senderName}`;
  const numbers = new Set([...phones(shot.phone), ...phones(shot.description)]);
  if (booking.cancelled || booking.contractDeleted) return 0;
  if (booking.senderId && booking.senderId === shot.senderId) return 3;
  // Staff keep a second number, or the Facebook name when the contract has the passport's, in the note.
  if (phones(`${booking.facts.phone} ${booking.note}`).some((phone) => numbers.has(phone))) return 2;
  return named(booking.facts.customer, text) || (shot.senderName && named(shot.senderName, `${booking.facts.customer} ${booking.note}`)) ? 1 : 0;
}

/** The bookings it may be for, the surest first. */
export function bookingsForShot(shot: TransferShot, bookings: Booking[]): Booking[] {
  // Of one customer's trips the one still to come, nearest first, is the one being paid for.
  const old = (booking: Booking) => (booking.facts.startDate !== null && booking.facts.startDate < shot.receivedAt ? 1 : 0);
  return bookings.map((booking) => ({ booking, points: pointsFor(shot, booking) })).filter((item) => item.points > 0)
    .sort((a, b) => old(a.booking) - old(b.booking) || b.points - a.points || (a.booking.facts.startDate ?? "9").localeCompare(b.booking.facts.startDate ?? "9"))
    .map((item) => item.booking);
}

/** The trip is still to be paid for: a returning customer's new deposit must not land on the one they are back from. */
export function awaitsPayment(booking: Booking, today: string): boolean {
  const money = moneyOf(booking, today);
  return money.phase === "coming" || money.owed > 0;
}

/** The one booking chosen for staff in advance: known by the chat or the phone, not by a name, and nobody else's. */
export function sureBooking(shot: TransferShot, bookings: Booking[], today: string): Booking | null {
  const [only, ...rest] = bookingsForShot(shot, bookings).filter((booking) => awaitsPayment(booking, today));
  return only && !rest.length && pointsFor(shot, only) > 1 ? only : null;
}
