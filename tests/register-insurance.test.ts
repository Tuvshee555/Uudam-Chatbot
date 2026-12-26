/** «Даатгал» (src/lib/register/insurance.ts): who is sent to the insurer, for which days, and what has to be sent again. Invented people and trips; no database, no model. */
import assert from "node:assert/strict";
import test from "node:test";
import type { TripLength } from "../src/lib/contracts/fares";
import { awaitsInsurance, droppedOf, insuranceOf, insuranceText, insuredOn, linesOf, returnOffers, shownUnder } from "../src/lib/register/insurance";
import { moneyOf } from "../src/lib/register/money";
import { departuresOf, tasksOf } from "../src/lib/register/overview";
import type { Booking, InsuranceMark, Traveller } from "../src/lib/register/types";

const TODAY = "2027-03-28";
let made = 0;
function person(number: string, patch: Partial<Traveller> = {}): Traveller {
  return {
    key: `d${number}`, status: "going", surname: "TURSHILT", givenName: `BOLD${"ABCDEFGHI"[Number(number)]}`, name: `TURSHILT BOLD${"ABCDEFGHI"[Number(number)]}`, register: "AB90010112", passportNumber: `E000000${number}`, birthDate: "1990-01-01", expiryDate: "2033-01-01", sex: "M",
    cyrillicName: "", cyrillicRegister: "", expiryVerified: true, inContract: false, documentIds: [Number(number) + 1], photoUrl: "", rowId: null, rowIds: [], note: "", canReread: false, ...patch,
  };
}
function booking(people: Traveller[], patch: Partial<Booking> = {}, facts: Partial<Booking["facts"]> = {}): Booking {
  const id = `i${(made += 1)}`;
  return {
    id, contractId: id, contractNumber: "Т-99-1", contractDeleted: false, senderId: null, chatName: "", dateDoubt: false, returnDate: "2027-04-06", returnFor: "2027-04-01", channel: "", note: "", dueDate: null, confirmed: null, cancelled: false, createdOn: "2027-01-10", merged: [], insurance: [], land: null, entries: [], people,
    facts: { customer: "Туршилт Болд", phone: "99001122", trip: "Зенора", startDate: "2027-04-01", adults: people.length, children: 0, infants: 0, fares: [], adjustments: [], total: 4_000_000, ...facts }, ...patch,
  };
}
const markOf = (who: Traveller, patch: Partial<InsuranceMark> = {}): InsuranceMark => ({ id: `m${(made += 1)}`, personKey: who.key, name: who.name, passport: who.passportNumber, birthDate: who.birthDate, start: "2027-04-01", back: "2027-04-06", done: false, sentOn: "2027-03-28", sentBy: "", ...patch });
const states = (item: Booking) => linesOf(item).map((line) => line.state);
const why = (item: Booking) => linesOf(item)[0].why.join("; ");

test("only somebody with everything the insurer needs is ready", () => {
  assert.deepEqual(states(booking([person("1"), person("2", { status: "away" })])), ["send"]);
  const lack = (patch: Partial<Traveller>, more: Partial<Booking> = {}) => { const item = booking([person("1", patch)], more); return [states(item)[0], why(item)]; };
  assert.deepEqual(lack({}, { returnDate: null }), ["lack", "Ирэх өдрийг бичээгүй"], "a week is never assumed for the insurer");
  assert.deepEqual(lack({}, { returnFor: "2027-03-30" }), ["lack", "Ирэх өдрийг бичээгүй"], "the trip was moved after the day was typed");
  assert.equal(lack({ passportNumber: "" })[0], "lack");
  assert.equal(lack({ birthDate: "", register: "" })[0], "lack");
  assert.equal(lack({ status: "ask" })[0], "lack");
  assert.match(lack({ name: "Туршилт Болд" })[1], /латин нэр/);
  assert.match(lack({ expiryDate: "2027-04-03" })[1], /дуусна/, "it runs out on the way");
  assert.deepEqual(lack({ expiryDate: "2027-08-01" }), ["send", ""], "six months are the border's rule, not the insurer's");
  assert.deepEqual(lack({ passportNumber: "E00000012" }), ["send", "Паспортын дугаарыг зургаар нь шалгана уу"]);
  assert.deepEqual(lack({ register: "" }), ["send", "Регистр уншигдаагүй"], "it can go, and staff see it first");
});

test("sent, insured, and sent again only when something changed", () => {
  const one = person("1");
  assert.deepEqual(states(booking([one, person("2")], { insurance: [markOf(one)] })), ["sent", "send"], "somebody who joins later is the only one left");
  assert.deepEqual(states(booking([one], { insurance: [markOf(one, { done: true })] })), ["done"]);
  assert.deepEqual(states(booking([{ ...one, key: "r90010112" }], { insurance: [markOf(one)] })), ["sent"], "found by the passport when the contract names them later");
  const moved = booking([one], { insurance: [markOf(one)], returnDate: "2027-04-08" });
  assert.deepEqual([states(moved), why(moved)], [["send"], "Өдөр өөрчлөгдсөн (4/1–4/6 байсан)"]);
  assert.match(why(booking([{ ...one, passportNumber: "E9999999" }], { insurance: [markOf(one)] })), /E0000001 байсан/);
  assert.deepEqual(states(booking([{ ...one, birthDate: "1990-01-02", register: "" }], { insurance: [markOf(one, { done: true })] })), ["send"]);
  assert.deepEqual(states(booking([one], { insurance: [markOf(one), markOf(one, { done: true, back: "2027-04-05" })] })), ["sent"], "the mark that still fits");
  const outside = { passport: "", birthDate: "", back: "", done: true };
  assert.deepEqual(states(booking([{ ...one, passportNumber: "" }], { returnDate: null, insurance: [markOf(one, outside)] })), ["done"], "insured without this list, whatever is missing here");
  assert.deepEqual(states(booking([one], { insurance: [markOf(one, outside)] }, { startDate: "2027-04-02" })), ["lack"], "but not for another departure");
});

