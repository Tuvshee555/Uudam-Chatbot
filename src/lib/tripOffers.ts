import { nearestOccurrenceOfYearless, parseTripDepartureDateText } from "./travelDates";
import { customerDate } from "./customerDate";
import { labelWithoutAge, passengerLabelCondition } from "./passengerCondition";
import type { TravelTrip } from "./travelTypes";
import { INFANT_FARE_ASK } from "./infantFareAsk";
import { dealDiscountRows } from "./departureDeals";

export type PassengerKind = "adult" | "child" | "infant";
export type PassengerSelection = {
  kind?: PassengerKind;
  age?: number;
  ageUnit?: "year" | "month";
  birthYear?: number;
  count: number;
};
export type TripOfferSelection = {
  tripId?: string | null;
  date?: string | null;
  hotel?: string | null;
  hotelId?: string | null;
  packageId?: string | null;
  package?: string | null;
  passengers?: PassengerSelection[];
  discountId?: string | null;
  confirmedDiscountConditions?: string[];
};
export type OfferFare =
  | { kind: "exact"; amount: number }
  | { kind: "free"; amount: 0 }
  | { kind: "range"; min: number; max: number }
  | { kind: "unknown"; reason: string };
export type OfferAgeBand =
  | { unit: "month"; min: number; maxExclusive: number | null }
  | { unit: "birth_year"; min: number; max: number };
export type NormalizedPassengerFare = {
  kind: PassengerKind;
  ageRange: string | null;
  /** What a passenger label states when it has no age_range: a height ("1,2–1,4 м") or a bed ("оргүй"). */
  condition: string | null;
  ageBand: OfferAgeBand | null;
  fare: OfferFare;
  currency: string;
  sourceOfferId: string;
  /** Passenger rows > child rules > derived scalar summaries. */
  priority: number;
  issues: string[];
  /**
   * A date sale's fare: the regular fare it replaces (departureDeals.ts). Of several regular fares of this kind on
   * that date (two child tiers by height) only the one at this amount goes on sale; the others stay as they are.
   */
  replaces?: number;
};
export type OfferAvailability = {
  status: "open" | "unknown" | "sold_out" | "paused" | "cancelled" | "departed" | "unavailable" | "conflict";
  seatsLeft: number | null;
  /** This date is flagged "few seats left" (website status ALMOST_FULL); it is still bookable. */
  low?: boolean;
};
export type CanonicalTripOffer = {
  id: string;
  source: "base" | "price_group" | "legacy" | "discount";
  dates: string[];
  dateScoped: boolean;
  hotel: string | null;
  hotelId: string | null;
  packageId: string | null;
  currency: string;
  fares: NormalizedPassengerFare[];
  supplementalFares: Array<{ label: string; fare: OfferFare; currency: string }>;
  availability: Array<OfferAvailability & { date: string }>;
  discount: { condition: string | null; validFrom: string | null; validUntil: string | null; active: boolean } | null;
  issues: string[];
};
export type ResolvedPassengerPrice = {
  kind: PassengerKind;
  age: number | null;
  ageUnit: "year" | "month";
  count: number;
  fare: OfferFare;
  lineTotal: OfferFare;
  sourceOfferId: string;
  ageRange: string | null;
  condition: string | null;
};
export type ResolvedTripOffer = {
  id: string;
  tripId: string;
  date: string;
  hotel: string | null;
  hotelId: string | null;
  packageId: string | null;
  currency: string;
  prices: Partial<Record<PassengerKind, OfferFare>>;
  fares: NormalizedPassengerFare[];
  passengerPrices: ResolvedPassengerPrice[];
  total: OfferFare | null;
  availability: OfferAvailability;
  sourceOfferIds: string[];
  conditions: string[];
};
export type OfferSelectionField = "date" | "hotel" | "package" | "passengers" | "discount_condition";
export type TripOfferResult =
  | { status: "ready"; offer: ResolvedTripOffer }
  | { status: "needs_selection"; reason: string; fields: OfferSelectionField[]; options: string[] }
  | { status: "unavailable"; reason: string; date: string | null; availability?: OfferAvailability }
  | { status: "missing"; reason: string }
  | { status: "conflict"; reason: string; issues: string[] };
export type TripOfferPriceSummary =
  | { status: "ready"; summary: Pick<ResolvedTripOffer, "hotel" | "hotelId" | "packageId" | "currency" | "prices" | "fares" | "sourceOfferIds" | "conditions"> & { dates: string[] } }
  | Exclude<TripOfferResult, { status: "ready" }>;
export type TripOfferSummarySelection = Omit<TripOfferSelection, "date" | "passengers">;

type Row = Record<string, unknown>;
const KINDS: PassengerKind[] = ["adult", "child", "infant"];
const SOURCE_PRIORITY = { base: 0, legacy: 1, price_group: 2, discount: 3 };
const row = (value: unknown): Row => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter((v) => Object.keys(row(v)).length > 0).map(row) : [];
const str = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const strings = (value: unknown): string[] => Array.isArray(value) ? value.map(str).filter(Boolean) : [];
const key = (value: string | null | undefined) => (value || "").trim().toLowerCase().replace(/\s+/g, " ");
const unique = <T>(values: T[]): T[] => [...new Set(values)];
const unknownFare = (reason: string): OfferFare => ({ kind: "unknown", reason });

const DAY_FORMAT = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ulaanbaatar", year: "numeric", month: "2-digit", day: "2-digit" });
let lastDay: { hour: number; ymd: string } | null = null;
/** The day in Ulaanbaatar, kept for its hour: asked for every date of every trip (travelDates.ts getMongoliaDateParts). */
function today(now: Date): string {
  const hour = Math.floor(now.getTime() / 3_600_000);
  if (lastDay?.hour !== hour) lastDay = { hour, ymd: DAY_FORMAT.format(now) };
  return lastDay!.ymd;
}

function validIso(value: string): boolean {
  return /^20\d{2}-\d{2}-\d{2}$/.test(value) && parseTripDepartureDateText(value).includes(value);
}

function hasYear(value: string): boolean { return /\b20\d{2}\b/.test(value); }

/** The trip's own date list as calendar dates, a yearless one at its frozen year. */
function ownDates(trip: TravelTrip, now: Date): string[] {
  const frozen = rows(trip.extra?.departure_dates_resolved);
  return (trip.departure_dates || []).flatMap((text) => {
    if (hasYear(text)) return parseTripDepartureDateText(text, now);
    const saved = frozen.filter((r) => r.text === text && validIso(str(r.ymd))).map((r) => str(r.ymd));
    return saved.length ? saved : parseTripDepartureDateText(text, now);
  });
}

function catalogDates(trip: TravelTrip, now: Date): string[] {
  const dates = ownDates(trip, now);
  // A cancelled website row is a date that was taken off the schedule (the sync
  // closes removed dates that way); it must not come back as a departure. The bot
  // offered "2026-10-11, 2026-11-01" for a trip that departs 10/31 and 12/30 (2026-10-11).
  // When every listed entry is a calendar date, the list IS the schedule: a website row
  // it does not hold was published from a wrong reading and written back by the bridge
  // (2027 copies of a left-over summer price row kept returning as OPEN departures).
  // A list with weekly or flexible text ("Пүрэв гараг бүр") still takes its dates there.
  const listed = trip.departure_dates || [];
  const complete = listed.length > 0 && listed.every((text) => ownDates({ ...trip, departure_dates: [text] }, now).length > 0);
  const website = complete ? [] : rows(trip.extra?.website_departure_availability)
    .filter((r) => !["CANCELLED", "DEPARTED"].includes(str(r.status).toUpperCase()))
    .map((r) => str(r.date)).filter(validIso);
  return unique(dropYearCopies(trip, now, unique([...dates, ...website]), everListedDates(trip, dates))).sort();
}

