/** The register as an Excel file in the boss's own colours. The owner's columns are only made for the owner's file. */
import ExcelJS from "exceljs";
import { landTotal, moneyOf, partyText, stateText, tonesOf, type Tone } from "./money";
import type { Booking, RegisterEntry } from "./types";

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
  { header: "Тариф", width: 24, value: (booking) => booking.facts.fares.map((fare) => `${fare.count} ${fare.label} x ${fare.price.toLocaleString("en-US")}`).join("\n") },
  { header: "Нэмэлт төлбөр", width: 28, value: (booking) => [...booking.facts.adjustments.map((extra) => `${extra.amount.toLocaleString("en-US")} ${extra.name} (гэрээнд орсон)`), list(kind(booking, "extra"), true)].filter(Boolean).join("\n") },
  { header: "Нийт төлөх", width: 14, money: true, value: (_, money) => (stopped(money) ? null : money.total) },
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
  { header: "Ланд үлдэгдэл", width: 14, money: true, value: (_, money) => (stopped(money) ? null : money.landLeft || null) },
  { header: "Бусад зардал", width: 26, value: (booking) => list(kind(booking, "cost"), true) },
  { header: "Бусад зардлын дүн", width: 16, money: true, value: (_, money) => money.cost || null },
  { header: "Ашиг", width: 14, money: true, value: (_, money) => money.profit },
];

export async function registerWorkbook(bookings: Booking[], today: string, ownerColumns: boolean): Promise<Buffer> {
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
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
