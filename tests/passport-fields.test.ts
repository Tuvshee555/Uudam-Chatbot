import assert from "node:assert/strict";
import test, { before } from "node:test";
import { applyTestEnv } from "./helpers/env";
import { passportCopyLine, passportCopyLines, passportDate, passportExpiry, passportFields, passportNeedsReread, passportReadingProven, passportSheetLine, readMrz } from "../src/lib/passportFields";
import type { CustomerDocument } from "../src/lib/customerDocuments";
import type { RereadDeps } from "../src/lib/passportReread";

// Every name and number here is invented.

let rereadPassport: typeof import("../src/lib/passportReread").rereadPassport;
let customerPhonesIn: typeof import("../src/lib/documentSenderPhones").customerPhonesIn;
let pickSenderPhones: typeof import("../src/lib/documentSenderPhones").pickSenderPhones;
let buildExtractionParts: typeof import("../src/lib/customerDocuments").buildExtractionParts;
let registerPrimaryPhones: typeof import("../src/lib/brand").registerPrimaryPhones;

before(async () => {
  applyTestEnv();
  ({ rereadPassport } = await import("../src/lib/passportReread"));
  ({ customerPhonesIn, pickSenderPhones } = await import("../src/lib/documentSenderPhones"));
  ({ buildExtractionParts } = await import("../src/lib/customerDocuments"));
  ({ registerPrimaryPhones } = await import("../src/lib/brand"));
});

test("a photo read before the fields existed: surname, name and register come from the copied page text", () => {
  const fields = passportFields({
    summary: "Паспортын мэдээллийн хуудасны зураг.",
    visible_text: "PASSPORT; Type PE; Passport No PE0000001; Surname TESTOVOG; Given names TESTNER; Date of birth 14 AUG 2009; Personal No. Z YU 09281455; Sex F",
    passport: { full_name: "TESTNER TESTOVOG", passport_number: "PE0000001", date_of_birth: "14 AUG 2009", expiry_date: "27 NOV 2035" },
  });
  assert.equal(fields.surname, "TESTOVOG");
  assert.equal(fields.givenName, "TESTNER");
  assert.equal(fields.fullName, "TESTOVOG TESTNER", "surname first, whatever order the reader wrote");
  assert.equal(fields.registerNumber, "ZYU09281455", "letters as printed, no spaces");
  assert.equal(fields.passportNumber, "PE0000001");
  assert.equal(fields.birthDate, "2009-08-14");
  assert.equal(fields.expiryDate, "2035-11-27");
});

test("page text with no separators between the labels still gives one word per name", () => {
  const fields = passportFields({
    visible_text: "PASSPORT E MNG E0000002 Surname OVOGTEST Given names NERTEST Nationality MONGOLIA DOB 02 MAR 1984 Personal No. GE 84030211 Sex M",
    passport: { full_name: "OVOGTEST NERTEST", date_of_birth: "02 MAR 1984" },
  });
  assert.deepEqual([fields.surname, fields.givenName, fields.registerNumber], ["OVOGTEST", "NERTEST", "GE84030211"]);
});

test("names written only in the summary are used when they are the full name's words", () => {
  const fields = passportFields({
    summary: "Монгол Улсын паспорт. Овог: OVOGTEST, нэр: NERTEST, эмэгтэй.",
    visible_text: "PASSPORT MONGOLIA",
    passport: { full_name: "NERTEST OVOGTEST" },
  });
  assert.deepEqual([fields.surname, fields.givenName], ["OVOGTEST", "NERTEST"]);
});

test("names that are not the full name's words are not used: the name stays as it was read", () => {
  const fields = passportFields({
    visible_text: "Surname OVOGTEST; Given names NERTEST",
    passport: { full_name: "NERTEST OTHER-PERSON" },
  });
  assert.deepEqual([fields.surname, fields.givenName], ["", ""]);
  assert.equal(fields.fullName, "NERTEST OTHER-PERSON");
});

