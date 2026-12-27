/**
 * «Даатгал»: who still has to be insured before a departure. Pure: the screen, the Excel file and the tests use it.
 *
 * Staff send the list to the insurer themselves, by hand. What was sent is kept with each person (`InsuranceMark`), as it was
 * sent: when a passport or a day changes afterwards, the mark no longer fits and the person is on the list again.
 */
import type { TripLength } from "../contracts/fares";
import { addDays, inFilter, listDay, peopleOf, returnOf, tripDays, type BookingMoney, type RegisterFilter } from "./money";
import { issuesOf, peopleState } from "./people";
import type { Booking, InsuranceMark, Traveller } from "./types";

/** Somebody who leaves within these days without insurance is a task on «Самбар». */
export const INSURE_DAYS = 7;

/** «send»: ready and not sent yet. «lack»: something the insurer needs is missing. */
export type InsuranceState = "send" | "lack" | "sent" | "done";
export type InsuranceLine = {
  booking: Booking;
  person: Traveller;
  state: InsuranceState;
  /** What is missing, what changed since it was sent, or what to look at first. */
  why: string[];
  start: string;
  /** Empty until the return day is known. */
  back: string;
  /** Every mark about this person: a merge can bring two. */
  marks: InsuranceMark[];
};

const same = (a: string, b: string) => a !== "" && a.toUpperCase() === b.toUpperCase();
const isTheirs = (mark: InsuranceMark, person: Traveller): boolean => same(mark.passport, person.passportNumber) || mark.personKey === person.key;
/** The insurer writes the name as the passport prints it. */
const LATIN_NAME = /^[A-Za-z][A-Za-z\s.'-]*$/;

/** What the insurer cannot do without. */
function lacking(person: Traveller, booking: Booking): string[] {
  const back = returnOf(booking);
  const grave = issuesOf(person, booking).filter((issue) => issue.grave && !issue.later).map((issue) => issue.text);
  return [
    ...(person.status === "ask" ? ["Энэ аялалд явах эсэхийг нь сонгоогүй"] : []),
    ...grave,
    ...(person.name && !LATIN_NAME.test(person.name) ? ["Паспортын латин нэр алга"] : []),
    ...(!person.birthDate ? ["Төрсөн өдөр алга"] : []),
    ...(!back?.known ? ["Ирэх өдрийг бичээгүй"] : []),
  ];
}

/** Not a reason to wait, and staff should look before it is sent. */
const doubts = (person: Traveller, booking: Booking): string[] => [
  ...(/^[A-Z]{1,2}\d{7}$/i.test(person.passportNumber) || person.unsure?.includes("number") ? [] : ["Паспортын дугаарыг зургаар нь шалгана уу"]),
  ...issuesOf(person, booking).filter((issue) => !issue.grave && !issue.later).map((issue) => issue.text),
];

const short = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
/** What is different now from what the insurer was given. An empty box in the mark was never sent, so it cannot differ. */
function changes(mark: InsuranceMark, person: Traveller, start: string, back: string): string[] {
  return [
    ...(mark.passport && person.passportNumber && !same(mark.passport, person.passportNumber) ? [`Паспорт өөрчлөгдсөн (${mark.passport} байсан)`] : []),
    ...(mark.birthDate && person.birthDate && mark.birthDate !== person.birthDate ? ["Төрсөн өдөр өөрчлөгдсөн"] : []),
    ...(mark.name && person.name && mark.name.toUpperCase() !== person.name.toUpperCase() ? [`Нэр өөрчлөгдсөн (${mark.name} байсан)`] : []),
    ...((mark.start && mark.start !== start) || (mark.back && back && mark.back !== back) ? [`Өдөр өөрчлөгдсөн (${[mark.start, mark.back].filter(Boolean).map(short).join("–")} байсан)`] : []),
  ];
}

export function linesOf(booking: Booking): InsuranceLine[] {
  const back = returnOf(booking);
  const start = listDay(booking), end = back?.known ? back.day : "";
  return booking.people.filter((person) => person.status !== "away").map((person) => {
    const marks = booking.insurance.filter((mark) => isTheirs(mark, person));
    const fits = marks.map((mark) => ({ mark, changed: changes(mark, person, start, end) }));
    const good = fits.filter((item) => !item.changed.length).map((item) => item.mark);
    const line = { booking, person, start, back: end, marks };
    if (good.length) return { ...line, state: good.some((mark) => mark.done) ? "done" as const : "sent" as const, why: [] };
    const lack = lacking(person, booking);
    const changed = [...new Set(fits.flatMap((item) => item.changed))];
    return { ...line, state: lack.length ? "lack" as const : "send" as const, why: [...lack, ...changed, ...(lack.length ? [] : doubts(person, booking))] };
  });
}

/** Sent to the insurer, and not travelling any more: the insurer has to be told, or it is paid for nothing. */
export function droppedOf(booking: Booking): InsuranceMark[] {
  const travelling = booking.cancelled || booking.contractDeleted ? [] : booking.people.filter((person) => person.status !== "away");
  return booking.insurance.filter((mark) => !travelling.some((person) => isTheirs(mark, person)));
}

export type InsuranceCount = Record<InsuranceState, number> & { need: number; /** In the contract, and nobody knows yet who they are. */ unnamed: number; /** More people here than the contract has: one of them may not be going. */ extra: number; dropped: number; complete: boolean };
export function insuranceOf(booking: Booking): InsuranceCount {
  const dropped = droppedOf(booking).length;
  const lines = booking.cancelled || booking.contractDeleted ? [] : linesOf(booking);
  const count = (state: InsuranceState) => lines.filter((line) => line.state === state).length;
  const out = { send: count("send"), lack: count("lack"), sent: count("sent"), done: count("done") };
  const going = lines.filter((line) => line.person.status === "going").length;
  const people = booking.cancelled || booking.contractDeleted ? 0 : peopleOf(booking.facts);
  const unnamed = Math.max(0, people - going);
  return { ...out, need: Math.max(people, going), unnamed, extra: people ? Math.max(0, going - people) : 0, dropped, complete: !out.send && !out.lack && !unnamed && !dropped };
}

/** Leaves within a week and somebody is not insured yet, or somebody insured is not going. */
export function awaitsInsurance(booking: Booking, money: BookingMoney): boolean {
  if (money.daysLeft === null || money.daysLeft < 0) return false;
  const count = insuranceOf(booking);
  return count.dropped > 0 || (inFilter(money, "people") && money.daysLeft <= INSURE_DAYS && !count.complete);
}

/** Whether a booking is listed under a filter; «people» are those who leave next and whose passports are not settled. */
export const shownUnder = (booking: Booking, money: BookingMoney, filter: RegisterFilter): boolean =>
  inFilter(money, filter) && (filter !== "people" || !peopleState(booking).complete) && (filter !== "insure" || awaitsInsurance(booking, money));

/** The bookings of one departure that «Даатгал» shows, a cancelled one only while the insurer has to be told. */
export const insuredOn = (bookings: Booking[], day: string): Booking[] => bookings.filter((booking) => listDay(booking) === day && ((!booking.cancelled && !booking.contractDeleted) || droppedOf(booking).length > 0));

const registerOf = (person: Traveller) => person.cyrillicRegister || person.register;
export const daysBetween = (start: string, back: string): number => Math.round((Date.parse(back) - Date.parse(start)) / 86_400_000) + 1;
const dotted = (day: string) => day.replaceAll("-", ".");
/** The list as one message for a chat: people with the same days together, the days above them. */
export function insuranceText(lines: InsuranceLine[]): string {
  const terms = new Map<string, InsuranceLine[]>();
  for (const line of lines) terms.set(`${line.start} ${line.back}`, [...(terms.get(`${line.start} ${line.back}`) ?? []), line]);
  return [...terms.values()].map((list) => [
    `Даатгал: ${dotted(list[0].start)} – ${dotted(list[0].back)} (${daysBetween(list[0].start, list[0].back)} хоног), ${list.length} хүн`,
    ...list.map(({ person }, index) => `${index + 1}. ${[person.name, `паспорт ${person.passportNumber}`, registerOf(person) && `РД ${registerOf(person)}`, `төрсөн ${dotted(person.birthDate)}`].filter(Boolean).join(", ")}`),
  ].join("\n")).join("\n\n");
}

/** The first letters of each word, because endings change («хот», «хотын»). The soft sign and long vowels of foreign names are written every way. */
const stemsOf = (name: string): string[] => name.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/ь/g, "").replace(/([аэиоуөүяеёюы])\1/g, "$1").replace(/яа/g, "я").split(/[^\p{L}]+/u).map((word) => word.slice(0, 4)).filter((word) => word.length > 2);
/** Words every second trip has: sharing only these says nothing. */
const COMMON = new Set(stemsOf("аялал хот хотын нислэг шууд газар хосолсон дамжин хөтөлбөр шинэ жил жилийн тусгай өдөр өдрийн шөнө хоног арлын чөлөөт улаанбаатар хямдрал боломж илүү"));
/** How much of two names is the same, from 0 to 1. */
const alike = (a: string[], b: string[]): number => { const all = new Set([...a, ...b]); return all.size ? [...all].filter((word) => a.includes(word) && b.includes(word)).length / all.size : 0; };
const places = (stems: string[]) => stems.filter((word) => !COMMON.has(word));
const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim();