/** Every date the trip ever listed, cancelled and departed website rows and frozen resolutions included. */
function everListedDates(trip: TravelTrip, listed: string[]): string[] {
  const website = rows(trip.extra?.website_departure_availability).map((r) => str(r.date));
  const frozen = rows(trip.extra?.departure_dates_resolved).map((r) => str(r.ymd));
  return unique([...listed, ...website, ...frozen].filter(validIso));
}

// An old sync rolled every date into later years, the website published those as
// OPEN rows and the bridge wrote them back, so one departure showed as "10/22" and
// "2027-10-22" (a 2026 trip even listed 2028). The trip's own date list decides:
// - a date in the trip's own list is kept, and its same day in a later year is a copy;
// - any other day keeps only the first year it was ever listed in.
// A trip with no date list of its own (website-only) is left as published.
function dropYearCopies(trip: TravelTrip, now: Date, dates: string[], reference = dates): string[] {
  const own = trip.departure_dates || [];
  if (!own.length) return dates;
  const typed = new Set(ownDates(trip, now));
  const today = now.toISOString().slice(0, 10);
  // The earliest year a day was ever listed (cancelled or departed rows count: a
  // departed 2026 date is the original, its 2027 twin the copy).
  const first = new Map<string, string>();
  for (const ymd of [...reference, ...typed].sort()) if (!first.has(ymd.slice(5))) first.set(ymd.slice(5), ymd);
  return dates.filter((ymd) => {
    if (typed.has(ymd) || ymd < today) return true;
    return (first.get(ymd.slice(5)) || ymd) >= ymd;
  });
}

/**
 * generateDateKeys pads every yearless date with an ISO key for the following
 * year too, so a search near New Year still matches. That padding is a lookup
 * alias, not a departure: read as one, a yearless July row sold departures a year
 * and two years ahead on the website (2026-10-16).
 */
function departureDateKeys(raw: Row): string[] {
  const keys = strings(raw.date_keys);
  const primary = [...strings(raw.dates), ...strings(raw.display_dates), str(raw.date)];
  if (primary.some(hasYear)) return keys;
  const iso = new Set(keys.filter(validIso));
  return keys.filter((key) => !validIso(key) || !iso.has(`${Number(key.slice(0, 4)) - 1}${key.slice(4)}`));
}

function offerDates(raw: Row, trip: TravelTrip, now: Date): { dates: string[]; dateScoped: boolean; issues: string[] } {
  // A yearless price row takes its year from the trip's own departure list, else its
  // nearest occurrence. Its ISO search keys are aliases padded a year ahead, not dates:
  // read as dates, a left-over July row became next July's date and was sold as an OPEN
  // departure while the trip's real dates were Sep–Oct (2026-10-17). A July row read
  // in October is the July that passed.
  const primary = unique([...strings(raw.dates), ...strings(raw.display_dates), ...(str(raw.date) ? [str(raw.date)] : [])]);
  if ((trip.departure_dates || []).length && primary.length && !primary.some(hasYear) && typeof raw.year !== "number") {
    const catalog = ownDates(trip, now);
    const issues: string[] = [];
    const dates = primary.flatMap((text) => nearestOccurrenceOfYearless(text, now).flatMap((date) => {
      const known = catalog.filter((d) => d.slice(5) === date.slice(5));
      if (known.length > 1) issues.push("departure_year_ambiguous");
      return known.length ? known : [date];
    }));
    return { dates: unique(dates).sort(), dateScoped: true, issues: unique(issues) };
  }
  const texts =unique([...strings(raw.dates), ...strings(raw.display_dates), ...departureDateKeys(raw), ...(str(raw.date) ? [str(raw.date)] : [])]);
  const dated = texts.length > 0;
  const issues: string[] = [];
  const explicit = texts.filter(hasYear).flatMap((text) => parseTripDepartureDateText(text, now));
  const catalog = catalogDates(trip, now);
  const frozen = rows(trip.extra?.departure_dates_resolved);
  const dates = texts.flatMap((text) => {
    if (hasYear(text)) {
      const parsed = parseTripDepartureDateText(text, now);
      if (!parsed.length) issues.push("invalid_departure_date");
      return parsed;
    }
    const saved = frozen.filter((r) => r.text === text && validIso(str(r.ymd))).map((r) => str(r.ymd));
    if (saved.length) return saved;
    return parseTripDepartureDateText(text, now).flatMap((date) => {
      if (typeof raw.year === "number" && Number.isInteger(raw.year)) {
        const ymd = `${raw.year}${date.slice(4)}`;
        if (validIso(ymd)) return [ymd];
        issues.push("invalid_departure_year");
        return [];
      }
      const own = explicit.filter((d) => d.slice(5) === date.slice(5));
      if (own.length) return own;
      const known = catalog.filter((d) => d.slice(5) === date.slice(5));
      if (known.length > 1) issues.push("departure_year_ambiguous");
      return known.length ? known : [date];
    });
  });
  // Price rows carry the same copied-year dates; the trip's own catalog decides
  // which year a yearless departure is.
  return { dates: dropYearCopies(trip, now, unique(dates), everListedDates(trip, catalog)).sort(), dateScoped: dated, issues: unique(issues) };
}

/**
 * The words a date, schedule or price-column label is made of: "7 сарын 10", "Баасан гариг
 * болгон", "Пүрэв, Ням гариг", "1-р сарын үнэ", and the poster table's header "Үнэ" / "Үнийн
 * мэдээлэл" written into a row's label. Whole words only, so a package name keeps its letters.
 */
const DATE_LABEL_WORD = /^(?:\d+[\p{L}]*|р|ны|ний|нд|оны|он|сар|сарын|сард|өдөр|өдрийн|бүр|болгон|гараг|гарагт|гариг|гаригт|гарагийн|гаригийн|даваа|мягмар|лхагва|пүрэв|баасан|бямба|ням|үнэ|үнийн|мэдээлэл|гарах|гаралт|price|prices)$/u;

/** A price row labelled only with who pays: «Том хүн», «Хүүхэд 2-11 нас», «Нярай», «Adult». */
const PASSENGER_ROW_LABEL = /^\s*(?:том\s*хүн|насанд\s*хүрэгч|хүүхэд|нярай|adults?|child(?:ren)?|infants?)(?:[\s\d\p{P}]|нас|сар|\+)*$/iu;

/**
 * The package a price row's label names when the import wrote no package_id: "Онгоцны тийзтэй
 * үнэ" beside "Онгоцны тийзгүй үнэ" are two packages of one trip, not two dates. A label that is
 * dates or a schedule ("7 сарын 10", "Баасан гараг бүр") or only the poster's column header
 * ("Үнэ") names none. Unmodelled, such rows had no card of their own: the trip card fell back to
 * reading raw fields.
 */
