/**
 * «Насны шалгалт»: is everybody on the line their age pays for? A 13-year-old called «хүүхэд» in the chat is an adult
 * on most trips and a child on some, so the trip's own ages decide, on the departure day.
 *
 * Ages come from the customer's passport photos (read once when they arrived: nothing is read again here), from the
 * register numbers in the contract, and from what staff type for a child without a passport. Somebody whose age nobody
 * knows is never guessed: an unproven child is asked about. Nothing changes the contract by itself except its empty
 * headcount; staff press the button. Pure, used by the tab and the tests.
 */
import { ageInMonths, tierForAge, type ContractFares, type TierKey } from "./fares";
import { formatMoney, TIERS, toCount, toNumber } from "./form";
import { birthFromRegister } from "./names";
import type { ContractData, ContractField } from "./types";

/** A passport photo the customer sent, as the tab gets it. */
export type ContractPassport = { documentId: number; photoUrl: string; name: string; register: string; birthDate: string };

export type AgedPerson = {
  key: string;
  documentId: number | null;
  photoUrl: string;
  /** Empty for a child staff typed only the age of. */
  name: string;
  birthDate: string;
  /** On the departure day. Null: not known. */
  months: number | null;
  tier: TierKey;
  sure: boolean;
  source: "passport" | "register" | "typed";
  /** A typed age that turns into another fare on the next birthday. */
  birthdayMatters: boolean;
};

type Counts = Record<TierKey, number>;
const TIER_KEYS: TierKey[] = ["adult", "child", "smallChild", "infant"];
const COUNT: Record<TierKey, ContractField> = { adult: "adultCount", child: "childCount", smallChild: "smallChildCount", infant: "infantCount" };
const PRICE: Record<TierKey, ContractField> = { adult: "adultPrice", child: "childPrice", smallChild: "smallChildPrice", infant: "infantPrice" };
export const TIER_LABEL = Object.fromEntries(TIER_KEYS.map((tier, index) => [tier, TIERS[index].label])) as Record<TierKey, string>;

/** "2026-12-27", or "" until the whole day is filled in. */
export function departureDay(data: ContractData): string {
  const [year, month, day] = [data.tripYear, data.tripMonth, data.tripDay].map((part) => part.trim());
  return /^20\d{2}$/.test(year) && /^\d{1,2}$/.test(month) && /^\d{1,2}$/.test(day) ? `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` : "";
}

export const ageText = (months: number): string => (months < 24 ? `${months} сартай` : `${Math.floor(months / 12)} настай`);

type TypedAge = { text: string; birthDate: string; months: number | null };

/** «13, 2019.05.02, 8 сар, Уб19250212» → one entry each. What is not an age is kept with no age, so staff see it was not understood. */
export function parseChildAges(value: string): TypedAge[] {
  const dates = value.replace(/((?:19|20)\d{2})[.\-/\s]+(\d{1,2})[.\-/\s]+(\d{1,2})(?!\d)/g, (_all, y: string, m: string, d: string) => ` ${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")} `);
  return [...dates.matchAll(/\d{4}-\d{2}-\d{2}|\p{L}{2}\s?\d{8}(?!\d)|\d+\s*сар\p{L}*|\d+(?:\s*нас\p{L}*)?/giu)].slice(0, 60).map(([found]): TypedAge => {
    const text = found.trim();
    if (/^\d{4}-/.test(text)) return { text, birthDate: text, months: null };
    if (/^\p{L}/u.test(text)) return { text, birthDate: birthFromRegister(text), months: null };
    const number = Number.parseInt(text, 10);
    return { text, birthDate: "", months: /сар/i.test(text) ? (number <= 36 ? number : null) : number <= 99 ? number * 12 : null };
  });
}

/** A typed age has no birth date: it is that age now, and may be one more by the departure. */
function placeTyped(months: number, day: string, fares: ContractFares | null): { tier: TierKey; sure: boolean; birthdayMatters: boolean } {
  const year = Number(day.slice(0, 4)) || null;
  const age = Math.floor(months / 12);
  const at = (value: number, birthYear: number | null) => tierForAge(value, birthYear, fares);
  const [now, earlier] = [at(months, year && year - age), at(months, year && year - age - 1)];
  const next = months >= 24 ? at(months + 12, year && year - age - 1) : now;
  return { tier: now.tier, sure: now.sure && earlier.sure && now.tier === earlier.tier, birthdayMatters: next.tier !== now.tier };
}

const digitsOf = (register: string): string => register.match(/(\d{8})$/)?.[1] ?? "";

