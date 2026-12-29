/** Whose passport belongs to which booking (src/lib/register/people.ts). Invented people and trips; no database, no model. */
import assert from "node:assert/strict";
import test from "node:test";
import { passportFields } from "../src/lib/passportFields";
import { consentOf, ageGroup, ageOf, issuesOf, namedInContract, peopleState, sheetLines, travellers, type ContractPeople, type PassportDoc, type PersonRow } from "../src/lib/register/people";
import type { Booking, PersonFields } from "../src/lib/register/types";

function booking(id: string, patch: Partial<Booking> = {}, facts: Partial<Booking["facts"]> = {}): Booking {
  return {
    id, contractId: id, contractNumber: "", contractDeleted: false, senderId: "chat", dateDoubt: false, channel: "", note: "", dueDate: null, confirmed: null, cancelled: false, createdOn: "2027-01-10", merged: [], chatName: "", returnDate: null, returnFor: null, insurance: [], land: null, entries: [], people: [],
    facts: { customer: id, phone: "", trip: "Зенора 6 өдөр 5 шөнө", startDate: "2027-04-01", adults: 2, children: 0, infants: 0, fares: [], adjustments: [], total: 1_000_000, ...facts }, ...patch,
  };
}
const passport = (surname: string, given: string, register: string, number: string, more = {}) => ({ passport: { surname, given_name: given, full_name: `${surname} ${given}`.trim(), register_number: register, passport_number: number, date_of_birth: "", expiry_date: "2033-01-01", ...more } });
const doc = (id: number, read: Record<string, unknown>, patch: Partial<PassportDoc> = {}): PassportDoc => ({ id, senderId: "chat", receivedOn: "2027-02-01", fields: passportFields(read), canReread: false, edited: false, ...patch });
const [BOLD, TUYA] = [passport("TURSHILT", "BOLD", "AB90010112", "E1111111"), passport("TURSHILT", "TUYA", "AB92020213", "E2222222")];
const row = (patch: Partial<PersonRow>): PersonRow => ({ id: "row", bookingId: "a", documentId: null, away: false, person: null, note: "", ...patch });
const typed = (patch: Partial<PersonFields>): PersonFields => ({ surname: "", givenName: "", register: "", passportNumber: "", birthDate: "", expiryDate: "", sex: "", ...patch });
const people = (bookings: Booking[], docs: PassportDoc[], rows: PersonRow[] = [], contracts: Record<string, Partial<ContractPeople>> = {}) => {
  const found = travellers(bookings, new Map(Object.entries(contracts).map(([id, words]) => [id, { names: "", notTravelling: "", ...words }])), docs, rows, (id) => `photo-${id}`);
  return (id: string) => found.get(id)!;
};
const names = (list: Booking["people"], status = "going") => list.filter((person) => person.status === status).map((person) => person.name);

test("the names and register numbers of a contract, however they are typed", () => {
  assert.deepEqual(namedInContract("Туршилт Болд, Аб90010112, Туршилт Туяа, Аб92020213"), [{ name: "Туршилт Болд", register: "Аб90010112" }, { name: "Туршилт Туяа", register: "Аб92020213" }]);
  assert.deepEqual(namedInContract("1. Туршилт Болд АБ90010112\n2.Туршилт Туяа РД: аб 92020213").map((person) => person.name), ["Туршилт Болд", "Туршилт Туяа"]);
  assert.deepEqual(namedInContract("Turshilt Bold Chl90010112"), [{ name: "Turshilt Bold", register: "Chl90010112" }]);
  assert.deepEqual(namedInContract("Туршилт Болд 99001122"), [], "a phone number is no register number");
});

test("passports in the chat are the booking's people; the same passport twice is one person", () => {
  const list = people([booking("a")], [doc(1, BOLD), doc(2, TUYA), doc(3, { passport: { full_name: "BOLD TURSHILT", passport_number: "E1111111" } })])("a");
  assert.deepEqual(names(list), ["TURSHILT BOLD", "TURSHILT TUYA"]);
  assert.deepEqual([list[0].documentIds, list[0].register, list[0].photoUrl, list[0].birthDate], [[1, 3], "AB90010112", "photo-1", "1990-01-01"]);
  assert.equal(peopleState(booking("a", { people: list })).complete, true);
  assert.equal(sheetLines(list).split("\n")[0], "TURSHILT\tBOLD\tAB90010112\tE1111111\t1990-01-01\t2033-01-01");
});

