/** The register's arithmetic, colours, search and screenshot matching (src/lib/register). Invented people and trips; no database, no model. */
import assert from "node:assert/strict";
import test from "node:test";
import { contractDataFrom } from "../src/lib/contracts/types";
import { addDays, amountFrom, customerOfContract, dayFrom, factsOfContract, inFilter, inOrder, isDateDoubtful, landPeopleChanged, matches, moneyOf, returnOf, returnTyped, stateText, tonesOf, totalsOf, yuanFrom, yuanText } from "../src/lib/register/money";
import { monthFrom, monthsOf, type Expense } from "../src/lib/register/months";
import { awaitsPayment, bookingsForShot, sureBooking } from "../src/lib/register/shots";
import type { Booking, EntryKind, TransferShot } from "../src/lib/register/types";

const TODAY = "2027-03-01";
let made = 0;
type Money = [EntryKind, number, (string | null)?];
function booking(patch: Partial<Booking["facts"]> = {}, money: Money[] = [], more: Partial<Booking> = {}): Booking {
  const id = `b${(made += 1)}`;
  return {
    id, contractId: id, contractNumber: "Т-99-1", contractDeleted: false, senderId: null, dateDoubt: false, channel: "", note: "", dueDate: null, confirmed: null, cancelled: false, createdOn: "2027-01-10", merged: [], chatName: "", returnDate: null, returnFor: null, insurance: [], people: [], land: null,
    facts: { customer: "Туршилт Болд", phone: "99001122", trip: "Зенора", startDate: "2027-04-01", adults: 2, children: 1, infants: 0, fares: [], adjustments: [], total: 5_000_000, ...patch },
    entries: money.map(([kind, amount, day = "2027-02-01"], index) => ({ id: `${id}-${index}`, bookingId: id, kind, amount, day, name: "", documentId: null, createdBy: "" })),
    ...more,
  };
}

test("a contract becomes a booking: who, where, when, how many and the total they signed", () => {
  const data = contractDataFrom({ touristName: "Туршилт Болд Тт12345678", tripDestination: " Зенора  аялал ", tripYear: "2027", tripMonth: "4", tripDay: "1", adultCount: "2", adultPrice: "1,900,000", childCount: "1", childPrice: "1,200,000", smallChildCount: "1", smallChildPrice: "900,000", infantCount: "1", infantPrice: "100,000", totalPrice: "6,000,000", travelerPhone: "99001122" });
  const facts = factsOfContract("Bold Turshilt - Зенора - 2 том", data);
  assert.deepEqual([facts.customer, facts.phone, facts.trip, facts.startDate, facts.adults, facts.children, facts.infants, facts.total], ["Bold Turshilt", "99001122", "Зенора аялал", "2027-04-01", 2, 2, 1, 6_000_000]);
  assert.deepEqual(facts.fares.map((fare) => fare.count * fare.price), [3_800_000, 1_200_000, 900_000, 100_000]);
  assert.equal(factsOfContract("x", contractDataFrom({ adultCount: "2", adultPrice: "1.500.000" })).total, 3_000_000, "no total typed: the sum");
  assert.equal(factsOfContract("x", contractDataFrom({ tripYear: "2027", tripMonth: "2", tripDay: "31" })).startDate, null);
  const swapped = factsOfContract("x", contractDataFrom({ adultCount: "3", adultPrice: "1,000,000", childCount: "900,000", childPrice: "", totalPrice: "3,000,000" }));
  assert.deepEqual([swapped.adults, swapped.children, swapped.total], [3, 0, 3_000_000], "a price in the headcount box is not people");
});

