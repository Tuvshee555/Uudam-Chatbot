/** The register's arithmetic, in one place for the screen, the Excel file and the tests. Pure. */
import { adjustment, autoTitleOwner, contractTotal, firstTourist, formatMoney, inLatin, TIERS, toCount, toNumber } from "../contracts/form";
import type { ContractData } from "../contracts/types";
import type { Booking, BookingFacts, EntryKind, Land } from "./types";

/**
 * The register began on this day. The Excel before it did not say when a balance was paid, so an older trip's missing
 * payment is «not written down», never money somebody owes.
 */
export const REGISTER_START = "2026-12-23";
/** The contract asks for the balance two weeks before a flight; one week for a trip by land is typed per customer. */
export const DUE_DAYS = 14;
export const MAX_AMOUNT = 2_000_000_000;
/** Less than this is a number typed in thousands, or no price at all. */
export const MIN_AMOUNT = 1000;
const MAX_PEOPLE = 500;
/** A trip whose name does not say how long it is. */
const TRIP_DAYS = 7;

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
/** A real day as YYYY-MM-DD, or null: «2026-02-31» is not one. */
export function dayFrom(value: unknown, since = 2000): string | null {
  const match = typeof value === "string" ? value.trim().match(ISO) : null;
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= since && year < 2100 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? match[0] : null;
}
/** The day money came in or went out, as staff type it: «12/27», «12.27» or whole. Without a year it is the last such day: money is written after it has moved, two weeks ahead at the most. */
export function dayTyped(text: string, today: string): string | null {
  const days = daysTyped(text, today), latest = addDays(today, 14);
  return days.findLast((day) => day <= latest) ?? days[0] ?? null;
}
/** The day a balance is due: the last such day before they leave. «7/1» typed in December for a summer trip is next July, not five months ago. */
export function dueTyped(text: string, today: string, startDate: string | null): string | null {
  const days = daysTyped(text, today), since = addDays(today, -60), recent = days.filter((day) => day >= since);
  return (startDate ? recent.findLast((day) => day <= startDate) : undefined) ?? recent[0] ?? days.at(-1) ?? null;
}
/** The day they are back: the first such day from the departure on, so «1/3» of a trip in December is next January. */
export const returnTyped = (text: string, start: string): string | null => daysTyped(text, start).find((day) => isReturn(start, day)) ?? null;
/** What was typed as a whole day, or the same day in the years around this one, the earliest first. */
function daysTyped(text: string, today: string): string[] {
  const whole = text.trim().replace(/[./]/g, "-");
  const short = whole.match(/^(\d{1,2})-(\d{1,2})$/);
  if (!short) { const parts = whole.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/); const day = parts && dayFrom(`${parts[1]}-${parts[2].padStart(2, "0")}-${parts[3].padStart(2, "0")}`); return day ? [day] : []; }
  const year = Number(today.slice(0, 4));
  return [year - 1, year, year + 1, year + 2].map((at) => dayFrom(`${at}-${short[1].padStart(2, "0")}-${short[2].padStart(2, "0")}`)).filter((day): day is string => day !== null);
}
export const addDays = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Whose contract it is: the Facebook name its title starts with, without the register number some titles carry. */
export function customerOfContract(title: string, data: ContractData): string {
  const owner = autoTitleOwner(title, data);
  const tourist = firstTourist(data.touristName).name || data.travelerFullName.trim();
  const named = (owner ?? title).split(/\s+[-–—]|[-–—]\s+|[-–—](?=\d)/)[0];
  const tidy = named.replace(/^\s*\d+\s*[.)]\s*/, "").replace(/\s\d+\s*[.)]\s.*$/, "").replace(/[А-ЯЁӨҮа-яёөү]{2}\s?\d{8}/gu, "").replace(/\s+/g, " ").trim();
  return (tidy || tourist || title).slice(0, 80);
}