test("a name read the wrong way round is turned the way the passport prints it: surname first", () => {
  const split = (full_name: string, visible_text: string, more = {}) => {
    const fields = passportFields({ visible_text, passport: { full_name, ...more } });
    return [fields.surname, fields.givenName, fields.fullName];
  };
  const page = "PASSPORT MONGOLIA PE0000001 OVOGTEST NERTEST 10 JAN 2080 F";
  assert.deepEqual(split("NERTEST OVOGTEST", page), ["OVOGTEST", "NERTEST", "OVOGTEST NERTEST"]);
  assert.deepEqual(split("OVOGTEST NERTEST", page), ["OVOGTEST", "NERTEST", "OVOGTEST NERTEST"]);
  assert.deepEqual(split("NER-TEST OVOGTEST", "PE0000001 OVOGTEST NER TEST 10 JAN 2080"), ["OVOGTEST", "NER-TEST", "OVOGTEST NER-TEST"]);
  assert.deepEqual(split("NERTEST OVOGTEST", "PASSPORT", { mrz: "PEMNGOVOGTEST<<NERTEST<<<<<<" }), ["OVOGTEST", "NERTEST", "OVOGTEST NERTEST"]);
  assert.deepEqual(split("NERTEST OVOGTEST", "PASSPORT MONGOLIA"), ["", "", "NERTEST OVOGTEST"], "nothing to go by: left as read");
});

test("a register number without its label is taken only when its digits carry the birth date", () => {
  const page = "PASSPORT PE MNG PE0000003; OVOGTEST; NERTEST; 07 JAN 2011; M; U TS 11210733; phone AB 99000011";
  assert.equal(passportFields({ visible_text: page, passport: { date_of_birth: "2011-01-07" } }).registerNumber, "UTS11210733");
  assert.equal(passportFields({ visible_text: page, passport: { date_of_birth: "1990-05-05" } }).registerNumber, "", "no match with the birth date: nothing is guessed");
  assert.equal(passportFields({ visible_text: page, passport: {} }).registerNumber, "");
});

test("fields the reader or staff stored win over the page text", () => {
  const fields = passportFields({
    visible_text: "Surname WRONG; Given names WORDS; Personal No. AA 11111111",
    passport: { surname: "Ovogtest", given_name: "Nertest", register_number: "ub 90010112", full_name: "Nertest Ovogtest" },
  });
  assert.deepEqual([fields.surname, fields.givenName, fields.registerNumber], ["Ovogtest", "Nertest", "UB90010112"]);
});

test("dates: the printed and dotted forms become YYYY-MM-DD, anything else is left as written", () => {
  assert.equal(passportDate("5 Mar 2018"), "2018-03-05");
  assert.equal(passportDate("1981.5.24"), "1981-05-24");
  assert.equal(passportDate("20 DEC 84"), "20 DEC 84");
  assert.equal(passportDate(""), "");
});

test("two-digit years: expiry is 20YY, a birth year follows the register number or stays as printed", () => {
  const old = passportFields({ visible_text: "Personal No. MZ 84122011", passport: { date_of_birth: "20 DEC 84", expiry_date: "17 OCT 29" } });
  assert.deepEqual([old.birthDate, old.expiryDate], ["1984-12-20", "2029-10-17"]);
  const child = passportFields({ visible_text: "Personal No. UB 11210733", passport: { date_of_birth: "07 JAN 11" } });
  assert.equal(child.birthDate, "2011-01-07");
  assert.equal(passportFields({ passport: { date_of_birth: "07 JAN 11" } }).birthDate, "07 JAN 11", "no register number: 1911 or 2011 is not decided here");
  assert.equal(passportFields({ passport: { date_of_birth: "07 JAN 84" } }).birthDate, "1984-01-07", "2084 has not come");
});

test("the spreadsheet line has six cells; an unsplit name goes in the name cell", () => {
  const split = passportFields({ passport: { surname: "OVOGTEST", given_name: "NERTEST", register_number: "UB90010112", passport_number: "E0000004", date_of_birth: "1990-01-01", expiry_date: "2031-02-03" } });
  assert.equal(passportSheetLine(split), "OVOGTEST\tNERTEST\tUB90010112\tE0000004\t1990-01-01\t2031-02-03");
  const whole = passportFields({ passport: { full_name: "NERTEST OVOGTEST", passport_number: "E0000005" } });
  assert.equal(passportSheetLine(whole).split("\t").length, 6);
  assert.equal(passportSheetLine(whole).split("\t")[1], "NERTEST OVOGTEST");
});

