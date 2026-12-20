/**
 * What the contract works out by itself while staff type: the total, the term in clause 2.1, the signature block and
 * the contract's name. A value typed by hand is never overwritten; the form keeps which ones are still automatic.
 * Pure, and used by the tab, the chat filler and the tests.
 */
import { EMPTY_CONTRACT, type ContractData, type ContractField } from "./types";

export type AutoFlags = { total: boolean; end: boolean; duration: boolean; signer: boolean };
export const ALL_AUTO: AutoFlags = { total: true, end: true, duration: true, signer: true };
/** A saved contract opens exactly as it was saved. */
export const NO_AUTO: AutoFlags = { total: false, end: false, duration: false, signer: false };

/** ...but a saved total that is exactly the sum keeps following it, so a discount added later cannot leave the old total on the paper. */
export const savedAuto = (data: ContractData): AutoFlags => ({ ...NO_AUTO, total: toNumber(data.totalPrice) > 0 ? toNumber(data.totalPrice) === contractTotal(data) : !data.totalPrice.trim() });

export type ContractForm = { data: ContractData; auto: AutoFlags };

/** Reads an amount however staff group it: 1,350,000 · 1.350.000 · 1 350 000 · 1350000. No blank holds a negative: «-50000» as a discount is 50,000 off. */
export function toNumber(value: string): number {
  const plain = value.replace(/[,\s₮'’]/g, "").replace(/^[-−–+]+/, "");
  const parsed = Number.parseFloat(/^\d{1,3}(?:\.\d{3})+(?!\d)/.test(plain) ? plain.replace(/\.(?=\d{3}(?!\d))/g, "") : plain);
  return Number.isFinite(parsed) ? parsed : 0;
}

export const formatMoney = (value: number): string => Math.round(value).toLocaleString("en-US");

/** "5 том, 2 хүүхэд" → 5; the count is the first number staff wrote. */
export const toCount = (value: string): number => Math.max(0, Math.trunc(toNumber(value)));

/** First letter of every word a capital, the rest small: «б.ганбат уп12345678» → «Б.Ганбат Уп12345678». */
export function toTitleCase(value: string): string {
  return value.replace(/[^\s.\-]+/gu, (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
}

export const TIERS = [
  { count: "adultCount", price: "adultPrice", label: "том хүн" },
  { count: "childCount", price: "childPrice", label: "том хүүхэд" },
  { count: "smallChildCount", price: "smallChildPrice", label: "жижиг хүүхэд" },
  { count: "infantCount", price: "infantPrice", label: "нярай" },
] as const satisfies ReadonlyArray<{ count: ContractField; price: ContractField; label: string }>;

/** A children's line nobody is in is left off the paper; the adults' line always stays. */
export const tierShown = (data: ContractData, tier: (typeof TIERS)[number]): boolean =>
  tier.count === "adultCount" || Boolean(data[tier.count].trim() && data[tier.count].trim() !== "0");

/** Who an amount "per person" is counted for: everyone but the infants, who have no seat of their own. */
export const payingPeople = (data: ContractData): number => toCount(data.adultCount) + toCount(data.childCount) + toCount(data.smallChildCount);

/** The extra cost, or the discount, as it changes the total. */
export const adjustment = (data: ContractData, field: "extraCost" | "discount"): number =>
  toNumber(data[field]) * (data[field === "discount" ? "discountPer" : "extraPer"] === "person" ? payingPeople(data) : 1);

export function contractTotal(data: ContractData): number {
  return TIERS.reduce((sum, tier) => sum + toNumber(data[tier.count]) * toNumber(data[tier.price]), 0) + adjustment(data, "extraCost") - adjustment(data, "discount");
}

/** Blanks that hold an amount of money, written with commas on the paper. */
export const MONEY_FIELDS: ReadonlySet<ContractField> = new Set<ContractField>(["adultPrice", "childPrice", "smallChildPrice", "infantPrice", "extraCost", "discount", "totalPrice"]);

/** More than any group: a price typed into the headcount. */
const MAX_PEOPLE = 500;

/** What is wrong with the amounts as typed, in words for staff: a discount over the total, and «10%» or «50 мянга», which read as 10₮ and 50₮. */
export function moneyWarnings(data: ContractData): string[] {
  const labels: Array<[ContractField, string]> = [...TIERS.filter((tier) => tierShown(data, tier)).map((tier): [ContractField, string] => [tier.price, tier.label]), ["extraCost", "Нэмэх"], ["discount", "Хасах"]];
  const small = labels.filter(([field]) => toNumber(data[field]) > 0 && toNumber(data[field]) < 1000).map(([field, label]) => `${label} ${formatMoney(toNumber(data[field]))}₮`);
  const crowd = TIERS.filter((tier) => toCount(data[tier.count]) > MAX_PEOPLE).map((tier) => `${tier.label} ${formatMoney(toCount(data[tier.count]))}`);
  return [
    ...(crowd.length ? [`Хүний тоо буруу байна: ${crowd.join(", ")}. Үнийг тооны нүдэнд бичсэн байж магадгүй.`] : []),
    ...(small.length ? [`${small.join(", ")} гэж уншлаа. Хувь, «мянга», «сая»-гаар биш, бүтэн төгрөгөөр бичнэ үү: 100,000.`] : []),
    ...(toNumber(data.discount) > 0 && contractTotal(data) <= 0 ? ["Хасах дүн нийт дүнгээс их байна."] : []),
  ];
}

const totalText = (data: ContractData): string => {
  const total = contractTotal(data);
  return total > 0 ? formatMoney(total) : "";
};

// The trip's length is not a field of the contract, so the term must cover the departure and a typical week after it.
const TRIP_DAYS = 7;

function toDate(year: string, month: string, day: string): Date | null {
  const [y, m, d] = [year, month, day].map((part) => Number(part.trim()));
  return !y || y < 2000 || !m || m > 12 || !d || d > 31 ? null : new Date(y, m - 1, d);
}

/** One month after 31 January is the last day of February. */
function addMonths(date: Date, months: number): Date {
  const lastDay = new Date(date.getFullYear(), date.getMonth() + months + 1, 0).getDate();
  return new Date(date.getFullYear(), date.getMonth() + months, Math.min(date.getDate(), lastDay));
}

export function parseMonths(duration: string): number {
  const match = duration.match(/^\s*(\d{1,2})\s*сар\s*$/i);
  return match ? Number(match[1]) : 0;
}

function monthsToCoverTrip(start: Date, data: ContractData): number {
  const back = toDate(data.tripYear, data.tripMonth, data.tripDay);
  if (!back) return 1;
  back.setDate(back.getDate() + TRIP_DAYS);
  let months = 1;
  while (months < 12 && addMonths(start, months) < back) months += 1;
  return months;
}

/** Clause 2.1: from the start day, one month, or as many as it takes to cover the trip. */
export function withAutoTerm(data: ContractData, auto: Pick<AutoFlags, "end" | "duration">): ContractData {
  const start = toDate(data.startYear, data.startMonth, data.startDay);
  if (!start) return data;
  const next = { ...data };
  if (auto.duration) next.duration = `${monthsToCoverTrip(start, data)} сар`;
  const months = parseMonths(next.duration);
  if (auto.end && months) {
    const end = addMonths(start, months);
    next.endYear = String(end.getFullYear());
    next.endMonth = String(end.getMonth() + 1);
    next.endDay = String(end.getDate());
  }
  return next;
}

const REGISTER = /([А-ЯЁӨҮа-яёөү]{2})\s?(\d{8})(?!\d)/u;

/** A part that is only a register number: «Овог Нэр, РД: Уб12345678». */
const REGISTER_ALONE = /^[\s:.(]*(?:(?:рд|р\/д|регистр\p{L}*)(?:\s+дугаар)?[\s:.№-]*)?[А-ЯЁӨҮа-яёөү]{2}\s?\d{8}(?!\d)/iu;

/**
 * The first person in the opening paragraph: «Овог Нэр Уб12345678, …» → name and register number. A first person
 * without a number gets none: the next person's number beside their name would sign for somebody else.
 */
export function firstTourist(touristName: string): { name: string; register: string } {
  const [first = "", second = ""] = touristName.split(/[,;\n]|\s\d+\s*[.)]\s/);
  const match = first.match(REGISTER) ?? (REGISTER_ALONE.test(second) ? second.match(REGISTER) : null);
  const head = first.match(REGISTER) ? first.slice(0, first.match(REGISTER)!.index) : first;
  return { name: head.replace(/^\s*\d+\s*[.)]\s*/, "").replace(/[\s,;:()]+$/g, "").trim(), register: match ? `${match[1]}${match[2]}` : "" };
}

/** Every value still on automatic, worked out again. */
export function settle({ data, auto }: ContractForm): ContractForm {
  let next = withAutoTerm(data, auto);
  if (auto.total) next = { ...next, totalPrice: totalText(next) };
  if (auto.signer) {
    const first = firstTourist(next.touristName);
    next = { ...next, travelerFullName: first.name, travelerRegister: first.register };
  }
  return { data: next, auto };
}

/** One field typed by staff: a typed automatic value stays as typed from then on. */
export function changeField(form: ContractForm, name: ContractField, value: string): ContractForm {
  const auto = { ...form.auto };
  if (name === "totalPrice") auto.total = false;
  if (name === "endYear" || name === "endMonth" || name === "endDay") auto.end = false;
  if (name === "duration") {
    auto.duration = false;
    if (parseMonths(value)) auto.end = true;
  }
  if (name === "travelerFullName" || name === "travelerRegister") auto.signer = false;
  return settle({ data: { ...form.data, [name]: value }, auto });
}

/** Several fields at once (a trip picked, a chat read): the automatic ones follow. */
export const patchForm = (form: ContractForm, patch: Partial<ContractData>, auto: Partial<AutoFlags> = {}): ContractForm =>
  settle({ data: { ...form.data, ...patch }, auto: { ...form.auto, ...auto } });

/** Today in Ulaanbaatar, as the three separate parts the paper has. */
export function todayParts(now = new Date()): { year: string; month: string; day: string } {
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ulaanbaatar", year: "numeric", month: "2-digit", day: "2-digit" }).format(now).split("-");
  return { year, month: String(Number(month)), day: String(Number(day)) };
}

export function newContractForm(number: { prefix: string; suffix: string }, now = new Date()): ContractForm {
  const { year, month, day } = todayParts(now);
  return settle({
    auto: ALL_AUTO,
    data: {
      ...EMPTY_CONTRACT, contractYear: year, contractMonth: month, contractDay: day, startYear: year, startMonth: month, startDay: day, tripYear: year,
      contractNumberPrefix: number.prefix, contractNumberSuffix: number.suffix,
    },
  });
}

/** "4 том хүн 1 хүүхэд", in the contract's name. */
export function partyLabel(data: ContractData): string {
  const adults = toCount(data.adultCount);
  const children = toCount(data.childCount) + toCount(data.smallChildCount);
  const infants = toCount(data.infantCount);
  return [adults ? `${adults} том хүн` : "", children ? `${children} хүүхэд` : "", infants ? `${infants} нярай` : ""].filter(Boolean).join(" ");
}

/** The contract's name in the list and on the files: Facebook name - trip - how many - departure day. */
export function autoTitle(data: ContractData, customerName = ""): string {
  const { who, trip, day, party } = titleParts(data, customerName);
  return joined([who, trip, party, day]);
}

const joined = (parts: string[]) => parts.filter(Boolean).join(" - ").replace(/\s+/g, " ").slice(0, 200);
function titleParts(data: ContractData, customerName: string) {
  const who = customerName.trim() || firstTourist(data.touristName).name || data.travelerFullName.trim() || "Нэргүй гэрээ";
  const day = [data.tripYear, data.tripMonth, data.tripDay].map((part) => part.trim());
  return { who, trip: data.tripDestination.trim(), day: day.every(Boolean) ? day.join(".") : "", party: partyLabel(data) };
}
/** How names were made until 20 December 2026: the day before the people, «4 том». */
function oldAutoTitle(data: ContractData, customerName = ""): string {
  const { who, trip, day, party } = titleParts(data, customerName);
  return joined([who, trip, day, party.replace("том хүн", "том")]);
}

/** Whose name a saved title starts with when the rest is still the automatic one ("" = the first tourist's). Null: staff typed the title themselves. */
export function autoTitleOwner(title: string, data: ContractData): string | null {
  const isAuto = (owner?: string) => title === autoTitle(data, owner) || title === oldAutoTitle(data, owner);
  if (isAuto()) return "";
  const owner = title.split(" - ")[0];
  return owner && isAuto(owner) ? owner : null;
}

/** A file name Windows accepts. */
export const fileNameOf = (title: string): string => title.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150) || "Гэрээ";

const FILE_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "i", к: "k", л: "l", м: "m", н: "n", о: "o", ө: "u", п: "p", р: "r", с: "s", т: "t", у: "u", ү: "u",
  ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "y", ь: "i", э: "e", ю: "yu", я: "ya",
};
/** In the letters people type Mongolian with on a phone: «Өндөрбат, Хайнан» → «Undurbat Hainan». */
export const inLatin = (value: string): string => [...value.normalize("NFC")].map((char) => {
  const latin = FILE_LATIN[char.toLowerCase()] ?? char;
  return char === char.toLowerCase() ? latin : latin.charAt(0).toUpperCase() + latin.slice(1);
}).join("").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9.\- ]+/g, " ").replace(/\s+/g, " ").trim();