test("the contract's people without a passport are named as missing, and join their photo when it comes", () => {
  const contracts = { a: { names: "Туршилт Болд Аб90010112, Туршилт Туяа Аб92020213" } };
  const before = people([booking("a")], [doc(1, BOLD)], [], contracts)("a");
  assert.deepEqual(before.map((person) => [person.name, person.cyrillicRegister, person.documentIds.length]), [["TURSHILT BOLD", "Аб90010112", 1], ["Туршилт Туяа", "Аб92020213", 0]]);
  const state = peopleState(booking("a", { people: before }));
  assert.deepEqual([state.passports, state.missing, state.extra], [1, 1, 0]);
  assert.deepEqual(issuesOf(before[1], booking("a")).map((issue) => issue.text), ["Паспорт ирээгүй"]);
  assert.equal(people([booking("a")], [doc(1, BOLD), doc(2, TUYA)], [], contracts)("a").length, 2);
  // The register number could not be read: the name in the other alphabet is enough.
  assert.equal(people([booking("a")], [doc(1, BOLD), doc(2, passport("TURSHILT", "TUYA", "", "E2222222"))], [], contracts)("a").length, 2);
});

test("a booking tied to no chat takes the passports of a chat that is certainly theirs, by whole name", () => {
  const office = booking("a", { senderId: null }), DALAI = passport("TURSHILT", "DALAI", "AB15230214", "E3333333"), docs = [doc(1, BOLD), doc(2, TUYA), doc(3, DALAI)];
  const list = (...given: string[]) => given.map((givenName, i) => row({ id: `r${i}`, person: typed({ surname: "TURSHILT", givenName }) }));
  const photos = (found: Booking["people"]) => found.map((person) => person.documentIds.join()).sort().join("|");
  // One is certain by the register number, the others by name.
  const certain = people([office], docs, list("TUYA", "DALAI"), { a: { names: "Туршилт Болд Аб90010112" } })("a");
  assert.deepEqual([photos(certain), certain.length], ["1|2|3", 3]);
  assert.equal(photos(people([office], docs, list("BOLD", "TUYA"))("a")), "1|2", "two names are enough; whom nobody wrote down stays out");
  assert.equal(photos(people([office], docs, list("BOLD"))("a")), "", "one name alone may be a namesake");
  const other = row({ id: "x", person: typed({ surname: "TURSHILT", givenName: "TUYA", register: "AB70020213" }) });
  assert.equal(photos(people([office], docs, [...list("BOLD", "DALAI"), other])("a")), "|1|3", "another register number is another person");
  assert.equal(photos(people([booking("a", { senderId: null }, { startDate: "2027-01-20" })], docs, list("BOLD", "TUYA"))("a")), "|", "sent after they had left");
  assert.deepEqual(names(people([office, booking("b")], docs, list("BOLD", "TUYA"))("b")), ["TURSHILT BOLD", "TURSHILT TUYA", "TURSHILT DALAI"], "photos of another booking are not taken");
  const both = people([office, booking("b", { senderId: null })], docs, [...list("BOLD", "TUYA"), ...list("BOLD", "TUYA").map((one) => ({ ...one, id: `b${one.id}`, bookingId: "b" }))]);
  assert.equal(both("a").filter((person) => person.documentIds.length).every((person) => person.status !== "away"), true);
});

test("a register number that lost its first letter is said in the booking until something settles it", () => {
  const short = passport("TURSHILT", "BOLD", "YU90010112", "E1111111");
  const said = (docs: PassportDoc[], contracts = {}) => { const list = people([booking("a")], docs, [], contracts)("a"); return issuesOf(list[0], booking("a", { people: list })).map((issue) => issue.text); };
  assert.deepEqual(said([doc(1, short)]), ["Регистрийг зургаас шалгах"]);
  assert.deepEqual(said([doc(1, BOLD)]), []);
  assert.deepEqual(said([doc(1, short)], { a: { names: "Туршилт Болд Рю90010112" } }), [], "the contract has it in Cyrillic");
});