test("the customer's name is found in every way titles were written", () => {
  const data = contractDataFrom({ touristName: "Туршилт Болд Тт12345678" });
  const name = (title: string) => customerOfContract(title, data);
  assert.equal(name("Bold Turshilt - Зенора - 2027-04-01 - 2 том"), "Bold Turshilt");
  assert.equal(name("Bold Turshilt-2027-04-01-Зенора"), "Bold Turshilt");
  assert.equal(name("Bold-Erdene Turshilt - Зенора"), "Bold-Erdene Turshilt", "a hyphen inside a name stays");
  assert.equal(name("Т.Болд Тт12345678 - 2027.1.5"), "Т.Болд");
  assert.equal(name("1. Bold Turshilt 2. Saraa Turshilt - 2027.1.5"), "Bold Turshilt");
  assert.equal(name("Нэргүй гэрээ") !== "", true);
});

test("total, paid and balance: extras and discounts change what is owed, a refund is money back", () => {
  const money = moneyOf(booking({}, [["payment", 2_000_000], ["payment", -500_000], ["extra", 300_000], ["extra", -100_000]]), TODAY);
  assert.deepEqual([money.total, money.paid, money.balance, money.owed, money.confirmed], [5_200_000, 1_500_000, 3_700_000, 3_700_000, true]);
  const over = moneyOf(booking({}, [["payment", 5_100_000]]), TODAY);
  assert.deepEqual([over.balance, over.owed, over.overdue], [-100_000, 0, false], "too much paid is not a debt");
  assert.equal(moneyOf(booking(), TODAY).confirmed, false);
  assert.equal(moneyOf(booking({}, [["payment", 1_000_000]], { confirmed: false }), TODAY).confirmed, false, "unticked by hand stays unticked");
});

test("the balance is due two weeks before, never before the booking was made, and a typed day wins", () => {
  assert.equal(moneyOf(booking(), TODAY).due, "2027-03-18");
  assert.equal(moneyOf(booking({ startDate: "2027-03-05" }, [], { createdOn: "2027-02-25" }), TODAY).due, "2027-02-25");
  const typed = moneyOf(booking({}, [], { dueDate: "2027-02-20" }), TODAY);
  assert.deepEqual([typed.due, typed.overdue], ["2027-02-20", true]);
  assert.equal(moneyOf(booking({}, [["payment", 5_000_000]], { dueDate: "2027-02-20" }), TODAY).overdue, false, "paid in full is never late");
  assert.equal(moneyOf(booking({}, [], { dueDate: TODAY }), TODAY).overdue, false, "the day itself is not late");
});

test("old trips are history, not debt; a trip gone since then with money missing still is", () => {
  const old = moneyOf(booking({ startDate: "2026-12-05" }, [["payment", 1_000_000]]), TODAY);
  assert.deepEqual([old.phase, old.balance, old.owed, old.overdue], ["history", 4_000_000, 0, false]);
  const gone = moneyOf(booking({ startDate: "2027-02-10" }, [["payment", 1_000_000]]), TODAY);
  assert.deepEqual([gone.phase, gone.owed, gone.overdue, inFilter(gone, "active"), inFilter(gone, "gone")], ["gone", 4_000_000, true, true, true]);
  const cancelled = moneyOf(booking({}, [], { cancelled: true }), TODAY);
  assert.deepEqual([cancelled.owed, inFilter(cancelled, "active"), inFilter(cancelled, "cancelled")], [0, false, true]);
  const mistyped = moneyOf(booking({ startDate: "2021-04-01" }, [], { dateDoubt: true }), TODAY);
  assert.deepEqual([mistyped.phase, mistyped.due], ["coming", null], "a mistyped year does not hide a customer among old trips");
  assert.deepEqual([isDateDoubtful("2021-04-01", "2027-01-10"), isDateDoubtful("2027-01-05", "2027-01-10"), isDateDoubtful(null, "2027-01-10")], [true, false, false]);
});