test("the four values staff paste together are one line with single spaces, without the dates", () => {
  const whole = { surname: "OVOGTEST", given_name: "NERTEST", register_number: "UB 90010112", passport_number: "E0000004", date_of_birth: "1990-01-01", expiry_date: "2031-02-03" };
  assert.equal(passportCopyLine(passportFields({ passport: whole })), "OVOGTEST NERTEST UB90010112 E0000004");
  assert.equal(passportCopyLine(passportFields({ passport: { ...whole, register_number: "" } })), "OVOGTEST NERTEST E0000004");
  assert.equal(passportCopyLine(passportFields({ passport: { full_name: "NERTEST  OVOGTEST" } })), "NERTEST OVOGTEST");
  assert.equal(passportCopyLine(passportFields({})), "");
});

test("the photo reader is asked for surname, given name and register number as their own fields", () => {
  const prompt = (buildExtractionParts({ buffer: Buffer.from("x"), mimeType: "image/png", hash: "h" })[0] as { text: string }).text;
  assert.match(prompt, /"surname": "", "given_name": "", "full_name": "", "register_number": ""/);
  assert.match(prompt, /Never change its letters to another alphabet/);
});

// The check digit, written out again here so the tests do not trust the code they check.
const digit = (field: string) => [...field].reduce((sum, char, i) =>
  sum + (char === "<" ? 0 : /\d/.test(char) ? Number(char) : char.charCodeAt(0) - 55) * [7, 3, 1][i % 3], 0) % 10;
const mrzLine = (number: string, birth: string, expiry: string, register = "UB<<90010112<<", registerDigit = String(digit(register))) =>
  `P<MNGOVOGTEST<<NERTEST<<<<< ${number.padEnd(9, "<")}${digit(number.padEnd(9, "<"))}MNG${birth}${digit(birth)}F${expiry}${digit(expiry)}${register}${registerDigit}9`;

test("the check digit follows the published ICAO example", () => {
  assert.deepEqual([digit("L898902C3"), digit("740812"), digit("120415")], [6, 2, 9]);
  assert.equal(readMrz("L898902C36MNG7408122F1204159ZE184226B<<<<<10")?.expiry, "120415");
});

test("the bottom line's proven number and dates beat the ones read by eye", () => {
  const fields = passportFields({ passport: {
    surname: "OVOGTEST", given_name: "NERTEST", passport_number: "E0000066", date_of_birth: "1990-01-07", expiry_date: "2021-02-03",
    mrz: mrzLine("E0000006", "900101", "310203"),
  } });
  assert.deepEqual([fields.passportNumber, fields.birthDate, fields.expiryDate, fields.registerNumber, fields.expiryVerified],
    ["E0000006", "1990-01-01", "2031-02-03", "UB90010112", true]);
  assert.equal(passportExpiry(fields, new Date("2026-12-19")), null);
});

test("a bottom line with a misread character proves nothing for that field", () => {
  const broken = mrzLine("E0000006", "900101", "310203").replace("310203", "210203");
  const fields = passportFields({ passport: { expiry_date: "2031-02-03", mrz: broken } });
  assert.equal(fields.expiryDate, "2031-02-03");
  assert.equal(fields.expiryVerified, false);
  assert.equal(fields.passportNumber, "E0000006", "the other fields keep their own proof");
});

const lineOf = (register: string, digitOf = String(digit(register))) => mrzLine("E0000006", "900101", "310203", register, digitOf);
const seen = (passport: Record<string, unknown>, visible_text = "") =>
  passportFields({ visible_text, passport: { surname: "OVOGTEST", given_name: "NERTEST", passport_number: "E0000006", date_of_birth: "1990-01-01", ...passport } });

test("a first letter under the hologram is never dropped in silence: the bottom line gives it, or the field is empty", () => {
  for (const page of ["Personal No. R?YU 90010112 Issue", "Personal No. ?YU 90010112 Issue"]) {
    const proven = seen({ mrz: lineOf("R<YU<90010112<") }, page);
    assert.deepEqual([proven.registerNumber, proven.registerVerified, proven.doubts], ["RYU90010112", true, []], page);
    assert.equal(seen({}, page).registerNumber, "", "without the bottom line nothing is guessed");
  }
  assert.equal(seen({ register_number: "?YU90010112" }).registerNumber, "");
});