test("a child without the father on the booking: a calm reminder that «Ээжтэйгээ яваа» or a note settles", () => {
  const child = (more = {}) => passport("BOLD", "ORNO", "", "E3333333", { date_of_birth: "2012-05-01", ...more });
  const about = (docs: PassportDoc[], rows: PersonRow[] = []) => {
    const list = people([booking("a")], docs, rows)("a");
    const orno = list.find((person) => person.givenName === "ORNO")!;
    const trip = booking("a", { people: list });
    const issue = issuesOf(orno, trip).find((item) => /итгэмжлэл/.test(item.text));
    return { issue, settled: consentOf(orno, trip)?.settled, grave: peopleState(trip).grave };
  };
  const alone = about([doc(2, TUYA), doc(3, child())]);
  assert.deepEqual([alone.issue?.text, alone.issue?.grave, alone.issue?.later, alone.grave], ["14 настай. Аав нь (BOLD) энд алга: хамт явахгүй бол итгэмжлэл хэрэгтэй.", false, true, 0]);
  assert.equal(about([doc(1, BOLD), doc(3, child())]).issue, undefined, "the father is on the booking");
  assert.match(about([doc(1, BOLD), doc(3, child())], [row({ documentId: 1, away: true })]).issue?.text ?? "", /итгэмжлэл/, "he is not travelling after all");
  const pressed = about([doc(2, TUYA), doc(3, child({ with_mother_on: "2027-02-01" }))]);
  assert.deepEqual([pressed.issue, pressed.settled], [undefined, true]);
  assert.equal(about([doc(2, TUYA), doc(3, child())], [row({ documentId: 3, away: null, note: "итгэмжлэл ирсэн" })]).issue, undefined);
});

test("a photo from somebody else's phone finds the contract that names the person", () => {
  const found = people([booking("a", { senderId: null }), booking("b", { senderId: "other" })], [doc(1, BOLD, { senderId: "other" })], [], { a: { names: "Туршилт Болд Аб90010112" } });
  assert.deepEqual(names(found("a")), ["TURSHILT BOLD"]);
});

test("two trips of one chat at once: staff are asked, and their answer settles both", () => {
  const both = [booking("a"), booking("b", {}, { startDate: "2027-05-01" })];
  const asked = people(both, [doc(1, BOLD)]);
  assert.deepEqual([names(asked("a"), "ask"), names(asked("b"), "ask"), names(asked("a"))], [["TURSHILT BOLD"], ["TURSHILT BOLD"], []]);
  const goes = people(both, [doc(1, BOLD)], [row({ documentId: 1 })]);
  assert.deepEqual([names(goes("a")), goes("b").length], [["TURSHILT BOLD"], 0]);
  const not = people(both, [doc(1, BOLD)], [row({ documentId: 1, away: true })]);
  assert.deepEqual([names(not("a"), "away"), names(not("b"))], [["TURSHILT BOLD"], ["TURSHILT BOLD"]]);
  const named = people(both, [doc(1, BOLD)], [], { b: { names: "Туршилт Болд Аб90010112" } });
  assert.deepEqual([named("a").length, names(named("b"))], [0, ["TURSHILT BOLD"]]);
});

test("a customer who comes back: old passports are offered for the new trip, new ones never go to the old trip", () => {
  const trips = [booking("old", { createdOn: "2026-06-01" }, { startDate: "2026-07-01" }), booking("new", { createdOn: "2027-01-10" })];
  const found = people(trips, [doc(1, BOLD, { receivedOn: "2026-06-10" }), doc(2, TUYA, { receivedOn: "2027-01-15" })]);
  assert.deepEqual([names(found("old")), names(found("new")), names(found("new"), "ask")], [["TURSHILT BOLD"], ["TURSHILT TUYA"], ["TURSHILT BOLD"]]);
});

