/** «Итгэмжлэл»: who is reminded about, and who is not (src/lib/guardianConsent.ts). Invented people only. */
import assert from "node:assert/strict";
import test from "node:test";
import { childrenWithoutFather, consentNotes, type FamilyMember } from "../src/lib/guardianConsent";

const DAY = "2098-06-15";
const who = (surname: string, givenName: string, birthDate: string, more: Partial<FamilyMember> = {}): FamilyMember => ({ surname, givenName, name: `${surname} ${givenName}`, birthDate, register: "", ...more });
const MOTHER = who("TESTEE", "ZENTUYA", "2060-01-01");
const FATHER = who("PROVDORJ", "ZENBAT", "2058-01-01");
const CHILD = who("ZENBAT", "ORNO", "2082-03-01");
const said = (...group: FamilyMember[]) => [...consentNotes(group, DAY)].map(([child, note]) => `${child.givenName || child.name}|${note.settled ? "settled" : note.text}`);

test("a child without the father is reminded about; with him nothing is said", () => {
  assert.deepEqual(said(MOTHER, CHILD), ["ORNO|16 настай. Аав нь (ZENBAT) энд алга: хамт явахгүй бол итгэмжлэл хэрэгтэй."]);
  assert.deepEqual(said(MOTHER, FATHER, CHILD), []);
  assert.deepEqual(said(MOTHER, FATHER), []);
});

test("17 is a child, 18 on the day they leave is an adult", () => {
  assert.equal(said(who("ZENBAT", "ORNO", "2080-06-16")).length, 1);
  assert.equal(said(who("ZENBAT", "ORNO", "2080-06-15")).length, 0);
});

test("the father is found however the name is spelled, and only somebody old enough is the father", () => {
  assert.deepEqual(said(who("Провдорж", "Мөнхцог", "2058-01-01"), who("MUNKHTSOG", "ORNO", "2082-03-01")), []);
  assert.deepEqual(said(who("", "", "2058-01-01", { name: "Провдорж Зэнбат" }), CHILD), []);
  assert.deepEqual(said(who("", "", "2058-01-01", { name: "OVOGTON PROVDORJ ZENBAT" }), CHILD), [], "a clan name in front");
  assert.deepEqual(said(who("PROVDORJ", "ZENBAT", ""), CHILD), [], "an unread birth date is no reason to alarm");
  assert.equal(said(who("PROVDORJ", "ZENBAT", "2075-01-01"), CHILD).length, 1);
  assert.equal(said(who("TESTEE", "ZENBAT", "2090-01-01"), CHILD).length, 2, "a brother with the grandfather's name");
});

test("a father whose name is one letter off is asked about by name", () => {
  assert.match(said(who("PROVDORJ", "ZENBAD", "2058-01-01"), CHILD)[0], /«ZENBAD»-тэй нэг үсгээр зөрж байна/);
});

test("the age also comes from the register number and an old passport's two-digit year; unknown is not guessed", () => {
  assert.equal(said(who("ZENBAT", "ORNO", "", { register: "AB82230111" })).length, 1);
  assert.equal([...consentNotes([who("ZENBAT", "ORNO", "", { register: "AB12230111" })], "2028-01-01")].length, 1);
  assert.equal([...consentNotes([who("ZENBAT", "ORNO", "07 JUN 17")], "2028-01-01")].length, 1);
  assert.deepEqual(said(who("ZENBAT", "ORNO", "")), []);
});

test("a child whose passport was photographed twice is asked about once, and one press settles both photos", () => {
  const photo = (id: number, surname: string, given_name: string, date_of_birth: string, more = {}) => ({ id, extracted_json: { passport: { surname, given_name, date_of_birth, passport_number: `E000000${given_name.length}`, ...more } } });
  const child = (id: number, more = {}) => photo(id, "ZENBAT", "ORNO", "2082-03-01", more);
  assert.deepEqual(childrenWithoutFather([photo(1, "TESTEE", "ZENTUYA", "2060-01-01"), child(2), child(3)], DAY).map((item) => [item.ids, item.name, item.settled]), [[[2, 3], "ZENBAT ORNO", false]]);
  assert.equal(childrenWithoutFather([child(2, { with_mother_on: "2098-06-01" }), child(3)], DAY)[0].settled, true);
  assert.deepEqual(childrenWithoutFather([photo(1, "PROVDORJ", "ZENBAT", "2058-01-01"), child(2)], DAY), []);
});

test("«Ээжтэйгээ яваа» settles it for this journey, not for one half a year later", () => {
  assert.deepEqual(said(MOTHER, { ...CHILD, withMotherOn: "2098-05-20" }), ["ORNO|settled"]);
  assert.match(said(MOTHER, { ...CHILD, withMotherOn: "2097-06-01" })[0], /итгэмжлэл хэрэгтэй/);
});

test("the father is there: a child's name read the wrong way round raises no alarm", () => {
  const father = { id: 1, extracted_json: { visible_text: "Surname PROVDORJ Given names ZENBAT", passport: { full_name: "ZENBAT PROVDORJ", date_of_birth: "2058-01-01" } } };
  const child = (visible_text: string) => ({ id: 2, extracted_json: { visible_text, passport: { full_name: "ORNO ZENBAT", date_of_birth: "2090-01-10", passport_number: "PE0000002" } } });
  assert.deepEqual(childrenWithoutFather([father, child("PASSPORT PE0000002 ZENBAT ORNO 10 JAN 2090 F")], DAY), []);
  assert.deepEqual(childrenWithoutFather([father, child("PASSPORT")], DAY), [], "the order is not known, but the father's name is there");
  const [alone] = childrenWithoutFather([child("PASSPORT")], DAY);
  assert.equal(alone.text, "8 настай. Аав нь энд алга: хамт явахгүй бол итгэмжлэл хэрэгтэй.", "no word is called the father's name");
  assert.match(childrenWithoutFather([child("PASSPORT PE0000002 ZENBAT ORNO 10 JAN 2090 F")], DAY)[0].text, /Аав нь \(ZENBAT\) энд алга/);
});