export function priceRowPackageLabel(raw: Row, now: Date): string | null {
  const label = str(raw.label);
  if (!label) return null;
  // A row named for who pays ("Том хүн", "Хүүхэд") is a fare row a partner page put in the label column, not a
  // package. Read as one, "2 том хүн" under ANY trip's fare card picked a package no trip but that one has and the
  // answer went silent (live 2026-12-05).
  if (PASSENGER_ROW_LABEL.test(label)) return null;
  // Drop the words a date label is made of; letters left over are a package name.
  const rest = label.normalize("NFKC").toLocaleLowerCase().split(/[\s,./–—\-·:;()]+/u)
    .filter((word) => word && !DATE_LABEL_WORD.test(word)).join("");
  return rest.replace(/[^\p{L}]/gu, "").length > 2 && parseTripDepartureDateText(label, now).length === 0 ? label : null;
}

/** Inclusive completed ages: 2-11 years covers months 24 through 143. */
export function ageBand(text: string): OfferAgeBand | null {
  const value = text.toLowerCase();
  const births = /\b(20\d{2}|19\d{2})\s*[-\u2013\u2014]\s*(20\d{2}|19\d{2})\b/.exec(value);
  if (births) return Number(births[1]) <= Number(births[2]) ? { unit: "birth_year", min: Number(births[1]), max: Number(births[2]) } : null;
  const factor = /сар|month/.test(value) ? 1 : 12;
  const range = /(?:^|\D)(\d{1,3})\s*[-\u2013\u2014]\s*(\d{1,3})(?!\d)/.exec(value);
  if (range) return Number(range[1]) <= Number(range[2]) ? { unit: "month", min: Number(range[1]) * factor, maxExclusive: (Number(range[2]) + 1) * factor } : null;
  // "12 дээш", and the way most partner pages write it, "12-оос дээш нас" / "2-оос доош" (the ablative
  // ending between the number and the word). Unread, the whole trip's fare card was a contradiction
  // and the bot quoted nothing (2026-11-11, three partner trips).
  // The age word itself can carry the ending: "11 наснаас доош", "6 сараас дээш" (2026-11-22: a new
  // trip's child fare read "11 наснаас доош", every date's card was a contradiction and the
  // website paused all 20 departures).
  const plus = /(\d{1,3})\s*\+|(?:over|above)\s*(\d{1,3})|(\d{1,3})\s*(?:-?\s*(?:оос|ээс|аас|өөс|с)\s+)?(?:(?:нас|сар)(?:н?аас)?)?\s*(?:дээш|болон дээш)/.exec(value);
  if (plus) return { unit: "month", min: Number(plus[1] || plus[2] || plus[3]) * factor, maxExclusive: null };
  const under = /(?:under|below)\s*(\d{1,3})|(\d{1,3})\s*(?:-?\s*(?:оос|ээс|аас|өөс|с)\s+)?(?:(?:нас|сар)(?:н?аас)?)?\s*(?:доош|хүртэл)/.exec(value);
  if (under) return { unit: "month", min: 0, maxExclusive: (Number(under[1] || under[2]) + (value.includes("хүртэл") ? 1 : 0)) * factor };
  // "2 ой хүрээгүй" / "2 нас хүрээгүй" (not yet N years old; «ой» is the age in years). Unread, every date of a
  // trip had an invalid infant band and the bot quoted no fare for it (2026-12-11).
  const notReached = /(\d{1,3})\s*(?:-?\s*)?(?:ой|нас|сар)\s*хүрээгүй/.exec(value);
  if (notReached) return { unit: "month", min: 0, maxExclusive: Number(notReached[1]) * factor };
  const single = /^(\d{1,3})\s*(?:нас|сар|years?|months?)$/.exec(value);
  return single ? { unit: "month", min: Number(single[1]) * factor, maxExclusive: (Number(single[1]) + 1) * factor } : null;
}

function passengerKind(raw: Row, band: OfferAgeBand | null, now: Date): PassengerKind | null {
  const label = key(str(raw.kind) || str(raw.category) || str(raw.label));
  if (/adult|том хүн|насанд хүр/.test(label)) return "adult";
  if (/infant|нярай/.test(label)) return "infant";
  // A few imports label an infant birth-year band as a child band.
  if (band && (band.unit === "month" ? band.min === 0 && band.maxExclusive !== null && band.maxExclusive <= 36 : Number(today(now).slice(0, 4)) - band.min <= 2)) return "infant";
  if (/child|хүүхэд/.test(label)) return "child";
  return null;
}

function money(raw: Row, currency: string, kind: PassengerKind, scalar = false): OfferFare {
  const amount = raw[scalar ? `${kind}_price` : "price"] ?? (!scalar ? raw.amount : undefined);
  const range = row(raw[scalar ? `${kind}_price_range` : "price_range"]);
  const usable = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && (currency !== "MNT" || n >= 1000);
  if (Object.keys(range).length) {
    if (!usable(range.min) || !usable(range.max) || range.min > range.max) return unknownFare("invalid_price_range");
    if (usable(amount) && (amount < range.min || amount > range.max)) return unknownFare("price_outside_range");
    return range.min === range.max ? { kind: "exact", amount: range.min } : { kind: "range", min: range.min, max: range.max };
  }
  if (usable(amount)) return { kind: "exact", amount };
  const free = raw.free === true || raw[`${kind}_price_free`] === true || /үнэгүй|\bfree\b/i.test(str(raw.note));
  if (amount === 0 && free) return { kind: "free", amount: 0 };
  return unknownFare("fare_not_confirmed");
}

