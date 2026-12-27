/**
 * The boss's own Excel (kept in Google Drive) as the register reads it: one block of lines per customer, the name in N,
 * the day in P, one fare per person in T with the sum under them, what is paid in U and what is left in V.
 * Nothing here guesses: a block is used only when her own numbers prove each other (paid + left = total), and her colours
 * say whether the rest came in: green did, pink did not, anything else is a question for a person. Pure.
 */
import { inLatin } from "../contracts/form";
import type { Fare, LandLine } from "./types";

export type Colour = "green" | "pink" | "other" | "";
/** `value`: what stands in the cell; a day is a Date. */
export type Cell = { value: string | number | Date; colour: Colour };
/** Lines from 1, columns by their letter: `grid.get(5)?.N`. */
export type Grid = Map<number, Record<string, Cell>>;
export type Block = {
  row: number;
  names: string[];
  phones: string[];
  trip: string;
  day: string;
  people: { adults: number; children: number; infants: number };
  fares: Fare[];
  total: number;
  /** What came in, in her order. */
  paid: number[];
  /** What is left as she wrote it, and whether it came in; null when nothing is written. */
  rest: { amount: number; state: "paid" | "owed" | "unknown" } | null;
  extras: Array<{ name: string; amount: number }>;
  /** They paid this much more than the fares, as she wrote it with a minus: something extra was bought. */
  over: number;
  land: { rate: number; lines: LandLine[] } | null;
  costs: Array<{ name: string; amount: number }>;
  /** Only what is paid is written, not what is left: her numbers do not prove it, so a transfer picture has to. */
  unproven: boolean;
  /** Her numbers do not prove each other: no money is taken from this block. */
  doubt: string;
  /** The land price is there but cannot be used as it is. */
  landDoubt: string;
};

export function colourOf(argb: string | undefined): Colour {
  const hex = argb?.slice(-6) ?? "";
  if (!/^[0-9a-f]{6}$/i.test(hex) || /^f{6}$/i.test(hex)) return "";
  const [red, green, blue] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  if (green > red + 8 && green > blue + 8) return "green";
  return red > green + 10 && blue > green + 5 ? "pink" : "other";
}

const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const MIN_FARE = 50_000;
/** What one person's border and insurance cost: the only two numbers in those columns that explain themselves. */
const HEAD_COSTS = [["Хил", 25_000], ["Даатгал", 20_000]] as const;
const isRate = (value: number) => value >= 400 && value <= 700;
const money = (value: number) => `${value.toLocaleString("en-US")}₮`;

