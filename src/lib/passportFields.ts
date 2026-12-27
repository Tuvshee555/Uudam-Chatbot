/**
 * What staff copy from a customer's passport photo into their own sheet: surname, given name,
 * register number and passport number (admin «Ирсэн зургууд»).
 *
 * New photos have these as their own fields (customerDocuments.ts asks the reader for them). Photos
 * read before 2026-12-19 only have `full_name`, whose word order varies, and the page text the reader
 * copied («Surname … Given names … Personal No. …»). The fields are taken from that text here, with no
 * new model call. Nothing is guessed: a surname and given name are used only when together they are
 * exactly the words of `full_name` (labelled, split by the bottom line, or in the order the page prints them:
 * the surname always stands above the given name), and a register number without its label only when its digits carry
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
  /** The register number's letters and digits are proven by their own check digit, or staff typed them. */
  registerVerified: boolean;
  /** What must be compared with the photo before it is used: nothing proves it and it does not look right. */
  doubts: PassportDoubt[];
  /** The day staff said «Ээжтэйгээ яваа» about this child (guardianConsent.ts). */
  withMotherOn?: string;
};
export type PassportDoubt = "name" | "register" | "number";
/** Said wherever the value is used: the card, the copied lines, the booking, the insurance list and the contract. */
export const DOUBT_TEXT: Record<PassportDoubt, string> = {
  name: "Нэрийг зургаас шалгах",
  register: "Регистрийг зургаас шалгах",
  number: "Паспортын дугаарыг зургаас шалгах",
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

/** Two Cyrillic letters as a passport prints them («R YU», «U KH»). No register number starts with Y alone: «YU…» lost its first letter. */
const REGISTER_LETTERS = /^(?:KH|TS|CH|SH|ZH|Y[UAOE]|[A-GI-VZ])(?:KH|TS|CH|SH|ZH|Y[UAOE]|[A-GI-VYZ])$/;
const registerLooksRight = (register: string) => /^[^\d]+\d{8}$/.test(register) && REGISTER_LETTERS.test(register.slice(0, -8));
/** One or two letters and seven digits: a line that lost a digit can agree with its check digit by luck. */
const PASSPORT_NUMBER = /^[A-Z]{1,2}\d{7}$/;
/** Digits an eye takes for a letter in the letters of the register number. */
const LETTER_OF: Record<string, string> = { "0": "O", "1": "I", "2": "Z", "5": "S", "8": "B" };

/**
 * The second line at the bottom of the page (passport number, birth date, expiry date, register number).
 * A value is returned only when its own check digit agrees, so a misread character rarely gets through. The register
 * number is returned when its digits carry the birth date; `registerProven` says its check digit agrees as well.
 */
export function readMrz(value: string): { passportNumber: string; birth: string; expiry: string; register: string; registerProven: boolean } | null {
  const line = value.toUpperCase().replace(/[\s\u200B-\u200D\uFEFF]+/g, "")
    .match(/([A-Z0-9<]{9})([\dO])MNG(\d{6})(\d)[MF<X](\d{6})(\d)([A-Z0-9<]*)/);
  if (!line) return null;
  const birth = checkDigitOk(line[3], line[4]) ? line[3] : "";
  const personal = line[7].match(/^([A-Z0-9<]*?)(\d{8})(?:<*(\d))?/);
  const spelled = personal ? personal[1].replace(/\d/g, (digit) => LETTER_OF[digit] ?? digit) : "";
  const register = personal && /^[A-Z]{2,5}$/.test(spelled.replace(/</g, "")) ? ["", spelled.replace(/</g, ""), personal[2]] : null;
  const month = register ? Number(register[2].slice(2, 4)) : 0;
  const registerAgrees = Boolean(register && birth && register[2].slice(0, 2) === birth.slice(0, 2)
    && [Number(birth.slice(2, 4)), Number(birth.slice(2, 4)) + 20].includes(month) && register[2].slice(4, 6) === birth.slice(4));
  const number = line[1].replace(/</g, "");
  return {
    passportNumber: /^[A-Z]/.test(line[1]) && PASSPORT_NUMBER.test(number) && checkDigitOk(line[1], line[2].replace("O", "0")) ? number : "",
    birth,
    expiry: checkDigitOk(line[5], line[6]) ? line[5] : "",
    register: register && registerAgrees ? `${register[1]}${register[2]}` : "",
    registerProven: Boolean(personal?.[3] && register && registerAgrees && REGISTER_LETTERS.test(register[1])
      && checkDigitOk(`${spelled}${personal[2]}`, personal[3])),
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

/**
 * The name printed above and the same name in the bottom line are two readings of it: a wrong letter in one shows as a
 * difference. A long name is cut short in the line, so there only its beginning is compared. Latin letters only.
 */
function namesDiffer(surname: string, givenName: string, mrz: string): boolean {
  const line = mrz.toUpperCase().replace(/[\s\u200B-\u200D\uFEFF]+/g, "")
    .replace(/[A-Z0-9<]{9}[\dO]MNG\d{6}.*$/, "").match(/P[A-Z<]MNG([A-Z<]+)/)?.[1].replace(/</g, "") ?? "";
  const printed = `${surname}${givenName}`.toUpperCase().replace(/[\s'’.-]/g, "");
  if (!line || !surname || !givenName || /[^A-Z]/.test(printed)) return false;
  return line.length >= 36 ? !printed.startsWith(line) : printed !== line;
}

/** The reader marked a letter it could not see («R?YU 02322311»): what is left is not the register number. */
const UNCLEAR = /[?*_\uFFFD]\s*$/;

const registerOf = (letters: string, digits: string) => `${letters.replace(/\s+/g, "").toUpperCase()}${digits}`;

function registerFromText(pageText: string, birthDate: string): string {
  const labelled = pageText.match(REGISTER_LABELLED);
  if (labelled) return registerOf(labelled[1], labelled[2]);
  for (const match of pageText.matchAll(REGISTER_BARE)) {
    if (UNCLEAR.test(pageText.slice(0, match.index))) continue;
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

/** Letters only, one space between words: «BAT-ERDENE» and «BAT ERDENE» are one spelling. */
const spelled = (value: string) => value.toUpperCase().replace(/[^\p{L}]+/gu, " ").trim();

/**
 * Which of two words is the surname, from the bottom line («SURNAME<<GIVEN») or, failing that, from the page itself: it
 * prints the surname first, so the two words side by side are in that order. Null when neither has both words.
 */
function orderOnPage(one: string, other: string, code: string, pageText: string): [string, string] | null {
  const line = `${code} ${pageText}`.toUpperCase().replace(/\s+/g, "").match(/P[A-Z<]MNG([A-Z<]+?)<<([A-Z]+(?:<[A-Z]+)*)/);
  const page = ` ${spelled(pageText)} `;
  const tight = (value: string) => spelled(value).replace(/ /g, "");
  const inLine = (first: string, second: string) => Boolean(line) && tight(line![1]) === tight(first) && tight(line![2]) === tight(second);
  const onPage = (first: string, second: string) => page.includes(` ${spelled(first)} ${spelled(second)} `);
  if (!spelled(one) || !spelled(other) || spelled(one) === spelled(other)) return null;
  for (const seen of [inLine, onPage]) {
    const [asGiven, turned] = [seen(one, other), seen(other, one)];
    if (asGiven !== turned) return asGiven ? [one, other] : [other, one];
  }
  return null;
}

/** Surname and given name from the copied page text or the summary, only when they are the full name's words. */
function namesFromText(pageText: string, summary: string, fullName: string, code: string): { surname: string; givenName: string } | null {
  const surname = pageText.match(SURNAME_IN_PAGE)?.[1] || "";
  const given = pageText.match(GIVEN_IN_PAGE)?.[1] || "";
  const summed = summary.match(NAMES_IN_SUMMARY);
  const pairs: Array<[string, string]> = [[surname, given], [summed?.[1] || "", summed?.[2] || ""]];
  for (const [family, own] of pairs) {
    if (!family || !own) continue;
    if (fullName && words(`${family} ${own}`) !== words(fullName)) continue;
    return { surname: family.toUpperCase(), givenName: own.toUpperCase() };
  }
  const read = fullName.split(/\s+/).filter(Boolean);
  const order = read.length === 2 ? orderOnPage(read[0], read[1], code, pageText) : null;
  return order && { surname: order[0].toUpperCase(), givenName: order[1].toUpperCase() };
}

export function passportFields(extracted: Record<string, unknown> | null | undefined): PassportFields {
  const data = record(extracted);
  const passport = record(data.passport);
  const pageText = text(data.visible_text);
  const readName = text(passport.full_name);
  const birthDate = text(passport.date_of_birth);

  const stored = { surname: text(passport.surname), givenName: text(passport.given_name) };
  const names = stored.surname || stored.givenName ? stored : namesFromText(pageText, text(data.summary), readName, text(passport.mrz));
  const surname = names?.surname || "";
  const givenName = names?.givenName || "";
  // What staff typed in «Засах» is final; otherwise a value the check digits prove beats the one read by eye.
  const mrz = passport.staff_edited === true ? null : readMrz(text(passport.mrz) || pageText);
  const staffTyped = passport.staff_edited === true;
  const typed = text(passport.register_number).replace(/\s+/g, "").toUpperCase();
  const seen = (staffTyped || !/[?*_\uFFFD]/.test(typed) ? typed : "") || registerFromText(pageText, birthDate);
  // The bottom line has the same letters in Latin: it also settles a number written in Cyrillic or short of a letter.
  const useLine = mrz?.register && (mrz.registerProven || !seen || (!registerLooksRight(seen) && registerLooksRight(mrz.register)));
  const registerNumber = useLine && mrz ? mrz.register : seen;
  const registerVerified = staffTyped || Boolean(mrz?.registerProven);
  const passportNumber = mrz?.passportNumber || text(passport.passport_number).replace(/\s+/g, "");
  const doubts: PassportFields["doubts"] = [];
  if (!staffTyped && namesDiffer(surname, givenName, text(passport.mrz))) doubts.push("name");
  if (registerNumber && !registerVerified && (!registerLooksRight(registerNumber) || Boolean(mrz?.register && mrz.register !== registerNumber))) doubts.push("register");
  if (passportNumber && !staffTyped && !mrz?.passportNumber && !PASSPORT_NUMBER.test(passportNumber.toUpperCase())) doubts.push("number");
  const readBirth = fullYearDate(passportDate(birthDate), "birth", registerNumber);

  return {
    surname,
    givenName,
    fullName: surname && givenName ? `${surname} ${givenName}` : readName || surname || givenName,
    registerNumber,
    passportNumber,
    birthDate: (mrz?.birth && mrzBirth(mrz.birth, registerNumber, readBirth)) || readBirth,
    expiryDate: mrz?.expiry ? mrzDate("20", mrz.expiry) : fullYearDate(passportDate(passport.expiry_date), "expiry", registerNumber),
    sex: text(passport.sex),
    expiryVerified: Boolean(mrz?.expiry) || staffTyped,
    registerVerified,
    doubts,
    ...(text(passport.with_mother_on) && { withMotherOn: text(passport.with_mother_on) }),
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
  if (!line || !line.passportNumber || !line.birth || !line.expiry || !line.registerProven) return false;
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

/**
 * Enough for the arrival card, which asks for the names, the number and the birthday only: the two bottom lines agree with
 * the page, and the check digits of the number and the birthday are right. The register number may be in doubt.
 */
export function cardReadingProven(read: Record<string, unknown>): boolean {
  const code = text(read.mrz), line = readMrz(code), number = text(read.passport_number).replace(/\s+/g, "").toUpperCase();
  if (!line?.birth || passportDate(read.date_of_birth).replace(/^\d{2}(\d{2})-(\d{2})-(\d{2})$/, "$1$2$3") !== line.birth) return false;
  const name = code.toUpperCase().replace(/\s+/g, "").match(/P[A-Z<]MNG([A-Z<]+)/)?.[1].split("<<") || [];
  const [surname, given] = [letters(text(read.surname)), letters(text(read.given_name))];
  if (!surname || !given || surname !== letters(name[0] || "") || given !== letters(name[1] || "")) return false;
  // «PE0000000<9MNG»: a filler the reader put in by itself. This kind of number fills all nine places, so none belongs there.
  const digit = /^PE\d{7}$/.test(number) ? code.toUpperCase().replace(/\s+/g, "").match(new RegExp(`${number}<?(\\d)MNG`))?.[1] : undefined;
  return line.passportNumber ? line.passportNumber === number : digit !== undefined && checkDigitOk(number, digit);
}

export const REREAD_MAX_TRIES = 3;

/** An older reading that kept one passport while its own words name two numbers. Then the photo is worth reading again. */
export function mentionsSeveral(extracted: Record<string, unknown> | null | undefined): boolean {
  const { visible_text, summary, photo_cut, split_from } = record(extracted);
  if (photo_cut || split_from) return false;
  return new Set((`${text(visible_text)} ${text(summary)}`.match(/\bP?E\s?\d{7}(?!\d)/g) ?? []).map((number) => number.replace(/\s/g, ""))).size > 1;
}

/** A copy field is empty or does not look right, or an alarming expiry date was only read by eye: worth reading the photo again. */
export function passportNeedsReread(extracted: Record<string, unknown> | null | undefined): boolean {
  const passport = record(record(extracted).passport);
  if (text(passport.reread_at) || passport.staff_edited === true || Number(passport.reread_tries || 0) >= REREAD_MAX_TRIES) return false;
  if (mentionsSeveral(extracted)) return true;
  const fields = passportFields(extracted);
  return !fields.surname || !fields.givenName || !fields.registerNumber || !fields.passportNumber || fields.doubts.length > 0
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
export function passportCopyLines(list: PassportFields[]): { text: string; count: number; repeated: number; unread: number; incomplete: number; /** Names whose line must be compared with the photo. */ doubtful: string[] } {
  const filled = (fields: PassportFields) => [fields.fullName, fields.registerNumber, fields.passportNumber].filter(Boolean).length;
  const surer = (fields: PassportFields, before: PassportFields) => filled(fields) > filled(before)
    || (filled(fields) === filled(before) && (Number(fields.registerVerified) - Number(before.registerVerified) || before.doubts.length - fields.doubts.length) > 0);
  const kept = new Map<string, PassportFields>();
  let repeated = 0;
  let unread = 0;
  for (const fields of list) {
    const line = passportCopyLine(fields);
    if (!line) { unread += 1; continue; }
    const key = fields.passportNumber.toUpperCase() || line.toUpperCase();
    const before = kept.get(key);
    if (before) repeated += 1;
    if (!before || surer(fields, before)) kept.set(key, fields);
  }
  const rows = [...kept.values()];
  return { text: rows.map(passportCopyLine).join("\n"), count: rows.length, repeated, unread, incomplete: rows.filter((fields) => filled(fields) < 3).length,
    doubtful: rows.filter((fields) => fields.doubts.length).map((fields) => fields.fullName || fields.passportNumber) };
}

/** One spreadsheet line: surname, given name, register, passport number, birth date, expiry date. */
export function passportSheetLine(fields: PassportFields): string {
  const name = fields.surname && fields.givenName ? [fields.surname, fields.givenName] : ["", fields.fullName];
  return [...name, fields.registerNumber, fields.passportNumber, fields.birthDate, fields.expiryDate]
    .map((cell) => cell.replace(/[\t\r\n]+/g, " "))
    .join("\t");
}
