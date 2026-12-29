/**
 * Who travels on a booking and whose passport is still missing. Pure: the screen, the Excel list and the tests use it.
 *
 * A passport photo finds its booking by itself: by the chat it came in, or by the register number the contract names.
 * When a chat has two trips at once nothing is chosen for staff; they are asked which one. The same passport sent twice
 * is one person.
 */
import { ageInMonths } from "../contracts/fares";
import { ageText } from "../contracts/ages";
import { birthFromRegister, latinKey, registerFitsBirth, registerOptions } from "../contracts/names";
import { consentNotes, type ConsentNote } from "../guardianConsent";
import { DOUBT_TEXT, type PassportDoubt, type PassportFields } from "../passportFields";
import { dayFrom, listDay, peopleOf, returnOf } from "./money";
import type { Booking, PersonFields, Traveller } from "./types";

export type PassportDoc = { id: number; senderId: string; receivedOn: string; fields: PassportFields; canReread: boolean; /** Staff corrected what was read from it. */ edited: boolean };
/**
 * What staff decided or typed. With a document: whether that person is on this trip (`away` null: only a note, nothing
 * decided). Without: somebody typed by hand (`away` false), or a note or correction on somebody the contract names (null).
 */
export type PersonRow = { id: string; bookingId: string; documentId: number | null; away: boolean | null; person: PersonFields | null; note: string };
/** What the contract itself says about who travels. */
export type ContractPeople = { names: string; notTravelling: string };

type Named = { name: string; register: string };
/** Two letters, or up to four Latin ones close to the digits, as a passport prints it («CHL90010112»): «Bold 99001122» is a phone. */
const REGISTER = /(?<!\p{L})(\p{L}{2}\s?|[A-Za-z]{3,4})(\d{8})(?!\d)/gu;
/** «Туршилт Болд, Аа90010112, 2. Туршилт Туяа, Бб92020223» → each register number with the name in front of it. */
export function namedInContract(text: string): Named[] {
  let from = 0;
  return [...text.matchAll(REGISTER)].map((match) => {
    const name = text.slice(from, match.index).split(/[,;\n]/).map((part) => part.replace(/^[\s.)\-–—]*\d*\s*[.)]?\s*/, "").replace(/\s+(?:рд|регистр)[\s.:]*$/iu, "").trim()).filter((part) => /\p{L}{2}/u.test(part)).at(-1) ?? "";
    from = match.index + match[0].length;
    return { name: name.replace(/\s+/g, " ").slice(0, 120), register: `${match[1].charAt(0).toUpperCase()}${match[1].slice(1).trim().toLowerCase()}${match[2]}` };
  });
}

const digitsOf = (register: string) => register.match(/(\d{8})$/)?.[1] ?? "";
// The digits first: spelling the letters every way for every photo and every contract takes seconds.
const sameRegister = (read: string, written: string) => digitsOf(read) === digitsOf(written) && [read, ...registerOptions(read)].some((option) => option.toLowerCase() === written.toLowerCase());
/** The words of a name in any order and either alphabet, or "" for a single word, which is not enough to tell two people apart. */
const nameKey = (name: string) => { const words = name.split(/[\s-]+/).map((word) => latinKey(word).replace(/kh/g, "h").replace(/([aeiou])\1/g, "$1")).filter(Boolean).sort(); return words.length > 1 ? words.join(" ") : ""; };

type Placed = { id: string; senderId: string | null; start: string; written: string; open: boolean; named: Named[]; notTravelling: Set<string> };

type Who = { name: string; register: string; passportNumber: string };
/** The digits of a register number are the birthday and two more, so two people can share them: their letters, names and passports all differ. */
const strangers = (a: Who, b: Who): boolean => Boolean(a.passportNumber && b.passportNumber) && a.passportNumber.toUpperCase() !== b.passportNumber.toUpperCase()
  && nameKey(a.name) !== nameKey(b.name) && !sameRegister(a.register, b.register) && !sameRegister(b.register, a.register);
const whoOf = ({ fields }: PassportDoc): Who => ({ name: fields.fullName, register: fields.registerNumber, passportNumber: fields.passportNumber });