/** The booking a contract describes. */
export function factsOfContract(title: string, data: ContractData): BookingFacts {
  const part = (value: string) => value.trim().padStart(2, "0");
  // «5 сая» in the total box reads as 5: the sum of the lines is what they pay then.
  const typed = toNumber(data.totalPrice);
  const extras = [{ name: data.extraCostNote.trim() || "Нэмэлт төлбөр", amount: adjustment(data, "extraCost") }, { name: data.discountNote.trim() || "Хөнгөлөлт", amount: -adjustment(data, "discount") }];
  // A price typed in the headcount box is not five million people.
  const people = (value: string) => { const count = toCount(value); return count <= MAX_PEOPLE ? count : 0; };
  const fares = TIERS.map((tier) => ({ label: tier.label, count: people(data[tier.count]), price: toNumber(data[tier.price]) })).filter((fare) => fare.count > 0);
  return {
    customer: customerOfContract(title, data),
    phone: data.travelerPhone.trim(),
    trip: data.tripDestination.replace(/\s+/g, " ").trim(),
    startDate: dayFrom(`${data.tripYear.trim()}-${part(data.tripMonth)}-${part(data.tripDay)}`),
    adults: people(data.adultCount),
    children: people(data.childCount) + people(data.smallChildCount),
    infants: people(data.infantCount),
    fares,
    adjustments: extras.filter((extra) => extra.amount !== 0),
    // What the customer signed is what they pay, also when somebody typed it over the sum.
    total: Math.round(typed >= MIN_AMOUNT ? typed : contractTotal(data)),
  };
}

/** A trip that left long before its contract was written has a mistyped year. */
export const isDateDoubtful = (startDate: string | null, writtenOn: string): boolean => startDate !== null && startDate < addDays(writtenOn, -60);

export const faresTotal = (fares: BookingFacts["fares"]): number => Math.round(fares.reduce((sum, fare) => sum + fare.count * fare.price, 0));

const sum = (booking: Booking, kind: EntryKind): number => booking.entries.reduce((total, entry) => (entry.kind === kind ? total + entry.amount : total), 0);

export function landTotal(land: Land | null): number {
  if (!land) return 0;
  return Math.round(land.lines.reduce((total, line) => total + line.unit * line.count * (line.currency === "CNY" ? land.rate : 1), 0));
}

/** The land price was written for another number of people than are travelling now, so the profit is out. */
export const landPeopleChanged = (booking: Booking): boolean => Boolean(booking.land?.lines.length && booking.land.people && booking.land.people !== peopleOf(booking.facts));

const MAX_DAYS = 60;
/** «8 өдөр 7 шөнө», «5ө4ш», «9 өдрийн аялал»: how many days, or null. «2 хоногтой амралт» is not the length of the trip. */
export function tripDays(text: string): number | null {
  const days = Number(text.match(/(?<!\d)(\d{1,2})\s*(?:өдөр|өдрийн|өд|ө)(?!\p{L})/iu)?.[1] ?? 0);
  return days > 0 && days <= MAX_DAYS ? days : null;
}
/** A return day that can be right: not before they leave, nor months later. */
export const isReturn = (startDate: string, day: string): boolean => day >= startDate && day < addDays(startDate, MAX_DAYS);
/** The day they are back: typed by staff, or the length in the trip's name. Not `known`: a week is assumed, good enough for «Аялж байна» and never for a paper. */
export function returnOf(booking: Booking): { day: string; known: boolean } | null {
  const start = listDay(booking);
  if (!start) return null;
  if (booking.returnDate && booking.returnFor === start && isReturn(start, booking.returnDate)) return { day: booking.returnDate, known: true };
  const days = tripDays(booking.facts.trip);
  return { day: addDays(start, (days ?? TRIP_DAYS) - 1), known: days !== null };
}

/** «coming» and «gone» are followed up; «history» left before the register began. */
export type Phase = "coming" | "gone" | "history" | "cancelled";

/** Why nothing is asked for although something looks unpaid: staff have to put it right first. */
export type Problem = "contract_deleted" | "no_price" | "no_day" | "wrong_day" | null;

export type BookingMoney = {
  phase: Phase;
  problem: Problem;
  /** Left, but not back yet. */
  away: boolean;
  /** Until they leave, below zero afterwards; null when the day is not certain. */
  daysLeft: number | null;
  /** What the customer pays altogether, extras in it. */
  total: number;
  extra: number;
  paid: number;
  /** Below zero: they paid too much. */
  balance: number;
  /** Money really still to be asked for: 0 for old and cancelled trips. */
  owed: number;
  due: string | null;
  overdue: boolean;
  /** To be paid today or within the six days after it. */
  soon: boolean;
  confirmed: boolean;
  land: number;
  landPaid: number;
  landLeft: number;
  landState: "none" | "unpaid" | "part" | "paid";
  cost: number;
  /** Null until the land price is known: without it the whole fare would look like profit. */
  profit: number | null;
};