test("somebody not on the trip stays out, whichever of their photos was pressed; a cancelled booking takes nobody", () => {
  const docs = [doc(1, BOLD), doc(2, BOLD), doc(3, TUYA)];
  assert.deepEqual(names(people([booking("a")], docs, [row({ documentId: 1, away: true })])("a")), ["TURSHILT TUYA"]);
  assert.deepEqual(names(people([booking("a")], docs, [], { a: { notTravelling: "3" } })("a")), ["TURSHILT BOLD"]);
  assert.deepEqual([people([booking("a", { cancelled: true }), booking("b")], [doc(1, BOLD)])("a").length, names(people([booking("a", { cancelled: true }), booking("b")], [doc(1, BOLD)])("b"))], [0, ["TURSHILT BOLD"]]);
});

test("a friend's passport that is certainly on another booking is not one of this booking's people", () => {
  const trips = [booking("a"), booking("b", { senderId: null })];
  const placed = people(trips, [doc(1, BOLD), doc(2, TUYA)], [row({ bookingId: "b", documentId: 1 })]);
  assert.deepEqual([names(placed("a")), names(placed("b"))], [["TURSHILT TUYA"], ["TURSHILT BOLD"]]);
  assert.equal(peopleState(booking("a", { people: placed("a") })).missing, 1);
  const named = people(trips, [doc(1, BOLD), doc(2, TUYA)], [], { b: { names: "Туршилт Болд Аб90010112" } });
  assert.deepEqual([names(named("a")), names(named("b"))], [["TURSHILT TUYA"], ["TURSHILT BOLD"]]);
});

test("an answer about a new trip leaves the old trip as it was", () => {
  const trips = [booking("old", { createdOn: "2026-06-01" }, { startDate: "2026-07-01" }), booking("new", { createdOn: "2027-01-10" })];
  const docs = [doc(1, BOLD, { receivedOn: "2026-06-10" }), doc(2, TUYA, { receivedOn: "2026-06-10" })];
  const found = people(trips, docs, [row({ bookingId: "new", documentId: 1 })]);
  assert.deepEqual([names(found("old")), names(found("new")), names(found("new"), "ask")], [["TURSHILT BOLD", "TURSHILT TUYA"], ["TURSHILT BOLD"], ["TURSHILT TUYA"]]);
});

test("a decision is about the person: another photo of the same passport changes nothing", () => {
  const twice = [doc(1, BOLD), doc(2, BOLD), doc(3, TUYA)];
  const left = people([booking("a")], twice, [], { a: { notTravelling: "2" } })("a");
  assert.deepEqual([names(left), names(left, "away")], [["TURSHILT TUYA"], ["TURSHILT BOLD"]]);
  const both = [booking("a"), booking("b", {}, { startDate: "2027-05-01" })];
  const again = people(both, [doc(1, BOLD), doc(2, BOLD)], [row({ documentId: 1 })]);
  assert.deepEqual([names(again("a")), again("b").length], [["TURSHILT BOLD"], 0], "a second photo does not ask again");
});

test("a note decides nothing", () => {
  const noted = [row({ documentId: 1, away: null, note: "купе" })];
  const left = people([booking("a")], [doc(1, BOLD)], noted, { a: { notTravelling: "1" } })("a");
  assert.deepEqual(left.map((person) => [person.status, person.note]), [["away", "купе"]]);
  const both = people([booking("a"), booking("b", {}, { startDate: "2027-05-01" })], [doc(1, BOLD)], noted);
  assert.deepEqual([names(both("a"), "ask"), names(both("b"), "ask")], [["TURSHILT BOLD"], ["TURSHILT BOLD"]]);
});

test("what staff corrected stays when the same passport is sent again; a renewed passport still wins", () => {
  const wrong = passport("TURSHLT", "B0LD", "AB90010112", "E1111111", { visa: "x" });
  const kept = people([booking("a")], [doc(1, BOLD, { edited: true }), doc(5, wrong, { receivedOn: "2027-03-01" })])("a");
  assert.deepEqual(names(kept), ["TURSHILT BOLD"]);
  const renewed = people([booking("a")], [doc(1, BOLD, { edited: true }), doc(5, passport("TURSHILT", "BOLD", "AB90010112", "P9", { expiry_date: "2037-01-01" }))])("a");
  assert.equal(renewed[0].passportNumber, "P9");
  // Corrected by staff, so its date is proven; the new passport was only read by eye.
  const proven = passport("TURSHILT", "BOLD", "AB90010112", "E1111111", { expiry_date: "2027-05-01", staff_edited: true });
  const eye = passport("TURSHILT", "BOLD", "AB90010112", "P9", { expiry_date: "2036-01-01" });
  const winner = (received: string) => people([booking("a")], [doc(1, proven, { edited: true }), doc(5, eye, { receivedOn: received })])("a")[0].passportNumber;
  assert.deepEqual([winner("2027-03-01"), winner("2026-03-01")], ["P9", "E1111111"], "sent before the corrected one, the later date is the misread one");
});

