/** «Самбар» (src/lib/register/overview.ts). Invented people and trips; no database, no model. */
import assert from "node:assert/strict";
import test from "node:test";
import { dayTyped, dueTyped, inFilter, landGap, landLike, moneyOf, totalsOf } from "../src/lib/register/money";
import { departuresOf, dueWeeks, inPick, landDebts, monthsLeaving, splitOf, tasksOf, type OverviewRow } from "../src/lib/register/overview";
import type { Booking, EntryKind, Land } from "../src/lib/register/types";

const TODAY = "2027-03-01";
let made = 0;
const land = (unit: number, people = 2): Land => ({ company: "Туршилт ланд", rate: 0, people, lines: [{ unit, count: people, currency: "MNT" }] });
function row(patch: Partial<Booking["facts"]> = {}, money: Array<[EntryKind, number]> = [], more: Partial<Booking> = {}): OverviewRow {
  const id = `o${(made += 1)}`;
  const booking: Booking = {
    id, contractId: id, contractNumber: "Т-99-1", contractDeleted: false, senderId: null, dateDoubt: false, channel: "", note: "", dueDate: null, confirmed: null, cancelled: false, createdOn: "2027-01-10", merged: [], chatName: "", returnDate: null, returnFor: null, insurance: [], people: [], land: null,
    facts: { customer: "Туршилт Болд", phone: "", trip: "Зенора", startDate: "2027-04-01", adults: 2, children: 0, infants: 0, fares: [], adjustments: [], total: 4_000_000, ...patch },
    entries: money.map(([kind, amount], index) => ({ id: `${id}-${index}`, bookingId: id, kind, amount, day: null, name: "", documentId: null, createdBy: "" })),
    ...more,
  };
  return { booking, money: moneyOf(booking, TODAY) };
}

test("balances by week: late ones apart, today counts as this week, and nothing owed is lost", () => {
  const rows = [
    row({}, [], { dueDate: "2027-02-28" }), row({}, [["payment", 1_000_000]], { dueDate: TODAY }), row({}, [], { dueDate: "2027-03-07" }), row({}, [], { dueDate: "2027-03-08" }),
    row({}, [["payment", 4_000_000]], { dueDate: "2027-03-08" }), row({}, [], { dueDate: "2027-09-01" }), row({}, [], { cancelled: true, dueDate: TODAY }),
  ];
  const weeks = dueWeeks(rows, TODAY);
  assert.deepEqual(weeks.slice(0, 3).map((week) => [week.key, week.count, week.amount]), [["late", 1, 4_000_000], ["week0", 2, 7_000_000], ["week1", 1, 4_000_000]]);
  assert.deepEqual([weeks.at(-1)!.key, weeks.at(-1)!.amount], ["later", 4_000_000]);
  assert.equal(weeks.reduce((sum, week) => sum + week.amount, 0), rows.reduce((sum, item) => sum + item.money.owed, 0));
  assert.deepEqual(rows.map((item) => inFilter(item.money, "soon")), [false, true, true, false, false, false, false], "the first week is what «7 хоногт төлөх» lists");
  assert.equal(dueWeeks([], TODAY).length, 5, "late and four empty weeks");
});

test("what needs somebody: only what there is, land only for the owner", () => {
  const rows = [row({}, [], { dueDate: "2027-02-20" }), row({}, [["payment", 4_000_000], ["land", 500_000]], { land: land(1_000_000) }), row({ total: 0 })];
  const owner = tasksOf(rows, 3, true);
  assert.deepEqual(owner.map((task) => [task.key, task.count, task.amount]), [["overdue", 1, 4_000_000], ["shots", 3, null], ["people", 3, null], ["noland", 2, null], ["land", 1, 1_500_000], ["fix", 1, null]]);
  assert.deepEqual(tasksOf(rows, 0, false).map((task) => task.key), ["overdue", "people", "fix"]);
  assert.deepEqual(tasksOf([], 0, true), []);
});

