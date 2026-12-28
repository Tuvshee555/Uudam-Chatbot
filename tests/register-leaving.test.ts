/** «Явах өдрөөр» in «Ирсэн зургууд» (src/lib/register/leaving.ts): who is on it, in which order. Invented people and trips. */
import assert from "node:assert/strict";
import test from "node:test";
import { passportFields } from "../src/lib/passportFields";
import { leavingMatches, leavingRows, looseChats, paidBy } from "../src/lib/register/leaving";
import { travellers, type PassportDoc } from "../src/lib/register/people";
import type { Booking } from "../src/lib/register/types";

const TODAY = "2027-03-10";
function booking(id: string, startDate: string | null, patch: Partial<Booking> = {}, facts: Partial<Booking["facts"]> = {}): Booking {
  return {
    id, contractId: id, contractNumber: "", contractDeleted: false, senderId: `chat-${id}`, dateDoubt: false, channel: "", note: "", dueDate: null, confirmed: null, cancelled: false, createdOn: "2027-02-10", merged: [], chatName: "", returnDate: null, returnFor: null, insurance: [], land: null, entries: [], people: [],
    facts: { customer: id, phone: "", trip: "Зенора 6 өдөр 5 шөнө", startDate, adults: 1, children: 0, infants: 0, fares: [], adjustments: [], total: 1_000_000, ...facts }, ...patch,
  };
}
const paid = (bookingId: string, amount: number) => [{ id: `${bookingId}-1`, bookingId, kind: "payment" as const, amount, day: "2027-02-11", name: "", documentId: null, createdBy: "" }];
const doc = (id: number, senderId: string, receivedOn: string, number: string, more = {}): PassportDoc => ({ id, senderId, receivedOn, canReread: false, edited: false, fields: passportFields({ passport: { surname: "TURSHILT", given_name: `NER${"ABCDEFGH"[id]}`, passport_number: number, date_of_birth: "1990-01-01", expiry_date: "2033-01-01", ...more } }) });
const withPeople = (bookings: Booking[], docs: PassportDoc[]) => { const who = travellers(bookings, new Map(), docs, [], () => ""); return bookings.map((item) => ({ ...item, people: who.get(item.id) ?? [] })); };

test("the nearest departure is on top; who has left, cancelled or lost the contract is not there", () => {
  const rows = leavingRows([
    booking("far", "2027-06-01"), booking("today", TODAY), booking("gone", "2027-03-09"), booking("tomorrow", "2027-03-11"),
    booking("cancelled", "2027-03-12", { cancelled: true }), booking("deleted", "2027-03-12", { contractDeleted: true }),
    booking("no-day", null), booking("old-no-day", null, { createdOn: "2026-01-01" }),
  ], [], TODAY);
  assert.deepEqual(rows.map((row) => [row.name, row.daysLeft]), [["today", 0], ["tomorrow", 1], ["far", 83], ["no-day", null]]);
});

test("each line says what is still missing: passports, money, a child's paper", () => {
  const docs = [doc(1, "chat-a", "2027-03-01", "E1111111"), doc(2, "chat-b", "2027-03-01", "E2222222"), doc(3, "chat-b", "2027-03-01", "E3333333", { surname: "ZENBAT", date_of_birth: "2020-05-05" })];
  const [a, b, c] = leavingRows(withPeople([
    booking("a", "2027-04-01", { entries: paid("a", 400_000), chatName: "Zul T" }, { adults: 2 }),
    booking("b", "2027-04-02", { entries: paid("b", 1_000_000), chatName: "B" }, { children: 1 }),
    booking("c", "2027-04-03", {}, { total: 0 }),
  ], docs), docs, TODAY);
  assert.deepEqual([a.passports, a.missing, a.paid, a.owed, a.chatName], [1, 1, 400_000, 600_000, "Zul T"]);
  assert.deepEqual([b.missing, b.owed, b.consent, b.chatName], [0, 0, ["ZENBAT NERD"], ""]);
  assert.equal(c.owed, null, "no price written is not «paid»");
});

test("a payment marked on the list stays with its line, says how it was paid, and only payments are there", () => {
  const entry = (id: string, amount: number, name: string, kind: "payment" | "extra" = "payment") => ({ id, bookingId: "a", kind, amount, day: null, name, documentId: null, createdBy: "staff@example.com" });
  const [row] = leavingRows([booking("a", "2027-04-01", { entries: [entry("p1", 700_000, "Pocket"), entry("p2", 400_000, ""), entry("x1", 100_000, "Хил", "extra")] })], [], TODAY);
  assert.deepEqual([row.total, row.paid, row.owed], [1_100_000, 1_100_000, 0]);
  assert.deepEqual(row.payments, [{ id: "p1", amount: 700_000, day: null, name: "Pocket" }, { id: "p2", amount: 400_000, day: null, name: "" }]);
  assert.equal(paidBy(row.payments), "Pocket");
  assert.equal(paidBy([{ id: "p", amount: 5_000, day: null, name: "покетоор төлсөн" }, { id: "q", amount: 5_000, day: null, name: "бэлнээр" }]), "Pocket, Бэлэн", "typed by hand in the register");
  assert.equal(paidBy([{ id: "p", amount: -5_000, day: null, name: "Pocket буцаалт" }]), "", "money given back is not a way it was paid");
});

test("a booking typed without a chat opens the one chat its passports came from, never a guess between two", () => {
  const one = [doc(1, "chat-x", "2027-03-01", "E1111111")];
  const person = (documentIds: number[]) => ({ ...withPeople([booking("x", "2027-04-01")], one)[0].people[0], documentIds });
  const chat = (people: Booking["people"], docs: PassportDoc[]) => leavingRows([booking("typed", "2027-04-01", { senderId: null, people })], docs, TODAY)[0].senderId;
  assert.equal(chat([person([1])], one), "chat-x");
  assert.equal(chat([person([1]), person([2])], [...one, doc(2, "chat-y", "2027-03-01", "E2222222")]), null);
  assert.equal(chat([], one), null);
});

test("passports sent lately by somebody on no booking are listed apart", () => {
  const docs = [doc(1, "chat-a", "2027-03-01", "E1111111"), doc(2, "new", "2027-03-05", "E2222222"), doc(3, "new", "2027-03-06", "E2222222"), doc(4, "new", "2027-03-06", "E4444444"), doc(5, "long-ago", "2027-01-05", "E5555555"), doc(6, "chat-back", "2027-03-02", "E6666666")];
  const bookings = withPeople([booking("a", "2027-04-01"), booking("back", "2027-02-20")], docs);
  assert.deepEqual(looseChats(bookings, docs, TODAY), [
    { senderId: "new", passports: 2, lastOn: "2027-03-06" }, { senderId: "chat-back", passports: 1, lastOn: "2027-03-02" },
  ], "a customer who is back and sends passports again is going somewhere new");
});

test("the search finds a name, a trip and a phone number however it is spaced", () => {
  const [row] = leavingRows([booking("Туршилт Болд", "2027-04-01", {}, { phone: "9900 1122" })], [], TODAY);
  for (const search of ["болд", "зенора туршилт", "99001122", "9900 1122", ""]) assert.equal(leavingMatches(row, search), true, search);
  assert.equal(leavingMatches(row, "орвена"), false);
});
