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
};

const text = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const two = (value: number | string) => String(value).padStart(2, "0");

/** "14 AUG 2009", "2009.08.14", "2009/8/14" → "2009-08-14"; anything else is returned as written. */
export function passportDate(value: unknown): string {
  const raw = text(value);
  const iso = raw.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
  if (iso) return `${iso[1]}-${two(iso[2])}-${two(iso[3])}`;
  const printed = raw.match(/^(\d{1,2})[\s.-]+([A-Za-z]{3})[A-Za-z]*[\s.-]+(\d{4})$/);
  const month = printed ? MONTHS.indexOf(printed[2].toUpperCase()) : -1;
  if (printed && month >= 0) return `${printed[3]}-${two(month + 1)}-${two(printed[1])}`;
  return raw;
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
  const registerNumber = text(passport.register_number).replace(/\s+/g, "").toUpperCase() || registerFromText(pageText, birthDate);

  return {
    surname,
    givenName,
    fullName: surname && givenName ? `${surname} ${givenName}` : readName || surname || givenName,
    registerNumber,
    passportNumber: text(passport.passport_number).replace(/\s+/g, ""),
    birthDate: fullYearDate(passportDate(birthDate), "birth", registerNumber),
    expiryDate: fullYearDate(passportDate(passport.expiry_date), "expiry", registerNumber),
    sex: text(passport.sex),
  };
}

/** One spreadsheet line: surname, given name, register, passport number, birth date, expiry date. */
export function passportSheetLine(fields: PassportFields): string {
  const name = fields.surname && fields.givenName ? [fields.surname, fields.givenName] : ["", fields.fullName];
  return [...name, fields.registerNumber, fields.passportNumber, fields.birthDate, fields.expiryDate]
    .map((cell) => cell.replace(/[\t\r\n]+/g, " "))
    .join("\t");
}
