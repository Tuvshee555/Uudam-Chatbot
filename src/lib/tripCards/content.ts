/**
 * Trip -> the text of its ONE page picture: name, length, the prices of every departure still on sale, the programme
 * (one line a day), the phone numbers (owner, 2026-12-13: "only one page for each trip ... everything in one photo").
 *
 * Pure, and no second price table: every figure is read off the fare lines the bot's own answers print
 * (tripFareBlock.onSaleFareGroups), from the customer-safe trip those answers are made from. Until 2026-12-13 the
 * pictures were made from the saved trip itself, and one showed a departure staff had removed, at a price nobody had
 * set. Where one date sells at several prices (hotels, packages, age bands) the page shows the lowest with «-өөс».
 */
import { createHash } from "node:crypto";
import { brandText, getBrand } from "../brand";
import { dealDateNote } from "../departureDeals";
import { INFANT_FARE_ASK } from "../infantFareAsk";
import { sanitizeTripForCustomers } from "../travelFastPathsSearch";
import type { TravelTrip } from "../travelTypes";
import { buildFarePriceLines, dateIsOnSale, onSaleFareGroups, shortDate, upcomingDepartures } from "../tripFareBlock";
import { readableTripName } from "../tripNameText";

/** Bump when the design changes, so every stored picture is drawn again. */
export const TRIP_CARD_DESIGN = "v5";

/** `from`: the lowest of several prices, printed with «-өөс». */
export type PagePrice = { amount: string; from: boolean };
/** One month's departures («12 сарын 19, 26»); `year` only for a date most of a year away. */
export type PageMonth = { year: string; month: string; days: string[] };
/** Departures sold at one price. `label` instead of dates: a room type, for a trip sold by the room. */
export type PageFare = { label: string; months: PageMonth[]; adult: PagePrice | null; child: PagePrice | null; sale: string };
export type PageDay = { from: number; to: number; title: string };
export type TripCardContent = {
  tripId: string;
  title: string;
  duration: string;
  fares: PageFare[];
  /** What the first price is: one adult, or a room. */
  priceLabel: string;
  /** Departures on sale that no price row names (room prices, or no price known). */
  dates: PageMonth[];
  /** The schedule staff wrote as text, for a trip without calendar dates. */
  schedule: string;
  childAges: string;
  /**
   * Each age band's own price, only when bands are priced differently (or a child with a bed and one without): the lowest
   * price under one «2–12 нас» told a ten-year-old the price of a three-year-old.
   */
  childBands?: Array<{ ages: string; price: PagePrice }>;
  infant: string;
  /** «Үнэ буудлаас хамаарна», when the same date costs more in another hotel or package. */
  dependsOn: string;
  soldOut: boolean;
  days: PageDay[];
  /** The trip's photos in staff's order: the drawing takes the first one large enough for a whole page (render.ts). */
  photos: string[];
  phones: string[];
  site: string;
};

const MAX_PHOTOS = 12;

// The page's fonts hold no emoji and no arrows: they would print as empty boxes.
const clean = (value: unknown): string => typeof value === "string"
  ? brandText(value).replace(/\s*[→➔➜⟶»]\s*/gu, " – ").replace(/\p{Extended_Pictographic}|\u{FE0F}|\u{200D}/gu, "").replace(/\s+/g, " ").trim() : "";
const httpsUrl = (value: unknown): value is string => typeof value === "string" && value.startsWith("https://");

