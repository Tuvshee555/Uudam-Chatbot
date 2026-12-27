/**
 * Who still has to enter China, for the arrival-card side panel (a Chrome extension on the staff computer): each passport
 * photo with our own reading of it, which the panel compares with the reading of the Chinese site, and the trip's own days,
 * from which it works out the border days. Read only; nothing is sent from here.
 */
import type { ProgramDay, TripProgram } from "../contracts/fares";
import { tripsLike } from "./insurance";
import { addDays, moneyOf } from "./money";
import type { Booking, Traveller } from "./types";

export type Expect = { ywx: string; ywm: string; idNumber: string; birthDate: string; sex: "1" | "2"; nation: "MNG" };
export type ArrivalFamily = {
  id: string; name: string; trip: string;
  /** Where staff wrote that they came from: Viber, the office. */
  channel: string;
  /** The day they set out, and the day back when staff typed one. */
  start: string; back: string;
  /** Whose days in `programs` these are; empty when no trip is surely this one. */
  program: string;
  people: Array<{ photo: string; expect: Expect | null; /** The photo, for a third reading. */ document: number | null }>;
  /** Going, but with no passport photo yet. Nobody at all is known when `people` is empty and this is 0. */
  missing: number;
  /** How many the booking is for. More than are listed: one photo may hold two passports. */
  booked: number;
  /** A payment is written, or staff ticked the booking as certain. A contract alone is not yet somebody who travels. */
  confirmed: boolean;
};
export type ArrivalCards = { families: ArrivalFamily[]; programs: Record<string, ProgramDay[]> };

/** Our reading, only when it is whole and nothing in it is in doubt: a wrong one to compare with is worse than none. */
export function expectOf(person: Pick<Traveller, "surname" | "givenName" | "passportNumber" | "sex" | "birthDate" | "unsure">): Expect | null {
  const [ywx, ywm, number] = [person.surname, person.givenName, person.passportNumber].map((text) => text.trim().toUpperCase());
  const idNumber = number.replace(/\s+/g, "");
  const sex = /^(m|male|эр)/i.test(person.sex.trim()) ? "1" : /^(f|female|эм)/i.test(person.sex.trim()) ? "2" : null;
  const latin = /^[A-Z][A-Z '-]*$/;
  if (!latin.test(ywx) || !latin.test(ywm) || !/^(E\d{7}|PE\d{7})$/.test(idNumber) || !/^\d{4}-\d{2}-\d{2}$/.test(person.birthDate) || !sex || person.unsure?.length) return null;
  return { ywx, ywm, idNumber, birthDate: person.birthDate, sex, nation: "MNG" };
}

/** Who is going and has a photo. The first one fills in the card for the others, so grown-ups come first. */
export const packPeople = (booking: Booking): Traveller[] => booking.people.filter((person) => person.status === "going" && person.photoUrl)
  .sort((a, b) => Number(isChild(a, booking)) - Number(isChild(b, booking)));
const isChild = (person: Traveller, booking: Booking) => person.birthDate !== "" && Date.parse(booking.facts.startDate ?? booking.createdOn) - Date.parse(person.birthDate) < 18 * 365.25 * 86_400_000;

/** Two trips that fit equally well may cross the border on other days, so neither is taken: staff type the days. */
function programOf(trip: string, start: string, programs: TripProgram[]): TripProgram | null {
  const [best, rival] = tripsLike(trip, start, programs);
  return best && !(rival && rival.score === best.score) ? best.option : null;
}

/** By land the border is a day or two after they set out; the Chinese form opens three months ahead. */
const EARLIEST = -2, LATEST = 90;
/** Everybody who may still have to enter, the nearest day first. Who has long left, was cancelled or has a doubtful day is not among them. */
export function arrivalCards(bookings: Booking[], programs: TripProgram[], today: string): ArrivalCards {
  const out: ArrivalCards = { families: [], programs: {} };
  for (const booking of bookings) {
    const start = booking.dateDoubt ? null : booking.facts.startDate;
    if (!start || booking.cancelled || booking.contractDeleted || start < addDays(today, EARLIEST) || start > addDays(today, LATEST)) continue;
    const people = packPeople(booking), missing = booking.people.filter((person) => person.status === "going").length - people.length;
    const program = programOf(booking.facts.trip, start, programs);
    if (program) out.programs[program.name] = program.days;
    out.families.push({
      id: booking.id, name: booking.facts.customer, trip: booking.facts.trip, channel: booking.channel,
      start, back: booking.returnFor === start ? booking.returnDate ?? "" : "", program: program?.name ?? "",
      people: people.map((person) => ({ photo: person.photoUrl, expect: expectOf(person), document: person.documentIds[0] ?? null })), missing,
      booked: booking.facts.adults + booking.facts.children + booking.facts.infants,
      confirmed: moneyOf(booking, today).confirmed,
    });
  }
  out.families.sort((a, b) => a.start.localeCompare(b.start) || a.trip.localeCompare(b.trip, "mn") || a.name.localeCompare(b.name, "mn"));
  return out;
}