test("land in yuan or tugrik, what is left of it, and profit only once the land price is known", () => {
  const land = { people: 3, company: "Туршилт ланд", rate: 550, lines: [{ unit: 4000, count: 2, currency: "CNY" as const }, { unit: 300_000, count: 1, currency: "MNT" as const }] };
  const money = moneyOf(booking({ total: 6_000_000 }, [["land", 1_000_000], ["cost", 200_000], ["extra", 100_000]], { land }), TODAY);
  assert.deepEqual([money.land, money.landPaid, money.landLeft, money.landState, money.cost, money.profit], [4_700_000, 1_000_000, 3_700_000, "part", 200_000, 1_200_000]);
  assert.equal(moneyOf(booking({}, [["land", 4_700_000]], { land }), TODAY).landState, "paid");
  const none = moneyOf(booking({}, [["cost", 50_000]]), TODAY);
  assert.deepEqual([none.landState, none.profit], ["none", null]);
  assert.equal(landPeopleChanged(booking({}, [], { land })), false);
  assert.equal(landPeopleChanged(booking({ adults: 3 }, [], { land })), true, "somebody was added after the land price was written");
  assert.equal(moneyOf(booking({}, [], { land, cancelled: true }), TODAY).profit, null, "a cancelled trip earns nothing");
});

test("her colours: green came in, pink is owed, yellow is land paid, a finished trip is green all over", () => {
  const land = { people: 0, company: "", rate: 0, lines: [{ unit: 1_000_000, count: 1, currency: "MNT" as const }] };
  const tones = (item: Booking) => { const { row, paid, balance, land: yellow, confirmed } = tonesOf(moneyOf(item, TODAY)); return [row, paid, balance, confirmed, yellow]; };
  assert.deepEqual(tones(booking()), [null, null, "pink", null, null]);
  assert.deepEqual(tones(booking({}, [["payment", 1_000_000], ["land", 400_000]], { land })), [null, "green", "pink", "green", "paleYellow"]);
  assert.deepEqual(tones(booking({}, [["payment", 5_000_000], ["land", 1_000_000]], { land })), [null, "green", "green", "green", "yellow"]);
  assert.equal(tones(booking({ startDate: "2027-02-10" }, [["payment", 5_000_000]]))[0], "green");
  assert.equal(tones(booking({ startDate: "2027-02-10" }, [["payment", 4_000_000]]))[0], null, "gone but not paid is not finished");
  const back = { startDate: "2027-02-10" };
  assert.equal(tones(booking(back, [["payment", 5_000_000]], { land }))[0], null, "the land company is still to be paid");
  assert.equal(tones(booking(back, [["payment", 5_000_000], ["land", 1_000_000]], { land }))[0], "green");
  const away = moneyOf(booking({ startDate: "2027-02-26" }, [["payment", 5_000_000]]), TODAY);
  assert.deepEqual([away.away, tonesOf(away).row, inFilter(away, "active"), stateText(away)], [true, null, true, "Аялж байна"], "left, not back yet");
});

test("the day they are back: typed for this departure, the length in the name, or not known", () => {
  const back = (trip: string, more: Partial<Booking> = {}) => { const day = returnOf(booking({ startDate: "2027-02-01", trip }, [], more)); return day && [day.day, day.known]; };
  assert.deepEqual([back("Зенора 8 өдөр 7 шөнө"), back("Зенора 5ө4ш"), back("Зенора 9 өдрийн аялал"), back("Зенора")], [["2027-02-08", true], ["2027-02-05", true], ["2027-02-09", true], ["2027-02-07", false]]);
  assert.deepEqual(back("Зенорад 2 хоногтой амралт"), ["2027-02-07", false], "two nights somewhere is not the length of the trip");
  assert.deepEqual(back("Зенора 8 өдөр", { returnDate: "2027-02-10", returnFor: "2027-02-01" }), ["2027-02-10", true], "what staff typed wins");
  assert.deepEqual(back("Зенора", { returnDate: "2027-02-10", returnFor: "2027-01-31" }), ["2027-02-07", false], "typed for another departure");
  assert.deepEqual(back("Зенора", { returnDate: "2027-01-10", returnFor: "2027-02-01" }), ["2027-02-07", false], "back before they left");
  assert.equal(back("Зенора 8 өдөр", { dateDoubt: true }), null);
  assert.deepEqual([returnTyped("1/3", "2026-12-27"), returnTyped("12/27", "2026-12-27"), returnTyped("12/26", "2026-12-27"), returnTyped("2/31", "2027-02-20"), returnTyped("2027.1.3", "2026-12-27")], ["2027-01-03", "2026-12-27", null, null, "2027-01-03"]);
});