test("two people who share the digits of a register number stay two, each on their own booking", () => {
  const sara = passport("OTHER", "SARAA", "UK90010112", "E5555555");
  const found = people([booking("a"), booking("b", { senderId: "other" })], [doc(1, BOLD), doc(2, sara, { senderId: "other" })], [row({ documentId: 1 })]);
  assert.deepEqual([names(found("a")), names(found("b"))], [["TURSHILT BOLD"], ["OTHER SARAA"]]);
  assert.equal(people([booking("a")], [doc(1, BOLD), doc(2, sara)])("a").length, 2);
  assert.equal(people([booking("a")], [doc(1, BOLD), doc(2, passport("TURSHILT", "BOLD", "UB90010112", "P9"))])("a").length, 1, "a misread letter on a renewed passport");
});

test("beside a photo the contract's Cyrillic is the Cyrillic name, never the passport's spelling", () => {
  const [person] = people([booking("a")], [doc(1, { passport: { full_name: "TURSHILT BOLD", passport_number: "E1111111", expiry_date: "2033-01-01" } })], [], { a: { names: "Туршилт Болд Аб90010112" } })("a");
  assert.deepEqual([person.name, person.surname, person.register, person.cyrillicName, person.cyrillicRegister, person.birthDate, person.inContract], ["TURSHILT BOLD", "", "", "Туршилт Болд", "Аб90010112", "1990-01-01", true]);
});

test("somebody the contract names keeps one key, and stays one person when their number is corrected there", () => {
  const noted = [row({ away: null, person: typed({ surname: "Туршилт", givenName: "Болд", register: "Аб90010112" }), note: "купе" })];
  const at = (names: string, rows: PersonRow[]) => people([booking("a")], [], rows, { a: { names } })("a");
  assert.deepEqual([at("Туршилт Болд Аб90010112", [])[0].key, at("Туршилт Болд Аб90010112", noted)[0].key], ["r90010112", "r90010112"]);
  assert.deepEqual(at("Туршилт Болд Аб90010113", noted).map((person) => [person.register, person.note, person.rowId]), [["Аб90010113", "купе", "row"]]);
  assert.equal(at("Туршилт Болд Аб90010112", [{ ...noted[0], away: true }])[0].status, "away");
  // Also with a passport number typed for them, or when their photo was here first.
  const numbered = [{ ...noted[0], person: { ...noted[0].person!, passportNumber: "E1111111" } }];
  assert.deepEqual(at("Туршилт Болд Аб90010113", numbered).map((person) => [person.register, person.passportNumber]), [["Аб90010113", "E1111111"]]);
  const typo = [{ ...noted[0], person: { ...noted[0].person!, register: "Аб90010113" } }];
  assert.deepEqual(people([booking("a")], [doc(1, BOLD)], typo, { a: { names: "Туршилт Болд Аб90010112" } })("a").map((person) => [person.name, person.note]), [["TURSHILT BOLD", "купе"]]);
  // Somebody else goes instead: a note does not keep the first one on the trip; somebody staff added stays.
  assert.deepEqual(names(at("Туршилт Сараа Аб95030314", noted)), ["Туршилт Сараа"]);
  assert.deepEqual(names(at("Туршилт Сараа Аб95030314", [{ ...noted[0], away: false }])), ["Туршилт Сараа", "Туршилт Болд"]);
});