export function moneyOf(booking: Booking, today: string): BookingMoney {
  const { startDate, total: fare } = booking.facts;
  const doubtful = booking.dateDoubt || !startDate;
  const phase: Phase = booking.cancelled ? "cancelled" : doubtful || startDate >= today ? "coming" : startDate < REGISTER_START ? "history" : "gone";
  const extra = sum(booking, "extra");
  const paid = sum(booking, "payment");
  const total = fare + extra;
  const balance = total - paid;
  const followed = phase === "coming" || phase === "gone";
  const problem: Problem = !followed ? null : booking.contractDeleted ? "contract_deleted" : total < MIN_AMOUNT ? "no_price"
    // Written before the register began and with no certain day, it may be a trip that has long gone.
    : doubtful && booking.createdOn < REGISTER_START ? (booking.dateDoubt ? "wrong_day" : "no_day") : null;
  const owed = followed && !problem ? Math.max(0, balance) : 0;
  const automatic = startDate && !booking.dateDoubt ? addDays(startDate, -DUE_DAYS) : null;
  const due = booking.dueDate ?? (automatic && automatic < booking.createdOn && booking.createdOn <= startDate! ? booking.createdOn : automatic);
  const land = landTotal(booking.land);
  const landPaid = sum(booking, "land");
  const cost = sum(booking, "cost");
  return {
    phase, problem, away: phase === "gone" && today <= returnOf(booking)!.day, daysLeft: doubtful ? null : Math.round((Date.parse(startDate) - Date.parse(today)) / 86_400_000), total, extra, paid, balance, owed, due,
    overdue: owed > 0 && due !== null && due < today,
    soon: owed > 0 && due !== null && due >= today && due < addDays(today, 7),
    confirmed: booking.confirmed ?? paid > 0,
    land, landPaid, landLeft: Math.max(0, land - landPaid),
    landState: land <= 0 && landPaid <= 0 ? "none" : landPaid <= 0 ? "unpaid" : land > 0 && landPaid >= land ? "paid" : "part",
    cost,
    profit: land > 0 && total >= MIN_AMOUNT && phase !== "cancelled" && !problem ? total - land - cost : null,
  };
}

/** Her colours: green is money that came in, pink is money still owed, yellow is land that is paid. A trip that is back, with nothing owed either way, is green all over. */
export type Tone = "green" | "pink" | "yellow" | "paleYellow" | null;
export const rowDone = (money: BookingMoney): boolean => money.phase === "history" || (money.phase === "gone" && !money.away && !money.problem && money.balance <= 0 && money.landLeft <= 0);
export function tonesOf(money: BookingMoney): { row: Tone; paid: Tone; balance: Tone; confirmed: Tone; land: Tone } {
  return {
    row: rowDone(money) ? "green" : null,
    paid: money.paid > 0 ? "green" : null,
    balance: money.phase === "cancelled" || money.problem ? null : money.owed > 0 ? "pink" : "green",
    confirmed: money.confirmed ? "green" : null,
    land: money.landState === "paid" ? "yellow" : money.landState === "part" ? "paleYellow" : null,
  };
}

/** What staff should know at a glance, in the table and the Excel file. */
export const stateText = (money: BookingMoney): string =>
  money.phase === "cancelled" ? "Цуцалсан" : money.problem === "contract_deleted" ? "Гэрээ устгасан: нэгтгэх эсвэл цуцлах" : money.problem === "no_price" ? "Үнэ бичигдээгүй" : money.problem === "no_day" || money.problem === "wrong_day" ? "Явах өдрийг шалгах"
    : money.away ? "Аялж байна" : money.phase === "coming" ? "" : "Явсан";

export const partyText = (facts: Pick<BookingFacts, "adults" | "children" | "infants">): string =>
  [facts.adults ? `${facts.adults} том` : "", facts.children ? `${facts.children} хүүхэд` : "", facts.infants ? `${facts.infants} нярай` : ""].filter(Boolean).join(", ");
export const peopleOf = (facts: Pick<BookingFacts, "adults" | "children" | "infants">): number => facts.adults + facts.children + facts.infants;

