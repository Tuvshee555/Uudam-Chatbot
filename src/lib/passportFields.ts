/**
 * What staff copy from a customer's passport photo into their own sheet: surname, given name,
 * register number and passport number (admin «Ирсэн зургууд»).
 *
 * New photos have these as their own fields (customerDocuments.ts asks the reader for them). Photos
 * read before 2026-12-19 only have `full_name`, whose word order varies, and the page text the reader
 * copied («Surname … Given names … Personal No. …»). The fields are taken from that text here, with no
 * new model call. Nothing is guessed: a surname and given name are used only when together they are
 * exactly the words of `full_name`, and a register number without its label only when its digits carry
 * the birth date. The register number stays in the letters the passport prints (Latin): turning them
 * into Cyrillic has more than one answer (U is У, Ү or Ө).
 *
 * No imports: the admin page uses this file in the browser.
 */

export type PassportFields = {
  surname: string;
  givenName: string;
  /** Surname then given name when both are known, otherwise the name as it was read. */
  fullName: string;
  registerNumber: string;
  passportNumber: string;
  birthDate: string;
  expiryDate: string;
  sex: string;
  /** The expiry date is proven by the check digit of the passport's bottom lines, not only read by eye. */
  expiryVerified: boolean;
};

const text = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** Month words the old reader wrote in Cyrillic («19 Март 1975»). */
const MONTHS_CYRILLIC = ["ЯНВ", "ФЕВ", "МАР", "АПР", "МАЙ", "ИЮН", "ИЮЛ", "АВГ", "СЕН", "ОКТ", "НОЯ", "ДЕК"];
const two = (value: number | string) => String(value).padStart(2, "0");

/** "14 AUG 2009", "2009.08.14", "2009/8/14" → "2009-08-14"; anything else is returned as written. */
export function passportDate(value: unknown): string {
  const raw = text(value);
  if (/^[0\s./-]+$/.test(raw)) return ""; // "0000-00-00": the reader saw no date
  const iso = raw.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
  if (iso) return `${iso[1]}-${two(iso[2])}-${two(iso[3])}`;
  const printed = raw.match(/^(\d{1,2})[\s.-]+([A-Za-z]{3})[A-Za-z]*[\s.-]+(\d{4})$/);
  const month = printed ? MONTHS.indexOf(printed[2].toUpperCase()) : -1;
  if (printed && month >= 0) return `${printed[3]}-${two(month + 1)}-${two(printed[1])}`;
  const cyrillic = raw.match(/^(\d{1,2})\s+([А-Яа-я]{3})[А-Яа-я]*\s+(\d{4})$/);
  const named = cyrillic ? MONTHS_CYRILLIC.indexOf(cyrillic[2].toUpperCase()) : -1;
  if (cyrillic && named >= 0) return `${cyrillic[3]}-${two(named + 1)}-${two(cyrillic[1])}`;
  return raw;
}

/** The ICAO 9303 check digit: each character times 7, 3, 1 in turn, modulo 10. */
function checkDigitOk(field: string, digit: string): boolean {
  let sum = 0;
  for (let i = 0; i < field.length; i += 1) {
    const char = field[i];
    const value = char === "<" ? 0 : /\d/.test(char) ? Number(char) : char.charCodeAt(0) - 55;
    sum += value * [7, 3, 1][i % 3];
  }
  return sum % 10 === Number(digit);
}

/**
 * The second line at the bottom of the page (passport number, birth date, expiry date, register number).
 * A value is returned only when its own check digit agrees, so a misread character rarely gets through.
 */
export function readMrz(value: string): { passportNumber: string; birth: string; expiry: string; register: string } | null {
  const line = value.toUpperCase().replace(/\s+/g, "")
    .match(/([A-Z0-9<]{9})(\d)MNG(\d{6})(\d)[MF<X](\d{6})(\d)([A-Z0-9<]*)/);
  if (!line) return null;
  const birth = checkDigitOk(line[3], line[4]) ? line[3] : "";
  const register = line[7].replace(/</g, "").match(/^([A-Z]{2,4})(\d{8})/);
  const month = register ? Number(register[2].slice(2, 4)) : 0;
  const registerAgrees = Boolean(register && birth && register[2].slice(0, 2) === birth.slice(0, 2)
    && [Number(birth.slice(2, 4)), Number(birth.slice(2, 4)) + 20].includes(month) && register[2].slice(4, 6) === birth.slice(4));
  return {
    passportNumber: checkDigitOk(line[1], line[2]) ? line[1].replace(/</g, "") : "",
    birth,
    expiry: checkDigitOk(line[5], line[6]) ? line[5] : "",
    register: register && registerAgrees ? `${register[1]}${register[2]}` : "",
  };
}

