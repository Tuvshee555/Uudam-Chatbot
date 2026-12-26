/**
 * «Самбар»: what needs somebody today, and how the coming trips stand. Pure.
 *
 * Only what the register really knows is drawn. Most payments before it began have no day, so money by the day it came
 * in is left out on purpose: such a chart would show an empty year that was not empty.
 */
import { addDays, inFilter, listDay, peopleOf, type BookingMoney, type RegisterFilter } from "./money";
import { insuranceOf, shownUnder } from "./insurance";
import { peopleState } from "./people";
import type { Booking } from "./types";

export type OverviewRow = { booking: Booking; money: BookingMoney };

/** The customers behind one bar or one line of the overview: by the day they pay or the day they leave, both ends counted, or by their land company (`from`, as `companyKey` gives it). */
export type Pick = { by: "due" | "leave" | "company"; from: string | null; to: string | null };
const companyKey = (booking: Booking): string => (booking.land?.company ?? "").trim().toLowerCase();
export function inPick({ booking, money }: OverviewRow, { by, from, to }: Pick): boolean {
  if (by === "company") return companyKey(booking) === (from ?? "");
  if (by === "due" && money.owed <= 0) return false;
  const day = by === "due" ? money.due : listDay(booking) || null;
  // A balance whose day nobody knows is a bar of its own; among those who leave it goes with «from today on».
  if (by === "due" && from === null && to === null) return day === null;
  if (day === null) return by === "leave" && to === null;
  return (from === null || day >= from) && (to === null || day <= to);
}

/** One thing to do: how many bookings, how much money, and the list it opens. */
export type Task = { key: Exclude<RegisterFilter, "all"> | "shots"; count: number; amount: number | null; urgent: boolean };
export function tasksOf(rows: OverviewRow[], shots: number, ownerView: boolean): Task[] {
  const task = (key: Exclude<RegisterFilter, "all">, urgent: boolean, amount?: (money: BookingMoney) => number): Task => {
    const listed = rows.filter((row) => shownUnder(row.booking, row.money, key));
    return { key, urgent, count: listed.length, amount: amount ? listed.reduce((sum, row) => sum + amount(row.money), 0) : null };
  };
  return [
    task("overdue", true, (money) => money.owed),
    task("soon", false, (money) => money.owed),
    { key: "shots" as const, count: shots, amount: null, urgent: false },
    task("insure", true),
    task("people", false),
    ...(ownerView ? [task("noland", false), task("land", false, (money) => money.landLeft)] : []),
    task("fix", true),
  ].filter((item) => item.count > 0);
}

/** When the open balances fall due: late already, then week by week from today. */
export type DueWeek = { key: string; from: string | null; to: string | null; amount: number; count: number };
const WEEKS = 6;
export function dueWeeks(rows: OverviewRow[], today: string): DueWeek[] {
  const owing = rows.filter(({ money }) => money.owed > 0);
  const sum = (key: string, from: string | null, to: string | null): DueWeek => {
    const list = owing.filter((row) => inPick(row, { by: "due", from, to }));
    return { key, from, to, amount: list.reduce((all, row) => all + row.money.owed, 0), count: list.length };
  };
  const weeks = Array.from({ length: WEEKS }, (_, index) => {
    const from = addDays(today, index * 7), to = addDays(from, 6);
    return sum(`week${index}`, from, to);
  });
  const later = sum("later", addDays(today, WEEKS * 7), null);
  const undated = sum("undated", null, null);
  const last = weeks.findLastIndex((week) => week.count > 0);
  // At least four weeks, so one busy week does not look like the only one there is.
  return [sum("late", null, addDays(today, -1)), ...(later.count ? weeks : weeks.slice(0, Math.max(4, last + 1))), ...(later.count ? [later] : []), ...(undated.count ? [undated] : [])];
}