type Seen = PassportDoc & { /** Every photo of the same passport or register number, this one first. */ same: number[] };
/** Photos of one person by what cannot be a coincidence: the passport number or the register number, never the name. */
function withSame(docs: PassportDoc[]): Seen[] {
  const by = new Map<string, PassportDoc[]>();
  const keys = (doc: PassportDoc) => [doc.fields.passportNumber && `p${doc.fields.passportNumber.toUpperCase()}`, digitsOf(doc.fields.registerNumber) && `r${digitsOf(doc.fields.registerNumber)}`].filter(Boolean);
  for (const doc of docs) for (const key of keys(doc)) by.set(key, [...(by.get(key) ?? []), doc]);
  return docs.map((doc) => ({ ...doc, same: [...new Set([doc.id, ...keys(doc).flatMap((key) => by.get(key)!).filter((other) => !strangers(whoOf(doc), whoOf(other))).map((other) => other.id)])] }));
}

type Decided = Map<number, PersonRow[]>;
/** Which bookings a passport photo belongs to when staff have not said: one for certain, or the ones to ask about. */
function placesOf(doc: Seen, bookings: Placed[], decided: Decided): Map<string, Traveller["status"]> {
  const out = new Map<string, Traveller["status"]>();
  // An answer about one photo of a passport is an answer about the others; its own comes last and wins.
  const said = new Map([...doc.same].reverse().flatMap((id) => decided.get(id) ?? []).map((row) => [row.bookingId, row.away ? "away" as const : "going" as const]));
  for (const booking of bookings) {
    const status = said.get(booking.id) ?? (doc.same.some((id) => booking.notTravelling.has(String(id))) ? "away" : booking.open && booking.named.some((person) => sameRegister(doc.fields.registerNumber, person.register)) ? "going" : null);
    if (status) out.set(booking.id, status);
  }
  // The trips this photo can be for: this chat's, and any it is certainly on. One sent after a trip left was not for that trip.
  let rest = bookings.filter((booking) => booking.open && (!booking.start || booking.start >= doc.receivedOn) && (out.get(booking.id) === "going" || (booking.senderId === doc.senderId && !out.has(booking.id))))
    .sort((a, b) => (a.start || "9999").localeCompare(b.start || "9999"));
  for (let first = true; rest.length; first = false) {
    // Booked after the first of them had left: a new trip of the same customer, settled on its own, and the same people are only offered.
    const { start } = rest[0];
    const together = rest.filter((booking) => booking === rest[0] || !start || booking.written <= start);
    rest = rest.filter((booking) => !together.includes(booking));
    if (together.some((booking) => out.get(booking.id) === "going")) continue;
    for (const booking of together) out.set(booking.id, first && together.length === 1 ? "going" : "ask");
  }
  return out;
}

type Piece = PersonFields & Pick<Traveller, "status" | "name" | "cyrillicName" | "cyrillicRegister" | "expiryVerified" | "unsure" | "withMotherOn" | "note" | "canReread"> & { documentId: number | null; rowId: string | null; said: boolean; edited: boolean; received: string };
const CYRILLIC = /[А-ЯЁӨҮа-яёөү]/u;

const fromDoc = (doc: PassportDoc, status: Traveller["status"], said: boolean, note: string): Piece => ({
  status, said, edited: doc.edited, documentId: doc.id, rowId: null, received: doc.receivedOn, note, canReread: doc.canReread,
  surname: doc.fields.surname, givenName: doc.fields.givenName, name: doc.fields.fullName, register: doc.fields.registerNumber, passportNumber: doc.fields.passportNumber,
  birthDate: dayFrom(doc.fields.birthDate, 1900) ?? (birthFromRegister(doc.fields.registerNumber) || doc.fields.birthDate), expiryDate: doc.fields.expiryDate, sex: doc.fields.sex, expiryVerified: doc.fields.expiryVerified, unsure: doc.fields.doubts, withMotherOn: doc.fields.withMotherOn, cyrillicName: "", cyrillicRegister: "",
});
function fromTyped(person: PersonFields, more: Partial<Piece>): Piece {
  const name = [person.surname, person.givenName].filter(Boolean).join(" ");
  const cyrillic = CYRILLIC.test(name);
  return {
    ...person, birthDate: person.birthDate || birthFromRegister(person.register), status: "going", said: true, edited: false, documentId: null, rowId: null, received: "9999", note: "", canReread: false,
    name, expiryVerified: true, cyrillicName: cyrillic ? name : "", cyrillicRegister: CYRILLIC.test(person.register) ? person.register : "", ...more,
  };
}

