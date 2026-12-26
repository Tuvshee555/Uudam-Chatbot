/**
 * The register («Бүртгэл»): who is travelling, what they pay and what is left, and for the owner what the land costs
 * and what is earned. Everybody with a contract is in it by themselves: the name, trip, day, people and fare are read
 * from the contract each time, never copied, so correcting the contract corrects the register. No server imports.
 */
import type { PassportDoubt } from "../passportFields";
import type { Expense } from "./months";

export type EntryKind = "payment" | "extra" | "land" | "cost";
export const ENTRY_KINDS: readonly EntryKind[] = ["payment", "extra", "land", "cost"];
/** What only an owner may see or write. The server leaves these out for everybody else (store.ts). */
export const OWNER_KINDS: ReadonlySet<EntryKind> = new Set<EntryKind>(["land", "cost"]);

/** One amount of money. A refund, or a discount among the extras, is below zero. */
export type RegisterEntry = {
  id: string;
  bookingId: string;
  kind: EntryKind;
  amount: number;
  /** YYYY-MM-DD; null when the day is not known (brought over from the old Excel). */
  day: string | null;
  name: string;
  /** The transfer screenshot it was entered from. */
  documentId: number | null;
  createdBy: string;
};

export type LandLine = { unit: number; count: number; currency: "CNY" | "MNT" };
export type Land = { company: string; /** Tugrik for one yuan. */ rate: number; lines: LandLine[]; /** How many were travelling when it was written: the land may need changing when that changes. */ people: number };

export type Fare = { label: string; count: number; price: number };
/** An extra charge or a discount written in the contract itself: already inside the total. */
export type Adjustment = { name: string; amount: number };

/** Who, where, when and for how much: from the contract, or typed for somebody who has none yet. */
export type BookingFacts = {
  customer: string;
  phone: string;
  trip: string;
  startDate: string | null;
  adults: number;
  children: number;
  infants: number;
  fares: Fare[];
  adjustments: Adjustment[];
  total: number;
};

/** What a person's passport says, or what staff typed for somebody without a photo. */
export type PersonFields = { surname: string; givenName: string; register: string; passportNumber: string; birthDate: string; expiryDate: string; sex: string };

/**
 * One person of a booking. Never copied from anywhere: made each time from the passport photos in the customer's chat,
 * the register numbers in the contract and what staff typed here (people.ts).
 */
export type Traveller = PersonFields & {
  key: string;
  /** «ask»: the photo is in this customer's chat, but it may belong to another of their trips. */
  status: "going" | "away" | "ask";
  /** The name as one line, as the passport prints it. */
  name: string;
  /** The name and register number in Cyrillic, when the contract or staff wrote them. */
  cyrillicName: string;
  cyrillicRegister: string;
  /** Read from the bottom line of the passport or corrected by staff, not only by eye. */
  expiryVerified: boolean;
  /** What of the photo's reading must be compared with the photo (passportFields.ts). */
  unsure?: PassportDoubt[];
  /** The day staff said «Ээжтэйгээ яваа» about this child's passport. */
  withMotherOn?: string;
  /** The contract names them: their register number is corrected there, and they are left out with «явахгүй», never deleted. */
  inContract: boolean;
  /** Every photo of this person's passport, the one shown first. */
  documentIds: number[];
  photoUrl: string;
  /** Typed here by staff; null when everything comes from a photo or the contract. */
  rowId: string | null;
  /** All of those rows: a merge can bring two about one person, and what is decided is decided for both. */
  rowIds: string[];
  note: string;
  /** Something is missing that the photo may still give («Зургаас дахин унших»). */
  canReread: boolean;
};

/** Somebody staff sent to the insurer, with what was sent; nothing here follows a later correction. */
export type InsuranceMark = {
  id: string;
  personKey: string;
  name: string;
  passport: string;
  birthDate: string;
  /** The days it was sent for; empty when they were insured without this list. */
  start: string;
  back: string;
  /** The insurance is made, not only asked for. */
  done: boolean;
  sentOn: string;
  sentBy: string;
};

export type Booking = {
  /** The contract's own id when there is one. */
  id: string;
  contractId: string | null;
  contractNumber: string;
  contractDeleted: boolean;
  /** Their Messenger chat: from the contract, or from a transfer screenshot entered for them. */
  senderId: string | null;
  /** Their name on Facebook, when the chat is known. The booking's own name comes from the contract. */
  chatName: string;
  facts: BookingFacts;
  /** The day they are back, typed by staff, and the departure it was typed for: when that moves, it is asked for again. */
  returnDate: string | null;
  returnFor: string | null;
  /** The trip's day cannot be right (before the contract was made), so it is shown instead of hidden among old trips. */
  dateDoubt: boolean;
  /** Where the customer came from: Viber, the office, the other brand. */
  channel: string;
  note: string;
  /** Typed by staff; null follows the trip's day. */
  dueDate: string | null;
  /** Ticked or unticked by hand; null follows the money. */
  confirmed: boolean | null;
  cancelled: boolean;
  createdOn: string;
  /** Bookings whose money was moved into this one; each can be taken apart again. */
  merged: Array<{ id: string; name: string }>;
  entries: RegisterEntry[];
  people: Traveller[];
  insurance: InsuranceMark[];
  /** Null for everybody but an owner. */
  land: Land | null;
};

/** A transfer screenshot nobody has entered yet, and whose it probably is. */
export type TransferShot = {
  id: number;
  receivedAt: string;
  senderId: string;
  senderName: string;
  amount: number;
  currency: string;
  day: string | null;
  description: string;
  phone: string;
  previewUrl: string;
};

/** A passport photo from any chat, for adding somebody whose passport another person sent. */
export type FoundPassport = { documentId: number; senderName: string; receivedOn: string; photoUrl: string } & Pick<Traveller, "name" | "register" | "passportNumber" | "birthDate">;

export type RegisterPayload = { bookings: Booking[]; /** Office costs: empty for everybody but an owner. */ expenses: Expense[]; shots: TransferShot[]; owner: boolean; owners: string[]; me: string; today: string };