function fares(raw: Row, trip: TravelTrip, id: string, now: Date, base: boolean): NormalizedPassengerFare[] {
  const currency = (str(raw.currency) || trip.currency || "MNT").toUpperCase();
  const savedBands = row(trip.extra?.age_rules);
  const result: NormalizedPassengerFare[] = [];
  const add = (data: Row, kind: PassengerKind | null, age: string, priority: number, scalar: boolean) => {
    const band = age ? ageBand(age) : null;
    const issues: string[] = [];
    if (!kind) issues.push("passenger_category_unknown");
    if (kind === "adult" && band?.unit === "month" && band.maxExclusive !== null && band.maxExclusive <= 36) issues.push("passenger_category_age_conflict");
    const fare = money(data, (str(data.currency) || currency).toUpperCase(), kind || "child", scalar);
    // Words in the age box of a band with no amount («асуух») are a note, not a broken age: they silenced the whole date.
    if (age && !band && !(fare.kind === "unknown" && !/\d/.test(age))) issues.push("invalid_age_band");
    if (fare.kind === "unknown" && fare.reason !== "fare_not_confirmed") issues.push(fare.reason);
    // A label with no age ("Хүүхэд 1,2–1,4 м өндөр") still names who the fare is for, and so does
    // what a label says beside its age ("Хүүхэд 6-11 нас оргүй": the no-bed fare, not every 6-11).
    const condition = !scalar && kind ? passengerLabelCondition(age ? labelWithoutAge(str(data.label)) : str(data.label), kind) : null;
    const replaces = scalar && kind && typeof data[`${kind}_replaces`] === "number" ? data[`${kind}_replaces`] as number : undefined;
    result.push({ kind: kind || "child", ageRange: age || null, condition, ageBand: band, fare, currency: (str(data.currency) || currency).toUpperCase(), sourceOfferId: id, priority, issues, ...(replaces ? { replaces } : {}) });
  };
  for (const kind of KINDS) {
    // The trip's saved category is used as the age only when it IS one. "1,2м-1,4м өндөртэй хүүхэд" names who the
    // fare is for (by height); read as an age it was "invalid_age_band", and a date sale on such a trip (its row
    // carries only fares) made that date a contradiction: the bot would not quote the sale (2026-11-23).
    const saved = str(savedBands[kind]);
    // An age written wrong ("24-20 нас") is still read, and stays the contradiction it is.
    const savedIsAge = Boolean(saved) && (Boolean(ageBand(saved)) || /\d\s*(?:нас|сар|настай|сартай|years?|months?|nas|sar)(?![\p{L}])/iu.test(saved));
    const age = str(raw[`${kind}_age`]) || (savedIsAge ? saved : "");
    if (raw[`${kind}_price`] !== undefined || raw[`${kind}_price_range`] != null || age) add(raw, kind, age, 0, true);
  }
  for (const entry of rows(raw.passenger_prices)) {
    const age = str(entry.age_range);
    add(entry, passengerKind(entry, ageBand(age), now), age, 2, false);
  }
  for (const entry of [...rows(raw.child_rules), ...rows(raw.child_price_rules)]) {
    const age = str(entry.age_range) || (ageBand(str(entry.label)) ? str(entry.label) : "");
    add(entry, passengerKind(entry, ageBand(age), now) || (ageBand(age) ? "child" : null), age, 1, false);
  }
  if (base) for (const entry of rows(trip.extra?.passenger_prices)) {
    const age = str(entry.age_range);
    add(entry, passengerKind(entry, ageBand(age), now), age, 2, false);
  }
  return result;
}

function availability(raw: Row, fallbackSeats: number | null): OfferAvailability {
  const seats = raw.seatsLeft ?? raw.seats_left;
  const seatsLeft = typeof seats === "number" && Number.isFinite(seats) && seats >= 0 ? seats
    : typeof fallbackSeats === "number" && Number.isFinite(fallbackSeats) && fallbackSeats >= 0 ? fallbackSeats : null;
  const status = str(raw.status).toLowerCase();
  if (["sold_out", "paused", "cancelled", "departed"].includes(status)) return { status: status as OfferAvailability["status"], seatsLeft };
  if (["draft", "archived", "closed"].includes(status)) return { status: "unavailable", seatsLeft };
  if (seatsLeft === 0) return { status: "sold_out", seatsLeft };
  // Few seats is a flag staff set on one date, not something read from a count:
  // typed counts are never decremented, so a stale "3" kept calling dates low.
  const low = status === "almost_full";
  return { status: ["open", "active", "available"].includes(status) || low || seatsLeft !== null ? "open" : "unknown", seatsLeft, ...(low ? { low: true } : {}) };
}

function departureAvailability(trip: TravelTrip, date: string, raw: Row, now: Date): OfferAvailability {
  if (date < today(now)) return { status: "departed", seatsLeft: null };
  if (trip.status !== "active") return availability({ status: trip.status }, trip.seats_left);
  // A mirrored hotel can be sold out while another hotel on that date is open.
  // Its source-owned availability takes precedence over the aggregate website row.
  if (row(trip.extra?.partner_sync).source_url && raw.partner_source === true) return availability(raw, null);
  const partnerDate = rows(trip.extra?.partner_departure_availability).find((entry) => entry.date === date);
  if (row(trip.extra?.partner_sync).source_url && partnerDate) return availability(partnerDate, null);
  const website = rows(trip.extra?.website_departure_availability).filter((r) => r.date === date);
  const values = website.map((r) => availability(r, null));
  if (unique(values.map((v) => JSON.stringify(v))).length > 1) return { status: "conflict", seatsLeft: null };
  const group = availability(raw, null);
  if (["sold_out", "paused", "cancelled", "departed", "unavailable"].includes(group.status)) {
    if (values[0]?.status === "open") return { status: "conflict", seatsLeft: null };
    return group;
  }
  return values[0] || availability(raw, trip.seats_left);
}

function discountInfo(raw: Row, now: Date): CanonicalTripOffer["discount"] {
  const condition = str(raw.condition) || null;
  const validFrom = str(raw.valid_from) || str(raw.starts_at) || null;
  let validUntil = str(raw.valid_until) || str(raw.expires_at) || str(raw.expiry_date) || str(raw.booking_deadline) || null;
  if (!validUntil && condition && /хүртэл|\buntil\b|\bby\b|\bexpires?\b/i.test(condition)) {
    validUntil = parseTripDepartureDateText(condition, now)[0] || null;
  }
  const boundaryMet = (value: string, end: boolean): boolean => {
    if (validIso(value)) return end ? today(now) <= value : today(now) >= value;
    const time = Date.parse(value);
    return Number.isFinite(time) && (end ? now.getTime() <= time : now.getTime() >= time);
  };
  return { condition, validFrom, validUntil, active: (!validFrom || boundaryMet(validFrom, false)) && (!validUntil || boundaryMet(validUntil, true)) };
}

// Every price answer and the reply checker resolve many dates per trip; parsing
// the raw trip each time made one card take seconds. The view depends only on
// the trip object and the time (a discount can expire at a set hour), so it is
// computed once per trip per minute; every lookup in one reply shares it.
const offerCache = new WeakMap<TravelTrip, { minute: number; offers: CanonicalTripOffer[] }>();

/** Pure catalog view; raw catalog objects are never rewritten or repaired. */
export function normalizeTripOffers(trip: TravelTrip, now = new Date()): CanonicalTripOffer[] {
  const minute = Math.floor(now.getTime() / 60_000);
  const cached = offerCache.get(trip);
  if (cached && cached.minute === minute) return cached.offers;
  const offers = computeTripOffers(trip, now);
  offerCache.set(trip, { minute, offers });
  return offers;
}