/** One wrong digit, or two neighbours that changed places («90011012» for «90010112»): a slip, not another number. */
const slip = (one: string, two: string): boolean => {
  const off = [...one].flatMap((digit, i) => (digit === two[i] ? [] : [i]));
  return off.length === 1 || (off.length === 2 && off[1] === off[0] + 1 && one[off[0]] === two[off[1]] && one[off[1]] === two[off[0]]);
};
const samePerson = (a: Piece, b: Piece): boolean => {
  if (a.passportNumber && a.passportNumber.toUpperCase() === b.passportNumber.toUpperCase()) return true;
  const [one, two] = [digitsOf(a.register), digitsOf(b.register)];
  if (one && two && one !== two) return nameKey(a.name) !== "" && nameKey(a.name) === nameKey(b.name) && slip(one, two) && !(a.passportNumber && b.passportNumber);
  if (one && two) return !strangers(a, b);
  return nameKey(a.name) !== "" && nameKey(a.name) === nameKey(b.name) && (!a.birthDate || !b.birthDate || a.birthDate === b.birthDate);
};
const filled = (piece: Piece) => [piece.name, piece.register, piece.passportNumber, piece.birthDate, piece.expiryDate].filter(Boolean).length;
/** The best source first: a photo (of the newer passport, the one staff corrected, the fuller reading, the proven one, the later photo), then what staff typed; the contract's words last. */
const best = (a: Piece, b: Piece): number => {
  const [longer, other] = a.expiryDate > b.expiryDate ? [a, b] : [b, a];
  // A renewed passport read only by eye still wins over the old one, unless it came first: then its date is the misread one.
  const renewed = a.passportNumber && b.passportNumber && a.passportNumber !== b.passportNumber && (a.expiryVerified === b.expiryVerified || longer.received >= other.received);
  return Number(b.documentId !== null) - Number(a.documentId !== null) || Number(b.rowId !== null) - Number(a.rowId !== null)
    || (renewed ? b.expiryDate.localeCompare(a.expiryDate) : 0)
    || ((a.passportNumber && a.passportNumber === b.passportNumber) || (a.expiryDate && a.expiryDate === b.expiryDate) ? Number(b.edited) - Number(a.edited) : 0)
    || filled(b) - filled(a) || Number(b.expiryVerified) - Number(a.expiryVerified) || b.received.localeCompare(a.received) || (a.documentId ?? 0) - (b.documentId ?? 0);
};