const MAX_SENT_TRIP = 60;
/**
 * The file the customer gets: «Baljinnyam Undurbat - Hainan - 2 tom hun 1 huuhed - 2026.12.27.pdf». Latin letters,
 * because a Cyrillic file name can arrive broken. It starts with their Facebook name also when the contract was
 * written by hand; a title staff typed themselves is kept.
 */
export function sentFileName(contract: { title: string; contractNumber: string; data: ContractData }, facebookName: string): string {
  const owner = autoTitleOwner(contract.title, contract.data);
  const { who, trip, day, party } = titleParts(contract.data, owner || (inLatin(facebookName) ? facebookName : ""));
  const shortTrip = inLatin(trip === trip.toUpperCase() ? toTitleCase(trip) : trip).replace(new RegExp(`^(.{0,${MAX_SENT_TRIP}})(?:\\s.*)?$`), "$1").slice(0, MAX_SENT_TRIP);
  const name = owner === null ? inLatin(contract.title) : joined([inLatin(who).slice(0, 60), shortTrip, inLatin(party), day]);
  return `${name.slice(0, 170).replace(/[\s.\-]+$/, "") || `Geree ${inLatin(contract.contractNumber)}`.trim()}.pdf`;
}

/** The contract numbers so far, newest contract first → the next one nobody has. A number like "000000" is a test, not a place to continue from. */
export function nextNumber(suffixesNewestFirst: string[]): string {
  const numbers = suffixesNewestFirst.map((suffix) => (/^\d{1,5}$/.test(suffix.trim()) ? Number(suffix) : 0)).filter((value) => value > 0);
  if (!numbers.length) return "1";
  const used = new Set(numbers);
  let next = numbers[0] + 1;
  while (used.has(next)) next += 1;
  return String(next);
}
