/** The register as an Excel file in the boss's own colours. The owner's columns are only made for the owner's file. */
import ExcelJS from "exceljs";
import { inFilter, landTotal, listDay, moneyOf, partyText, returnOf, stateText, tonesOf, type Tone } from "./money";
import { monthName, monthsOf, isCompanyCost, type Expense } from "./months";
import { daysBetween, type InsuranceLine } from "./insurance";
import { ageGroup, ageOf, issuesOf, peopleState } from "./people";
import type { Booking, RegisterEntry, Traveller } from "./types";

const FILL: Record<Exclude<Tone, null>, string> = { green: "FFB6D7A8", pink: "FFF4CCDC", yellow: "FFFFE066", paleYellow: "FFFFF2CC" };
const MONEY = "#,##0";
const day = (value: string | null) => (value ? new Date(`${value}T00:00:00Z`) : "");
const shortDay = (value: string | null) => (value ? `${Number(value.slice(5, 7))}/${Number(value.slice(8))}` : "өдөргүй");
const list = (entries: RegisterEntry[], withName: boolean) => entries.map((entry) => [`${entry.amount.toLocaleString("en-US")}`, `(${shortDay(entry.day)})`, withName ? entry.name : ""].filter(Boolean).join(" ")).join("\n");

type Column = { header: string; width: number; money?: boolean; date?: boolean; tone?: keyof ReturnType<typeof tonesOf>; value: (booking: Booking, money: ReturnType<typeof moneyOf>) => string | number | Date | null };
const kind = (booking: Booking, wanted: RegisterEntry["kind"]) => booking.entries.filter((entry) => entry.kind === wanted);

const stopped = (money: ReturnType<typeof moneyOf>) => money.phase === "cancelled" || money.problem !== null;

const COMPANY: Column[] = [
  { header: "Явах өдөр", width: 12, date: true, value: (booking) => day(booking.facts.startDate) },
  { header: "Нэр", width: 26, value: (booking) => booking.facts.customer },
  { header: "Утас", width: 14, value: (booking) => booking.facts.phone },
  { header: "Аялал", width: 32, value: (booking) => booking.facts.trip },
  { header: "Хүн", width: 16, value: (booking) => partyText(booking.facts) },
  { header: "Паспорт", width: 10, value: (booking) => { const { need, passports } = peopleState(booking); return need && booking.people.length ? `${passports} / ${need}` : ""; } },
  { header: "Тариф", width: 24, value: (booking) => booking.facts.fares.map((fare) => `${fare.count} ${fare.label} x ${fare.price.toLocaleString("en-US")}`).join("\n") },
  { header: "Нэмэлт төлбөр", width: 28, value: (booking) => [...booking.facts.adjustments.map((extra) => `${extra.amount.toLocaleString("en-US")} ${extra.name} (гэрээнд орсон)`), list(kind(booking, "extra"), true)].filter(Boolean).join("\n") },
  { header: "Нийт төлөх", width: 14, money: true, value: (booking, money) => (stopped(money) || booking.contractDeleted ? null : money.total) },
  { header: "Төлсөн (өдөр)", width: 24, tone: "paid", value: (booking) => list(kind(booking, "payment"), false) },
  { header: "Төлсөн дүн", width: 14, money: true, tone: "paid", value: (_, money) => money.paid },
  { header: "Үлдэгдэл", width: 14, money: true, tone: "balance", value: (_, money) => (money.phase === "history" || stopped(money) ? null : money.balance) },
  { header: "Төлөх өдөр", width: 12, date: true, value: (_, money) => day(money.owed > 0 ? money.due : null) },
  { header: "Баталгаажсан", width: 14, tone: "confirmed", value: (_, money) => (money.confirmed ? "Тийм" : "") },
  { header: "Төлөв", width: 18, value: (_, money) => stateText(money) },
  { header: "Суваг", width: 12, value: (booking) => booking.channel },
  { header: "Тэмдэглэл", width: 40, value: (booking) => booking.note },
  { header: "Гэрээ", width: 14, value: (booking) => booking.contractNumber },
];
const OWNER: Column[] = [
  { header: "Ланд компани", width: 18, value: (booking) => booking.land?.company ?? "" },
  { header: "Ланд үнэ", width: 14, money: true, tone: "land", value: (booking) => landTotal(booking.land) || null },
  { header: "Ланд төлсөн", width: 24, tone: "land", value: (booking) => list(kind(booking, "land"), false) },
  { header: "Ланд үлдэгдэл", width: 14, money: true, value: (_, money) => (money.phase === "cancelled" || money.phase === "history" || money.problem === "contract_deleted" ? null : money.landLeft || null) },
  { header: "Бусад зардал", width: 26, value: (booking) => list(kind(booking, "cost"), true) },
  { header: "Бусад зардлын дүн", width: 16, money: true, value: (_, money) => money.cost || null },
  { header: "Ашиг", width: 14, money: true, value: (_, money) => money.profit },
];

