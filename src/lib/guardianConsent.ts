/**
 * «Итгэмжлэл»: a traveller under 18 who goes without the father needs his notarised consent. A Mongolian surname is the
 * father's own given name, so the father is the adult in the same group whose given name is the child's surname. Only a
 * reminder: it stops nothing, and says nothing when the father is there. Pure: the photos tab, the register, the
 * contract filled from the chat and the tests use it.
 */
import { ageText } from "./contracts/ages";
import { ageInMonths } from "./contracts/fares";
import { birthFromRegister, latinKey } from "./contracts/names";
import { passportDate, passportFields } from "./passportFields";

export type FamilyMember = {
  surname: string;
  givenName: string;
  /** «Овог Нэр» in one line, used when the two are not known apart. */
  name: string;
  /** The same name as the contract writes it. */
  otherName?: string;
  birthDate: string;
  register: string;
  /** The day staff pressed «Ээжтэйгээ яваа». */
  withMotherOn?: string;
};
/** `settled`: staff said the child goes with the mother, so nothing is asked any more. */
export type ConsentNote = { text: string; settled: boolean };

const ADULT_MONTHS = 18 * 12;
const FATHER_OLDER_MONTHS = 15 * 12;
/** What staff said is about this journey: a trip half a year later is asked about again. */
const SETTLED_DAYS = 180;

/** One name however it is spelled: Мөнхбат, MUNKHBAT and MONHBAT are the same. */
const nameKey = (word: string): string => latinKey(word).replace(/kh/g, "h").replace(/ts/g, "c").replace(/zh/g, "j").replace(/y/g, "i").replace(/o/g, "u").replace(/i(?=[aue])/g, "").replace(/(.)\1+/g, "$1");

function namesOf(member: FamilyMember): Array<{ surname: string; given: string }> {
  const split = (name: string) => { const [surname = "", ...given] = name.trim().split(/\s+/); return given.length ? [{ surname, given: given.join(" ") }] : []; };
  // Three words are the clan's name, the father's and their own: the last one is what their children carry.
  const last = member.name.trim().split(/\s+/);
  return [...(member.surname && member.givenName ? [{ surname: member.surname, given: member.givenName }] : split(member.name)), ...split(member.otherName ?? ""), ...(last.length > 2 ? [{ surname: last.at(-2)!, given: last.at(-1)! }] : [])];
}

/** A one-line name of two words that nothing split: either word can be the surname, so neither is called the father's. */
const orderUnknown = (member: FamilyMember): boolean => !(member.surname && member.givenName) && !member.otherName && member.name.trim().split(/\s+/).length === 2;
const eitherWay = (member: FamilyMember) => {
  const names = namesOf(member);
  return orderUnknown(member) ? [...names, ...names.map(({ surname, given }) => ({ surname: given, given: surname }))] : names;
};

/** Born on this day, also from an old passport's two-digit year that nothing settled: nobody travels at a hundred, so it is 20YY. */
function monthsOn(member: FamilyMember, day: string): number | null {
  const birth = passportDate(member.birthDate.replace(/^(\d{1,2}[\s.-]+[A-Za-z]{3,}[\s.-]+)(\d{2})$/, "$120$2"));
  return ageInMonths(birth, day) ?? ageInMonths(birthFromRegister(member.register), day);
}

/** One letter wrong, missing or too many: a misread name more often than another person. */
function oneLetterApart(a: string, b: string): boolean {
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  return a.slice(at + 1) === b.slice(at + 1) || a.slice(at) === b.slice(at + 1) || a.slice(at + 1) === b.slice(at);
}

const settledOn = (said: string | undefined, day: string): boolean => Boolean(said) && Date.parse(day) - Date.parse(said!) <= SETTLED_DAYS * 86_400_000;

/** What to say about each traveller under 18 on `day` whose father is not among `group`. The rest are left out. */
export function consentNotes<T extends FamilyMember>(group: T[], day: string): Map<T, ConsentNote> {
  const notes = new Map<T, ConsentNote>();
  const people = group.map((member) => ({ member, names: namesOf(member), months: monthsOn(member, day) }));
  for (const child of people) {
    if (child.months === null || child.months >= ADULT_MONTHS) continue;
    const surnames = child.names.map((name) => nameKey(name.surname)).filter(Boolean);
    const older = people.filter((person) => person !== child && (person.months === null || person.months >= Math.max(ADULT_MONTHS, child.months! + FATHER_OLDER_MONTHS)));
    const named = (same: (given: string, surname: string) => boolean) => older.find((person) => person.names.some((name) => surnames.some((surname) => same(nameKey(name.given), surname))));
    if (named((given, surname) => given === surname)) continue;
    const carried = eitherWay(child.member).map((name) => nameKey(name.surname)).filter(Boolean);
    if (older.some((person) => eitherWay(person.member).some((name) => carried.includes(nameKey(name.given))))) continue;
    const near = named(oneLetterApart);
    const age = ageText(child.months);
    const father = child.names[0]?.surname && !orderUnknown(child.member) ? ` (${child.names[0].surname})` : "";
    notes.set(child.member, { settled: settledOn(child.member.withMotherOn, day), text: near
      ? `${age}. Аавын нэр${father} «${near.names[0].given}»-тэй нэг үсгээр зөрж байна: аав нь мөн үү? Биш бол итгэмжлэл хэрэгтэй.`
      : `${age}. Аав нь${father} энд алга: хамт явахгүй бол итгэмжлэл хэрэгтэй.` });
  }
  return notes;
}

export type ChildAlone = { /** Every photo of this child's passport. */ ids: number[]; name: string } & ConsentNote;
/** The same for the passport photos of one customer: each child once, however many photos were sent. */
export function childrenWithoutFather(docs: Array<{ id: number; extracted_json: Record<string, unknown> | null }>, day: string): ChildAlone[] {
  const read = docs.map((doc) => ({ id: doc.id, fields: passportFields(doc.extracted_json) })).map(({ id, fields }) => ({ ...fields, id, name: fields.fullName, register: fields.registerNumber }));
  const children = new Map<string, ChildAlone>();
  for (const [child, note] of consentNotes(read, day)) {
    const key = child.passportNumber || child.name;
    const before = children.get(key);
    children.set(key, { ids: [...(before?.ids ?? []), child.id], name: child.name || child.passportNumber, text: note.text, settled: note.settled || Boolean(before?.settled) });
  }
  return [...children.values()];
}