/** «people»: passports to be asked for (people.ts settles it). «insure»: they leave soon and are not insured (insurance.ts settles it). «land» and «noland» are the owner's: the land company is still to be paid, or its price is not written, so there is no profit. «fix»: not counted until staff put something right. */
export type RegisterFilter = "active" | "debt" | "overdue" | "soon" | "people" | "insure" | "noland" | "land" | "fix" | "gone" | "cancelled" | "all";
export function inFilter(money: BookingMoney, filter: RegisterFilter): boolean {
  if (filter === "all") return true;
  if (filter === "cancelled") return money.phase === "cancelled";
  if (filter === "debt") return money.owed > 0;
  if (filter === "overdue") return money.overdue;
  if (filter === "soon") return money.soon;
  // An old contract without a day and without money is not a trip to be priced (see «active» below).
  if (filter === "noland") return money.land <= 0 && money.problem !== "contract_deleted" && (money.problem !== "no_day" || money.paid > 0) && (money.phase === "coming" || money.phase === "gone");
  if (filter === "insure") return money.daysLeft !== null && money.daysLeft >= 0;
  if (filter === "people") return money.phase === "coming" && money.problem !== "contract_deleted" && money.problem !== "no_day";
  if (filter === "land") return money.landLeft > 0 && money.problem !== "contract_deleted" && (money.phase === "coming" || money.phase === "gone");
  if (filter === "fix") return money.problem !== null;
  if (filter === "gone") return money.phase === "gone" || money.phase === "history";
  // An old contract without a day is almost always a trip long gone: it waits under «fix», not among those who travel next.
  if (money.problem === "no_day") return money.paid > 0;
  return money.phase === "coming" || money.away || money.owed > 0 || money.problem !== null;
}

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
/** Every way staff write a day: 2026-12-27, 12/27, 12.27, «12 сарын 27». */
function dayWords(day: string | null): string {
  if (!day) return "";
  const [year, month, date] = [day.slice(0, 4), String(Number(day.slice(5, 7))), String(Number(day.slice(8)))];
  return `${day} ${year}.${month}.${date} ${month}/${date} ${month}.${date} ${month} сарын ${date} ${month}сар`;
}
/** Found by any part of the name, the Facebook name, phone, trip, contract number, day or note, in Cyrillic or in Latin letters. */
export function matches(booking: Booking, search: string): boolean {
  const query = plain(search);
  if (!query) return true;
  const { customer, phone, trip, startDate } = booking.facts;
  const words = plain([customer, booking.chatName, phone, trip, booking.contractNumber, booking.channel, booking.note, booking.land?.company ?? ""].join(" "));
  const day = plain(dayWords(startDate));
  const digits = phone.replace(/\D/g, "");
  if (/^\d{1,2}[./]\d{1,2}$/.test(query)) return ` ${day} `.includes(` ${query.split(/[./]/).map(Number).join("/")} `);
  // «2 сар» is February, not the end of «12 сар».
  const month = query.match(/^(\d{1,2})\s*сар(?:ын)?(?:\s+(\d{1,2}))?$/);
  if (month) return startDate !== null && Number(startDate.slice(5, 7)) === Number(month[1]) && (!month[2] || Number(startDate.slice(8)) === Number(month[2]));
  const latin = plain(inLatin(words));
  return day.includes(query) || query.split(" ").every((token) =>
    words.includes(token) || latin.includes(plain(inLatin(token)) || token) || (/^\d{4,}$/.test(token) && digits.includes(token)));
}

const sameTrip = (a: Booking, b: Booking) => plain(a.facts.trip) !== "" && plain(a.facts.trip) === plain(b.facts.trip);
/** The land price already written for the same trip: the same departure first, then the newest. Offered, never filled in by itself. */
export function landLike(booking: Booking, bookings: Booking[]): Booking | null {
  const near = (other: Booking) => (other.facts.startDate === booking.facts.startDate ? 1 : 0);
  return bookings.filter((other) => other.id !== booking.id && !other.cancelled && other.land?.lines.length && sameTrip(other, booking))
    .sort((a, b) => near(b) - near(a) || (b.facts.startDate ?? "").localeCompare(a.facts.startDate ?? "") || b.createdOn.localeCompare(a.createdOn))[0] ?? null;
}

/** The day a booking stands under in the table; empty when it has to be checked first. */
export const listDay = (booking: Booking): string => (booking.dateDoubt ? "" : booking.facts.startDate ?? "");

/** The soonest trip first; one with no certain day on top, where it gets corrected; the latest first among trips that have gone. */
export function inOrder(bookings: Booking[], newestFirst = false): Booking[] {
  return [...bookings].sort((a, b) => (newestFirst ? -1 : 1) * listDay(a).localeCompare(listDay(b)) || a.facts.trip.localeCompare(b.facts.trip) || a.facts.customer.localeCompare(b.facts.customer) || a.id.localeCompare(b.id));
}