test("found by name in both alphabets, phone, trip and day, and never by half a day", () => {
  const item = booking({ startDate: "2027-04-01" }, [], { note: "өрөөний хань" });
  for (const query of ["болд", "bold", "turshilt", "9900", "зенора", "zenora", "4/1", "4.1", "04/01", "2027-04-01", "4 сарын 1", "хань", "болд зенора", ""]) assert.equal(matches(item, query), true, query);
  assert.equal(matches(booking({}, [], { land: { people: 0, company: "Туршилт ланд", rate: 0, lines: [] } }), "ланд"), true);
  assert.deepEqual(["2 сар", "2 сарын 2", "12 сар", "12 сарын 27"].map((query) => matches(booking({ startDate: "2027-12-27", phone: "99222222" }), query)), [false, false, true, true]);
  for (const query of ["4/10", "4/11", "14/1", "саруул", "болд саруул", "8800"]) assert.equal(matches(item, query), false, query);
  assert.equal(matches(booking({ startDate: "2027-04-12" }), "4/1"), false);
});

test("the soonest trip first, one without a certain day on top, and the totals leave out cancelled ones", () => {
  const [late, soon, unknown] = [booking({ startDate: "2027-05-01" }), booking({ startDate: "2027-03-05" }, [["payment", 1_000_000]]), booking({ startDate: null })];
  assert.deepEqual(inOrder([late, soon, unknown]).map((item) => item.id), [unknown.id, soon.id, late.id]);
  assert.deepEqual(inOrder([late, soon], true).map((item) => item.id), [late.id, soon.id]);
  const all = [late, soon, booking({}, [], { cancelled: true })].map((item) => ({ booking: item, money: moneyOf(item, TODAY) }));
  const totals = totalsOf(all);
  assert.deepEqual([totals.bookings, totals.people, totals.paid, totals.owed, totals.noLand, totals.cancelled], [2, 6, 1_000_000, 9_000_000, 2, 1]);
});

test("nothing is asked for, and nothing looks finished, until staff put a doubtful booking right", () => {
  const seen = (item: Booking) => { const money = moneyOf(item, TODAY); return [money.problem, money.owed, money.overdue, money.profit, tonesOf(money).row, tonesOf(money).balance, inFilter(money, "active")]; };
  assert.deepEqual(seen(booking({}, [["payment", 1_000_000]], { contractDeleted: true })), ["contract_deleted", 0, false, null, null, null, true]);
  assert.deepEqual(seen(booking({ total: 0, startDate: "2027-02-10" }, [["payment", 500_000]])), ["no_price", 0, false, null, null, null, true]);
  assert.deepEqual(seen(booking({ startDate: null }, [], { createdOn: "2026-09-01" })), ["no_day", 0, false, null, null, null, false], "an old one without a day waits under «fix»");
  assert.equal(inFilter(moneyOf(booking({ startDate: null }, [], { createdOn: "2026-09-01" }), TODAY), "fix"), true);
  assert.deepEqual(seen(booking({ startDate: "2021-04-01" }, [], { createdOn: "2026-11-01", dateDoubt: true })), ["wrong_day", 0, false, null, null, null, true], "a mistyped year stays on top");
  assert.equal(moneyOf(booking({ startDate: null }), TODAY).owed, 5_000_000, "a new one without a day is still a customer who owes");
  const totals = totalsOf([booking({}, [["payment", 1_000_000]], { contractDeleted: true }), booking({}, [["payment", 300_000]], { cancelled: true }), booking()].map((item) => ({ booking: item, money: moneyOf(item, TODAY) })));
  assert.deepEqual([totals.bookings, totals.people, totals.paid, totals.owed, totals.problems, totals.cancelled, totals.cancelledPaid], [1, 3, 1_000_000, 5_000_000, 1, 1, 300_000]);
});