/** «12/27», «12 /28», «12/27/2026 - 1/3» or a real day. She often leaves last year in it, so the year is the one nearest today. */
export function sheetDay(value: Cell["value"] | undefined, today: string): string | null {
  let month = 0, day = 0;
  if (value instanceof Date) { month = value.getUTCMonth() + 1; day = value.getUTCDate(); }
  else {
    const match = typeof value === "string" ? value.match(/^\s*(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/) : null;
    if (!match) return null;
    [month, day] = [Number(match[1]), Number(match[2])];
  }
  const now = Date.parse(today);
  const days = [-1, 0, 1].map((add) => new Date(Date.UTC(Number(today.slice(0, 4)) + add, month - 1, day))).filter((date) => date.getUTCMonth() === month - 1 && date.getUTCDate() === day);
  // A trip is written down long before it leaves and stays only a while after it: more room ahead than behind.
  const near = days.find((date) => date.getTime() >= now - 120 * 86_400_000 && date.getTime() < now + 245 * 86_400_000);
  return near ? near.toISOString().slice(0, 10) : null;
}

/** «3т1х», «12том», «4т1н», «14». */
export function partyOf(text: string): { adults: number; children: number; infants: number } {
  const count = (letter: string) => Number(text.match(new RegExp(`(\\d{1,3})\\s*${letter}`, "iu"))?.[1] ?? 0);
  const only = /^\s*\d{1,3}\s*$/.test(text) ? Number(text) : 0;
  return { adults: count("т") || only, children: count("х"), infants: count("н") };
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
/** Where the sum of the numbers above it stands. Two people at one price and their sum are three numbers, so the longer reading wins. */
function sumAt(values: number[]): number {
  for (let at = 2; at < values.length; at += 1) if (values[at] === sum(values.slice(0, at))) return at;
  return values.length === 2 && values[0] === values[1] ? 1 : -1;
}
/** The numbers without the sum she wrote under them. */
const withoutSum = (values: number[]) => (values.length > 2 && values.at(-1) === sum(values.slice(0, -1)) ? values.slice(0, -1) : values);

const isName = (text: string) => /\p{L}{3}/u.test(text) && !/^(пасс|гэрээ|купе|viber|магнай|тариф|төлсөн|төлөх|үлдэгдэл)/iu.test(text);

/** Every customer block of one tab. Enquiries (no fare) are left out. */
export function readBlocks(grid: Grid, today: string): Block[] {
  const rows = [...grid.keys()].sort((a, b) => a - b);
  const last = rows.at(-1) ?? 0;
  const text = (row: number, column: string) => { const value = grid.get(row)?.[column]?.value; return value === undefined || value instanceof Date ? "" : String(value).replace(/\s+/g, " ").trim(); };
  const number = (row: number, column: string) => { const value = grid.get(row)?.[column]?.value; return typeof value === "number" && Number.isFinite(value) ? value : null; };
  const colour = (row: number, column: string) => grid.get(row)?.[column]?.colour ?? "";
  const heads = rows.filter((row) => sheetDay(grid.get(row)?.P?.value, today) && /\p{L}/u.test(text(row, "O")));
  const blocks: Block[] = [];
  heads.forEach((head, index) => {
    const until = Math.min((heads[index + 1] ?? last + 1) - 1, head + 80);
    const lines = Array.from({ length: until - head + 1 }, (_, at) => head + at);
    const fareCells = lines.map((row) => ({ row, amount: number(row, "T") ?? 0 })).filter((cell) => cell.amount >= MIN_FARE);
    if (!fareCells.length) return;
    const party = partyOf(text(head, "Q"));
    const heads_ = party.adults + party.children + party.infants;
    const amounts = fareCells.map((cell) => cell.amount);
    let at = sumAt(amounts), doubt = "";
    let each = at > 0 ? amounts.slice(0, at) : amounts;
    // One price and the sum for everybody: 1,000,000 and 10,000,000 for ten.
    if (amounts.length === 2 && at < 0 && heads_ > 1 && amounts[1] === amounts[0] * heads_) { at = 1; each = Array(heads_).fill(amounts[0]); }
    if (at < 0 && each.length !== heads_) doubt = `Тарифын нийлбэр таарахгүй байна (${each.length} тариф, ${heads_ || "?"} хүн).`;
    const base = sum(each);
    const closing = at > 0 ? fareCells[at].row : fareCells.at(-1)!.row;
    // Beside the sum stand other sums and discounts, never a payment.
    const inside = lines.filter((row) => row < closing || (at < 0 && row === closing));
    const column = (name: string) => inside.map((row) => ({ row, amount: number(row, name) })).filter((cell): cell is { row: number; amount: number } => cell.amount !== null && Math.abs(cell.amount) >= 1000);
    const [u, v, w] = ["U", "V", "W"].map(column);
    const beside = ["U", "V", "W"].map((name) => (at > 0 ? number(closing, name) : null));
    const total = beside[2] !== null && base - (beside[0] ?? 0) - (beside[1] ?? 0) === beside[2] ? beside[2] : base;

    let paid: number[] = [], rest: Block["rest"] = null, whole = total, unproven = false;
    const extras: Block["extras"] = [];
    const state = (row: number, name: string) => (colour(row, name) === "green" ? "paid" : colour(row, name) === "pink" ? "owed" : "unknown") as "paid" | "owed" | "unknown";
    const came = withoutSum(u.map((cell) => cell.amount));
    const addOn = sum(u.map((cell) => cell.amount));
    if (!u.length && !v.length && !w.length) {
      // Nothing written beside the fares: the colour of each person's own fare says it.
      const green = at > 0 && each.length === at ? fareCells.slice(0, at).filter((cell) => colour(cell.row, "T") === "green") : at < 0 ? fareCells.filter((cell) => colour(cell.row, "T") === "green") : [];
      const all = at > 0 && colour(closing, "T") === "green";
      paid = all || green.length === each.length ? [total] : green.map((cell) => cell.amount);
      const left = total - sum(paid);
      rest = left > 0 ? { amount: left, state: "owed" } : null;
    } else if (v.length && w.length && sum(v.map((cell) => cell.amount)) + sum(w.map((cell) => cell.amount)) === base + addOn && beside[0] === addOn) {
      // A second price per person in U (the medical check): paid is in V, the rest in W.
      whole = base + addOn;
      paid = v.map((cell) => cell.amount);
      rest = { amount: sum(w.map((cell) => cell.amount)), state: state(w[0].row, "W") };
      if (w.length > 1) rest.state = "unknown";
    } else if (v.length && w.length && sum(came) + v[0].amount + w[0].amount === total) {
      paid = came;
      rest = { amount: v[0].amount + w[0].amount, state: state(v[0].row, "V") === state(w[0].row, "W") ? state(v[0].row, "V") : "unknown" };
    } else if (sum(came) + (v[0]?.amount ?? 0) === total) {
      paid = came;
      if (v[0] && v[0].amount > 0) rest = { amount: v[0].amount, state: state(v[0].row, "V") };
      for (const cell of v.slice(1)) if (isName(text(cell.row, "W"))) extras.push({ name: text(cell.row, "W").slice(0, 60), amount: cell.amount });
    } else if (!v.length && !w.length && sum(came) < total && came.every((amount) => amount > 0)) {
      paid = came;
      rest = { amount: total - sum(came), state: "owed" };
      unproven = true;
    } else doubt ||= `Төлсөн ${money(sum(came))} дээр үлдэгдэл ${money(v[0]?.amount ?? 0)} нэмэхэд нийт ${money(total)} болохгүй байна.`;

    const fares: Fare[] = [];
    const prices = [...each].sort((a, b) => b - a);
    const labels = heads_ === each.length ? [...Array(party.adults).fill("том хүн"), ...Array(party.children).fill("том хүүхэд"), ...Array(party.infants).fill("нярай")] : [];
    prices.forEach((price, person) => {
      const label = labels[person] ?? "хүн";
      const same = fares.find((fare) => fare.label === label && fare.price === price);
      if (same) same.count += 1; else fares.push({ label, count: 1, price });
    });
    if (whole !== base) fares.push({ label: whole > base ? "нэмэлт" : "хөнгөлөлт", count: 1, price: whole - base });

    const near = [head, head + 1, head + 2].filter((row) => row <= until);
    const names = [...new Set(near.flatMap((row) => ["N", "M"].map((name) => text(row, name))).filter(isName))];
    const phones = [...new Set(inside.flatMap((row) => ["K", "L", "M", "N", "R", "S"].flatMap((name) => text(row, name).replace(/(\d{4}) (\d{4})/g, "$1$2").match(/(?<!\d)[6-9]\d{7}(?!\d)/g) ?? [])))];
    const land = landOf(inside.map((row) => letters.slice(2, 11).map((name) => ({ name, amount: number(row, name) ?? 0 })).filter((cell) => cell.amount > 0)), each.length, party.infants);
    blocks.push({
      row: head, names, phones, trip: text(head, "O"), day: sheetDay(grid.get(head)!.P.value, today)!,
      people: heads_ === each.length ? party : { adults: each.length, children: 0, infants: 0 },
      fares, total: whole, paid, rest, extras, over: Math.max(0, sum(paid) - whole), ...land, costs: headCosts(inside.flatMap((row) => ["H", "I", "J", "K", "L", "M"].map((name) => number(row, name))), each.length), unproven, doubt,
    });
  });
  return blocks;
}

/** 75,000 for three is the border, 60,000 for three the insurance. Anything else in those columns is not named, so it is not read. */
function headCosts(values: Array<number | null>, people: number): Block["costs"] {
  const found = new Map<string, number>();
  for (const value of values) {
    if (!value || value <= 0) continue;
    const fits = HEAD_COSTS.filter(([, price]) => value % price === 0 && value / price <= people);
    const pick = fits.find(([, price]) => value === price * people) ?? (fits.length === 1 ? fits[0] : undefined);
    if (pick) found.set(pick[0], (found.get(pick[0]) ?? 0) + value);
  }
  // Written once per line for some and once for all for others: more than everybody's share is a misreading.
  return HEAD_COSTS.filter(([name, price]) => (found.get(name) ?? 0) > 0 && found.get(name)! <= price * people).map(([name]) => ({ name, amount: found.get(name)! }));
}

/** The land price: «1,000 × 3 = 3,000 yuan = 1,650,000₮» proves itself. It must be for as many people as pay. */
function landOf(lines: Array<Array<{ name: string; amount: number }>>, people: number, infants: number): Pick<Block, "land" | "landDoubt"> {
  const out: LandLine[] = [];
  const rates = new Set<number>();
  const alone: Array<{ name: string; amount: number }> = [];
  let column = "";
  for (const cells of lines) {
    const before = out.length;
    for (let at = 0; at < cells.length; at += 1) {
      const [unit, second, third, fourth] = cells.slice(at).map((cell) => cell.amount);
      const yuan = unit >= 100 && unit < 50_000, count = Number.isInteger(second) && second > 0 && second <= 60;
      if (!yuan && unit < 1_000_000) continue;
      const line = (many: number, rate?: number) => { out.push({ unit, count: many, currency: yuan ? "CNY" : "MNT" }); if (yuan && rate) rates.add(Math.round(rate * 100) / 100); };
      if (count && third === unit * second) line(second, isRate(fourth / third) ? fourth / third : undefined);
      else if (yuan && count && isRate(third / (unit * second))) line(second, third / (unit * second));
      else if (yuan && isRate(second / unit)) line(1, second / unit);
      else if (yuan && Number.isInteger(second / unit) && second / unit <= 60 && isRate(third / second)) line(second / unit, third / second);
      else if (!yuan && count) line(second);
      else continue;
      column ||= cells[at].name;
      break;
    }
    // A child's price under the grown-ups', with no count beside it: one more person.
    if (out.length === before && column) alone.push(...cells.filter((cell) => cell.name === column));
  }
  for (const { amount } of alone) out.push({ unit: amount, count: 1, currency: out[0].currency });
  if (!out.length) return { land: null, landDoubt: "" };
  const count = sum(out.map((line) => line.count));
  if (count !== people && count !== people - infants) return { land: null, landDoubt: `Ланд ${count} хүнээр, тариф ${people} хүнээр бичигдсэн.` };
  if (out.some((line) => line.currency === "CNY") && rates.size !== 1) return { land: null, landDoubt: rates.size ? "Ландын хоёр өөр ханш бичигдсэн." : "Ландын юанийн ханш бичигдээгүй." };
  return { land: { rate: [...rates][0] ?? 0, lines: out }, landDoubt: "" };
}

/** «Orkhen Zenora», «Зенора Орхэн»: the same words in any order, either script and any of the usual spellings. */
export const nameKey = (name: string): string => inLatin(name).toLowerCase().replace(/kh/g, "h").replace(/ts/g, "c").replace(/ya/g, "ia").replace(/yu/g, "iu").replace(/y/g, "i").replace(/([aeiou])\1+/g, "$1").split(/[^a-z]+/).filter((word) => word.length > 1).sort().join(" ");