test("one slip in a register number does not make two people of one", () => {
  // Two digits changed places in the contract, or in the reading of the photo; the birthday says which of the two is right.
  const [wrongContract] = people([booking("a")], [doc(1, passport("TURSHILT", "BOLD", "AB90010112", "E1111111", { date_of_birth: "1990-01-01" }))], [], { a: { names: "Туршилт Болд, Аб90011012" } })("a");
  assert.deepEqual([wrongContract.documentIds, wrongContract.inContract, wrongContract.register], [[1], true, "AB90010112"]);
  const read = people([booking("a")], [doc(1, passport("TURSHILT", "BOLD", "AB90011012", "E1111111", { date_of_birth: "1990-01-01" }))], [], { a: { names: "Туршилт Болд, Аб90010112" } })("a");
  assert.deepEqual([read.length, read[0].register, read[0].cyrillicRegister], [1, "AB90010112", "Аб90010112"]);
  assert.equal(people([booking("a")], [doc(1, BOLD)], [], { a: { names: "Туршилт Болд, Аб88052217" } })("a").length, 2, "another number is another person, whatever the name");
  assert.equal(people([booking("a")], [doc(1, BOLD)], [], { a: { names: "Туршилт Бат, Аб90011012" } })("a").length, 2, "another name too");
});

test("typed by hand, then the photo comes: one person, the photo's numbers and the typed note", () => {
  const rows = [row({ person: typed({ surname: "Туршилт", givenName: "Болд", register: "АБ90010112" }), note: "2 ортой өрөө" })];
  const list = people([booking("a")], [doc(1, BOLD)], rows)("a");
  assert.deepEqual(list.map((person) => [person.name, person.passportNumber, person.cyrillicRegister, person.note, person.rowId]), [["TURSHILT BOLD", "E1111111", "АБ90010112", "2 ортой өрөө", "row"]]);
});

test("two people with one name are two people; a new passport of the same person wins over the old one", () => {
  assert.equal(people([booking("a")], [doc(1, BOLD), doc(2, passport("TURSHILT", "BOLD", "AB05210114", "E3333333"))])("a").length, 2);
  const renewed = people([booking("a")], [doc(1, passport("TURSHILT", "BOLD", "AB90010112", "E1111111", { expiry_date: "2027-02-01" })), doc(2, passport("TURSHILT", "BOLD", "AB90010112", "P9999999", { expiry_date: "2036-01-01" }))])("a");
  assert.deepEqual([renewed.length, renewed[0].passportNumber, renewed[0].expiryDate], [1, "P9999999", "2036-01-01"]);
});

test("what is wrong with a passport: over during the trip, short of six months, misread, or not read at all", () => {
  const texts = (read: Record<string, unknown>) => { const [person] = people([booking("a")], [doc(1, read)])("a"); return issuesOf(person, booking("a")).map((issue) => `${issue.grave ? "!" : ""}${issue.text}`); };
  assert.deepEqual(texts(BOLD), []);
  assert.deepEqual(texts(passport("TURSHILT", "BOLD", "AB90010112", "E1111111", { expiry_date: "2027-04-05" })), ["!Паспорт 2027-04-05-нд дуусна (зургаар нь шалгана уу)"]);
  assert.deepEqual(texts(passport("TURSHILT", "BOLD", "AB90010112", "E1111111", { expiry_date: "2027-10-05", staff_edited: true })), ["!Паспорт буцсанаас хойш 6 сар хүрэхгүй: 2027-10-05"]);
  assert.deepEqual(texts(passport("TURSHILT", "BOLD", "AB90010112", "E1111111", { expiry_date: "2027-10-06" })), []);
  assert.deepEqual(texts(passport("TURSHILT", "BOLD", "AB90010112", "E1111111", { date_of_birth: "1991-01-01" })), ["!Регистр, төрсөн өдөр зөрж байна"]);
  assert.deepEqual(texts({ passport: {} }), ["!Паспортын дугаар уншигдаагүй", "!Нэр уншигдаагүй", "Дуусах өдөр уншигдаагүй", "Регистр уншигдаагүй"]);
});

test("ages on the day they leave", () => {
  const at = (birth: string) => { const [person] = people([booking("a")], [doc(1, passport("T", "B", "", "E1", { date_of_birth: birth }))])("a"); return [ageOf(person, booking("a")), ageGroup(person, booking("a"))]; };
  assert.deepEqual([at("1990-04-02"), at("2015-04-01"), at("2015-04-02"), at("2025-04-02")], [["36 настай", "Том хүн"], ["12 настай", "Том хүн"], ["11 настай", "Хүүхэд"], ["23 сартай", "Нярай"]]);
});