/** Everybody whose age can be known, each once. */
export function agedPeople(data: ContractData, passports: ContractPassport[], fares: ContractFares | null): AgedPerson[] {
  const day = departureDay(data);
  const away = new Set(data.notTravelling.split(",").filter(Boolean));
  const people: AgedPerson[] = [];
  const seen = new Set<string>();
  const unreadable = new Set<string>();
  const add = (person: Pick<AgedPerson, "key" | "documentId" | "photoUrl" | "name" | "birthDate" | "source">) => {
    const months = day ? ageInMonths(person.birthDate, day) : null;
    const place = months === null ? { tier: "adult" as const, sure: false } : tierForAge(months, Number(person.birthDate.slice(0, 4)), fares);
    people.push({ ...person, months, ...place, birthdayMatters: false });
  };
  for (const passport of passports) {
    if (away.has(String(passport.documentId))) continue;
    const digits = digitsOf(passport.register);
    if (digits) seen.add(digits);
    else unreadable.add(`p${passport.documentId}`);
    add({ key: `p${passport.documentId}`, documentId: passport.documentId, photoUrl: passport.photoUrl, name: passport.name, birthDate: passport.birthDate || birthFromRegister(passport.register), source: "passport" });
  }
  for (const [index, part] of data.touristName.split(/[,;\n]/).entries()) {
    const match = part.match(/(\p{L}{2})\s?(\d{8})(?!\d)/u);
    if (!match || seen.has(match[2])) continue;
    seen.add(match[2]);
    const birthDate = birthFromRegister(match[2]);
    // A photo whose register number could not be read is the person born on the same day.
    const unread = people.findIndex((person) => person.birthDate === birthDate && unreadable.has(person.key));
    if (unread >= 0) { unreadable.delete(people[unread].key); continue; }
    if (birthDate) add({ key: `r${index}`, documentId: null, photoUrl: "", name: part.slice(0, match.index).replace(/^\s*\d+\s*[.)]\s*/, "").trim(), birthDate, source: "register" });
  }
  for (const [index, typed] of parseChildAges(data.childAges).entries()) {
    const person = { key: `t${index}`, documentId: null, photoUrl: "", name: "", birthDate: typed.birthDate, source: "typed" as const };
    if (typed.months !== null) people.push({ ...person, months: typed.months, ...placeTyped(typed.months, day, fares) });
    else add(typed.birthDate ? person : { ...person, name: `«${typed.text}»` });
  }
  return people;
}

export type AgeCheck = {
  people: AgedPerson[];
  /** Children in the headcount nobody has proven the age of. */
  unknownChildren: number;
  /** "wrong": the headcount and the ages disagree. "maybe": they disagree, but the trip's ages are not clear. "" : nothing found. */
  result: "wrong" | "maybe" | "";
  /** In words for staff; empty when nothing is wrong. */
  text: string;
  /** The headcount by age, for the button. */
  fix: Partial<ContractData> | null;
  notes: string[];
};

const overlap = (fares: ContractFares | null): boolean => {
  const [a, b] = [fares?.bands.child, fares?.bands.smallChild];
  if (!a || !b || a.unit !== b.unit) return true;
  if (a.unit === "month" && b.unit === "month") return a.min < (b.maxExclusive ?? Infinity) && b.min < (a.maxExclusive ?? Infinity);
  return a.unit === "birth_year" && b.unit === "birth_year" ? a.min <= b.max && b.min <= a.max : true;
};

export const countsText = (counts: Counts): string => TIER_KEYS.filter((tier) => counts[tier]).map((tier) => `${counts[tier]} ${TIER_LABEL[tier]}`).join(", ") || "0 хүн";