test("an extra or a discount inside the contract is shown, and never counted twice", () => {
  const facts = factsOfContract("x", contractDataFrom({ adultCount: "2", adultPrice: "1,500,000", extraCost: "200,000", extraCostNote: "Ганц өрөө", discount: "50,000", discountNote: "", totalPrice: "3,150,000" }));
  assert.deepEqual([facts.total, facts.adjustments], [3_150_000, [{ name: "Ганц өрөө", amount: 200_000 }, { name: "Хөнгөлөлт", amount: -50_000 }]]);
  assert.equal(moneyOf(booking(facts), TODAY).total, 3_150_000);
  assert.equal(factsOfContract("x", contractDataFrom({ adultCount: "2", adultPrice: "1,500,000", totalPrice: "3 сая" })).total, 3_000_000, "a total in words is not 3₮");
});

test("amounts are read as typed, and words or tiny numbers are asked about instead of saved", () => {
  assert.deepEqual(["1,500,000", "1.500.000", "1 500 000₮", "1500000 төг"].map((text) => amountFrom(text)), Array(4).fill({ amount: 1_500_000 }));
  assert.deepEqual([amountFrom("2,345,000.00"), amountFrom("556", 556)], [{ amount: 2_345_000 }, { amount: 556 }], "the last few tugrik of a balance");
  assert.deepEqual([yuanFrom("4,321"), yuanFrom("4,321.5"), yuanFrom("550,5"), yuanFrom(yuanText(4321.5))], [4321, 4321.5, 550.5, 4321.5]);
  for (const text of ["", "50 мянга", "5 сая", "50%", "500", "99999999999", "-500,000", "−500000", "1,500,000+200,000", "2 1,500,000", "1,50,000", "12/27"]) assert.ok("error" in amountFrom(text), text);
  assert.deepEqual([dayFrom("2027-02-29"), dayFrom("2028-02-29"), dayFrom("27-1-1"), addDays("2027-03-01", -1)], [null, "2028-02-29", null, "2027-02-28"]);
});

test("a transfer screenshot is offered to the right customer and never guessed between strangers", () => {
  const shot = (patch: Partial<TransferShot>): TransferShot => ({ id: 1, receivedAt: "2027-02-20", senderId: "s1", senderName: "", amount: 1_000_000, currency: "MNT", day: "2027-02-20", description: "", phone: "", previewUrl: "", ...patch });
  const byChat = booking({ customer: "Нэг" }, [], { senderId: "s1" });
  const byPhone = booking({ customer: "Хоёр", phone: "88112233" });
  const byName = booking({ customer: "Saraa Turshilt", phone: "" });
  const old = booking({ customer: "Saraa Turshilt", phone: "", startDate: "2027-01-15" });
  const all = [old, byName, byPhone, byChat];
  const ids = (item: TransferShot) => bookingsForShot(item, all).map((found) => found.id);
  assert.deepEqual(ids(shot({ description: "88112233 zenora" })), [byChat.id, byPhone.id]);
  assert.deepEqual(ids(shot({ senderId: "x", description: "сараа туршилт 4 сар" })), [byName.id, old.id], "the coming trip first");
  assert.deepEqual(ids(shot({ senderId: "x", senderName: "Saraa" })), [], "a first name alone is nobody");
  assert.deepEqual(ids(shot({ senderId: "x", description: "1882112233" })), [], "digits inside an account number are not a phone");
  assert.equal(sureBooking(shot({ description: "" }), [byChat, byName], TODAY)?.id, byChat.id);
  assert.equal(sureBooking(shot({ senderId: "x", description: "сараа туршилт" }), [byName], TODAY), null, "a name alone is chosen by staff");
  const paid = booking({ startDate: "2027-02-01" }, [["payment", 5_000_000]], { senderId: "s1" });
  assert.deepEqual([awaitsPayment(paid, TODAY), sureBooking(shot({}), [paid], TODAY)], [false, null], "a new deposit does not go to the trip they are back from");
  assert.equal(sureBooking(shot({}), [paid, byChat], TODAY)?.id, byChat.id);
  assert.deepEqual(bookingsForShot(shot({ senderId: "x", senderName: "Saraa Turshilt" }), [booking({ customer: "Өөр Нэр", phone: "" }, [], { note: "FB: Saraa Turshilt" })]).length, 1, "the Facebook name kept in the note");
});