function computeTripOffers(trip: TravelTrip, now: Date): CanonicalTripOffer[] {
  const extra = trip.extra || {};
  // extra.child_rules is a summary of every price row's bands (deriveChildRules);
  // read as base fares, a late-August child fare was printed beside the October one.
  // A row with calendar dates prices its own dates, so its bands leave the base; a
  // row without (a weekly "<гараг> бүр" trip) reaches the resolver only through it.
  const bandKey = (r: Row) => `${str(r.label)}|${str(r.age_range)}|${String(r.price)}`;
  const groupBands = new Set(rows(extra.price_groups).filter((group) => offerDates(group, trip, now).dates.length > 0)
    .flatMap((group) => rows(group.passenger_prices)).map(bandKey));
  const baseChildRules = rows(extra.child_rules).filter((rule) => !groupBands.has(bandKey(rule)));
  const records: Array<{ source: CanonicalTripOffer["source"]; raw: Row }> = [
    { source: "base", raw: { ...extra, child_rules: baseChildRules, adult_price: trip.adult_price, child_price: trip.child_price, infant_price: trip.infant_price, currency: trip.currency } },
    ...rows(extra.departure_date_groups).map((raw) => ({ source: "legacy" as const, raw })),
    ...rows(extra.price_groups).map((raw) => ({ source: "price_group" as const, raw })),
    ...[...rows(extra.discounts), ...rows(extra.discount_groups)].map((raw) => ({ source: "discount" as const, raw })),
    // A sale staff put on one website date (departureDeals.ts): an unconditional discount on that date only.
    ...dealDiscountRows(trip).map((raw) => ({ source: "discount" as const, raw })),
  ];
  const baseDates = catalogDates(trip, now);
  return records.map(({ source, raw }, index) => {
    const id = str(raw.id) || `${trip.id}:${source}:${index}`;
    const scoped = source === "base" ? { dates: baseDates, dateScoped: false, issues: [] } : offerDates(raw, trip, now);
    return {
      id, source, ...scoped,
      // Only explicit offer rows create hotel choices. A trip-level hotel is
      // included accommodation text, not a selectable package; inheriting it
      // made ordinary date-specific prices look like "hotel picker" options.
      hotel: str(raw.hotel) || null,
      hotelId: str(raw.hotel_id) || null,
      packageId: str(raw.package_id) || str(raw.package) || (source === "price_group" ? priceRowPackageLabel(raw, now) : null) || null,
      currency: (str(raw.currency) || trip.currency || "MNT").toUpperCase(),
      fares: fares(raw, trip, id, now, source === "base"),
      supplementalFares: [
        ...(typeof raw.single_price === "number" ? [{ label: "single", price: raw.single_price }] : []),
        ...rows(raw.room_prices),
      ].map((r) => {
        const currency = (str(r.currency) || str(raw.currency) || trip.currency || "MNT").toUpperCase();
        return { label: str(r.label) || str(r.room_type) || "room", currency, fare: money(r, currency, "adult") };
      }),
      availability: (scoped.dates.length ? scoped.dates : baseDates).map((date) => ({ date, ...departureAvailability(trip, date, source === "base" ? {} : raw, now) })),
      discount: source === "discount" ? discountInfo(raw, now) : null,
    };
  });
}

/** "1,2–1,4 М" and "1.2-1.4 м" are one condition: case, spaces, dashes and decimal marks evened out. */
export function conditionKey(condition: string | null): string {
  return (condition || "").normalize("NFKC").toLocaleLowerCase().replace(/[‐-―−]/g, "-").replace(/(\d)[.,](\d)/g, "$1.$2").replace(/\s+/g, " ").trim();
}
/** Fares of one passenger that differ only by a stated condition (height, bed) at different prices. */
function conditionsDecideFare(entries: NormalizedPassengerFare[]): boolean {
  return unique(entries.map((f) => conditionKey(f.condition))).length > 1 && !entries.every((f) => sameFare(f.fare, entries[0].fare));
}
function needs(field: OfferSelectionField, reason: string, options: string[] = []): TripOfferResult {
  return { status: "needs_selection", reason, fields: [field], options: unique(options) };
}
function conflict(issues: string[]): TripOfferResult { return { status: "conflict", reason: "catalog_contradiction", issues: unique(issues) }; }
function sameFare(a: OfferFare, b: OfferFare): boolean { return JSON.stringify(a) === JSON.stringify(b); }
function multiply(fare: OfferFare, count: number): OfferFare {
  if (fare.kind === "exact") return { kind: "exact", amount: fare.amount * count };
  if (fare.kind === "range") return { kind: "range", min: fare.min * count, max: fare.max * count };
  return fare;
}
function sum(fares: OfferFare[]): OfferFare {
  let min = 0, max = 0;
  for (const fare of fares) {
    if (fare.kind === "unknown") return fare;
    min += fare.kind === "range" ? fare.min : fare.amount;
    max += fare.kind === "range" ? fare.max : fare.amount;
  }
  return min !== max ? { kind: "range", min, max } : min === 0 ? { kind: "free", amount: 0 } : { kind: "exact", amount: min };
}

function covers(band: OfferAgeBand, passenger: PassengerSelection): boolean | null {
  if (band.unit === "birth_year") return passenger.birthYear === undefined ? null : passenger.birthYear >= band.min && passenger.birthYear <= band.max;
  if (passenger.age === undefined) return null;
  const months = passenger.age * (passenger.ageUnit === "month" ? 1 : 12);
  return months >= band.min && (band.maxExclusive === null || months < band.maxExclusive);
}

/**
 * The fares of a trip that sorts its children by birth year, for a child whose age was said: 13 today was born this year
 * less 13, or the year before. Both years in one tier is that tier; both before every tier is the adult fare; "unsure"
 * when the two years fall on different sides of a line.
 */
function faresByBirthYear(fares: NormalizedPassengerFare[], passenger: PassengerSelection, now: Date): NormalizedPassengerFare[] | "unsure" | null {
  const tiers = fares.filter((fare) => fare.ageBand?.unit === "birth_year");
  if (!tiers.length || passenger.age === undefined || passenger.ageUnit === "month") return null;
  // A birth year the customer typed is the one year; an age leaves two.
  const latest = passenger.birthYear ?? Number(now.toISOString().slice(0, 4)) - Math.floor(passenger.age);
  const [older, younger] = [passenger.birthYear ?? latest - 1, latest].map((birthYear) => tiers.filter((fare) => covers(fare.ageBand!, { count: 1, birthYear })));
  if (older.length && older.every((fare) => younger.includes(fare)) && younger.length === older.length) return older;
  const oldest = Math.min(...tiers.map((fare) => fare.ageBand!.min));
  const adults = latest < oldest ? fares.filter((fare) => fare.kind === "adult" && fare.ageBand?.unit !== "birth_year") : [];
  return adults.length ? adults : "unsure";
}

/**
 * Precedence is per passenger: modern groups > legacy groups > base; within a
 * source, scoped date/package/hotel rows win, then passenger bands > summaries.
 * Active unconditional or explicitly confirmed discounts override regular fares.
 * Null/placeholder fields may inherit; an explicit unknown passenger band may not.
 */