export type Totals = { bookings: number; people: number; total: number; paid: number; owed: number; overdue: number; overdueCount: number; landLeft: number; profit: number; /** Bookings the profit leaves out: no land price yet, or no fare. */ noLand: number; /** Listed, but not counted until staff put them right. */ problems: number; cancelled: number; cancelledPaid: number };
export function totalsOf(moneys: Array<{ booking: Booking; money: BookingMoney }>): Totals {
  const out: Totals = { bookings: 0, people: 0, total: 0, paid: 0, owed: 0, overdue: 0, overdueCount: 0, landLeft: 0, profit: 0, noLand: 0, problems: 0, cancelled: 0, cancelledPaid: 0 };
  for (const { booking, money } of moneys) {
    if (money.phase === "cancelled") { out.cancelled += 1; out.cancelledPaid += money.paid; continue; }
    if (money.problem) out.problems += 1;
    // The customer of a deleted contract is counted on the one written instead; the money that came in is real.
    if (booking.contractDeleted) { out.paid += money.paid; continue; }
    out.bookings += 1;
    out.people += peopleOf(booking.facts);
    out.total += money.total;
    out.paid += money.paid;
    out.owed += money.owed;
    if (money.overdue) { out.overdue += money.owed; out.overdueCount += 1; }
    if (money.phase !== "history") out.landLeft += money.landLeft;
    if (money.profit === null) out.noLand += 1; else out.profit += money.profit;
  }
  return out;
}

/** One number, grouped any way staff group it, and nothing else: no words, no sum, no sign. */
const PLAIN_AMOUNT = /^(?:\d+|\d{1,3}(?:[,.\s'’]\d{3})+)(?:\.0{1,2})?$/;
/**
 * An amount as staff type it, or what is wrong with it. «50 мянга» and «5 сая» would be read as 50₮ and 5₮, and
 * «-500,000» as money that came in. A small rest is taken when it is exactly what is left (`rest`).
 */
export function amountFrom(text: string, rest = 0): { amount: number } | { error: string } {
  const plainText = text.replace(/₮|төгрөг|төг\.?/giu, "").trim();
  if (!plainText) return { error: "Дүнгээ бичнэ үү." };
  if (/^[-−–]/.test(plainText)) return { error: "Хасах тэмдэггүй бичээд, доорх хасах нүдийг чагтлаарай." };
  if (!PLAIN_AMOUNT.test(plainText)) return { error: "Нэг дүнг бүтэн төгрөгөөр, зөвхөн тоогоор бичнэ үү: 1,500,000" };
  const amount = Math.round(toNumber(plainText));
  if (amount <= 0) return { error: "Дүнгээ бичнэ үү." };
  if (amount < MIN_AMOUNT && amount !== rest) return { error: `${formatMoney(amount)}₮ гэж уншлаа. Бүтэн төгрөгөөр бичнэ үү: 1,500,000` };
  if (amount > MAX_AMOUNT) return { error: "Дүн хэт том байна. Тэгээ шалгана уу." };
  return { amount };
}

/** A price or a rate in yuan: «4,321.5», and «550,5» with the comma of a Mongolian keyboard. */
export const yuanFrom = (text: string): number => toNumber(/^\s*\d+,\d{1,2}\s*$/.test(text) ? text.replace(",", ".") : text);
export const yuanText = (value: number): string => value.toLocaleString("en-US", { maximumFractionDigits: 2 });
export const isRate = (rate: number): boolean => rate >= 200 && rate <= 2000;
/** No land costs one person more: a larger number is tugrik, or the price of everybody together. */
const MAX_YUAN = 50_000;
/** Half a land price, or null: what is left blank would be counted as profit without a word. A company alone may be saved. */
export function landGap({ rate, lines }: Pick<Land, "rate" | "lines">): string | null {
  const priced = lines.filter((line) => line.unit > 0);
  if (priced.some((line) => !(line.count > 0))) return "Ланд үнийн хажууд хүний тоог бичнэ үү.";
  if (!priced.length) return null;
  if (lines.some((line) => !(line.unit > 0) && line.count > 0)) return "Ланд үнэ нь хоосон мөр байна. Үнийг нь бичих, эсвэл ланд төлбөргүй бол мөрийг хасна уу.";
  if (priced.some((line) => line.currency === "CNY" && line.unit > MAX_YUAN)) return "Энд нэг хүний үнийг юаниар бичнэ: 4,000. Төгрөгөөр бол «юань» товчийг дарж ₮ болгоно уу.";
  return priced.some((line) => line.currency === "CNY") && !isRate(rate) ? "Юанийн ханшаа зөв бичнэ үү: 550" : null;
}