/** The company's own trips that can be this one, the likeliest first. */
export function tripsLike<T extends TripLength>(trip: string, start: string, lengths: T[]): Array<{ option: T; days: number; exact: boolean; score: number }> {
  const words = stemsOf(trip);
  const scored = lengths.flatMap((option) => {
    const days = tripDays(option.duration), theirs = stemsOf(option.name), exact = plain(option.name) === plain(trip), near = alike(places(words), places(theirs));
    if (!days || (!exact && near < 0.5)) return [];
    // «Шууд», «дамжин» tell two trips to one place apart, and so does the day it is sold on.
    return [{ option, days, exact, score: near + alike(words, theirs) + (option.dates.includes(start) ? 1 : 0) }];
  }).sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score);
  // The contract was filled from this very trip: others only confuse.
  return scored[0]?.exact ? scored.filter((item) => item.exact) : scored;
}

export type ReturnOffer = { day: string; days: number; /** The trip it comes from, for staff to see whether it is the same one. */ from: string };
/**
 * Return days to offer for a trip, never filled in by themselves: what staff already wrote for the same departure, then the length
 * of the trips in the company's own list to the same places. No offer is better than one of another trip.
 */
export function returnOffers(trip: string, start: string, lengths: TripLength[], typed: Array<{ trip: string; day: string }>): ReturnOffer[] {
  const out: ReturnOffer[] = [];
  const add = (day: string, from: string) => { if (out.length < 3 && !out.some((offer) => offer.day === day)) out.push({ day, days: daysBetween(start, day), from }); };
  for (const other of typed) if (plain(other.trip) === plain(trip)) add(other.day, other.trip);
  for (const { option, days } of tripsLike(trip, start, lengths)) add(addDays(start, days - 1), option.name);
  return out;
}