test("register letters the bottom line proves beat the ones read by eye, in either alphabet", () => {
  assert.equal(seen({ register_number: "RO90010112", mrz: lineOf("R<U<<90010112<") }).registerNumber, "RU90010112");
  assert.equal(seen({ register_number: "РКХ90010112", mrz: lineOf("R<KH<90010112<") }).registerNumber, "RKH90010112");
  const zero = "N<O<<90010112<";
  assert.deepEqual([seen({ mrz: lineOf(zero.replace("O", "0"), String(digit(zero))) })].map((f) => [f.registerNumber, f.registerVerified])[0], ["NO90010112", true], "a zero for the letter O");
  const staff = seen({ staff_edited: true, register_number: "RO90010112", mrz: lineOf("R<U<<90010112<") });
  assert.deepEqual([staff.registerNumber, staff.registerVerified, staff.doubts], ["RO90010112", true, []], "what staff typed stays");
});

test("a register number that is not proven and does not look right is marked for a check and offered for another reading", () => {
  const short = { register_number: "YU90010112", expiry_date: "2099-01-01" };
  assert.deepEqual(seen(short).doubts, ["register"]);
  assert.equal(passportNeedsReread({ passport: { surname: "OVOGTEST", given_name: "NERTEST", passport_number: "E0000006", ...short } }), true);
  const wrongDigit = String((digit("R<U<<90010112<") + 1) % 10);
  assert.deepEqual(seen({ register_number: "RO90010112", mrz: lineOf("R<U<<90010112<", wrongDigit) }).doubts, ["register"], "two readings differ and neither is proven");
  for (const ok of ["RYU", "UKH", "TKh", "CHYE", "TSJ", "YEI", "UO", "GV"]) assert.deepEqual(seen({ register_number: `${ok}90010112` }).doubts, [], ok);
});

test("a bottom line that lost a digit never replaces the passport number, even when its check digit agrees by luck", () => {
  // Every seven-digit number whose shortened form «<E<dddddd» happens to pass.
  const lucky = Array.from({ length: 60 }, (_, i) => `E${3000000 + i * 7}`).find((n) => String(digit(`<E<${n.slice(1, 7)}`)) === n.slice(7));
  assert.ok(lucky);
  const line = `P<MNGOVOGTEST<<NERTEST<<<<< E<${lucky.slice(1, 7)}${lucky.slice(7)}MNG900101${digit("900101")}F310203${digit("310203")}UB<<90010112<<<9`;
  const fields = seen({ passport_number: lucky, mrz: line });
  assert.deepEqual([fields.passportNumber, fields.expiryVerified, fields.doubts], [lucky, true, []]);
  assert.deepEqual(seen({ passport_number: "E000006" }).doubts, ["number"], "a digit is missing");
});

test("a name that differs from the bottom line is marked for a check; a name the line cut short is not", () => {
  const line = mrzLine("E0000006", "900101", "310203");
  assert.deepEqual(seen({ mrz: line }).doubts, []);
  assert.deepEqual(seen({ surname: "OVUGTEST", mrz: line }).doubts, ["name"], "one letter differs");
  assert.deepEqual(seen({ surname: "OVUGTEST", staff_edited: true, mrz: line }).doubts, []);
  const [family, own] = ["OVOGTESTOVOGTESTOVOGTEST", "NERTESTNERTESTNERTEST"];
  const cut = `P<MNG${`${family}<<${own}`.slice(0, 39)}${line.slice(line.indexOf(" "))}`;
  assert.deepEqual(seen({ surname: family, given_name: own, mrz: cut }).doubts, []);
  const copied = passportCopyLines([seen({ mrz: line }), seen({ surname: "OVUGTEST", passport_number: "E0000007", register_number: "YU90010112" })]);
  assert.deepEqual(copied.doubtful, ["OVUGTEST NERTEST"], "copying many at once names the ones to check");
});

test("what staff typed is final, even against the bottom line", () => {
  const fields = passportFields({ passport: { staff_edited: true, passport_number: "E0000007", expiry_date: "2030-01-01", mrz: mrzLine("E0000006", "900101", "310203") } });
  assert.deepEqual([fields.passportNumber, fields.expiryDate, fields.expiryVerified], ["E0000007", "2030-01-01", true]);
});