function joined(pieces: Piece[], preview: (id: number) => string): Traveller {
  const order = [...pieces].sort(best);
  const documentIds = order.flatMap((piece) => (piece.documentId === null ? [] : [piece.documentId]));
  // Beside a photo, Cyrillic words of the contract are the Cyrillic name, never the passport's own spelling.
  const latin = documentIds.length ? order.filter((piece) => piece.documentId !== null || !CYRILLIC.test(piece.name + piece.register)) : order;
  const first = <K extends keyof PersonFields | "name" | "cyrillicName" | "cyrillicRegister">(key: K, from = order): string => from.find((piece) => piece[key])?.[key] ?? "";
  // The two halves of a name come from one source: a surname from the photo and a given name typed by hand would be two spellings.
  const named = latin.find((piece) => piece.surname && piece.givenName) ?? latin[0];
  const dated = order.find((piece) => piece.expiryDate);
  // A doubt counts only for the reading that is shown: a second photo or a number typed by staff settles it.
  const from: Array<[PassportDoubt, Piece | undefined]> = [["name", named], ["register", latin.find((piece) => piece.register)], ["number", order.find((piece) => piece.passportNumber)]];
  const unsure = from.flatMap(([doubt, piece]) => (piece?.unsure?.includes(doubt) && !(doubt === "register" && first("cyrillicRegister")) ? [doubt] : []));
  const said = pieces.filter((piece) => piece.said);
  const inContract = pieces.some((piece) => piece.documentId === null && piece.rowId === null);
  // Nobody pressed anything here: «not travelling» chosen in the contract counts unless the contract still names them.
  const ranks = said.length || inContract ? (["going", "away", "ask"] as const) : (["away", "going", "ask"] as const);
  const status = ranks.find((value) => (said.length ? said : pieces).some((piece) => piece.status === value))!;
  // Two spellings of one number: the birthday in the passport says whose digits are right.
  const read = first("register", latin), written = first("cyrillicRegister"), birth = first("birthDate");
  const register = written && registerFitsBirth(read, birth) === false && registerFitsBirth(written, birth) ? read.replace(/\d{8}$/, digitsOf(written)) : read;
  const rowIds = order.flatMap((piece) => piece.rowId ?? []);
  const rowId = rowIds[0] ?? null;
  return {
    // The same for as long as they are on the booking, also when a note or a photo is added.
    key: inContract ? `r${digitsOf(pieces.find((piece) => piece.documentId === null && piece.rowId === null)!.register)}` : rowId ?? `d${Math.min(...documentIds)}`, status, rowId, rowIds, inContract, documentIds,
    surname: named.surname, givenName: named.givenName, name: first("name", latin), register, passportNumber: first("passportNumber"), birthDate: birth,
    expiryDate: dated?.expiryDate ?? "", expiryVerified: dated?.expiryVerified ?? false, unsure, withMotherOn: pieces.map((piece) => piece.withMotherOn ?? "").sort().at(-1) || undefined, sex: first("sex"), cyrillicName: first("cyrillicName"), cyrillicRegister: first("cyrillicRegister"),
    note: [...new Set(pieces.map((piece) => piece.note).filter(Boolean))].join("; "), photoUrl: documentIds.length ? preview(documentIds[0]) : "", canReread: documentIds.length > 0 && order.find((piece) => piece.documentId !== null)!.canReread,
  };
}

/**
 * A note was written for somebody the contract names, and then their register number was put right in the contract: the
 * number kept with the note is the old one, so the name says who it is. Somebody typed by hand keeps their own number.
 */
function renumbered(row: PersonRow, named: Named[], pieces: Piece[]): PersonFields {
  const person = row.person!;
  const digits = digitsOf(person.register);
  if (row.away === false || !digits || [...named, ...pieces.filter((piece) => piece.documentId !== null)].some((item) => digitsOf(item.register) === digits)) return person;
  const key = nameKey([person.surname, person.givenName].filter(Boolean).join(" "));
  const same = named.filter((item) => key && nameKey(item.name) === key);
  return same.length === 1 && !pieces.some((piece) => piece.rowId !== null && digitsOf(piece.register) === digitsOf(same[0].register)) ? { ...person, register: same[0].register, birthDate: "" } : person;
}

/**
 * A booking made outside Messenger is tied to no chat, though its people may have sent their passports in one. The chat is
 * theirs when somebody on the booking is certainly in it, or when two of the names are. Then a photo of that chat which is
 * for no booking yet goes to the person written here with the same whole name; another register number or birthday is another person.
 */
function placeByName(places: Map<Seen, Map<string, Traveller["status"]>>, bookings: Placed[], rows: PersonRow[]): void {
  const free = new Map<string, Seen[]>(), certain = new Set<string>();
  for (const [doc, at] of places) {
    if (!at.size && nameKey(doc.fields.fullName)) free.set(doc.senderId, [...(free.get(doc.senderId) ?? []), doc]);
    for (const [id, status] of at) if (status === "going") certain.add(`${id} ${doc.senderId}`);
  }
  if (!free.size) return;
  const found = new Map<Seen, string[]>();
  for (const booking of bookings) {
    if (!booking.open || booking.senderId) continue;
    const written = [
      ...booking.named.map(({ name, register }) => ({ surname: "", givenName: name, register, passportNumber: "", birthDate: "", expiryDate: "", sex: "" })),
      ...rows.flatMap((row) => (row.bookingId === booking.id && row.documentId === null && row.person && row.away !== true ? [row.person] : [])),
    ].map((person) => fromTyped(person, { said: false, received: "" })).filter((person) => nameKey(person.name));
    if (!written.length) continue;
    for (const [sender, sent] of free) {
      const mine = sent.filter((doc) => (!booking.start || booking.start >= doc.receivedOn) && written.some((person) => nameKey(person.name) === nameKey(doc.fields.fullName) && samePerson(person, fromDoc(doc, "going", false, ""))));
      if (certain.has(`${booking.id} ${sender}`) || new Set(mine.map((doc) => nameKey(doc.fields.fullName))).size > 1) for (const doc of mine) found.set(doc, [...(found.get(doc) ?? []), booking.id]);
    }
  }
  for (const [doc, ids] of found) for (const id of ids) places.get(doc)!.set(id, ids.length === 1 ? "going" : "ask");
}