function resolve(trip: TravelTrip, selection: TripOfferSelection, now: Date, displayOnly: boolean, undated = false): TripOfferResult {
  if (selection.tripId && selection.tripId !== trip.id) return { status: "missing", reason: "trip_selection_mismatch" };
  const packageId = selection.packageId || selection.package;
  const offers = normalizeTripOffers(trip, now);
  const regular = offers.filter((o) => o.source !== "discount");
  const dates = unique(regular.flatMap((o) => o.dates)).sort();
  // Undated (display only): the rows and base fares of a schedule with no calendar date
  // ("Ням гараг бүр"); no departure is resolved, so no availability is either.
  let date = undated ? "" : str(selection.date);
  let baseAvailability: OfferAvailability = { status: "unknown", seatsLeft: null };
  if (!undated) {
    if (date && !validIso(date)) {
      const parsed = parseTripDepartureDateText(date, now);
      const matches = hasYear(date) ? parsed : unique(parsed.flatMap((d) => dates.filter((known) => known.slice(5) === d.slice(5))));
      if (!matches.length) return { status: "missing", reason: "invalid_departure_date" };
      if (matches.length > 1) return needs("date", "departure_year_required", matches);
      date = matches[0];
    }
    if (!date) {
      const future = displayOnly ? dates : dates.filter((d) => d >= today(now));
      if (!dates.length) return { status: "missing", reason: "departure_date_missing" };
      if (!future.length) return { status: "unavailable", reason: "departed", date: null };
      if (future.length > 1) return needs("date", "departure_required", future);
      date = future[0];
    }
    if (!displayOnly && date < today(now)) return { status: "unavailable", reason: "departed", date };
    if (!dates.includes(date)) return { status: "unavailable", reason: "departure_not_offered", date };
    baseAvailability = offers[0].availability.find((a) => a.date === date) || departureAvailability(trip, date, {}, now);
    if (baseAvailability.status === "conflict") return conflict(["departure_availability_conflict"]);
    if (!displayOnly && !["open", "unknown"].includes(baseAvailability.status)) return { status: "unavailable", reason: baseAvailability.status, date, availability: baseAvailability };
  }
  // A row whose dates are text the calendar cannot place ("Баасан гараг болгон") belongs to the undated view only.
  const appliesOn = (o: CanonicalTripOffer) => undated ? o.dates.length === 0 : !o.dateScoped || o.dates.includes(date);
  let candidates = regular.filter(appliesOn);
  // A supplied package limits the hotel choices to hotels that sell it.
  if (packageId) {
    if (!candidates.some(offer => offer.packageId === packageId)) return { status: "unavailable", reason: "package_not_offered", date };
    candidates = candidates.filter(offer => !offer.packageId || offer.packageId === packageId);
  }
  // Accommodation text does not create selectable hotel packages, but a
  // customer repeating that exact accommodation must not invalidate the fare.
  const accommodationHotel = selection.hotel && !selection.hotelId && key(selection.hotel) === key(trip.hotel)
    && regular.every((offer) => !offer.hotel && !offer.hotelId) ? str(trip.hotel) : null;
  if ((selection.hotel || selection.hotelId) && !accommodationHotel) {
    const hotel = key(selection.hotel);
    const matches = (o: CanonicalTripOffer) => (!hotel || key(o.hotel) === hotel || key(o.hotelId) === hotel) && (!selection.hotelId || o.hotelId === selection.hotelId);
    if (!candidates.some(matches)) return { status: "unavailable", reason: "hotel_not_offered", date };
    candidates = candidates.filter((o) => (!o.hotel && !o.hotelId) || matches(o));
  } else {
    const hotels = unique(candidates.filter((o) => o.source !== "base").map((o) => o.hotelId || o.hotel).filter((h): h is string => Boolean(h)));
    if (hotels.length > 1) return needs("hotel", "hotel_required", hotels.map((identity) => {
      const offer = candidates.find((o) => (o.hotelId || o.hotel) === identity)!;
      const sameNameIds = unique(candidates.filter((o) => key(o.hotel) === key(offer.hotel)).map((o) => o.hotelId));
      return offer.hotel && sameNameIds.length <= 1 ? offer.hotel : identity;
    }));
    if (hotels.length === 1) candidates = candidates.filter((o) => !o.hotel && !o.hotelId || (o.hotelId || o.hotel) === hotels[0]);
  }
  const packages = unique(candidates.map((o) => o.packageId).filter((p): p is string => Boolean(p)));
  if (packageId) {
    if (!packages.includes(packageId)) return { status: "unavailable", reason: "package_not_offered", date };
    candidates = candidates.filter((o) => !o.packageId || o.packageId === packageId);
  } else if (packages.length > 1) return needs("package", "package_required", packages);
  const discounts = offers.filter((o) => o.source === "discount" && appliesOn(o) && (!o.hotel || candidates.some((c) => key(c.hotel) === key(o.hotel))) && (!o.packageId || candidates.some((c) => c.packageId === o.packageId)));
  if (selection.discountId) {
    const discount = discounts.find((o) => o.id === selection.discountId);
    if (!discount) return { status: "missing", reason: "discount_not_offered" };
    if (!discount.discount?.active) return { status: "unavailable", reason: "discount_expired_or_not_started", date };
    if (discount.discount.condition && !selection.confirmedDiscountConditions?.includes(discount.discount.condition)) return needs("discount_condition", "discount_condition_required", [discount.discount.condition]);
    candidates.push(discount);
  } else candidates.push(...discounts.filter((o) => o.discount?.active && !o.discount.condition));
  const issues = candidates.flatMap((o) => o.issues);
  if (issues.length) return conflict(issues);
  const scopedAvailability = undated ? [] : candidates.filter((o) => o.source !== "base").flatMap((o) => o.availability.filter((a) => a.date === date));
  if (scopedAvailability.some((a) => a.status === "conflict")) return conflict(["departure_availability_conflict"]);
  const closed = scopedAvailability.find((a) => !["open", "unknown"].includes(a.status));
  if (closed && !displayOnly) return { status: "unavailable", reason: closed.status, date, availability: closed };
  const selectedAvailability = closed || scopedAvailability.find((a) => a.seatsLeft !== null) || baseAvailability;
  if (unique(scopedAvailability.map((a) => a.seatsLeft).filter((n) => n !== null)).length > 1) return conflict(["departure_seat_count_conflict"]);
  const rank = (fare: NormalizedPassengerFare): number => {
    const offer = candidates.find((o) => o.id === fare.sourceOfferId)!;
    return SOURCE_PRIORITY[offer.source] * 100 + Number(offer.dateScoped) * 20 + Number(Boolean(offer.hotel || offer.hotelId || offer.packageId)) * 10 + fare.priority;
  };
  const allFares = candidates.flatMap((o) => o.fares);
  const effective: NormalizedPassengerFare[] = [];
  for (const kind of KINDS) {
    const entries = allFares.filter((f) => f.kind === kind);
    const usable = entries.filter((f) => f.fare.kind !== "unknown" || f.priority > 0 || f.issues.length > 0);
    if (!usable.length) continue;
    const max = Math.max(...usable.map(rank));
    const top = usable.filter((f) => rank(f) === max);
    // One date-sale fare over several regular fares of the kind: only the tier it replaces is on sale.
    const sale = top.length === 1 && top[0].replaces ? top[0] : null;
    const lower = sale ? usable.filter((f) => rank(f) < max) : [];
    const regular = lower.length ? lower.filter((f) => rank(f) === Math.max(...lower.map(rank))) : [];
    if (sale && regular.length > 1 && regular.some((f) => f.fare.kind === "exact" && f.fare.amount === sale.replaces)) {
      effective.push(...regular.map((f) => (f.fare.kind === "exact" && f.fare.amount === sale.replaces ? { ...f, fare: sale.fare, sourceOfferId: sale.sourceOfferId } : f)));
      continue;
    }
    effective.push(...top);
  }
  if (effective.some((f) => f.issues.length)) return conflict(effective.flatMap((f) => f.issues));
  const prices: ResolvedTripOffer["prices"] = {};
  for (const kind of KINDS) {
    const entries = effective.filter((f) => f.kind === kind);
    if (entries.length) prices[kind] = entries.every((f) => sameFare(f.fare, entries[0].fare)) ? entries[0].fare : unknownFare("passenger_age_required");
    // Identical age/category scopes with different prices are contradictory,
    // even when the caller only requested a fare card. Two labels stating
    // different conditions ("1,2–1,4 м" / "1,2 м доош") are two fares, not one.
    for (const entry of entries) if (entries.some((other) => JSON.stringify(entry.ageBand) === JSON.stringify(other.ageBand) && conditionKey(entry.condition) === conditionKey(other.condition) && !sameFare(entry.fare, other.fare))) return conflict([`${kind}_fare_conflict`]);
  }
  const passengerPrices: ResolvedPassengerPrice[] = [];
  for (const passenger of selection.passengers || []) {
    if (!Number.isInteger(passenger.count) || passenger.count <= 0 || passenger.age !== undefined && (!Number.isFinite(passenger.age) || passenger.age < 0) || passenger.birthYear !== undefined && (!Number.isInteger(passenger.birthYear) || date !== "" && passenger.birthYear > Number(date.slice(0, 4)))) return { status: "missing", reason: "invalid_passenger_selection" };
    let entries: NormalizedPassengerFare[];
    if (passenger.age !== undefined || passenger.birthYear !== undefined) {
      const born = faresByBirthYear(effective, passenger, now);
      if (born === "unsure") return needs("passengers", "passenger_birth_year_required", unique(effective.flatMap((f) => f.ageBand?.unit === "birth_year" && f.ageRange ? [f.ageRange] : [])));
      const matched = born ?? effective.filter((f) => f.ageBand && covers(f.ageBand, passenger) === true);
      const classified = KINDS.filter((kind) => {
        const band = ageBand(str(row(trip.extra?.age_rules)[kind]));
        return band && covers(band, passenger) === true;
      });
      const matchedKinds = unique([...matched.map((f) => f.kind), ...classified]);
      if (matchedKinds.length > 1) return conflict(["overlapping_passenger_age_categories"]);
      if (matched.length) entries = matched;
      else if (classified.length === 1) entries = effective.filter((f) => f.kind === classified[0] && !f.ageBand);
      else if (passenger.kind && !effective.some((f) => f.kind === passenger.kind && f.ageBand) && !str(row(trip.extra?.age_rules)[passenger.kind])) entries = effective.filter((f) => f.kind === passenger.kind && !f.ageBand);
      else return needs("passengers", "passenger_age_band_missing", effective.map((f) => f.ageRange || f.condition || f.kind));
      // An age cannot choose between a height fare and a no-bed fare, and a reply naming the
      // condition cannot be carried yet: staff quote it (hand-off with a lead, as before).
      if (!matched.length && conditionsDecideFare(entries)) return conflict([`${entries[0].kind}_fare_conflict`]);
    } else {
      if (!passenger.kind) return needs("passengers", "passenger_kind_required", KINDS);
      entries = effective.filter((f) => f.kind === passenger.kind);
      if (entries.some((f) => f.ageBand?.unit === "birth_year")) return needs("passengers", "passenger_birth_year_required", entries.map((f) => f.ageRange || f.kind));
      if (unique(entries.map((f) => f.ageRange)).length > 1) return needs("passengers", "passenger_age_required", entries.map((f) => f.ageRange || f.condition || f.kind));
      if (conditionsDecideFare(entries)) return conflict([`${passenger.kind}_fare_conflict`]);
    }
    if (!entries.length) return { status: "missing", reason: "passenger_fare_missing" };
    const max = Math.max(...entries.map(rank));
    entries = entries.filter((f) => rank(f) === max);
    if (!entries.every((f) => f.kind === entries[0].kind && f.currency === entries[0].currency && sameFare(f.fare, entries[0].fare))) return conflict(["passenger_fare_conflict"]);
    const chosen = entries[0];
    if (chosen.fare.kind === "unknown") return { status: "missing", reason: chosen.fare.reason };
    passengerPrices.push({ kind: chosen.kind, age: passenger.age ?? null, ageUnit: passenger.ageUnit || "year", count: passenger.count, fare: chosen.fare, lineTotal: multiply(chosen.fare, passenger.count), sourceOfferId: chosen.sourceOfferId, ageRange: chosen.ageRange, condition: chosen.condition });
  }
  if (!effective.some((f) => f.fare.kind !== "unknown")) return { status: "missing", reason: "fare_missing" };
  if (unique(effective.map((f) => f.currency)).length > 1) return conflict(["fare_currency_conflict"]);
  const count = passengerPrices.reduce((n, p) => n + p.count, 0);
  if (!displayOnly && selectedAvailability.seatsLeft !== null && count > selectedAvailability.seatsLeft) return { status: "unavailable", reason: "insufficient_seats", date, availability: selectedAvailability };
  const primary = [...candidates].sort((a, b) => SOURCE_PRIORITY[b.source] - SOURCE_PRIORITY[a.source])[0];
  const hotelOffer = candidates.find((o) => o.hotel || o.hotelId);
  return { status: "ready", offer: {
    id: primary.id, tripId: trip.id, date, hotel: hotelOffer?.hotel || accommodationHotel || null, hotelId: hotelOffer?.hotelId || null,
    packageId: candidates.find((o) => o.packageId)?.packageId || null,
    currency: effective[0].currency, prices, fares: effective, passengerPrices,
    total: passengerPrices.length ? sum(passengerPrices.map((p) => p.lineTotal)) : null,
    availability: { status: selectedAvailability.status, seatsLeft: selectedAvailability.seatsLeft, ...(selectedAvailability.low ? { low: true } : {}) }, sourceOfferIds: unique(effective.map((f) => f.sourceOfferId)),
    conditions: unique(candidates.flatMap((o) => o.discount?.condition ? [o.discount.condition] : [])),
  } };
}