test("which passports are offered for another reading", () => {
  const whole = { surname: "OVOGTEST", given_name: "NERTEST", register_number: "UB90010112", passport_number: "E0000006", expiry_date: "2099-01-01" };
  assert.equal(passportNeedsReread({ passport: whole }), false);
  assert.equal(passportNeedsReread({ passport: { ...whole, register_number: "" } }), true);
  assert.equal(passportNeedsReread({ passport: { ...whole, expiry_date: "2020-01-01" } }), true, "expired, but only read by eye");
  assert.equal(passportNeedsReread({ passport: { ...whole, register_number: "", reread_at: "2026-12-19" } }), false);
  assert.equal(passportNeedsReread({ passport: { ...whole, register_number: "", staff_edited: true } }), false);
  assert.equal(passportNeedsReread({ passport: { ...whole, register_number: "", reread_tries: 3 } }), false);
});

test("dates the old reader wrote: Cyrillic months are read, an all-zero date is no date", () => {
  assert.equal(passportDate("19 Март 1975"), "1975-03-19");
  assert.equal(passportDate("30 Август 2034"), "2034-08-30");
  assert.equal(passportDate("0000-00-00"), "");
});

function rereadDeps(passport: Record<string, unknown>, over: Partial<RereadDeps> = {}) {
  const state = { calls: 0, doc: { id: 1, category: "passport", stored_url: "https://x/1", mime_type: "image/jpeg", image_sha256: "h",
    extracted_json: { summary: "keep", passport } } as unknown as CustomerDocument };
  const deps: RereadDeps = {
    load: async () => state.doc,
    claim: async () => "claimed",
    readImage: async () => ({ buffer: Buffer.from("x"), mimeType: "image/jpeg" }),
    readFast: async () => null,
    readFields: async () => { state.calls += 1; return { passport: { surname: "OVOGTEST", given_name: "NERTEST", register_number: "UB90010112", sex: "" } }; },
    save: async (_id, extracted_json) => { state.doc = { ...state.doc, extracted_json }; return state.doc; },
    saveOthers: async (_doc, _photo, others) => others.length,
    ...over,
  };
  return { state, deps };
}

test("a re-read takes what it found, keeps what it could not read, and happens once", async () => {
  const { state, deps } = rereadDeps({ full_name: "Нэртест Овогтест", passport_number: "E0000006", sex: "F" });
  assert.equal((await rereadPassport(1, deps)).outcome, "updated");
  const saved = state.doc.extracted_json as { summary: string; passport: Record<string, unknown> };
  assert.equal(saved.summary, "keep");
  assert.deepEqual([saved.passport.surname, saved.passport.register_number, saved.passport.passport_number, saved.passport.sex], ["OVOGTEST", "UB90010112", "E0000006", "F"]);
  assert.equal((await rereadPassport(1, deps)).outcome, "already_reread");
  assert.equal(state.calls, 1);
});

test("a re-read never calls the model past a limit, for a missing photo or for a passport staff typed", async () => {
  const cases: Array<[Record<string, unknown>, Partial<RereadDeps>, string]> = [
    [{}, { claim: async () => "daily_limit" }, "daily_limit"],
    [{}, { claim: async () => "too_soon" }, "too_soon"],
    [{}, { readImage: async () => null }, "image_unavailable"],
    [{ staff_edited: true }, {}, "already_reread"],
    [{ reread_tries: 3 }, {}, "already_reread"],
  ];
  for (const [passport, over, outcome] of cases) {
    const { state, deps } = rereadDeps(passport, over);
    assert.equal((await rereadPassport(1, deps)).outcome, outcome);
    assert.equal(state.calls, 0);
  }
});

test("a model that does not answer leaves the passport open for another try", async () => {
  const { state, deps } = rereadDeps({ full_name: "X" }, { readFields: async () => { throw new Error("no credit"); } });
  assert.equal((await rereadPassport(1, deps)).outcome, "read_failed");
  assert.equal((state.doc.extracted_json.passport as Record<string, unknown>).reread_at, undefined);
});

const provenRead = { surname: "OVOGTEST", given_name: "NERTEST", register_number: "UB 90010112", passport_number: "E0000006",
  date_of_birth: "1990-01-01", expiry_date: "2031-02-03", mrz: mrzLine("E0000006", "900101", "310203") };