const mrzDate = (century: string, yymmdd: string) => `${century}${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4)}`;

/** The birth date of the bottom line with its century, or "" when nothing settles the century. */
function mrzBirth(yymmdd: string, register: string, readDate: string): string {
  const digits = register.slice(-8);
  if (/^\d{8}$/.test(digits) && digits.slice(0, 2) === yymmdd.slice(0, 2)) return mrzDate(Number(digits.slice(2, 4)) > 20 ? "20" : "19", yymmdd);
  if (Number(yymmdd.slice(0, 2)) > new Date().getFullYear() % 100) return mrzDate("19", yymmdd);
  const read = readDate.match(/^(\d{2})(\d{2})-/);
  return read && read[2] === yymmdd.slice(0, 2) ? mrzDate(read[1], yymmdd) : "";
}

/** Year (last two digits), month and day of a date this file can read; null otherwise. */
function birthParts(value: string): { yy: string; month: number; day: number } | null {
  const iso = passportDate(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return { yy: iso[1].slice(2), month: Number(iso[2]), day: Number(iso[3]) };
  const short = value.match(SHORT_YEAR);
  const month = short ? MONTHS.indexOf(short[2].toUpperCase()) : -1;
  return short && month >= 0 ? { yy: short[3], month: month + 1, day: Number(short[1]) } : null;
}

const SHORT_YEAR = /^(\d{1,2})[\s.-]+([A-Za-z]{3})[A-Za-z]*[\s.-]+(\d{2})$/;

/**
 * "07 JAN 11" (older passports print two-digit years) → a full date. An expiry year is 20YY. A birth
 * year is settled by the register number (its month has 20 added from 2000), or is 19YY when 20YY has
 * not come yet; otherwise it stays as printed.
 */
function fullYearDate(value: string, kind: "birth" | "expiry", register: string): string {
  const short = value.match(SHORT_YEAR);
  const month = short ? MONTHS.indexOf(short[2].toUpperCase()) : -1;
  if (!short || month < 0) return value;
  const digits = register.slice(-8);
  let century = "";
  if (kind === "expiry") century = "20";
  else if (/^\d{8}$/.test(digits) && digitsCarryBirth(digits, value)) century = Number(digits.slice(2, 4)) > 20 ? "20" : "19";
  else if (Number(short[3]) > new Date().getFullYear() % 100) century = "19";
  return century ? `${century}${short[3]}-${two(month + 1)}-${two(short[1])}` : value;
}

/** A register number's digits are YYMMDD + 2; the month has 20 added for people born from 2000. */
function digitsCarryBirth(digits: string, birthDate: string): boolean {
  const birth = birthParts(birthDate);
  if (!birth) return false;
  const month = Number(digits.slice(2, 4));
  return digits.slice(0, 2) === birth.yy && (month === birth.month || month === birth.month + 20)
    && Number(digits.slice(4, 6)) === birth.day;
}

const LETTER = "A-Za-zА-Яа-яЁёӨөҮү";
const REGISTER_LABELLED = new RegExp(
  `(?:personal\\s*(?:no|number)\\.?|регистр(?:ийн)?(?:\\s+дугаар)?)\\s*[:.№#-]?\\s*((?:[${LETTER}]\\s?){1,6}?)\\s*(\\d{8})(?!\\d)`,
  "iu",
);
const REGISTER_BARE = new RegExp(`(?<![${LETTER}\\d])((?:[${LETTER}]{1,3}\\s?){1,2}?)\\s?(\\d{8})(?!\\d)`, "giu");

const registerOf = (letters: string, digits: string) => `${letters.replace(/\s+/g, "").toUpperCase()}${digits}`;

function registerFromText(pageText: string, birthDate: string): string {
  const labelled = pageText.match(REGISTER_LABELLED);
  if (labelled) return registerOf(labelled[1], labelled[2]);
  for (const match of pageText.matchAll(REGISTER_BARE)) {
    if (digitsCarryBirth(match[2], birthDate)) return registerOf(match[1], match[2]);
  }
  return "";
}

const NAME_WORD = `[${LETTER}][${LETTER}'’.-]*`;
const SURNAME_IN_PAGE = new RegExp(`surname\\s*[:-]?\\s*(${NAME_WORD})`, "iu");
const GIVEN_IN_PAGE = new RegExp(`given\\s*names?\\s*[:-]?\\s*(${NAME_WORD})`, "iu");
const NAMES_IN_SUMMARY = new RegExp(
  `(?:овог|эц(?:э)?г(?:ийн|\\s*/\\s*эхийн)\\s+нэр)\\s*[:-]?\\s*(${NAME_WORD})\\s*[,;.]?\\s+нэр\\s*[:-]?\\s*(${NAME_WORD})`,
  "iu",
);

const words = (value: string) => value.toUpperCase().split(/\s+/).filter(Boolean).sort().join(" ");

/** Surname and given name from the copied page text or the summary, only when they are the full name's words. */
function namesFromText(pageText: string, summary: string, fullName: string): { surname: string; givenName: string } | null {
  const surname = pageText.match(SURNAME_IN_PAGE)?.[1] || "";
  const given = pageText.match(GIVEN_IN_PAGE)?.[1] || "";
  const summed = summary.match(NAMES_IN_SUMMARY);
  const pairs: Array<[string, string]> = [[surname, given], [summed?.[1] || "", summed?.[2] || ""]];
  for (const [family, own] of pairs) {
    if (!family || !own) continue;
    if (fullName && words(`${family} ${own}`) !== words(fullName)) continue;
    return { surname: family.toUpperCase(), givenName: own.toUpperCase() };
  }
  return null;
}

export function passportFields(extracted: Record<string, unknown> | null | undefined): PassportFields {
  const data = record(extracted);
  const passport = record(data.passport);
  const pageText = text(data.visible_text);
  const readName = text(passport.full_name);
  const birthDate = text(passport.date_of_birth);

  const stored = { surname: text(passport.surname), givenName: text(passport.given_name) };
  const names = stored.surname || stored.givenName ? stored : namesFromText(pageText, text(data.summary), readName);
  const surname = names?.surname || "";
  const givenName = names?.givenName || "";
  // What staff typed in «Засах» is final; otherwise a value the check digits prove beats the one read by eye.
  const mrz = passport.staff_edited === true ? null : readMrz(text(passport.mrz) || pageText);
  const registerNumber = text(passport.register_number).replace(/\s+/g, "").toUpperCase()
    || registerFromText(pageText, birthDate) || mrz?.register || "";
  const readBirth = fullYearDate(passportDate(birthDate), "birth", registerNumber);

  return {
    surname,
    givenName,
    fullName: surname && givenName ? `${surname} ${givenName}` : readName || surname || givenName,
    registerNumber,
    passportNumber: mrz?.passportNumber || text(passport.passport_number).replace(/\s+/g, ""),
    birthDate: (mrz?.birth && mrzBirth(mrz.birth, registerNumber, readBirth)) || readBirth,
    expiryDate: mrz?.expiry ? mrzDate("20", mrz.expiry) : fullYearDate(passportDate(passport.expiry_date), "expiry", registerNumber),
    sex: text(passport.sex),
    expiryVerified: Boolean(mrz?.expiry) || passport.staff_edited === true,
  };
}

/** Already over, less than six months left, or null when it is valid for longer or the date is unknown. */
export function passportExpiry(fields: PassportFields, now = new Date()): "expired" | "soon" | null {
  const expires = /^\d{4}-\d{2}-\d{2}$/.test(fields.expiryDate) ? new Date(`${fields.expiryDate}T00:00:00`) : null;
  if (!expires || Number.isNaN(expires.getTime())) return null;
  if (expires < now) return "expired";
  const soon = new Date(now);
  soon.setMonth(now.getMonth() + 6);
  return expires < soon ? "soon" : null;
}

const letters = (value: string) => value.toUpperCase().replace(/[^A-Z]/g, "");

/**
 * One reading of the photo that proves itself, so a cheaper model's answer may be kept: the check digits of the
 * bottom line agree for the number and both dates, and everything printed above (names, register number, number,
 * dates) says the same as that line. Names have no check digit, so a Latin name from the first reading must also
 * have the same words. Anything less is not proven, and the stronger model reads the photo.
 */
export function passportReadingProven(read: Record<string, unknown>, stored: Record<string, unknown> = {}): boolean {
  const code = text(read.mrz);
  const line = readMrz(code);
  if (!line || !line.passportNumber || !line.birth || !line.expiry || !line.register) return false;
  const name = code.toUpperCase().replace(/\s+/g, "").match(/P[A-Z<]MNG([A-Z<]+)/)?.[1].split("<<") || [];
  const [surname, given] = [text(read.surname), text(read.given_name)];
  if (!letters(surname) || !letters(given) || letters(surname) !== letters(name[0] || "") || letters(given) !== letters(name[1] || "")) return false;
  const before = text(stored.full_name);
  if (/^[A-Za-z\s'.-]+$/.test(before) && words(before) !== words(`${surname} ${given}`)) return false;
  const short = (value: unknown) => passportDate(value).replace(/^\d{2}(\d{2})-(\d{2})-(\d{2})$/, "$1$2$3");
  const same = (value: unknown, proven: string) => text(value).replace(/\s+/g, "").toUpperCase() === proven;
  return same(read.passport_number, line.passportNumber) && same(read.register_number, line.register)
    && short(read.date_of_birth) === line.birth && short(read.expiry_date) === line.expiry;
}

export const REREAD_MAX_TRIES = 3;

/** A copy field is empty, or an alarming expiry date was only read by eye: worth reading the photo again. */
export function passportNeedsReread(extracted: Record<string, unknown> | null | undefined): boolean {
  const passport = record(record(extracted).passport);
  if (text(passport.reread_at) || passport.staff_edited === true || Number(passport.reread_tries || 0) >= REREAD_MAX_TRIES) return false;
  const fields = passportFields(extracted);
  return !fields.surname || !fields.givenName || !fields.registerNumber || !fields.passportNumber
    || (passportExpiry(fields) !== null && !fields.expiryVerified);
}

/** «OVOG NER REGISTER PASSPORT» with single spaces: the four values staff paste together. A missing one is left out. */
export function passportCopyLine(fields: PassportFields): string {
  return [fields.fullName, fields.registerNumber, fields.passportNumber]
    .map((value) => value.replace(/\s+/g, " ").trim()).filter(Boolean).join(" ");
}

/**
 * The copy line of every passport, one under another, in the order given. A passport photographed twice gives one line
 * (the fuller reading); a photo with nothing read gives none. `incomplete` counts lines with a name or number missing.
 */
export function passportCopyLines(list: PassportFields[]): { text: string; count: number; repeated: number; unread: number; incomplete: number } {
  const filled = (fields: PassportFields) => [fields.fullName, fields.registerNumber, fields.passportNumber].filter(Boolean).length;
  const kept = new Map<string, PassportFields>();
  let repeated = 0;
  let unread = 0;
  for (const fields of list) {
    const line = passportCopyLine(fields);
    if (!line) { unread += 1; continue; }
    const key = fields.passportNumber.toUpperCase() || line.toUpperCase();
    const before = kept.get(key);
    if (before) repeated += 1;
    if (!before || filled(fields) > filled(before)) kept.set(key, fields);
  }
  const rows = [...kept.values()];
  return { text: rows.map(passportCopyLine).join("\n"), count: rows.length, repeated, unread, incomplete: rows.filter((fields) => filled(fields) < 3).length };
}

/** One spreadsheet line: surname, given name, register, passport number, birth date, expiry date. */
export function passportSheetLine(fields: PassportFields): string {
  const name = fields.surname && fields.givenName ? [fields.surname, fields.givenName] : ["", fields.fullName];
  return [...name, fields.registerNumber, fields.passportNumber, fields.birthDate, fields.expiryDate]
    .map((cell) => cell.replace(/[\t\r\n]+/g, " "))
    .join("\t");
}
