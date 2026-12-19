import assert from "node:assert/strict";
import test, { before } from "node:test";
import { applyTestEnv } from "./helpers/env";
import { passportDate, passportFields, passportSheetLine } from "../src/lib/passportFields";

// Every name and number here is invented.

let customerPhonesIn: typeof import("../src/lib/documentSenderPhones").customerPhonesIn;
let pickSenderPhones: typeof import("../src/lib/documentSenderPhones").pickSenderPhones;
let buildExtractionParts: typeof import("../src/lib/customerDocuments").buildExtractionParts;
let registerPrimaryPhones: typeof import("../src/lib/brand").registerPrimaryPhones;

before(async () => {
  applyTestEnv();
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

test("the photo reader is asked for surname, given name and register number as their own fields", () => {
  const prompt = (buildExtractionParts({ buffer: Buffer.from("x"), mimeType: "image/png", hash: "h" })[0] as { text: string }).text;
  assert.match(prompt, /"surname": "", "given_name": "", "full_name": "", "register_number": ""/);
  assert.match(prompt, /Never change its letters to another alphabet/);
});

test("a re-read fills only the fields that were empty and marks the passport as re-read", async () => {
  const { mergeRereadPassport } = await import("../src/lib/passportReread");
  const merged = mergeRereadPassport(
    { full_name: "NERTEST OVOGTEST", passport_number: "E0000006", register_number: "", surname: "Typed-By-Staff" },
    { surname: "OVOGTEST", given_name: "NERTEST", register_number: "UB90010112", passport_number: "E9999999", full_name: "OVOGTEST NERTEST" },
    "2026-12-19T00:00:00.000Z",
  );
  assert.deepEqual(merged.filled, ["given_name", "register_number"]);
  assert.equal(merged.passport.surname, "Typed-By-Staff", "what staff typed stays");
  assert.equal(merged.passport.passport_number, "E0000006", "a stored value is never replaced");
  assert.equal(merged.passport.full_name, "NERTEST OVOGTEST");
  assert.equal(merged.passport.reread_at, "2026-12-19T00:00:00.000Z");
  assert.deepEqual(mergeRereadPassport({ surname: "A" }, {}, "t").filled, []);
});

test("a customer's phone: mobile numbers they typed, never a number of ours or of a shared post", () => {
  assert.deepEqual(customerPhonesIn("миний дугаар 9900-0011, эсвэл 88000022"), ["99000011", "88000022"]);
  assert.deepEqual(customerPhonesIn("7700 0033 руу залгасан"), [], "a landline is not a customer's mobile");
  registerPrimaryPhones("Утас: 9100 0066");
  assert.deepEqual(customerPhonesIn("91000066 руу залгасан авахгүй байна"), [], "our own number");
  assert.deepEqual(customerPhonesIn("захиалгын дугаар 1299000011"), [], "part of a longer number");
});

test("the lead's number comes first, then typed ones, then those on photos; three at most, none twice", () => {
  const phones = pickSenderPhones({
    leads: ["99000011"],
    messages: ["утас 88000022", "99000011 гэж бичсэн", "95000033"],
    documents: ["94000044 96000055"],
  });
  assert.deepEqual(phones, ["99000011", "88000022", "95000033"]);
});
