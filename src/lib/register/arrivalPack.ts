/**
 * One booking as a file for the China arrival-card side panel (a Chrome extension on the staff computer): each passport
 * photo with our own reading of it, which the panel compares with the reading of the Chinese site. Nothing is sent from here.
 */
import type { Booking, Traveller } from "./types";

type Expect = { ywx: string; ywm: string; idNumber: string; birthDate: string; sex: "1" | "2"; nation: "MNG" };
export type ArrivalPack = { kind: "china-arrival-pack"; trip: Record<string, never>; groups: Array<{ name: string; phone: string; people: Array<{ photo: string; expect: Expect | null }> }> };

/** Our reading, only when it is whole and nothing in it is in doubt: a wrong one to compare with is worse than none. */
export function expectOf(person: Traveller): Expect | null {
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

export const packOf = (booking: Booking, people: Traveller[], photos: string[]): ArrivalPack => ({
  kind: "china-arrival-pack", trip: {},
  groups: [{ name: booking.facts.customer, phone: booking.facts.phone.match(/(?<!\d)[6-9]\d{7}(?!\d)/)?.[0] ?? "", people: people.map((person, index) => ({ photo: photos[index], expect: expectOf(person) })) }],
});