export function resolveTripOffer(trip: TravelTrip, selection: TripOfferSelection = {}, now = new Date()): TripOfferResult {
  return resolve(trip, selection, now, false);
}

/** Catalog projection only: ready means fares resolved, and availability may
 * still be closed. Booking callers must use resolveTripOffer instead. */
export function resolveTripOfferFareCard(trip: TravelTrip, selection: TripOfferSelection = {}, now = new Date()): TripOfferResult {
  return resolve(trip, selection, now, true);
}

/**
 * The fares of a trip the calendar cannot date ("Ням гараг бүр" with no website departures):
 * the base fares and the rows without calendar dates, by the same precedence as a dated card.
 * Display only — it resolves no departure, so it is never a booking, seat or total assertion.
 * The offer's date is "". Callers use it only when no regular offer has a calendar date.
 */
export function resolveUndatedFareCard(trip: TravelTrip, selection: TripOfferSummarySelection = {}, now = new Date()): TripOfferResult {
  return resolve(trip, { ...selection, date: null, passengers: [] }, now, true, true);
}

/**
 * The lowest adult fare the trip really sells on the given departures (or on any coming, still open one): the
 * "from" price a list shows when one date is sold at several hotels or packages (2026-12-05: «ХАЙНАН – САНЬЯА
 * АЯЛАЛ-Лхагва» was listed with no price at all, though every one of its rows had one). Only exact adult fares of
 * dated rows, on dates that are not closed; null when there is none.
 */