/** The first whole sentences that fit; one over-long sentence is cut at a word, with "…". */
export function dayExcerpt(value: string, limit: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= limit) return text;
  let kept = "";
  for (const sentence of text.split(/(?<=[.!?])\s+/u)) {
    const next = kept ? `${kept} ${sentence}` : sentence;
    if (next.length > limit) break;
    kept = next;
  }
  if (kept.length >= limit * 0.4) return kept;
  const cut = text.slice(0, limit - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).replace(/[\s,;:–-]+$/u, "")}…`;
}

/** One dash style («А- Б», «А–Б», «А — Б» -> «А – Б»); a hyphen inside a word («Замын-Үүд») stays. */
const evenDashes = (value: string): string => value.replace(/\s*[–—]\s*|\s+-\s*|-\s+/gu, " – ").replace(/^ – | – $/gu, "")
  .replace(/\(\s+/gu, "(").replace(/\s+\)/gu, ")").trim();

type Row = Record<string, unknown>;
/** A title that says nothing («Өдөр 1»): the day's own text says more. */
const EMPTY_TITLE = /^(?:өдөр\s*\d{1,2}|\d{1,2}\s*(?:-?\s*р)?\s*өдөр)[\s.:]*$/iu;
const DAY_TEXT_MAX = 60;

/** The programme, one line a day; days in a row with the same line are one («5–7 Вэлмор»-style). */
function programmeOf(trip: TravelTrip): PageDay[] {
  const rows = Array.isArray(trip.extra?.itinerary_days) ? trip.extra.itinerary_days as unknown[] : [];
  const days: PageDay[] = [];
  rows.forEach((item, index) => {
    const row = item && typeof item === "object" ? item as Row : { description: item } as Row;
    const named = clean(row.title) || clean(row.route);
    const text = !named || EMPTY_TITLE.test(named) ? dayExcerpt(clean(row.description) || clean(row.summary), DAY_TEXT_MAX) : "";
    const title = evenDashes(readableTripName(text || named)).replace(/([–]\s+)(\p{Ll})/gu, (_, dash: string, first: string) => dash + first.toUpperCase()).replace(/[.\s]+$/u, "");
    if (!title) return;
    const day = typeof row.day === "number" ? row.day : typeof row.day_number === "number" ? row.day_number : index + 1;
    const last = days.at(-1);
    if (last && last.title === title && last.to === day - 1) last.to = day;
    else days.push({ from: day, to: day, title });
  });
  return days;
}

type Fare = { kind: string; scope: string; value: string };
const FARE_LINE = /^• (Том хүн|Хүүхэд|Нярай)(?: \/(.+)\/)?: (.+)$/u;
const AMOUNT = /^([\d,]{4,})(–[\d,]{4,})?₮$/u;
const faresOf = (lines: string[]): Fare[] => lines.flatMap((line) => {
  const match = FARE_LINE.exec(line);
  return match ? [{ kind: match[1], scope: match[2] ?? "", value: match[3] }] : [];
});

/** The lowest of these prices. Null when none is a figure everyone under this heading pays at least. */
function lowest(fares: Fare[]): PagePrice | null {
  const values = [...new Set(fares.map((fare) => fare.value))];
  const read = values.map((value) => AMOUNT.exec(value));
  // Free for some and paid for others: no one figure is true.
  if (!values.length || read.some((match) => !match)) return values.length === 1 ? { amount: values[0], from: false } : null;
  return { amount: `${Math.min(...read.map((match) => Number(match![1].replace(/,/g, "")))).toLocaleString("en-US")}₮`, from: values.length > 1 || Boolean(read[0]![2]) };
}

/** "2-11.99 нас" and "2-11,9 нас" are a child up to the 12th birthday: «2–11 нас». */
const readableScope = (scope: string): string => {
  const calm = /\p{Ll}/u.test(scope) ? scope.replace(/, \p{Lu}(?=\p{Ll})/gu, (start) => start.toLowerCase()) : scope.toLowerCase();
  return calm.replace(/(\d)[.,]9\d?(?=\s*нас)/gu, "$1").replace(/(\d)\s*-\s*(?=\d)/gu, "$1–").trim();
};

/** The ages all the child prices cover: their one band, or neighbouring bands as one («2–5», «6–11» -> «2–11 нас»). */
function childAgesOf(scopes: string[]): string {
  const bands = [...new Set(scopes.map(readableScope))];
  if (bands.length === 1) return bands[0];
  const parsed = bands.map((band) => /^(\d{1,2})–(\d{1,2}) нас(, .+)?$/u.exec(band));
  if (!parsed.length || parsed.some((match) => !match)) return "";
  const ranges = parsed.map((match) => [Number(match![1]), Number(match![2])]).sort((a, b) => a[0] - b[0]);
  for (let i = 1, end = ranges[0][1]; i < ranges.length; i++) {
    if (ranges[i][0] > end + 1) return "";
    end = Math.max(end, ranges[i][1]);
  }
  // «оргүй» said of every band is said of them together.
  const conditions = new Set(parsed.map((match) => match![3] ?? ""));
  return `${ranges[0][0]}–${Math.max(...ranges.map((range) => range[1]))} нас${conditions.size === 1 ? [...conditions][0] : ""}`;
}

/** The child bands that are priced differently, each with its own lowest price. Empty when one price fits every band. */
function childBandsOf(fares: Fare[]): Array<{ ages: string; price: PagePrice }> {
  // A fare with no ages said under others that have them: which band it belongs to is not known.
  if (!fares.length || fares.some((fare) => !fare.scope)) return [];
  const ages = [...new Set(fares.map((fare) => readableScope(fare.scope)))];
  if (ages.length < 2) return [];
  const bands = ages.map((band) => ({ ages: band, price: lowest(fares.filter((fare) => readableScope(fare.scope) === band)) }));
  if (bands.some((band) => !band.price) || new Set(bands.map((band) => band.price!.amount)).size < 2) return [];
  return bands as Array<{ ages: string; price: PagePrice }>;
}

function monthsOf(dates: string[], now: Date): PageMonth[] {
  const months: PageMonth[] = [];
  for (const iso of [...new Set(dates)].sort()) {
    const short = shortDate(iso, now);
    const match = /^(?:(\d{4})\.)?(\d{1,2})[./](\d{1,2})$/u.exec(short);
    if (!match) continue;
    const [year, month, day] = [match[1] ?? "", match[2], match[3]];
    const last = months.at(-1);
    if (last && last.year === year && last.month === month) last.days.push(day);
    else months.push({ year, month, days: [day] });
  }
  return months;
}

export function buildTripCardContent(saved: TravelTrip, options: { phones?: string[]; now?: Date } = {}): TripCardContent {
  const now = options.now ?? new Date();
  // The trip as every answer reads it. Cleaning an already clean trip changes nothing.
  const trip = sanitizeTripForCustomers(saved);
  const block = buildFarePriceLines(trip, now);
  const open = upcomingDepartures(trip, now).filter((date) => dateIsOnSale(trip, date, now));
  const groups = block.kind === "dated" ? onSaleFareGroups(trip, open, now) : [];
  const lines = block.kind === "dated" ? groups.flatMap((group) => group.lines) : block.kind === "undated" ? block.lines : [];
  const spoken = faresOf(lines);
  const of = (fares: Fare[], kind: string) => fares.filter((fare) => fare.kind === kind);
  const rows: Array<{ label: string; dates: string[]; adult: PagePrice | null; child: PagePrice | null; sale: string }> = [];
  const dated = [...new Set(groups.flatMap((group) => group.dates))].sort().map((date) => {
    const fares = faresOf(groups.filter((group) => group.dates.includes(date)).flatMap((group) => group.lines));
    const row = { label: "", adult: lowest(of(fares, "Том хүн")), child: lowest(of(fares, "Хүүхэд")), sale: dealDateNote(trip, date) };
    return { date, row, key: JSON.stringify([row.adult, row.child, row.sale]) };
  });
  // One price: every date in one row. Several: the dates in calendar order, one line per month and price, each line with
  // its own price (live 12-16: grouped by price, February stood under December and its line had no price).
  const onePrice = new Set(dated.map((entry) => entry.key)).size <= 1;
  let previous: (typeof dated)[number] | null = null;
  for (const entry of dated) {
    const last = rows.at(-1);
    if (last && previous && previous.key === entry.key && (onePrice || previous.date.slice(0, 7) === entry.date.slice(0, 7))) last.dates.push(entry.date);
    else rows.push({ ...entry.row, dates: [entry.date] });
    previous = entry;
  }
  if (block.kind === "undated") rows.push({ label: "", dates: [], adult: lowest(of(spoken, "Том хүн")), child: lowest(of(spoken, "Хүүхэд")), sale: "" });
  const rooms = block.kind === "rooms" ? block.lines.flatMap((line) => { const at = line.lastIndexOf(": "); return line.startsWith("• ") && at > 0 ? [{ label: clean(line.slice(2, at)), value: line.slice(at + 2) }] : []; }) : [];
  for (const room of rooms) rows.push({ label: room.label, dates: [], adult: { amount: room.value, from: false }, child: null, sale: "" });
  const named = (heading: string) => lines.some((line) => line.startsWith(heading));
  const choice = rows.some((row) => row.adult?.from || row.child?.from) ? [named("Буудал: "), named("Багц: ")] : [false, false];
  const infants = [...new Set(of(spoken, "Нярай").map((fare) => fare.value))];
  const childBands = rows.some((row) => row.child) ? childBandsOf(of(spoken, "Хүүхэд")) : [];
  const photos = [...(trip.photo_urls || []), ...(Array.isArray(trip.extra?.itinerary_days) ? (trip.extra.itinerary_days as unknown[]).map((day) => (day as Row | null)?.photo) : [])];
  return {
    tripId: trip.id,
    title: evenDashes(readableTripName(clean(trip.route_name))),
    duration: clean(trip.duration_text),
    fares: rows.map(({ dates, ...row }) => ({ ...row, months: monthsOf(dates, now) })),
    priceLabel: rooms.length ? "Өрөөний үнэ" : "Том хүн",
    dates: rows.some((row) => row.dates.length) ? [] : monthsOf(open, now),
    schedule: clean(block.schedule),
    childAges: rows.some((row) => row.child) ? childAgesOf(of(spoken, "Хүүхэд").map((fare) => fare.scope)) : "",
    ...(childBands.length ? { childBands } : {}),
    infant: infants.length === 1 && infants[0] !== INFANT_FARE_ASK ? infants[0] : "",
    dependsOn: choice[0] && choice[1] ? "Үнэ буудал, багцаас хамаарна" : choice[0] ? "Үнэ буудлаас хамаарна" : choice[1] ? "Үнэ багцаас хамаарна" : "",
    soldOut: block.kind === "sold_out" && trip.status !== "paused" && trip.status !== "cancelled",
    days: programmeOf(trip),
    photos: [...new Set(photos.filter(httpsUrl))].slice(0, MAX_PHOTOS),
    phones: options.phones ?? [],
    site: getBrand().websiteHost,
  };
}

/** What a swipeable card says under a trip's name (listCovers.ts): its length, and its nearest departures or schedule. */
export function cardFactsOf(trip: TravelTrip, now = new Date(), limit = 6): { duration: string; dates: string } {
  const block = buildFarePriceLines(trip, now);
  return {
    duration: clean(trip.duration_text),
    dates: block.onSale.length
      ? block.onSale.slice(0, limit).map((date) => shortDate(date, now)).join(", ") + (block.onSale.length > limit ? " …" : "")
      : clean(block.schedule),
  };
}

/** Same content, same brand, same design: the same picture. */
export function tripCardHash(content: TripCardContent): string {
  return createHash("sha256").update(`${TRIP_CARD_DESIGN}:${getBrand().key}:${JSON.stringify(content)}`).digest("hex").slice(0, 20);
}