/** The people of every booking. `contracts`: the words of the contract, by booking id. */
export function travellers(bookings: Booking[], contracts: Map<string, ContractPeople>, docs: PassportDoc[], rows: PersonRow[], preview: (id: number) => string): Map<string, Traveller[]> {
  const placed: Placed[] = bookings.map((booking) => {
    const contract = contracts.get(booking.id);
    return {
      id: booking.id, senderId: booking.senderId, start: listDay(booking), written: booking.createdOn, open: !booking.cancelled && !booking.contractDeleted,
      named: namedInContract(contract?.names ?? ""), notTravelling: new Set((contract?.notTravelling ?? "").split(",").filter(Boolean)),
    };
  });
  const pieces = new Map<string, Piece[]>(placed.map((booking) => [booking.id, []]));
  const [decided, notes]: [Decided, Map<string, string>] = [new Map(), new Map()];
  for (const row of rows) if (row.documentId !== null) {
    if (row.away !== null) decided.set(row.documentId, [...(decided.get(row.documentId) ?? []), row]);
    notes.set(`${row.bookingId} ${row.documentId}`, row.note);
  }
  const seen = withSame(docs), places = new Map(seen.map((doc) => [doc, placesOf(doc, placed, decided)]));
  placeByName(places, placed, rows);
  for (const doc of seen) {
    const answered = new Set(doc.same.flatMap((id) => decided.get(id) ?? []).map((row) => row.bookingId));
    for (const [id, status] of places.get(doc)!) pieces.get(id)?.push(fromDoc(doc, status, answered.has(id), notes.get(`${id} ${doc.id}`) ?? ""));
  }
  for (const booking of placed) for (const { name, register } of booking.named) {
    const [surname = "", ...given] = name.split(" ");
    pieces.get(booking.id)!.push(fromTyped({ surname: given.length ? surname : "", givenName: given.length ? given.join(" ") : surname, register, passportNumber: "", birthDate: "", expiryDate: "", sex: "" }, { said: false, received: "" }));
  }
  for (const row of rows) if (row.documentId === null && row.person) pieces.get(row.bookingId)?.push(fromTyped(renumbered(row, placed.find((booking) => booking.id === row.bookingId)?.named ?? [], pieces.get(row.bookingId) ?? []), { rowId: row.id, note: row.note, status: row.away ? "away" : "going", said: row.away !== null }));
  return new Map([...pieces].map(([id, list]) => {
    const groups: Piece[][] = [];
    for (const piece of list) {
      const same = groups.filter((group) => group.some((other) => samePerson(other, piece)));
      const group = same[0] ?? [];
      if (!same.length) groups.push(group);
      group.push(piece);
      // This photo shows that two entries were one person: the number of one, the name of the other.
      for (const other of same.slice(1)) { group.push(...other); groups.splice(groups.indexOf(other), 1); }
    }
    // Only a note is left of somebody the contract no longer names. It stays in the database, for when it names them again.
    const alone = (group: Piece[]) => contracts.has(id) && group.every((piece) => piece.rowId !== null && !piece.said);
    return [id, groups.filter((group) => !alone(group)).map((group) => joined(group, preview))];
  }));
}

/** Staff wrote about it themselves («итгэмжлэл ирсэн», «аавтайгаа явна»): the reminder has done its work. */
const CONSENT_WRITTEN = /итгэмжлэл|аавтай|ээжтэй/iu;
/** «Итгэмжлэл»: under 18 on the day they leave, and the father is not on this booking. Null when there is nothing to say. */
export function consentOf(person: Traveller, booking: Booking): ConsentNote | null {
  const day = listDay(booking);
  if (!day || person.status !== "going" || CONSENT_WRITTEN.test(person.note)) return null;
  const group = booking.people.filter((other) => other.status !== "away").map((other) => ({ surname: other.surname, givenName: other.givenName, name: other.name, otherName: other.cyrillicName, birthDate: other.birthDate, register: other.register, withMotherOn: other.withMotherOn, key: other.key }));
  return [...consentNotes(group, day)].find(([member]) => member.key === person.key)?.[1] ?? null;
}