test("a month: a cancelled trip the company still paid for is a cost, and a land price for fewer people is not final", () => {
  const land = { company: "", rate: 500, people: 2, lines: [{ unit: 1_000_000, count: 2, currency: "MNT" as const }] };
  const [january] = monthsOf([
    booking({ startDate: "2027-01-10" }, [["payment", 3_000_000], ["payment", -3_000_000], ["land", 2_000_000], ["cost", 800_000]], { cancelled: true }),
    booking({ startDate: "2027-01-11" }, [["payment", 1_000_000], ["cost", 400_000]], { cancelled: true }),
    booking({ startDate: "2027-01-12", adults: 4, children: 0, infants: 0 }, [], { land }),
  ], [], "2027-03-01").months;
  assert.deepEqual([january.cancelledLost, january.cancelledPaid, january.tripCosts, january.landCheck, january.early], [2_800_000, 600_000, 2_800_000, 1, true]);
  assert.equal(january.sales - january.land - january.tripCosts, january.tripProfit);
  const noDay = monthsOf([booking({ startDate: null }, [["land", 2_000_000]], { cancelled: true }), booking({ startDate: null }, [], { cancelled: true })], [], "2027-03-01");
  assert.deepEqual([noDay.months.length, noDay.noDay], [0, 1], "money lost on a trip without a day is at least pointed at");
  const [old] = monthsOf([booking({ startDate: "2026-12-10", total: 0 }, [], { land })], [], "2027-03-01").months;
  assert.deepEqual([old.tripProfit, old.noLand], [0, 1], "no fare: not a loss, but missing");
});

test("a month: its own trips, office costs off the profit, private money shown but not taken off, unknown land left out", () => {
  const land = (unit: number) => ({ land: { company: "", rate: 500, people: 3, lines: [{ unit, count: 1, currency: "MNT" as const }] } });
  const expense = (amount: number, patch: Partial<Expense> = {}): Expense => ({ id: `x${(made += 1)}`, amount, name: "x", group: "Түрээс", day: null, month: "2027-04", createdBy: "", ...patch });
  const { months, undated, noDay } = monthsOf([
    booking({}, [["cost", 200_000]], land(3_000_000)), booking({ startDate: "2027-04-30" }), booking({ startDate: "2027-02-10" }, [], land(4_000_000)),
    booking({}, [["payment", 700_000]], { cancelled: true, ...land(1) }), booking({}, [["payment", 1]], { contractDeleted: true }), booking({ startDate: null }),
  ], [expense(500_000), expense(100_000, { group: "Хувийн" }), expense(-50_000, { group: "Оффис" }), expense(9, { month: null }), expense(300_000, { month: "2026-11" })], TODAY);
  assert.deepEqual(months.map((row) => row.month), ["2027-04", "2027-02", "2026-11"]);
  const [april, february] = months;
  assert.deepEqual([april.bookings, april.people, april.sales, april.land, april.tripCosts, april.tripProfit, april.office, april.personal, april.net], [2, 6, 5_000_000, 3_000_000, 200_000, 1_800_000, 450_000, 100_000, 1_350_000]);
  assert.equal(april.sales - april.land - april.tripCosts - april.office, april.net, "adds up across");
  assert.deepEqual([april.noLand, april.noLandSales, april.cancelledPaid, april.early], [1, 5_000_000, 700_000, true]);
  assert.deepEqual([february.net, february.early, undated.length, noDay], [1_000_000, false, 1, 1]);
  assert.deepEqual(["2027-04", "2027-13", "2027-4", "", null].map(monthFrom), ["2027-04", null, null, null, null]);
});