test("somebody insured who is not going any more has to be told to the insurer", () => {
  const [one, two] = [person("1"), person("2")];
  const marks = [markOf(one), markOf(two, { done: true })];
  assert.deepEqual(droppedOf(booking([one, two], { insurance: marks })), []);
  const left = booking([one, { ...two, status: "away" }], { insurance: marks }, { adults: 1 });
  assert.deepEqual([droppedOf(left).map((mark) => mark.passport), insuranceOf(left).complete], [["E0000002"], false]);
  const cancelled = booking([one, two], { insurance: marks, cancelled: true });
  assert.deepEqual([insuranceOf(cancelled).dropped, insuranceOf(cancelled).need, awaitsInsurance(cancelled, moneyOf(cancelled, TODAY))], [2, 0, true]);
  const quiet = booking([one], { cancelled: true });
  assert.deepEqual([insuredOn([cancelled, quiet, left], "2027-04-01"), awaitsInsurance(quiet, moneyOf(quiet, TODAY))], [[cancelled, left], false]);
});

test("the task: leaves within a week and not everybody is sent", () => {
  const shown = (item: Booking) => shownUnder(item, moneyOf(item, TODAY), "insure");
  const one = person("1");
  assert.equal(shown(booking([one])), true);
  assert.equal(shown(booking([one], { insurance: [markOf(one)] })), false);
  assert.equal(shown(booking([one], { insurance: [markOf(one)] }, { adults: 2 })), true, "the second one's passport has not come");
  assert.equal(shown(booking([one], {}, { startDate: "2027-04-05" })), false, "eight days away");
  assert.equal(shown(booking([one], {}, { startDate: "2027-04-04" })), true);
  assert.equal(shown(booking([one], {}, { startDate: TODAY })), true);
  assert.equal(shown(booking([one], {}, { startDate: "2027-03-27" })), false, "gone");
  assert.equal(shown(booking([one], { cancelled: true })), false);
  assert.equal(shown(booking([one], { dateDoubt: true })), false);
  const rows = [booking([one, person("2")], { insurance: [markOf(one)] }), booking([one], { insurance: [markOf(one, { done: true })] })].map((item) => ({ booking: item, money: moneyOf(item, TODAY) }));
  assert.deepEqual(tasksOf(rows, 0, false).filter((task) => task.key === "insure").map((task) => task.count), [1]);
  const [day] = departuresOf(rows, TODAY);
  assert.deepEqual([day.insured, day.insuranceNeeded, day.insuranceReady], [2, 3, false]);
  assert.equal(departuresOf(rows.slice(1), TODAY)[0].insuranceReady, true);
  assert.equal(insuranceOf(booking([one, person("2")], {}, { adults: 1 })).extra, 1);
});

test("the message: one paragraph for the same days, and nothing but what an insurance needs", () => {
  const lines = [booking([person("1"), person("2", { cyrillicRegister: "Аб90010112" })]), booking([person("3", { register: "" })], { returnDate: "2027-04-09" })].flatMap(linesOf);
  assert.equal(insuranceText(lines), [
    "Даатгал: 2027.04.01 – 2027.04.06 (6 хоног), 2 хүн", "1. TURSHILT BOLDB, паспорт E0000001, РД AB90010112, төрсөн 1990.01.01", "2. TURSHILT BOLDC, паспорт E0000002, РД Аб90010112, төрсөн 1990.01.01", "",
    "Даатгал: 2027.04.01 – 2027.04.09 (9 хоног), 1 хүн", "1. TURSHILT BOLDD, паспорт E0000003, төрсөн 1990.01.01",
  ].join("\n"));
});

test("a return day is offered from the company's own list, the trip of that very name first", () => {
  const option = (name: string, duration: string, dates: string[] = []): TripLength => ({ name, duration, dates });
  const list = [option("ЗЕНОРА – шууд нислэгтэй аялал", "8 өдөр 7 шөнө", ["2027-04-01"]), option("Зенора газар нислэг хосолсон", "10 өдөр 9 шөнө"), option("Орвена хотын шууд нислэгтэй аялал", "6 өдөр 5 шөнө", ["2027-04-01"]), option("Зенорагийн амралт", "")];
  const days = (trip: string, typed: Array<{ trip: string; day: string }> = []) => returnOffers(trip, "2027-04-01", list, typed).map((offer) => [offer.day, offer.days]);
  assert.deepEqual(days("Зенора - шууд нислэгтэй  аялал"), [["2027-04-08", 8]], "the same name: the others only confuse");
  assert.deepEqual(days("Зенора"), [["2027-04-08", 8], ["2027-04-10", 10]], "sold on that day first");
  assert.deepEqual(days("Зенора газар"), [["2027-04-10", 10], ["2027-04-08", 8]].reverse(), "both are shown when both can be right");
  assert.deepEqual(returnOffers("Орвена – Лумира", "2027-04-01", [option("Зенора - Кастия - Орвена - Лумира - Тевано", "13 өдөр", ["2027-04-01"])], []), [], "a longer trip that also passes there is another trip");
  assert.deepEqual(returnOffers("Орвена – Лумира – Тевано", "2027-04-01", [option("Орвена - Лумира", "6 өдөр")], []).map((offer) => offer.days), [6]);
  assert.deepEqual(days("Шууд нислэгтэй аялал"), [], "words every trip has are no reason to offer one");
  assert.deepEqual(days("Лумира", [{ trip: "лумира", day: "2027-04-05" }]), [["2027-04-05", 5]], "what a colleague typed for the same trip");
});