test("a cheap reading is kept only when the passport proves every field of it", () => {
  assert.equal(passportReadingProven(provenRead), true);
  assert.equal(passportReadingProven(provenRead, { full_name: "Nertest Ovogtest" }), true);
  assert.equal(passportReadingProven(provenRead, { full_name: "Нэртест Овогтест" }), true, "a Cyrillic name cannot be compared");
  assert.equal(passportReadingProven(provenRead, { full_name: "NERTEST OVOGTEZT" }), false, "the first reading saw another name");
  const wrong: Array<Record<string, unknown>> = [
    { surname: "OVOGTEZT" }, { given_name: "" }, { register_number: "UE90010112" }, { passport_number: "E0000008" }, { date_of_birth: "1990-01-07" },
    { expiry_date: "2021-02-03", mrz: mrzLine("E0000006", "900101", "310203").replace("310203", "210203") }, { expiry_date: "" }, { mrz: "" },
  ];
  for (const change of wrong) assert.equal(passportReadingProven({ ...provenRead, ...change }), false, JSON.stringify(change));
});

test("the stronger model is asked only when the cheap reading is missing, failing or not proven", async () => {
  const cases: Array<[RereadDeps["readFast"], number]> = [
    [async () => ({ passport: provenRead }), 0],
    [async () => ({ passport: { ...provenRead, register_number: "UE90010112" } }), 1],
    [async () => ({}), 1],
    [async () => null, 1],
    [async () => { throw new Error("timeout"); }, 1],
  ];
  for (const [readFast, strongCalls] of cases) {
    const { state, deps } = rereadDeps({ full_name: "Нэртест Овогтест" }, { readFast });
    assert.equal((await rereadPassport(1, deps)).outcome, "updated");
    assert.equal(state.calls, strongCalls);
    assert.equal(passportFields(state.doc.extracted_json).registerNumber, "UB90010112");
  }
});

test("a customer's phone: mobile numbers they typed, never a number of ours or of a shared post", () => {
  assert.deepEqual(customerPhonesIn("миний дугаар 9900-0011, эсвэл 88000022"), ["99000011", "88000022"]);
  assert.deepEqual(customerPhonesIn("7700 0033 руу залгасан"), [], "a landline is not a customer's mobile");
  registerPrimaryPhones("Утас: 9100 0066");
  assert.deepEqual(customerPhonesIn("91000066 руу залгасан авахгүй байна"), [], "our own number");
  assert.deepEqual(customerPhonesIn("захиалгын дугаар 1299000011"), [], "part of a longer number");
  assert.deepEqual(customerPhonesIn("АБ90010112, RN 90010113, chl90210114"), [], "the digits of a register number are a birthday");
  assert.deepEqual(customerPhonesIn("ут 99010112, ABC 99550011, утас 88010112"), ["99010112", "99550011", "88010112"]);
});

test("the lead's number comes first, then typed ones, then those on photos; three at most, none twice", () => {
  const phones = pickSenderPhones({
    leads: ["99000011"],
    messages: ["утас 88000022", "99000011 гэж бичсэн", "95000033"],
    documents: ["94000044 96000055"],
  });
  assert.deepEqual(phones, ["99000011", "88000022", "95000033"]);
});

test("many passports copy together: a line each, in order, the same passport once, unread photos counted", () => {
  const person = (surname: string, given_name: string, register_number: string, passport_number: string) =>
    passportFields({ passport: { surname, given_name, register_number, passport_number } });
  const copied = passportCopyLines([
    person("OVOGA", "NERA", "UB90010112", "E0000001"),
    person("OVOGB", "NERB", "", "E0000002"),
    passportFields({ passport: {} }),
    person("OVOGB", "NERB", "UB91020213", "e0000002"),
    person("OVOGC", "NERC", "", "E0000003"),
  ]);
  assert.equal(copied.text, "OVOGA NERA UB90010112 E0000001\nOVOGB NERB UB91020213 e0000002\nOVOGC NERC E0000003");
  assert.deepEqual([copied.count, copied.repeated, copied.unread, copied.incomplete], [3, 1, 1, 1]);
  assert.deepEqual(passportCopyLines([]), { text: "", count: 0, repeated: 0, unread: 0, incomplete: 0, doubtful: [] });
});