test("departures: the soonest first, one line a day, an overpayment does not pay for others", () => {
  const rows = [row({ startDate: "2027-03-20", trip: "Орвена" }, [["payment", 6_000_000]]), row({ startDate: "2027-03-20", trip: "зенора" }), row({ startDate: "2027-03-20" }), row({ startDate: TODAY }), row({ startDate: "2027-02-20" }), row({ startDate: null }), row({ startDate: "2027-03-20" }, [], { cancelled: true })];
  const [first, second, ...rest] = departuresOf(rows, TODAY);
  assert.deepEqual([first.day, first.daysLeft, second.day, second.daysLeft, rest.length], [TODAY, 0, "2027-03-20", 19, 0]);
  assert.deepEqual([second.bookings, second.people, second.total, second.paid, second.owed, second.trips.length, second.passportsNeeded], [3, 6, 12_000_000, 4_000_000, 8_000_000, 2, 6]);
  assert.equal(departuresOf(rows, TODAY, 1).length, 1);
});

test("travellers by month: twelve months to the next one, beside the year before", () => {
  const months = monthsLeaving([row({ startDate: "2027-04-05" }), row({ startDate: "2026-04-05", adults: 5 }), row({ startDate: "2026-05-05" }), row({ startDate: "2027-03-05" }, [], { cancelled: true })], TODAY);
  assert.deepEqual([months.length, months[0].month, months[11].month], [12, "2026-05", "2027-04"]);
  assert.deepEqual([months[11].people, months[11].peopleBefore, months[11].sales, months[11].open, months[0].people, months[0].open, months[10].people], [2, 5, 4_000_000, true, 2, false, 0]);
});

test("where the fares go adds up, and a booking without a land price is counted apart", () => {
  const split = splitOf([row({}, [["cost", 200_000]], { land: land(1_000_000) }), row(), row({ startDate: "2027-01-05" }, [], { land: land(1) })]);
  assert.deepEqual(split, { sales: 4_000_000, land: 2_000_000, cost: 200_000, profit: 1_800_000, bookings: 1, noLand: 1, noLandSales: 4_000_000 });
  assert.equal(split.sales, split.land + split.cost + split.profit);
});

test("land still to be paid, by company", () => {
  const rows = [row({}, [["land", 500_000]], { land: land(1_000_000) }), row({}, [], { land: { ...land(2_000_000), company: "туршилт ланд " } }), row({}, [["land", 2_000_000]], { land: land(1_000_000) }), row({}, [], { land: { ...land(100_000), company: "" } }), row()];
  assert.deepEqual(landDebts(rows), [{ key: "туршилт ланд", company: "Туршилт ланд", bookings: 2, price: 6_000_000, left: 5_500_000 }, { key: "", company: "", bookings: 1, price: 200_000, left: 200_000 }]);
  for (const debt of landDebts(rows)) assert.equal(rows.filter((item) => inFilter(item.money, "land") && inPick(item, { by: "company", from: debt.key, to: null })).length, debt.bookings);
  const gone = row({}, [["payment", 1_000_000]], { land: land(3_000_000), contractDeleted: true });
  assert.equal(landDebts([...rows, gone]).reduce((sum, item) => sum + item.left, 0), totalsOf([...rows, gone]).landLeft, "a deleted contract is not a second debt");
  assert.equal(landDebts(rows).reduce((sum, item) => sum + item.left, 0), tasksOf(rows, 0, true).find((task) => task.key === "land")?.amount);
});

test("what one bar opens: by the day they pay or leave, both ends counted; no day only where there is no end", () => {
  const pays = row({}, [], { dueDate: "2027-03-05" }), undated = row({ startDate: null });
  assert.deepEqual([inPick(pays, { by: "due", from: "2027-03-05", to: "2027-03-05" }), inPick(pays, { by: "due", from: "2027-03-06", to: null }), inPick(pays, { by: "leave", from: "2027-04-01", to: "2027-04-01" })], [true, false, true]);
  assert.deepEqual([inPick(undated, { by: "leave", from: TODAY, to: null }), inPick(undated, { by: "leave", from: TODAY, to: "2027-12-31" }), inPick(row({}, [["payment", 4_000_000]]), { by: "due", from: null, to: null })], [true, false, false]);
});

