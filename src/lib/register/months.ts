/**
 * «Сарын дүн»: what the trips of a month earned, less what the office cost that month. Pure; owners only.
 *
 * A trip counts in the month it leaves, also when it is paid for earlier or comes back later. Without a land price its
 * whole fare would look like profit, so it is left out and shown as missing instead of guessed.
 */
import { landPeopleChanged, landTotal, listDay, moneyOf, peopleOf, REGISTER_START, type BookingMoney } from "./money";
import type { Booking } from "./types";

/** The company's own costs, and what was only paid out of the same account: shown, never taken off the profit. */
export const EXPENSE_GROUPS = ["Түрээс", "Цалин", "Зар", "Оффис", "Бусад", "Хувийн", "Өр, зээл"] as const;
export type ExpenseGroup = (typeof EXPENSE_GROUPS)[number];
const NOT_COMPANY: ReadonlySet<ExpenseGroup> = new Set<ExpenseGroup>(["Хувийн", "Өр, зээл"]);
export const isCompanyCost = (group: ExpenseGroup): boolean => !NOT_COMPANY.has(group);

export type Expense = { id: string; amount: number; name: string; group: ExpenseGroup; /** YYYY-MM-DD, the day it was paid; null when nobody wrote it. */ day: string | null; /** YYYY-MM: rent paid in December for January belongs to January. Null: not known. */ month: string | null; createdBy: string };

const MONTH = /^20\d{2}-(?:0[1-9]|1[0-2])$/;
export const monthFrom = (value: unknown): string | null => (typeof value === "string" && MONTH.test(value) ? value : null);
export const FIRST_MONTH = REGISTER_START.slice(0, 7);
export const monthName = (month: string): string => `${month.slice(0, 4)} оны ${Number(month.slice(5))} сар`;

export type MonthTrip = { booking: Booking; money: BookingMoney };
export type MonthRow = {
  month: string;
  bookings: number;
  people: number;
  /** Fares, land and other costs of the trips whose land price is known, so the row adds up across. */
  sales: number;
  land: number;
  tripCosts: number;
  tripProfit: number;
  office: number;
  /** Paid out, but not a cost of the company. */
  personal: number;
  net: number;
  /** Trips left out because nobody has written their land price, and their fares. */
  noLand: number;
  noLandSales: number;
  /** Counted, but their land price was written for another number of people. */
  landCheck: number;
  /** Cancelled bookings: what is left of the customer's money (it may still go back, so it is not counted), and what the company spent beyond it (counted in `tripCosts`). */
  cancelledPaid: number;
  cancelledLost: number;
  /** Something is still missing, or the month is not over. */
  early: boolean;
  trips: MonthTrip[];
  expenses: Expense[];
};

export const emptyMonth = (month: string): MonthRow => ({ month, bookings: 0, people: 0, sales: 0, land: 0, tripCosts: 0, tripProfit: 0, office: 0, personal: 0, net: 0, noLand: 0, noLandSales: 0, landCheck: 0, cancelledPaid: 0, cancelledLost: 0, early: true, trips: [], expenses: [] });

const byDay = (a: Expense, b: Expense) => (b.day ?? "").localeCompare(a.day ?? "") || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
/** Newest month first. `undated`: expenses without a month, in no month until one is chosen. `noDay`: trips whose day has to be put right first. */
export function monthsOf(bookings: Booking[], expenses: Expense[], today: string): { months: MonthRow[]; undated: Expense[]; noDay: number } {
  const months = new Map<string, MonthRow>();
  const at = (month: string): MonthRow => {
    const found = months.get(month) ?? emptyMonth(month);
    months.set(month, found);
    return found;
  };
  let noDay = 0;
  for (const booking of bookings) {
    const money = moneyOf(booking, today);
    const day = listDay(booking);
    if (money.phase === "cancelled") {
      const rest = money.paid - money.landPaid - money.cost;
      if (!rest) continue;
      if (!day) { noDay += 1; continue; }
      const row = at(day.slice(0, 7));
      if (rest > 0) row.cancelledPaid += rest; else { row.cancelledLost -= rest; row.tripCosts -= rest; row.tripProfit += rest; }
      continue;
    }
    if (booking.contractDeleted) continue;
    if (!day) { noDay += 1; continue; }
    const row = at(day.slice(0, 7));
    row.bookings += 1;
    row.people += peopleOf(booking.facts);
    row.trips.push({ booking, money });
    if (money.profit === null) { row.noLand += 1; row.noLandSales += money.total; continue; }
    row.sales += money.total;
    row.land += landTotal(booking.land);
    row.tripCosts += money.cost;
    row.tripProfit += money.profit;
    if (landPeopleChanged(booking)) row.landCheck += 1;
  }
  for (const expense of expenses) {
    if (!expense.month) continue;
    const row = at(expense.month);
    row.expenses.push(expense);
    if (isCompanyCost(expense.group)) row.office += expense.amount; else row.personal += expense.amount;
  }
  for (const row of months.values()) {
    row.net = row.tripProfit - row.office;
    row.early = row.noLand > 0 || row.landCheck > 0 || row.month >= today.slice(0, 7);
    row.expenses.sort(byDay);
    row.trips.sort((a, b) => listDay(a.booking).localeCompare(listDay(b.booking)) || a.booking.facts.customer.localeCompare(b.booking.facts.customer));
  }
  return { months: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)), undated: expenses.filter((expense) => !expense.month).sort(byDay), noDay };
}