export async function registerWorkbook(bookings: Booking[], today: string, ownerColumns: boolean, all?: { bookings: Booking[]; expenses: Expense[] }): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(ownerColumns ? "Бүртгэл (ланд, ашиг)" : "Бүртгэл", { views: [{ state: "frozen", xSplit: 2, ySplit: 1 }] });
  const columns = ownerColumns ? [...COMPANY, ...OWNER] : COMPANY;
  sheet.columns = columns.map(({ header, width }) => ({ header, width }));
  sheet.getRow(1).eachCell((cell) => { cell.font = { bold: true }; cell.alignment = { wrapText: true, vertical: "middle" }; });
  for (const booking of bookings) {
    const money = moneyOf(booking, today);
    const tones = tonesOf(money);
    const row = sheet.addRow(columns.map((column) => column.value(booking, money)));
    columns.forEach((column, index) => {
      const cell = row.getCell(index + 1);
      if (column.money) cell.numFmt = MONEY;
      if (column.date) cell.numFmt = "yyyy-mm-dd";
      cell.alignment = { wrapText: true, vertical: "top" };
      if (money.phase === "cancelled") cell.font = { strike: true };
      const tone = (column.tone && tones[column.tone]) || tones.row;
      if (tone) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: FILL[tone] } };
      cell.border = { bottom: { style: "thin", color: { argb: "FFD1D4D0" } } };
    });
  }
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  if (ownerColumns && all) addMonths(workbook, all.bookings, all.expenses, today);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** Two more sheets in the owner's file: the months, and every office expense. The filter on the screen does not touch them. */
function addMonths(workbook: ExcelJS.Workbook, bookings: Booking[], expenses: Expense[], today: string) {
  const { months, undated } = monthsOf(bookings, expenses, today);
  const sheet = workbook.addWorksheet("Сарын дүн", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = [["Явах сар", 18], ["Бүртгэл", 10], ["Хүн", 8], ["Борлуулалт", 16], ["Ланд", 16], ["Аяллын зардал", 16], ["Аяллын ашиг", 16], ["Оффисын зардал", 16], ["Цэвэр ашиг", 16], ["Ашиг тодорхойгүй бүртгэл", 16], ["Тэдний үнэ", 16], ["Ланд үнийг шалгах бүртгэл", 14], ["Цуцалсанд үлдсэн мөнгө (тооцоогүй)", 18], ["Хувийн, өр зээл (хасаагүй)", 18]].map(([header, width]) => ({ header: String(header), width: Number(width) }));
  for (const row of months) sheet.addRow([monthName(row.month), row.bookings, row.people, row.sales, row.land, row.tripCosts, row.tripProfit, row.office, row.net, row.noLand || null, row.noLandSales || null, row.landCheck || null, row.cancelledPaid || null, row.personal || null]);
  const costs = workbook.addWorksheet("Оффисын зардал", { views: [{ state: "frozen", ySplit: 1 }] });
  costs.columns = [["Сар", 18], ["Өдөр", 12], ["Юунд", 34], ["Бүлэг", 14], ["Дүн", 16], ["Ашгаас хассан", 14]].map(([header, width]) => ({ header: String(header), width: Number(width) }));
  for (const expense of [...months.flatMap((row) => row.expenses), ...undated]) costs.addRow([expense.month ? monthName(expense.month) : "тодорхойгүй", day(expense.day), expense.name, expense.group, expense.amount, isCompanyCost(expense.group) ? "Тийм" : ""]);
  for (const made of [sheet, costs]) made.eachRow((row, index) => row.eachCell((cell) => {
    if (index === 1) { cell.font = { bold: true }; cell.alignment = { wrapText: true, vertical: "middle" }; }
    else if (cell.value instanceof Date) cell.numFmt = "yyyy-mm-dd";
    else if (typeof cell.value === "number") cell.numFmt = MONEY;
  }));
}

const PEOPLE: Array<{ header: string; width: number; value: (person: Traveller, booking: Booking, number: number) => string | number }> = [
  { header: "№", width: 5, value: (_person, _booking, number) => number },
  { header: "Бүлэг", width: 24, value: (_, booking) => booking.facts.customer },
  { header: "Овог", width: 20, value: (person) => (person.givenName ? person.surname : "") },
  { header: "Нэр", width: 22, value: (person) => (person.surname && person.givenName ? person.givenName : person.name || person.cyrillicName) },
  { header: "Регистр", width: 14, value: (person) => person.register },
  { header: "Регистр (кирилл)", width: 14, value: (person) => person.cyrillicRegister },
  { header: "Паспорт №", width: 13, value: (person) => person.passportNumber },
  { header: "Төрсөн", width: 12, value: (person) => person.birthDate },
  { header: "Паспорт дуусах", width: 13, value: (person) => person.expiryDate },
  { header: "Хүйс", width: 7, value: (person) => person.sex },
  { header: "Нас (явах өдөр)", width: 11, value: (person, booking) => ageOf(person, booking) },
  { header: "Насны ангилал", width: 12, value: (person, booking) => ageGroup(person, booking) },
  { header: "Аялал", width: 32, value: (_, booking) => booking.facts.trip },
  { header: "Явах", width: 12, value: (_, booking) => listDay(booking) },
  { header: "Ирэх", width: 12, value: (_, booking) => { const back = returnOf(booking); return back?.known ? back.day : back ? "бичээгүй" : ""; } },
  { header: "Утас", width: 14, value: (_, booking) => booking.facts.phone },
  { header: "Тэмдэглэл", width: 28, value: (person) => person.note },
  { header: "Анхаарах", width: 36, value: (person, booking) => issuesOf(person, booking).map((issue) => issue.text).join("\n") },
];

/** Everybody who travels, one line each, as the land company, the train and the insurance ask for it. */
export async function peopleWorkbook(bookings: Booking[], name: string, today: string): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Зорчигчид", { views: [{ state: "frozen", xSplit: 4, ySplit: 1 }] });
  sheet.columns = PEOPLE.map(({ header, width }) => ({ header, width }));
  sheet.getRow(1).eachCell((cell) => { cell.font = { bold: true }; cell.alignment = { wrapText: true, vertical: "middle" }; });
  const pink = { type: "pattern", pattern: "solid", fgColor: { argb: FILL.pink } } as const;
  let number = 0;
  for (const booking of bookings) {
    // Nobody is asked for a passport once the trip has left.
    const awaited = inFilter(moneyOf(booking, today), "people");
    for (const person of booking.people.filter((item) => item.status === "going")) {
      const row = sheet.addRow(PEOPLE.map((column) => column.value(person, booking, number + 1)));
      number += 1;
      row.alignment = { wrapText: true, vertical: "top" };
      if (!awaited) row.getCell(PEOPLE.length).value = "";
      else if (issuesOf(person, booking).some((issue) => issue.grave)) row.getCell(PEOPLE.length).fill = pink;
    }
    const { missing, extra, ask } = peopleState(booking);
    const unnamed = missing - booking.people.filter((person) => person.status === "going" && !person.documentIds.length && !person.passportNumber).length;
    const words = [awaited && unnamed > 0 ? `${unnamed} хүний паспорт ирээгүй` : "", awaited && extra ? `Гэрээнээс ${extra} хүн илүү` : "", ask ? `${ask} паспорт энэ аялалд хамаарах эсэх нь тодорхойгүй` : ""].filter(Boolean).join(", ");
    if (words) sheet.addRow(["", booking.facts.customer, words]).eachCell((cell) => { cell.fill = pink; });
  }
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: PEOPLE.length } };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const INSURED: Array<{ header: string; width: number; value: (line: InsuranceLine, number: number) => string | number }> = [
  { header: "№", width: 5, value: (_, number) => number },
  { header: "Овог", width: 20, value: ({ person }) => (person.givenName ? person.surname : "") },
  { header: "Нэр", width: 22, value: ({ person }) => (person.surname && person.givenName ? person.givenName : person.name) },
  { header: "Регистр", width: 14, value: ({ person }) => person.cyrillicRegister || person.register },
  { header: "Паспорт №", width: 13, value: ({ person }) => person.passportNumber },
  { header: "Төрсөн", width: 12, value: ({ person }) => person.birthDate },
  { header: "Хүйс", width: 7, value: ({ person }) => person.sex },
  { header: "Аялал", width: 40, value: ({ booking }) => booking.facts.trip },
  { header: "Явах", width: 12, value: ({ start }) => start },
  { header: "Ирэх", width: 12, value: ({ back }) => back },
  { header: "Хоног", width: 8, value: ({ start, back }) => daysBetween(start, back) },
];
/** The list for the insurer: only what an insurance needs, no phone, price or customer name. */
export async function insuranceWorkbook(lines: InsuranceLine[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Даатгал", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = INSURED.map(({ header, width }) => ({ header, width }));
  sheet.getRow(1).eachCell((cell) => { cell.font = { bold: true }; });
  lines.forEach((line, index) => sheet.addRow(INSURED.map((column) => column.value(line, index + 1))));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