test("a deleted contract of a trip before the register is counted once, in the month and in its list", () => {
  const all = [row({ startDate: "2026-12-10" }), row({ startDate: "2026-12-10" }, [["payment", 500_000]], { contractDeleted: true })];
  const month = monthsLeaving(all, TODAY).find((item) => item.month === "2026-12")!, listed = totalsOf(all.filter((item) => inPick(item, { by: "leave", from: "2026-12-01", to: "2026-12-31" })));
  assert.deepEqual([listed.people, listed.total], [month.people, month.sales]);
});

test("a balance with no known day is a bar of its own, not «later»", () => {
  const weeks = dueWeeks([row({ startDate: null }, [], { createdOn: "2027-02-01" }), row({}, [], { dueDate: "2027-12-01" })], TODAY);
  assert.deepEqual(weeks.slice(-2).map((week) => [week.key, week.count]), [["later", 1], ["undated", 1]]);
});

test("a departure is settled only when every price and passport is", () => {
  const [day] = departuresOf([row({ startDate: "2027-03-20" }, [["payment", 4_000_000]]), row({ startDate: "2027-03-20", total: 0 })], TODAY);
  assert.deepEqual([day.owed, day.unpriced, day.people, day.passportsReady], [0, 1, 4, false]);
});

test("a due day without a year belongs to the trip, not to the past", () => {
  const due = (text: string, start: string | null, today = "2026-12-23") => dueTyped(text, today, start);
  assert.deepEqual([due("7/1", "2027-07-15"), due("12/28", "2027-07-15"), due("12/28", "2027-01-05"), due("1/7", "2027-01-05"), due("12/20", "2027-01-05")], ["2027-07-01", "2026-12-28", "2026-12-28", "2027-01-07", "2026-12-20"]);
  assert.deepEqual([due("7/1", null), due("2/1", "2026-12-10", "2027-01-20"), due("2027/3/4", "2027-01-05"), due("2/30", null)], ["2027-07-01", "2027-02-01", "2027-03-04", null]);
});

test("a land price in tugrik is not taken as yuan", () => {
  const price = (unit: number, currency: "CNY" | "MNT") => landGap({ rate: 550, lines: [{ unit, count: 2, currency }] });
  assert.deepEqual([price(4_200, "CNY"), price(2_300_000, "MNT")], [null, null]);
  assert.match(price(2_300_000, "CNY") ?? "", /юаниар/);
});

test("a payment day typed in a cell: the last such day when the year is left out, and never a day that does not exist", () => {
  assert.deepEqual(["3/5", "12.28", "2027/4/9", "2027-04-09", " 3-5 "].map((text) => dayTyped(text, TODAY)), ["2027-03-05", "2026-12-28", "2027-04-09", "2027-04-09", "2027-03-05"]);
  assert.deepEqual(["5/10", "12/20", "12/27", "1/2"].map((text) => dayTyped(text, "2026-12-23")), ["2026-05-10", "2026-12-20", "2026-12-27", "2027-01-02"]);
  assert.deepEqual(["", "31", "2/30", "13/1", "маргааш", "3/5 хүртэл"].map((text) => dayTyped(text, TODAY)), [null, null, null, null, null, null]);
});

test("a land price is offered from the same trip, the same departure before a newer one", () => {
  const mine = row().booking, same = row({}, [], { land: land(900_000) }).booking, later = row({ trip: " зенора ", startDate: "2027-05-01" }, [], { land: land(950_000) }).booking;
  const other = row({ trip: "Орвена" }, [], { land: land(1) }).booking;
  assert.equal(landLike(mine, [mine, other, later, same])?.id, same.id);
  assert.equal(landLike(mine, [mine, other, later])?.id, later.id);
  assert.equal(landLike(mine, [mine, other]), null);
  assert.equal(landLike(row({ trip: "" }).booking, [row({ trip: "" }, [], { land: land(5) }).booking]), null, "no trip name is not the same trip");
});