export function checkAges(data: ContractData, passports: ContractPassport[], fares: ContractFares | null): AgeCheck {
  const people = agedPeople(data, passports, fares);
  const counts = Object.fromEntries(TIER_KEYS.map((tier) => [tier, toCount(data[COUNT[tier]])])) as Counts;
  const children = counts.child + counts.smallChild + counts.infant;
  const total = counts.adult + children;
  const aged = people.filter((person) => person.months !== null);
  const typed = aged.filter((person) => person.source === "typed").length;
  const unproven = Math.max(0, total - aged.length);
  // Staff typed the ages of the children they were told about, whatever line those turn out to be on.
  const proven = typed + aged.filter((person) => person.source !== "typed" && person.tier !== "adult").length;
  const unknownChildren = Math.min(unproven, Math.max(0, children - proven));
  const base = { people, unknownChildren, result: "" as const, text: "", fix: null, notes: notesOf(people, fares, data) };
  if (!total || !aged.length || !departureDay(data) || fares?.byHeight) return base;

  const right: Counts = { adult: 0, child: 0, smallChild: 0, infant: 0 };
  for (const person of aged) right[person.tier] += 1;
  let left = unknownChildren;
  for (const tier of ["child", "smallChild", "infant"] as const) {
    const more = Math.min(left, Math.max(0, counts[tier] - right[tier]));
    right[tier] += more;
    left -= more;
  }
  right.adult += unproven - unknownChildren + left;

  // With and without a bed at the same ages, or one children's line only: age does not say which, so staff's split stays.
  if (overlap(fares)) {
    const both = right.child + right.smallChild;
    right.smallChild = Math.min(counts.smallChild, both);
    right.child = both - right.smallChild;
  }
  if (TIER_KEYS.every((tier) => right[tier] === counts[tier])) return base;

  // Null: nobody has said what this line costs, so the difference in money is not told either.
  const price = (tier: TierKey): number | null => (data[PRICE[tier]].trim() ? toNumber(data[PRICE[tier]]) : fares?.tiers[tier]?.amount ?? null);
  const moved = TIER_KEYS.filter((tier) => right[tier] !== counts[tier]);
  const priced = moved.every((tier) => price(tier) !== null);
  const change = moved.reduce((sum, tier) => sum + (right[tier] - counts[tier]) * (price(tier) ?? 0), 0);
  const result = aged.every((person) => person.sure) ? "wrong" as const : "maybe" as const;
  const text = [
    `Гэрээнд ${countsText(counts)} байна. Насаар ${countsText(right)} ${result === "wrong" ? "байх ёстой" : "байж магадгүй"}.`,
    aged.length > total ? "Явахгүй хүний паспорт байвал доорх жагсаалтаас хасна уу." : "",
    priced && change ? `Нийт дүн ${formatMoney(Math.abs(change))}₮-өөр ${change > 0 ? "нэмэгдэнэ" : "хасагдана"}.` : "",
  ].filter(Boolean).join(" ");
  return { ...base, result, text, fix: countPatch(right, data, fares) };
}

/** A headcount as form fields, with the day's fare on a line that had no price yet. */
function countPatch(counts: Counts, data: ContractData, fares: ContractFares | null): Partial<ContractData> {
  return Object.fromEntries(TIER_KEYS.flatMap((tier) => {
    const listed = fares?.tiers[tier]?.amount;
    return [[COUNT[tier], counts[tier] ? String(counts[tier]) : ""], ...(counts[tier] && listed !== undefined && !data[PRICE[tier]].trim() ? [[PRICE[tier], formatMoney(listed)]] : [])];
  }));
}

/**
 * The headcount of a contract nobody has counted yet, from the passports and the ages typed. Never from the names in
 * the contract alone: most contracts name only the person who signs, and "1 adult" would look like an answer.
 */
export function countsByAge(data: ContractData, passports: ContractPassport[], fares: ContractFares | null): Partial<ContractData> | null {
  const aged = agedPeople(data, passports, fares).filter((person) => person.months !== null);
  if (!aged.some((person) => person.source === "passport") || fares?.byHeight) return null;
  const counts: Counts = { adult: 0, child: 0, smallChild: 0, infant: 0 };
  for (const person of aged) counts[person.tier] += 1;
  return countPatch(counts, data, fares);
}

function notesOf(people: AgedPerson[], fares: ContractFares | null, data: ContractData): string[] {
  const aged = people.filter((person) => person.months !== null);
  const grown = aged.filter((person) => person.source === "typed" && person.tier === "adult");
  return [
    ...(grown.length && !fares?.byHeight ? [`${grown.map((person) => ageText(person.months!)).join(", ")} хүүхэд том хүний үнээр явна. Том хүний тоонд (${toCount(data.adultCount)}) орсон эсэхийг шалгана уу.`] : []),
    ...(people.length && !departureDay(data) ? ["Явах өдрөө бичвэл тэр өдрийн насаар шалгана."] : []),
    ...(fares?.byHeight ? ["Энэ аялал хүүхдийн үнийг өндрөөр тооцдог. Өндрийг нь асууж, тоог гараар бичнэ үү."] : []),
    ...(!fares?.byHeight && aged.some((person) => !person.sure && person.tier !== "adult") ? [fares ? "Аяллын насны ангилал энэ насыг тодорхой заагаагүй. Аль үнээр явахыг шалгана уу." : "Дээр аяллаа сонговол тэр аяллын насны ангиллаар шалгана. Одоогоор 2 хүртэл нярай, 12 хүртэл хүүхэд гэж үзэв."] : []),
    ...(aged.some((person) => person.birthdayMatters) ? ["Явахаас өмнө төрсөн өдөр нь болбол үнэ нь өөрчлөгдөх хүүхэд байна. Насны оронд төрсөн өдрийг нь бичнэ үү (2014.05.02)."] : []),
  ];
}