/** The next days somebody leaves: how much of their money and how many of their passports are here. */
export type Departure = { day: string; daysLeft: number; trips: string[]; bookings: number; people: number; total: number; paid: number; owed: number; /** Bookings with no price yet: what they owe is not known. */ unpriced: number; passports: number; passportsNeeded: number; /** Every passport is here, readable and valid for the trip. */ passportsReady: boolean; /** Sent to the insurer or insured already, of `insuranceNeeded`. */ insured: number; insuranceNeeded: number; /** Everybody is insured, not only sent. */ insuranceReady: boolean };
export function departuresOf(rows: OverviewRow[], today: string, most = 8): Departure[] {
  const days = new Map<string, OverviewRow[]>();
  for (const row of rows) {
    const day = listDay(row.booking);
    if (row.money.phase === "coming" && row.money.problem !== "contract_deleted" && day) days.set(day, [...(days.get(day) ?? []), row]);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b)).slice(0, most).map(([day, list]) => {
    const passports = list.map((row) => peopleState(row.booking)), insurance = list.map((row) => insuranceOf(row.booking));
    const add = (pick: (row: OverviewRow) => number) => list.reduce((sum, row) => sum + pick(row), 0);
    return {
      day, daysLeft: Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000), bookings: list.length,
      trips: [...new Map(list.map((row) => [row.booking.facts.trip.toLowerCase(), row.booking.facts.trip || "Нэргүй аялал"])).values()],
      people: add((row) => peopleOf(row.booking.facts)), total: add((row) => row.money.total), owed: add((row) => row.money.owed),
      // Somebody's overpayment does not pay for the others.
      paid: add((row) => Math.max(0, Math.min(row.money.paid, row.money.total))),
      unpriced: list.filter((row) => row.money.problem !== null).length, passportsReady: passports.every((state) => state.complete),
      passports: passports.reduce((sum, state) => sum + Math.min(state.passports, state.need), 0), passportsNeeded: passports.reduce((sum, state) => sum + state.need, 0),
      insured: insurance.reduce((sum, state) => sum + state.sent + state.done, 0), insuranceNeeded: insurance.reduce((sum, state) => sum + state.need, 0), insuranceReady: insurance.every((state) => state.done === state.need && state.complete),
    };
  });
}

/** Travellers and fares by the month they leave, twelve months up to the next one, each beside the same month a year before. */
export type MonthCount = { month: string; people: number; sales: number; peopleBefore: number; salesBefore: number; /** Not over yet: more may still be sold. */ open: boolean };
export function monthsLeaving(rows: OverviewRow[], today: string): MonthCount[] {
  const months = new Map<string, { people: number; sales: number }>();
  for (const { booking, money } of rows) {
    const day = listDay(booking);
    if (!day || money.phase === "cancelled" || booking.contractDeleted) continue;
    const at = months.get(day.slice(0, 7)) ?? { people: 0, sales: 0 };
    months.set(day.slice(0, 7), { people: at.people + peopleOf(booking.facts), sales: at.sales + money.total });
  }
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const name = (back: number) => new Date(Date.UTC(year, month - back, 1)).toISOString().slice(0, 7);
  return Array.from({ length: 12 }, (_, index) => {
    const key = name(11 - index), before = months.get(name(23 - index));
    return { month: key, people: months.get(key)?.people ?? 0, sales: months.get(key)?.sales ?? 0, peopleBefore: before?.people ?? 0, salesBefore: before?.sales ?? 0, open: key >= today.slice(0, 7) };
  });
}

/** Where the fares of the trips ahead go. Only bookings whose land price is written; the others are counted in `noLand`. */
export type Split = { sales: number; land: number; cost: number; profit: number; bookings: number; noLand: number; noLandSales: number };
export function splitOf(rows: OverviewRow[]): Split {
  const out: Split = { sales: 0, land: 0, cost: 0, profit: 0, bookings: 0, noLand: 0, noLandSales: 0 };
  for (const { money } of rows) {
    if (money.phase !== "coming") continue;
    if (inFilter(money, "noland")) { out.noLand += 1; out.noLandSales += money.total; continue; }
    if (money.profit === null) continue;
    out.bookings += 1; out.sales += money.total; out.land += money.land; out.cost += money.cost; out.profit += money.profit;
  }
  return out;
}

/** Which land company is still to be paid, the largest first. Together they are what «Ланд төлөөгүй» lists. */
export type LandDebt = { key: string; company: string; bookings: number; price: number; left: number };
export function landDebts(rows: OverviewRow[]): LandDebt[] {
  const companies = new Map<string, LandDebt>();
  for (const { booking, money } of rows) {
    if (!inFilter(money, "land")) continue;
    const key = companyKey(booking), at = companies.get(key) ?? { key, company: booking.land?.company.trim() ?? "", bookings: 0, price: 0, left: 0 };
    companies.set(key, { ...at, bookings: at.bookings + 1, price: at.price + money.land, left: at.left + money.landLeft });
  }
  return [...companies.values()].sort((a, b) => b.left - a.left);
}