/** Something wrong with one person's passport. `grave`: they cannot travel, or a paper would be wrong. `later`: only the border minds. */
export type PersonIssue = { text: string; grave: boolean; later?: boolean };
/** Six months from the day they are back is what a border asks for. */
const VALID_MONTHS = 6;
export function issuesOf(person: Traveller, booking: Booking): PersonIssue[] {
  const out: PersonIssue[] = [];
  const add = (text: string, grave = true, later = false) => out.push({ text, grave, ...(later && { later }) });
  if (!person.passportNumber) add(person.documentIds.length ? "Паспортын дугаар уншигдаагүй" : "Паспорт ирээгүй");
  if (!person.name) add("Нэр уншигдаагүй");
  const start = listDay(booking);
  const expires = dayFrom(person.expiryDate);
  if (start && expires) {
    const back = returnOf(booking)!.day;
    const until = new Date(`${back}T00:00:00Z`);
    until.setUTCMonth(until.getUTCMonth() + VALID_MONTHS);
    const doubt = person.expiryVerified ? "" : " (зургаар нь шалгана уу)";
    if (expires <= back) add(`Паспорт ${expires}-нд дуусна${doubt}`);
    else if (expires < until.toISOString().slice(0, 10)) add(`Паспорт буцсанаас хойш ${VALID_MONTHS} сар хүрэхгүй: ${expires}${doubt}`, true, true);
  } else if (person.documentIds.length && !expires) add("Дуусах өдөр уншигдаагүй", false);
  if (person.documentIds.length && !person.register) add("Регистр уншигдаагүй", false);
  for (const doubt of person.unsure ?? []) add(DOUBT_TEXT[doubt], false);
  if (registerFitsBirth(person.register, person.birthDate) === false) add("Регистр, төрсөн өдөр зөрж байна");
  const consent = consentOf(person, booking);
  if (consent && !consent.settled) add(consent.text, false, true);
  return out;
}

/** On the day they leave: «34 настай». Empty when not known. */
export function ageOf(person: Traveller, booking: Booking): string {
  const start = listDay(booking);
  const months = start ? ageInMonths(person.birthDate, start) : null;
  return months === null ? "" : ageText(months);
}
/** Under 2 an infant, under 12 a child, as her own lists have it. */
export function ageGroup(person: Traveller, booking: Booking): string {
  const start = listDay(booking);
  const months = start ? ageInMonths(person.birthDate, start) : null;
  return months === null ? "" : months < 24 ? "Нярай" : months < 144 ? "Хүүхэд" : "Том хүн";
}

export type PeopleState = { need: number; going: number; passports: number; missing: number; extra: number; ask: number; grave: number; /** Everybody is here and nothing is wrong. */ complete: boolean };
export function peopleState(booking: Booking): PeopleState {
  const need = peopleOf(booking.facts);
  const going = booking.people.filter((person) => person.status === "going");
  // A photo counts also when it could not be read: the passport is here.
  const passports = going.filter((person) => person.documentIds.length || person.passportNumber).length;
  const ask = booking.people.filter((person) => person.status === "ask").length;
  const grave = going.filter((person) => (person.documentIds.length || person.passportNumber) && issuesOf(person, booking).some((issue) => issue.grave)).length;
  const [missing, extra] = [Math.max(0, need - passports), Math.max(0, going.length - need)];
  return { need, going: going.length, passports, missing, extra, ask, grave, complete: need > 0 && !missing && !extra && !ask && !grave };
}

/** One line per person for her own sheet: surname, name, register, passport, birth, expiry. */
export const sheetLines = (people: Traveller[]): string => people.filter((person) => person.status === "going").map((person) =>
  [...(person.surname && person.givenName ? [person.surname, person.givenName] : ["", person.name]), person.cyrillicRegister || person.register, person.passportNumber, person.birthDate, person.expiryDate].map((cell) => cell.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