export function lowestAdultFareFrom(trip: TravelTrip, dates: string[] | null, now = new Date()): { amount: number; currency: string } | null {
  const today = ymdIn(now);
  const wanted = dates && dates.length ? new Set(dates) : null;
  let best: { amount: number; currency: string } | null = null;
  // The adult fare each (date, hotel, package) is sold at: two different fares for the same one is a data conflict, and
  // a "from" price over a conflict could be the wrong row — no price then, as before.
  const seen = new Map<string, number>();
  const offers = normalizeTripOffers(trip, now);
  // Price rows replace the trip's own figure on their days. A day no row prices is sold at the trip's own fare, as the
  // answer for that day says (one dearer holiday row made a list say a higher «-аас» price than the other days have).
  // A row without dates prices the whole trip.
  const rows = offers.filter((offer) => offer.source === "price_group");
  const undatedRow = rows.some((offer) => !offer.dates.length);
  const rowDates = new Set(rows.flatMap((offer) => offer.dates));
  for (const offer of offers) {
    // A discount is conditional (pay by a deadline, a group): never the trip's "from" price.
    if (offer.source === "discount") continue;
    const closed = new Set(offer.availability.filter((row) => !["open", "unknown"].includes(row.status)).map((row) => row.date));
    const sold = offer.dates.filter((date) => date >= today && !closed.has(date) && (!wanted || wanted.has(date))
      && (offer.source === "price_group" || !(undatedRow || rowDates.has(date))));
    if (!sold.length) continue;
    for (const fare of offer.fares) {
      if (fare.kind !== "adult" || fare.fare.kind !== "exact" || fare.fare.amount <= 0) continue;
      for (const date of sold) {
        const key = `${date}|${offer.hotel ?? ""}|${offer.packageId ?? ""}`;
        const before = seen.get(key);
        if (before !== undefined && before !== fare.fare.amount) return null;
        seen.set(key, fare.fare.amount);
      }
      if (!best || fare.fare.amount < best.amount) best = { amount: fare.fare.amount, currency: offer.currency };
    }
  }
  return best;
}

const ymdIn = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ulaanbaatar", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/** An undated price overview, never a booking/availability/total assertion. */
export function summarizeTripOfferPrices(trip: TravelTrip, selection: TripOfferSummarySelection = {}, now = new Date()): TripOfferPriceSummary {
  const dates = unique(normalizeTripOffers(trip, now).filter((offer) => offer.source !== "discount").flatMap((offer) => offer.dates)).filter((date) => date >= today(now)).sort();
  if (!dates.length) return { status: "missing", reason: "future_departure_date_missing" };
  const cards: ResolvedTripOffer[] = [];
  for (const date of dates) {
    const result = resolveTripOfferFareCard(trip, { ...selection, date, passengers: [] }, now);
    if (result.status !== "ready") return result;
    cards.push(result.offer);
  }
  const signature = (card: ResolvedTripOffer) => JSON.stringify({
    hotel: key(card.hotel), hotelId: card.hotelId, packageId: card.packageId, currency: card.currency,
    conditions: [...card.conditions].sort(),
    fares: unique(card.fares.map((fare) => JSON.stringify({ kind: fare.kind, ageRange: fare.ageRange, condition: fare.condition, ageBand: fare.ageBand, fare: fare.fare, currency: fare.currency }))).sort(),
  });
  if (unique(cards.map(signature)).length > 1) return { status: "needs_selection", reason: "departure_offers_differ", fields: ["date"], options: dates };
  const first = cards[0];
  return { status: "ready", summary: {
    dates, hotel: first.hotel, hotelId: first.hotelId, packageId: first.packageId, currency: first.currency,
    prices: first.prices, fares: first.fares, conditions: first.conditions,
    sourceOfferIds: unique(cards.flatMap((card) => card.sourceOfferIds)),
  } };
}

function renderFare(fare: OfferFare, currency: string): string {
  const money = (n: number) => `${n.toLocaleString("mn-MN")}${currency === "MNT" ? "₮" : ` ${currency}`}`;
  if (fare.kind === "unknown") return "Үнэ баталгаажаагүй";
  if (fare.kind === "free") return "Үнэгүй";
  return fare.kind === "range" ? `${money(fare.min)} - ${money(fare.max)}` : money(fare.amount);
}

/** Returns no customer price text for a failed or incomplete selection. */
export function renderTripOfferReply(result: TripOfferResult, options: { fareKinds?: PassengerKind[]; showTotal?: boolean } = {}): string | null {
  if (result.status !== "ready") return null;
  const { offer } = result;
  const labels = { adult: "Том хүн", child: "Хүүхэд", infant: "Нярай" };
  const lines = [customerDate(offer.date), offer.hotel, offer.packageId].filter(Boolean) as string[];
  if (offer.passengerPrices.length) {
    // Children given one by one ("6 болон 2 насны") at the same fare are one line with their
    // count: two identical "x 1" lines collapsed into one and the total no longer added up.
    const rows = new Map<string, number>();
    for (const p of offer.passengerPrices) {
      const scope = [p.ageRange, p.condition].filter(Boolean).join(", ");
      // An infant with no infant fare: said plainly (infantFareAsk.ts); the total leaves it out.
      const fareText = p.kind === "infant" && p.fare.kind === "unknown" ? INFANT_FARE_ASK : renderFare(p.fare, offer.currency);
      const key = `${labels[p.kind]}${scope ? ` (${scope})` : ""}\u0000${fareText}`;
      rows.set(key, (rows.get(key) || 0) + p.count);
    }
    for (const [key, count] of rows) {
      const [label, fare] = key.split("\u0000");
      lines.push(`${label} x ${count}: ${fare}`);
    }
  } else for (const f of offer.fares.filter((fare) => !options.fareKinds?.length || options.fareKinds.includes(fare.kind))) {
    // The same fare listed twice, once bare and once with its age band ("Хүүхэд: 2,590,000₮"
    // beside "Хүүхэд (2-11 нас): 2,590,000₮"), reads as two prices: keep the one with the band.
    const bareTwin = !f.ageRange && !f.condition && offer.fares.some((other) => other !== f && other.kind === f.kind && (other.ageRange || other.condition)
      && renderFare(other.fare, offer.currency) === renderFare(f.fare, offer.currency));
    if (bareTwin) continue;
    const scope = [f.ageRange, f.condition].filter(Boolean).join(", ");
    if (f.fare.kind !== "unknown") lines.push(`${labels[f.kind]}${scope ? ` (${scope})` : ""}: ${renderFare(f.fare, offer.currency)}`);
  }
  // No infant fare: «Нярай: тодруулж мэдээлэл аваарай» beside the others, or alone when only the infant was asked.
  const infantKnown = offer.fares.some((fare) => fare.kind === "infant" && fare.fare.kind !== "unknown");
  const infantWanted = !options.fareKinds?.length || options.fareKinds.includes("infant");
  const faresShown = lines.some((line) => /^(?:Том хүн|Хүүхэд)/u.test(line));
  if (!offer.passengerPrices.length && !infantKnown && infantWanted && (faresShown || options.fareKinds?.includes("infant"))) lines.push(`${labels.infant}: ${INFANT_FARE_ASK}`);
  const askedInfantOnly = Boolean(options.fareKinds?.length) && options.fareKinds!.every((kind) => kind === "infant");
  if (!offer.passengerPrices.length && options.fareKinds?.length && !askedInfantOnly && !offer.fares.some((fare) => options.fareKinds!.includes(fare.kind) && fare.fare.kind !== "unknown")) return null;
  if (offer.total && options.showTotal !== false) lines.push(`Нийт: ${renderFare(offer.total, offer.currency)}`);
  lines.push(...offer.conditions);
  return unique(lines).join("\n");
}
