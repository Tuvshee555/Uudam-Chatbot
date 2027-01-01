/**
 * Trip matching/search core for the fast-path reply layer: normalizes user
 * text (incl. phonetic Latin transliteration for typed-in-English Mongolian),
 * scores trips against a query, and resolves which trip(s) a message is about.
 */

import { readableTripName } from "./tripNameText";
import { commaMonthDays, filterFutureDepartureDates, requestedDepartureScope, sortDepartureDatesForDisplay, weeklyScheduleRunsOn, type ResolvedDepartureDate } from "./travelDates";
import { isAttributeWord } from "./travelModeWords";
import { asksLandOrFlight } from "./wayOfTravel";
import { withBookableDepartureDates } from "./departureAvailability";
import { withPricedDepartureDates } from "./pricedDepartureDates";
import { repairBirthYearAgeBands } from "./birthYearAgeBands";
import { getPosterPdfPublicUrl, isUsableStoredPdfUrl } from "./poster/pdfUrl";
import type { TravelTrip } from "./travelOps";
import { isNoTripText } from "./customerTurn";
import { withoutHolidayNames } from "./holidayCalendar";
import { publishedTripWebsiteLink, storedWebsiteTripSlug, tripsForWebsiteReference, websiteTripLinksInText } from "./bookingWebsite";
import { aliasOccursInQuery } from "./aliasMatch";
import { detectTransportType, type ItineraryDay } from "./tripTransitDays";
import { countryWithoutFree, placeSettlesFree } from "./freeTrips";
import { isRouteOnly, withoutFreeWord } from "./programmeFacts";

/**
 * Returns a copy of the trip with past departure dates stripped, so every
 * fast-path reply quotes only current schedules. Recurring/flexible date
 * text ("Пүрэв гараг бүр") is always kept — only verifiably past calendar
 * dates are dropped. A stale trip whose dates are ALL past ends up with an
 * empty list, which the reply builders already treat as "no known dates".
 *
 * Prefers the trip's write-time resolved ISO map (extra.departure_dates_resolved)
 * so a genuine next-season date is not filtered as past; falls back to text
 * parsing when the map is absent (existing trips behave exactly as before).
 */
export function withFutureDepartureDates(trip: TravelTrip, now = new Date()): TravelTrip {
  const dates = trip.departure_dates || [];
  const resolved = ((trip.extra || {}) as Record<string, unknown>)
    .departure_dates_resolved as ResolvedDepartureDate[] | undefined;
  const filtered = sortDepartureDatesForDisplay(filterFutureDepartureDates(dates, now, resolved), now, resolved);
  if (filtered.length === dates.length && filtered.every((date, index) => date === dates[index])) return trip;
  return { ...trip, departure_dates: filtered };
}

export type DepartureDateGroup = {
  label?: string | null;
  dates?: string[];
  adult_price?: number | null;
  child_price?: number | null;
  infant_price?: number | null;
  notes?: string | null;
};

export type TripMatch = {
  trip: TravelTrip;
  matchedWords: string[];
  keywordCoverage: number;
  score: number;
};

export type MonthDay = {
  month: number;
  day: number;
};

export type CombinedDatePriceMatch = {
  trip: TravelTrip;
  matchType: "adult" | "child" | "infant" | "passenger" | "discount" | "date_only";
  score: number;
  priceDiff: number;
  matchedPrice: number | null;
  group: Record<string, unknown> | DepartureDateGroup | null;
};

export type ProgramAsset = {
  type: "id" | "url";
  value: string;
};

export type TripProgramReplyResult = {
  reply: string;
  trip: TravelTrip | null;
  brochure: ProgramAsset | null;
  mediaUrls: string[];
};

export type TripResolution =
  | { status: "verified"; trip: TravelTrip; candidates: TravelTrip[] }
  | { status: "ambiguous"; trip: null; candidates: TravelTrip[] }
  | { status: "not_found"; trip: null; candidates: [] };

export const DISCOUNT_KEYWORDS_MN = ["хямдрал", "хямдралтай", "хөнгөлөлт", "тусгай", "урамшуулал", "промо"];
export const DISCOUNT_KEYWORDS_EN = ["discount", "promo", "promotion", "special", "deal", "offer", "sale"];

import {
  DAY_COUNT_WORD,
  GENERIC_REQUEST_WORDS,
  GENERIC_ROUTE_WORDS,
  PROGRAM_QUERY_SIGNALS,
  STRUCTURED_QUERY_SIGNALS,
  isCaseSuffixedForm,
  keywordTokens,
  normText,
  phoneticKeywordTokens,
  phoneticLatinText,
  phoneticTokenMatches,
  unique,
} from "./travelTextNorm";

export {
  isGenericConfirmationText,
  keywordTokens,
  normText,
  phoneticKeywordTokens,
  phoneticLatinText,
  unique,
} from "./travelTextNorm";

export function uniqueMonthDays(values: MonthDay[]) {
  const seen = new Set<string>();
  const result: MonthDay[] = [];
  for (const value of values) {
    const key = `${value.month}-${value.day}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

export function formatMoney(value: number | null, currency: string) {
  if (typeof value !== "number") return null;
  const formatted = value.toLocaleString("mn-MN");
  const suffix = currency === "MNT" || !currency ? "₮" : ` ${currency}`;
  return `${formatted}${suffix}`;
}

export function getPriceGroups(trip: TravelTrip): DepartureDateGroup[] {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  const groups = extra.departure_date_groups;
  return Array.isArray(groups) ? (groups as DepartureDateGroup[]) : [];
}

export function getTripLooseField(trip: TravelTrip, key: string): unknown {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  if (key in extra) return extra[key];
  const record = trip as unknown as Record<string, unknown>;
  return record[key];
}

export function getAliases(trip: TravelTrip): string[] {
  const raw = getTripLooseField(trip, "aliases");
  return Array.isArray(raw) ? (raw as string[]).filter(Boolean) : [];
}

/**
 * True when a 0₮ fare for `target` is a documented free tier, not a gap in the
 * extracted data. Every trip observed with a 0 fare also carries a
 * `child_rules`/`child_price_rules` entry with `note: "Үнэгүй"` for that same
 * seat — the extraction pipeline records "free" as an explicit note next to a
 * literal 0, not as a distinct sentinel, so this is the one place that
 * information survives to be checked.
 *
 * Deliberately narrow: only INFANTS are ever free in this catalog (agency
 * policy — a 12-year-old "хүүхэд" tier is never free even if some import left
 * it at 0). A rule counts as infant-shaped when its label says so, or its age
 * text is in months ("сар"), or a 0-N years span with N<=3, or a birth-year
 * span whose oldest age this year is <=3 — matching the three real shapes seen
 * in the catalog ("0-23 сар", "0-2 нас", "2024-2026 он").
 */
/**
 * Whether an age_range/label describes an INFANT (0-3ish), the only bucket the
 * agency ever waives — checked independently of whatever label the extraction
 * happened to attach. Real catalog data has a "Хүүхэд" (child) label misapplied
 * to a genuine infant tier (age_range "2024-2026 он", i.e. 0-2 years old this
 * year) sitting alongside a real, non-zero "Хүүхэд" child tier — so the label
 * alone is not trustworthy and the age must be checked directly.
 */
export function isInfantShapedAge(label: string, ageRange: string): boolean {
  if (label.includes("нярай") || label.includes("infant")) return true;
  if (/сар/.test(ageRange)) return true; // age given in months -> infant
  const yearsSpan = /(\d{1,2})\s*[-–]\s*(\d{1,2})\s*нас/.exec(ageRange);
  if (yearsSpan && Number(yearsSpan[1]) === 0 && Number(yearsSpan[2]) <= 3) return true;
  const birthYears = /(\d{4})\s*[-–]\s*(\d{4})/.exec(ageRange);
  if (birthYears) {
    const maxAge = new Date().getFullYear() - Number(birthYears[1]);
    if (maxAge >= 0 && maxAge <= 3) return true;
  }
  return false;
}

export function isDocumentedFreeFare(trip: TravelTrip, target: "child" | "infant"): boolean {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  const rules = [extra.child_rules, extra.child_price_rules]
    .flatMap((value) => (Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []));

  // A blanket "this passenger type is free" claim cannot coexist with a real,
  // positively-priced fare for that same type — if both are present, the 0
  // entry describes a NARROWER band (usually infants), not a free-for-all.
  //
  // This is the time-independent backstop for isInfantShapedAge, which reads
  // the current year: real data labels an infant tier by BIRTH YEARS
  // ("2024-2026 он"), so as those children age out the range stops looking
  // infant-shaped and the very same 0/"Үнэгүй" rule would silently flip into
  // "children are free" — handing out a real 1,111,111₮ child seat. Caught by a
  // clock-shift sweep landing in 2028; without this guard the bug was
  // invisible today and would have surfaced on its own years later.
  const hasCompetingPaidFare = rules.some((rule) => {
    if (typeof rule.price !== "number" || rule.price <= 0) return false;
    const label = normText(typeof rule.label === "string" ? rule.label : "");
    const ageRange = typeof rule.age_range === "string" ? rule.age_range : "";
    const infantShaped = isInfantShapedAge(label, ageRange);
    return target === "infant" ? infantShaped : !infantShaped;
  });
  if (hasCompetingPaidFare) return false;

  return rules.some((rule) => {
    if (typeof rule.price !== "number" || rule.price !== 0) return false;
    const note = normText(typeof rule.note === "string" ? rule.note : "");
    if (!note.includes("үнэгүй") && !note.includes("free")) return false;
    const label = normText(typeof rule.label === "string" ? rule.label : "");
    const ageRange = typeof rule.age_range === "string" ? rule.age_range : "";
    const infantShaped = isInfantShapedAge(label, ageRange);
    if (target === "infant") return infantShaped;
    // target === "child": must be labelled a child tier AND not actually an
    // infant tier that happened to get the "Хүүхэд" label — an infant-shaped
    // 0/free rule must never zero out a real, separately-priced child tier.
    return (label.includes("хүүхэд") || label.includes("child")) && !infantShaped;
  });
}

export function getStructuredPriceGroups(trip: TravelTrip): Array<Record<string, unknown>> {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  if (Array.isArray(extra.price_groups) && extra.price_groups.length > 0) {
    // Trip-level, not per-group: the "infants ride free" note in child_rules
    // is a blanket policy statement, not tied to a specific departure tier.
    const childFree = isDocumentedFreeFare(trip, "child");
    const infantFree = isDocumentedFreeFare(trip, "infant");
    return (extra.price_groups as Array<Record<string, unknown>>).map((group) => {
      const hasAdult = typeof group.adult_price === "number";
      const hasChild = typeof group.child_price === "number";
      const hasInfant = typeof group.infant_price === "number";
      // Malformed import: a group carrying ONLY an infant price (no adult/child) is
      // not a real tier. Rendered verbatim it drops the adult and child and shows
      // just the infant line. Backfill adult/child from the trip's base prices so
      // the customer still sees the full price. Well-formed groups pass untouched.
      const base = !hasAdult && !hasChild && hasInfant
        ? {
            ...group,
            adult_price: typeof trip.adult_price === "number" ? trip.adult_price : group.adult_price,
            child_price: typeof trip.child_price === "number" ? trip.child_price : group.child_price,
          }
        : group;
      if (!childFree && !infantFree) return base;
      return {
        ...base,
        ...(childFree ? { child_price_free: true } : {}),
        ...(infantFree ? { infant_price_free: true } : {}),
      };
    });
  }
  return [];
}

export function getStructuredDiscounts(trip: TravelTrip): Array<Record<string, unknown>> {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  if (Array.isArray(extra.discounts) && extra.discounts.length > 0) {
    return extra.discounts as Array<Record<string, unknown>>;
  }
  return [];
}

export function getTripSearchHaystack(trip: TravelTrip): string {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  const sections: string[] = [
    trip.route_name,
    trip.source_description || "",
    trip.notes || "",
    ...trip.departure_dates,
    ...getAliases(trip),
  ];

  const appendGroupText = (items: Array<Record<string, unknown> | DepartureDateGroup>) => {
    for (const item of items) {
      sections.push(...getGroupDateTexts(item));
      const record = item as Record<string, unknown>;
      for (const key of ["label", "note", "notes", "condition"]) {
        if (typeof record[key] === "string" && record[key].trim()) {
          sections.push(record[key] as string);
        }
      }
    }
  };

  appendGroupText(getStructuredPriceGroups(trip));
  appendGroupText(getStructuredDiscounts(trip));
  appendGroupText(getPriceGroups(trip));

  for (const key of ["child_rules", "room_prices"]) {
    const items = extra[key];
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      for (const value of Object.values(item as Record<string, unknown>)) {
        if (typeof value === "string" && value.trim()) sections.push(value);
      }
    }
  }

  return normText(sections.join(" "));
}

/**
 * Name + alias text only — deliberately excludes notes, departure dates and
 * price-group labels.
 *
 * `getTripSearchHaystack` folds all of those in, which is right for "does this
 * trip mention X at all" lookups but wrong for "is this one of the trips the
 * customer named". A formatted date label such as "8 сарын 6, 13-ны болон
 * 20-ны гаралт" puts the connector "болон" ("and") inside an unrelated trip's
 * haystack, so comparing "<аялал А> болон <аялал Б>" pulled in a third tour whose only
 * connection to the question was the word "and".
 */
/**
 * The part of a trip title that names the trip. Staff sometimes write an instruction into the title
 * ("<places> - ХАМТ ОЛНЫ ЗАХИАЛГА - 2026-12-15-с өмнөх өдрүүдэд хамт олны захиалга авна", live 2026-11-11):
 * a dash-separated segment with a date, a sentence verb or a booking label is a note, not the trip's
 * identity, and its everyday words ("хамт", "өдрүүд", "авна") must not make the trip match "Хоёулаа явна".
 * The customer still sees the full title; only matching ignores the note.
 */
const TITLE_NOTE_SEGMENT = /\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\s*(?:сарын|-?р\s+сарын)\s*\d{1,2}|захиалг|booking|(?:^|\s)\p{L}*(?:авна|авахгүй|болно|байна|явна|өгнө)(?=\s|$)/iu;
/**
 * Where a title's segments part: a spaced dash, or a dash glued to a date note («Бали арлын аялал-1 сарын 4»). The
 * glued one kept its note, so «Bali … 12 sarin» matched that note's «сарын» and that one trip was taken as certain over
 * the Bali trip that does leave in December (live 2026-12-05).
 */
const TITLE_SEGMENT_SPLIT = /(\s+[-–—]\s+|\s*[-–—]\s*(?=\d{1,2}\s*(?:сарын|-?р\s+сарын)))/u;
export function tripIdentityName(routeName: string): string {
  const name = String(routeName || "");
  // Pieces alternate: segment, separator, segment, ... (the separators are kept as typed).
  const pieces = name.split(TITLE_SEGMENT_SPLIT);
  if (pieces.length < 3) return name;
  let out = pieces[0];
  for (let index = 2; index < pieces.length; index += 2) {
    if (!TITLE_NOTE_SEGMENT.test(pieces[index])) out += pieces[index - 1] + pieces[index];
  }
  return out;
}

/**
 * The title with the digits of its staff-note segments (the ones tripIdentityName drops) replaced by "x":
 * "… нислэгтэй - 12 сарын 15, 20, 25" → "… нислэгтэй - xx сарын xx, xx, xx". Ordinary titles come back unchanged.
 */
export function tripTitleWithMaskedNote(routeName: string): string {
  const name = String(routeName || "");
  const pieces = name.split(TITLE_SEGMENT_SPLIT);
  if (pieces.length < 3) return name;
  return pieces.map((piece, index) => index >= 2 && index % 2 === 0 && TITLE_NOTE_SEGMENT.test(piece) ? piece.replace(/\d/g, "x") : piece).join("");
}

export function getTripNameHaystack(trip: TravelTrip): string {
  return normText([tripIdentityName(trip.route_name), ...getAliases(trip)].join(" "));
}

function tripSearchTokens(trip: TravelTrip): string[] {
  return unique([
    ...keywordTokens(tripIdentityName(trip.route_name)),
    ...getAliases(trip).flatMap((alias) => keywordTokens(alias)),
    ...keywordTokens(trip.category || ""),
    ...keywordTokens(trip.source_description || ""),
    ...keywordTokens(trip.notes || ""),
  ]);
}

function queryTripTokenCoveragePenalty(queryWords: string[], trip: TravelTrip): number {
  const candidateTokens = new Set(tripSearchTokens(trip));
  const meaningfulQueryWords = queryWords.filter((word) => word.length >= 4);
  const missing = meaningfulQueryWords.filter((word) => !candidateTokens.has(word));
  if (meaningfulQueryWords.length <= 1) return 0;
  if (missing.length === 0) return 0;
  return missing.length * 70;
}

export function matchScoreForPriceKind(kind: CombinedDatePriceMatch["matchType"]): number {
  switch (kind) {
    case "adult":
      return 100;
    case "child":
      return 90;
    case "infant":
      return 80;
    case "passenger":
      return 70;
    case "discount":
      return 60;
    default:
      return 10;
  }
}

export function getPriceValuesFromGroup(
  group: Record<string, unknown> | DepartureDateGroup,
  defaultAdultKind: "adult" | "discount",
): Array<{ kind: CombinedDatePriceMatch["matchType"]; value: number }> {
  const raw = group as Record<string, unknown>;
  const values: Array<{ kind: CombinedDatePriceMatch["matchType"]; value: number }> = [];

  const push = (kind: CombinedDatePriceMatch["matchType"], value: unknown) => {
    if (typeof value === "number" && Number.isFinite(value)) values.push({ kind, value });
  };

  push(defaultAdultKind, raw.adult_price);
  push("child", raw.child_price);
  push("infant", raw.infant_price);

  if (Array.isArray(raw.passenger_prices)) {
    for (const item of raw.passenger_prices) {
      if (!item || typeof item !== "object") continue;
      push("passenger", (item as Record<string, unknown>).price);
    }
  }

  return values;
}

type TripMatchOptions = {
  includeSoldOut?: boolean;
  includePaused?: boolean;
  /** Only for matching against a caller-supplied archived-only list — see buildArchivedTripNotice. */
  includeArchived?: boolean;
};

/**
 * A trip staff hid from customers (the admin's "Харагдах эсэх" off, extra.customer_visible ===
 * false): it is never offered, matched or quoted to a customer, whatever its status. The
 * knowledge text already left it out; the fast-path lists did not (2026-11-06).
 */
export function isHiddenFromCustomers(trip: TravelTrip): boolean {
  return trip.extra?.customer_visible === false;
}

/**
 * The trips a customer may be offered: every trip but the ones staff hid. Applied where the
 * customer catalogue is loaded (webhook), not in the matcher: the admin assistant finds trips
 * with the same matcher, and it must still find a hidden one (to show it again).
 */
export function withoutHiddenTrips<T extends TravelTrip>(trips: T[]): T[] {
  return trips.filter((trip) => !isHiddenFromCustomers(trip)).map(withReadableName);
}

/** Every customer path loads its trips above, so a name saved in ALL CAPS is never sent that way (tripNameText.ts). */
function withReadableName<T extends TravelTrip>(trip: T): T {
  const name = readableTripName(trip.route_name);
  return name === trip.route_name ? trip : { ...trip, route_name: name };
}

function canMatchTripStatus(trip: TravelTrip, options?: TripMatchOptions): boolean {
  if (trip.status === "active") return true;
  if (options?.includeArchived === true && trip.status === "archived") return true;
  if (options?.includeSoldOut === true && trip.status === "sold_out") return true;
  return options?.includePaused === true && trip.status === "paused";
}

function extractQueryMonthDays(text: string): MonthDay[] {
  const normalized = normText(text);
  const values: MonthDay[] = [];
  const push = (month: number, day: number) => {
    if (!Number.isInteger(month) || !Number.isInteger(day)) return;
    if (month < 1 || month > 12 || day < 1 || day > 31) return;
    values.push({ month, day });
  };

  const scope = requestedDepartureScope(text);
  // "1 сарын 2-10-ны хооронд": a span, not its first day. Read as 1/2 it singled out the one trip leaving that day
  // out of every trip leaving in the span. Two dates typed side by side ("10/28 11/3") still name departures.
  if (scope?.kind === "range" && /хооронд|хүртэл|hoorond|hurtel|дотор|dotor|сарын\s*\d{1,2}\s*[-–]\s*\d{1,2}(?!\d)/iu.test(text)) return [];
  if (scope?.kind === "dates" && scope.dates.length > 1) {
    for (const date of scope.dates) push(Number(date.slice(5, 7)), Number(date.slice(8, 10)));
  }

  for (const match of normalized.matchAll(/(\d{1,2})\s*(?:р\s*)?сар(?:ын)?\s*(\d{1,2})/g)) {
    push(Number(match[1]), Number(match[2]));
  }
  // Matched on the RAW text: normText turns "/" "." "-" into spaces, so running
  // this on `normalized` (as before) meant "10/28", "11/3" and "9-19" were never
  // recognised as dates — "<хот> аялал 10/28 11/3" got no date boost at all.
  for (const match of text.toLowerCase().matchAll(/(?<![\d./-])(\d{1,2})[./-](\d{1,2})(?![\d./-])/g)) {
    push(Number(match[1]), Number(match[2]));
  }
  // "11,19": the comma format is shared with the date parser (travelDates.ts). Only this format: reading every
  // format the parser knows would turn the two ends of a range into two dates.
  for (const { month, day } of commaMonthDays(text)) push(month, day);

  return uniqueMonthDays(values);
}

function textHasMonthDay(text: string, date: MonthDay): boolean {
  const normalized = normText(text);
  const month = String(date.month);
  const monthPadded = month.padStart(2, "0");
  const day = String(date.day);
  const dayPadded = day.padStart(2, "0");
  const variants = [
    `${month} сарын ${day}`,
    `${monthPadded} сарын ${day}`,
    `${month} сарын ${dayPadded}`,
    `${monthPadded} сарын ${dayPadded}`,
    `${month}/${day}`,
    `${monthPadded}/${day}`,
    `${month}/${dayPadded}`,
    `${monthPadded}/${dayPadded}`,
  ];
  // Whole numbers only: "1/10" (normalised "1 10") sat inside "2026 11 10", so a trip leaving 11/10 got the
  // date bonus for a customer asking about 1/10 and outranked every trip of the destination (live 2026-11-17).
  return variants.some((variant) => new RegExp(`(?<!\\d)${normText(variant).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\d)`).test(normalized));
}

export function tripHasMonthDay(trip: TravelTrip, date: MonthDay): boolean {
  const dateTexts = [
    ...trip.departure_dates,
    ...getStructuredPriceGroups(trip).flatMap(getGroupDateTexts),
    ...getStructuredDiscounts(trip).flatMap(getGroupDateTexts),
    ...getPriceGroups(trip).flatMap(getGroupDateTexts),
  ];
  return dateTexts.some((value) => textHasMonthDay(value, date));
}

function monthDaysIncludingIso(text: string): MonthDay[] {
  const values = [...extractQueryMonthDays(text)];
  for (const match of text.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)) {
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) values.push({ month, day });
  }
  return uniqueMonthDays(values);
}

// An infant band such as "0-23 \u043d\u0430\u0441" is a data-entry slip: every real infant
// band is in MONTHS ("0-23 \u0441\u0430\u0440"), and the trip data even labels the same fare
// "0-23 \u0421\u0410\u0420\u0422\u0410\u0419 \u041d\u042f\u0420\u0410\u0419". Read literally, "0-23 years" makes a 4-year-old an
// infant \u2014 the AI told a real customer exactly that. Only unambiguous upper
// bounds (18-24) are rewritten, so a genuine "0-2 \u043d\u0430\u0441" is left alone.
const INFANT_YEARS_SLIP = /^(\s*0\s*[-\u2013\u2014]\s*(?:1[89]|2[0-4])\s*)\u043d\u0430\u0441(\s*)$/i;

function fixInfantAgeUnit(value: unknown): unknown {
  return typeof value === "string" && INFANT_YEARS_SLIP.test(value)
    ? value.replace(INFANT_YEARS_SLIP, "$1\u0441\u0430\u0440$2")
    : value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sanitizeGroup(
  group: unknown,
  departureMonthDays: MonthDay[],
): unknown | null {
  if (!isRecord(group)) return group;
  let next: Record<string, unknown> = group;
  const set = (key: string, value: unknown) => {
    if (next === group) next = { ...group };
    next[key] = value;
  };

  if ("infant_age" in group) {
    const fixed = fixInfantAgeUnit(group.infant_age);
    if (fixed !== group.infant_age) set("infant_age", fixed);
  }
  if (Array.isArray(group.passenger_prices)) {
    let changed = false;
    const fixedList = group.passenger_prices.map((entry) => {
      if (!isRecord(entry)) return entry;
      const infantish = /\u043d\u044f\u0440\u0430\u0439|infant/i.test(String(entry.label ?? ""));
      const fixed = infantish ? fixInfantAgeUnit(entry.age_range) : entry.age_range;
      if (fixed === entry.age_range) return entry;
      changed = true;
      return { ...entry, age_range: fixed };
    });
    if (changed) set("passenger_prices", fixedList);
  }

  // A price group's dates that are not among the trip's real departure dates
  // are left over from an earlier schedule (the top-asked trip carried
  // "9 \u0441\u0430\u0440\u044b\u043d 19, 10 \u0441\u0430\u0440\u044b\u043d 10" while its only departure was 11 \u0441\u0430\u0440\u044b\u043d 19) and got
  // quoted next to the real dates. Only compared when the trip lists explicit
  // dates; weekly / "on demand" text has nothing to compare against.
  if (departureMonthDays.length > 0 && Array.isArray(group.dates) && group.dates.length > 0) {
    const kept = group.dates.filter((date) => {
      const parsed = monthDaysIncludingIso(String(date ?? ""));
      return (
        parsed.length === 0 ||
        parsed.some((md) =>
          departureMonthDays.some((dep) => dep.month === md.month && dep.day === md.day),
        )
      );
    });
    // Nothing of this group's schedule is a real departure any more: its prices
    // belong to departures that no longer exist (the <city>-<city> 10/29 trip
    // carried a "9 сарын 29" group at 1,111,111₮ while the current base price is
    // 1,111,111₮). Drop the whole group so the trip's own base prices win.
    if (kept.length === 0) return null;
    if (kept.length !== group.dates.length) {
      set("dates", kept);
      if ("display_dates" in group) set("display_dates", kept);
      set("label", kept.join(", "));
      if (Array.isArray(group.date_keys)) {
        set(
          "date_keys",
          kept.length === 0
            ? []
            : group.date_keys.filter((key) => {
                const parsed = monthDaysIncludingIso(String(key ?? ""));
                return (
                  parsed.length === 0 ||
                  parsed.some((md) =>
                    departureMonthDays.some((dep) => dep.month === md.month && dep.day === md.day),
                  )
                );
              }),
        );
      }
    }
  }
  return next;
}

/**
 * The customer-facing view of a trip. Fixes admin data-entry slips that would
 * otherwise reach customers as wrong facts (see fixInfantAgeUnit and
 * sanitizeGroup). Pure and never persisted: the admin still sees, and edits, the
 * data exactly as entered.
 */
export function sanitizeTripForCustomers(trip: TravelTrip): TravelTrip {
  trip = withPricedDepartureDates(withBookableDepartureDates(trip));
  if (!isRecord(trip.extra)) return trip;
  // "ХҮҮХЭД -2014-2015 ОН" saved as "14-20 нас" (see birthYearAgeBands.ts).
  const extra = repairBirthYearAgeBands(trip.extra);

  const departureMonthDays = uniqueMonthDays(
    (trip.departure_dates || []).flatMap((value) => monthDaysIncludingIso(String(value ?? ""))),
  );

  let nextExtra: Record<string, unknown> = extra;
  const setExtra = (key: string, value: unknown) => {
    if (nextExtra === extra) nextExtra = { ...extra };
    nextExtra[key] = value;
  };

  for (const key of ["price_groups", "departure_date_groups", "discount_groups"]) {
    const groups = extra[key];
    if (!Array.isArray(groups)) continue;
    const cleaned = groups
      .map((group) => sanitizeGroup(group, departureMonthDays))
      .filter((group) => group !== null);
    if (cleaned.length !== groups.length || cleaned.some((group, index) => group !== groups[index])) {
      setExtra(key, cleaned);
    }
  }

  if ("infant_age_range" in extra) {
    const fixed = fixInfantAgeUnit(extra.infant_age_range);
    if (fixed !== extra.infant_age_range) setExtra("infant_age_range", fixed);
  }
  if (isRecord(extra.age_rules) && "infant" in extra.age_rules) {
    const fixed = fixInfantAgeUnit(extra.age_rules.infant);
    if (fixed !== extra.age_rules.infant) setExtra("age_rules", { ...extra.age_rules, infant: fixed });
  }

  return nextExtra === trip.extra ? trip : { ...trip, extra: nextExtra };
}

type VocabularyEntry = { word: string; phonetic: string };
type CatalogVocabulary = { entries: VocabularyEntry[]; known: Set<string>; knownPhonetic: Set<string> };
const vocabularyCache = new WeakMap<TravelTrip[], CatalogVocabulary>();

/** Every word of every trip name and alias — the only "place list" the matcher knows. */
function catalogVocabulary(trips: TravelTrip[]): CatalogVocabulary {
  const cached = vocabularyCache.get(trips);
  if (cached) return cached;
  const names = trips.flatMap((trip) => [trip.route_name, ...getAliases(trip)]);
  const entries = unique(names.flatMap((name) => keywordTokens(name)))
    .filter((word) => !/\d/.test(word))
    .map((word) => {
      const phonetic = phoneticLatinText(word).replace(/\s+/g, "");
      return { word, phonetic };
    });
  const vocabulary = {
    entries,
    known: new Set(entries.map((entry) => entry.word)),
    knownPhonetic: new Set(entries.map((entry) => entry.phonetic)),
  };
  vocabularyCache.set(trips, vocabulary);
  return vocabulary;
}

function commonPrefixLength(a: string, b: string): number {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index += 1;
  return index;
}

function editDistance(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return previous[b.length];
}

function consonantOutline(word: string): string {
  return word.replace(/[аэиоуөүеёюяыйьъaeiouy]/g, "");
}

/** The catalog words a customer word is plainly a spelling of (nearest first). */
function catalogSpellingsOf(word: string, vocabulary: CatalogVocabulary): VocabularyEntry[] {
  const phonetic = phoneticLatinText(word).replace(/\s+/g, "");
  if (word.length < 5 || /\d/.test(word) || vocabulary.known.has(word) || vocabulary.knownPhonetic.has(phonetic)) {
    return [];
  }
  // A known word with a case ending, or cut short: leave it to the matcher.
  if (vocabulary.entries.some((entry) => entry.word.startsWith(word) || word.startsWith(entry.word))) return [];
  // Same script, same first six letters. Five was tried: two different real
  // places share their first five letters, and one got the other's trips.
  const samePrefix = vocabulary.entries.filter(
    (entry) => entry.word.length >= 6 && commonPrefixLength(word, entry.word) >= 6,
  );
  if (samePrefix.length > 0) return samePrefix.slice(0, 3);
  // One letter off ("кардэн" for "кардан"), same first four letters.
  const oneOff = vocabulary.entries.filter(
    (entry) =>
      word.length >= 6 &&
      entry.word.length >= 6 &&
      commonPrefixLength(word, entry.word) >= 4 &&
      editDistance(word, entry.word) <= 1,
  );
  if (oneOff.length > 0 && oneOff.length <= 3) return oneOff;
  // Same consonants in the same order, vowels misheard ("жанжажи"): only for
  // long words with four or more consonants and the same first two letters —
  // shorter outlines turned everyday words into places.
  const outline = consonantOutline(word);
  if (word.length >= 6 && outline.length >= 4) {
    const sameOutline = vocabulary.entries.filter(
      (entry) =>
        entry.word.length >= 6 &&
        entry.word.slice(0, 2) === word.slice(0, 2) &&
        consonantOutline(entry.word) === outline,
    );
    if (sameOutline.length > 0 && sameOutline.length <= 3) return sameOutline;
  }
  // Looser guesses (short vowel-blind outlines, two-letter edits) were tried on
  // all 419 real customer messages and turned everyday words into places
  // ("мэндээ", "хилээр"). Other spellings of a place belong in that trip's
  // aliases in the admin — data, not code.
  return [];
}

/**
 * Customers rarely spell a place the way the catalog does (one real place was
 * typed five different ways in a week). Each word the catalog does not contain
 * is joined by the catalog word(s) it is a spelling of. Driven by the live
 * trip names, so a renamed or new trip needs no code change — no place name
 * may ever be written into this file.
 */
function snapMisspelledWords(
  words: string[],
  phoneticWords: string[],
  vocabulary: CatalogVocabulary,
): { words: string[]; phoneticWords: string[] } {
  const snapped = words.flatMap((word) => NEVER_A_PLACE.has(word) ? [] : catalogSpellingsOf(word, vocabulary));
  if (snapped.length === 0) return { words, phoneticWords };
  return {
    words: unique([...words, ...snapped.map((entry) => entry.word)]),
    phoneticWords: unique([...phoneticWords, ...snapped.map((entry) => entry.phonetic)]),
  };
}

/** One word covers another: the same word, or one with a case ending ("<хот>тай"). */
function sameWordStem(a: string, b: string): boolean {
  if (a.length < 4 || b.length < 4) return false;
  // "амралтын" / "амралтаар": one word, two case endings.
  return a.startsWith(b) || b.startsWith(a) || commonPrefixLength(a, b) >= 6;
}

/**
 * Words that say WHEN or WHY, not WHERE ("school holiday", "family",
 * "health check"). Ordinary Mongolian travel vocabulary — never a place. They
 * narrow a destination's trips; they must never outrank the destination
 * ("<хот> сурагчдын амралтаар" answered with another city's school-break trip).
 */
const OCCASION_WORD_RE = /^(?:сурагч|амралт|шинжилгээ|эрүүл|мэнд|наадам|баяр|оюутан|ахмад|suragch|amralt)/;

function isOccasionWord(word: string): boolean {
  return OCCASION_WORD_RE.test(word);
}

// Transport and landscape nouns ("онгоцны тийз", "нуур", "арал") describe a
// trip; they are not a second destination.
const DESCRIPTIVE_NOUN_RE = /^(?:онгоц|тийз|нислэг|галт|тэрэг|автобус|круз|усан|далай|тэнгис|нуур|уул|арал|хот|аялал|аялл|далайн)/;

/**
 * Catalog words the customer named: the same word, the same word romanised
 * ("<city>" for a Cyrillic name), or with a case ending.
 */
// Everyday words that sound like a place word with a case ending. "хооронд" (between) read as
// a district alias of one trip ("...хороо" + "-нд"), and "10/20-23-ны хооронд эхлэх аялал"
// was answered about that one trip (2026-10-16). Never a place, whatever the catalogue holds.
const NEVER_A_PLACE = new Set(["хооронд", "хоорондоо", "хүртэл", "хүртэлх", "хойш", "өмнө", "дараа", "эхлэх",
  "эхэлнэ", "эхэлдэг", "эхлэн", "хамт", "хамтдаа", "болон", "бөгөөд", "hoorond", "hurtel", "hoish", "daraa", "umnu",
  "хөнгөлөлт", "хөнгөлөлттэй", "хямдрал", "хямдралтай", "hungulult", "hyamdral"]);

function queryPlaceWords(queryWords: string[], vocabulary: CatalogVocabulary): string[] {
  return unique(
    queryWords.flatMap((word) => {
      if (NEVER_A_PLACE.has(word)) return [];
      if (vocabulary.known.has(word)) return [word];
      const phonetic = phoneticLatinText(word).replace(/\s+/g, "");
      const romanised = vocabulary.entries.filter((entry) => entry.phonetic === phonetic);
      if (romanised.length > 0) return romanised.map((entry) => entry.word);
      return vocabulary.entries
        .filter((entry) =>
          (word.length > entry.word.length && sameWordStem(word, entry.word) && (entry.word.length >= 5 || isCaseSuffixedForm(word, entry.word))) ||
          // Under five letters only a case ending may follow: «санал» (a price quote) is no case of «Санья» (live 12-11:
          // «Тайланд, Вьетнам … үнийн санал» listed four island trips the customer never named).
          (phonetic.length > entry.phonetic.length && entry.phonetic.length >= 4 && isCaseSuffixedForm(phonetic, entry.phonetic)),
        )
        .map((entry) => entry.word);
    }),
  ).filter((word) => word.length >= 4);
}

/** Catalog words a message names, split into places and occasions. */
export function queryNamedPlaces(text: string, trips: TravelTrip[]): { places: string[]; occasions: string[] } {
  const vocabulary = catalogVocabulary(trips);
  // A holiday or "шинэ" (new) in a trip title is not a place the customer named.
  const named = queryPlaceWords(
    snapMisspelledWords(withoutBareDayCount(text, trips)(unique(keywordTokens(withoutHolidayNames(text)))), [], vocabulary).words,
    vocabulary,
  );
  return {
    places: named.filter((word) => !isOccasionWord(word) && !DESCRIPTIVE_NOUN_RE.test(word)),
    occasions: named.filter((word) => isOccasionWord(word)),
  };
}

/**
 * Does the trip's NAME or aliases mention every one of these words? Never the
 * description: it names every stop on the way and made a pasted poster of one
 * trip resolve to a sibling whose description happened to list the same stops.
 */
export function tripMentionsAllPlaces(trip: TravelTrip, places: string[]): boolean {
  const tokens = getTripNameHaystack(trip).split(/\s+/);
  return places.every((place) => tokens.some((token) => sameWordStem(token, place)));
}

/**
 * The customer named two or more places ("<хот> <хот> аялал"): the trip that
 * covers all of them is what they mean, over trips covering only one.
 */
function multiPlaceScore(named: string[], trip: TravelTrip): number {
  const places = named.filter((word) => !isOccasionWord(word) && !DESCRIPTIVE_NOUN_RE.test(word));
  if (places.length < 2) return 0;
  return tripMentionsAllPlaces(trip, places) ? 220 : 0;
}

/**
 * Two name words typed as one ("<Word1><Word2> аялал үнэ", 2026-09-20) match
 * nothing and the customer was silently handed to staff. Split a long unknown
 * word into a prefix of one catalog name word (its case ending dropped) plus
 * another catalog name word. Driven by the catalog's own names, so nothing
 * here knows any destination.
 */
function splitGluedWords(words: string[], trips: TravelTrip[]): string[] {
  // Two adjacent words of one name typed as one: "Натранг" for "НА ТРАНГ" (live 2026-11-15) — the customer picked
  // the trip the bot had just suggested and got silence. The short half ("на") is no keyword of its own.
  const joined: string[] = [];
  for (const trip of trips) {
    const raw = normText(tripIdentityName(trip.route_name)).split(/\s+/).filter(Boolean);
    for (let index = 0; index + 1 < raw.length; index += 1) {
      const key = raw[index] + raw[index + 1];
      if (key.length < 6 || !/^\p{L}+$/u.test(key)) continue;
      if (words.some((word) => word.startsWith(key) && word.length - key.length <= 4)) joined.push(...keywordTokens(`${raw[index]} ${raw[index + 1]}`));
    }
  }
  if (joined.length) words = unique([...words, ...joined]);
  if (!words.some((word) => word.length >= 8)) return words;
  const vocabulary = unique(trips.flatMap((trip) => keywordTokens(trip.route_name)));
  const known = new Set(vocabulary);
  const extra: string[] = [];
  for (const word of words) {
    if (word.length < 8 || known.has(word)) continue;
    for (let cut = 3; cut <= word.length - 3; cut += 1) {
      const head = word.slice(0, cut);
      const tail = word.slice(cut);
      const headWord = vocabulary.find((token) => token.startsWith(head) && token.length - head.length <= 3);
      const tailWord = vocabulary.find(
        (token) => token === tail || (token.startsWith(tail) && token.length - tail.length <= 3),
      );
      if (headWord && tailWord) {
        extra.push(headWord, tailWord);
        break;
      }
    }
  }
  return extra.length > 0 ? unique([...words, ...extra]) : words;
}

/**
 * One-word aliases that are a word of ANOTHER trip's name: a destination several trips share, not a nickname
 * of this one. Staff gave one full Hainan trip the aliases "Hainan" and "Sanya"; a full alias hit is worth 80,
 * so every "hainan …" message named that one trip, far ahead of the open trips with "Хайнан" in their names,
 * and customers were told it was full or inactive (live 2026-11-11..17). Such an alias keeps its weight unless
 * another candidate of the same search matched that word by its own name ("Sanya shuud nisleg" leaves one direct
 * Sanya trip, which keeps its lead).
 */
function sharedDestinationAliases(trips: TravelTrip[]): Map<string, Set<string>> {
  const nameWords = trips.map((trip) => {
    const name = tripIdentityName(trip.route_name);
    return { id: trip.id, words: new Set([...keywordTokens(name), ...phoneticKeywordTokens(name)]) };
  });
  const shared = new Map<string, Set<string>>();
  for (const trip of trips) {
    for (const alias of getAliases(trip)) {
      const tokens = unique(keywordTokens(alias));
      if (tokens.length !== 1) continue;
      const forms = [tokens[0], ...unique(phoneticKeywordTokens(alias))];
      if (!nameWords.some((other) => other.id !== trip.id && forms.some((form) => other.words.has(form)))) continue;
      if (!shared.has(trip.id)) shared.set(trip.id, new Set());
      shared.get(trip.id)!.add(alias);
    }
  }
  return shared;
}

/**
 * The message holds the start of the trip's name through its numbers and one word more: "УБ-<хот> хотын 1,2,3-р
 * сарын аялал" for "… 1,2,3-р сарын аяллын хөтөлбөр". The digits are no keywords, so the three trips that share
 * "<хот> хотын" scored alike and the customer got a list of three (2026-11-23). "<хот> хотын 1 сарын" stops before
 * the name's numbers end and names no trip this way.
 */
function namesNumberedStart(query: string, routeNorm: string): boolean {
  const words = routeNorm.split(" ").filter(Boolean);
  let lastDigit = -1;
  words.forEach((word, index) => { if (/\d/.test(word)) lastDigit = index; });
  if (lastDigit < 0 || lastDigit + 2 > words.length - 1) return false;
  const prefix = words.slice(0, lastDigit + 2).join(" ");
  return prefix.split(" ").length >= 4 && ` ${query} `.includes(` ${prefix} `);
}

/**
 * «Хоног» is a length, like «өдөр»: one trip named «… 14 хоног» was the answer to every «хэд хоног вэ» and «5 хоног»
 * (live replay 2026-12-12). It names a trip only with the number of a length some trip's own name holds («14 хоног»).
 */
function withoutBareDayCount(text: string, trips: TravelTrip[]): (words: string[]) => string[] {
  const asked = [...normText(text).matchAll(/(\d{1,2})\s*(?:хоног|honog)/gu)].map((match) => match[1]);
  const named = asked.some((days) => trips.some((trip) =>
    [...normText(trip.route_name).matchAll(/(\d{1,2})\s*хоног/gu)].some((match) => match[1] === days)));
  if (named) return (words) => words;
  // «Эхний 7 хоногт», «ирэх долоо хоногийн»: the whole phrase is a time; «эхний» left behind matched one trip's description.
  const weekWords = new Set([...normText(text).matchAll(/(?:(эхний|сүүлийн|сүүлчийн|дараагийн|дараа|ирэх|энэ)\s+)?(?:\d{1,2}\s+)?(?:(долоо)\s+)?хоног/gu)]
    .flatMap((match) => [match[1], match[2]]).filter(Boolean).flatMap((word) => [word, phoneticLatinText(word)]));
  return (words) => words.filter((word) => !DAY_COUNT_WORD.test(word) && !weekWords.has(word));
}

export function findTripMatches(text: string, trips: TravelTrip[], options?: TripMatchOptions): TripMatch[] {
  // The understanding step already decided this message names no trip.
  if (isNoTripText(text)) return [];
  const sharedAliases = sharedDestinationAliases(trips);
  const query = normText(text);
  const queryPhonetic = phoneticLatinText(text);
  const vocabulary = catalogVocabulary(trips);
  const dropDayCount = withoutBareDayCount(text, trips);
  const { words: queryWords, phoneticWords: queryPhoneticWords } = snapMisspelledWords(
    splitGluedWords(dropDayCount(unique(keywordTokens(text))), trips),
    dropDayCount(unique(phoneticKeywordTokens(text))),
    vocabulary,
  );
  const places = queryPlaceWords(queryWords, vocabulary);
  if (!queryWords.length && !queryPhoneticWords.length) return [];
  const landOnly = queryWantsLandOnlyEnhanced(text);
  const wantsCombo = queryWantsLandFlightCombo(text);
  const wantsDirectFlight = queryWantsDirectFlight(text) && !wantsCombo;
  const wantsFlight = queryWantsFlight(text);
  const wantsSeaBeach = queryWantsSeaBeach(text);
  const requestedMonthDays = extractQueryMonthDays(text);

  const matches: TripMatch[] = [];
  const sharedHits = new Map<TripMatch, string[]>();
  for (const trip of trips) {
    if (!canMatchTripStatus(trip, options)) continue;
    if (wantsCombo && !tripMatchesLandFlightComboIntent(trip)) continue;
    if (wantsDirectFlight && !tripIsDirectFlight(trip)) continue;
    if (landOnly && !wantsFlight && !tripIsLandOnly(trip)) continue;
    if (wantsSeaBeach && !tripHasSeaBeach(trip)) continue;
    if (landOnly && tripIsCruise(trip)) continue;

    const identityName = tripIdentityName(trip.route_name);
    const routeNorm = normText(identityName);
    const routePhonetic = phoneticLatinText(identityName);
    const routeKeywords = unique(keywordTokens(identityName));
    const routePhoneticKeywords = unique(phoneticKeywordTokens(identityName));
    if (!routeKeywords.length && !routePhoneticKeywords.length) continue;

    // Check aliases — full string OR token-level overlap.
    // This means an alias like "<хот>" (stored in DB) will match
    // a query containing "<хот>" even without hardcoded replacements.
    //
    // Bug (found 2026-07-17 replaying real traffic): "<city> <city> <city>
    // <city> 4 hotiin aylal" — naming the 4-city <city>/<city>/<city>/
    // <city> trip by 4 of its own route-name words — matched the UNRELATED
    // <city>-<city>-<city>-<city> CRUISE instead, because the cruise's alias
    // "<хот> <хот> <хот> <хот> <хот> круз" loosely shares 2 destination
    // tokens (<хот>, <хот> — both common waypoints on many China routes) and
    // a full alias hit was worth a flat 80, drowning out the 4-city trip's 4
    // real matched route-name words (80 vs 4*20=80, plus the cruise's own
    // partial route match tipped it over). A full/exact alias string match is
    // a strong, deliberate signal (e.g. "<хот>" naming a whole trip) and
    // keeps its full weight; a LOOSE token-overlap hit on a long multi-word
    // alias is only as strong as the fraction of that alias it covers, so 2
    // of 6 words no longer outweighs a direct 4-word route-name match.
    const aliases = getAliases(trip);
    let aliasHit = 0;
    // The whole message sitting inside an alias only names the trip when the message has a word of
    // its own: "уулын аялал" (a mountain trip) is inside "<city> - <peak> уулын аялал" and got that
    // one trip's card.
    // A kind of flight in Latin is no word of its own either: a bare «Shuud» sat inside the alias «шууд нислэгтэй <хот>».
    const distinctQuery = queryWords.some((word) => word.length >= 3 && !DESCRIPTIVE_NOUN_RE.test(word) && phoneticKeywordTokens(word).length > 0);
    let sharedHit: string[] | null = null;
    for (const alias of aliases) {
      const aliasNorm = normText(alias);
      const before = aliasHit;
      let full = false;
      // An alias counts as a WORD of the message (aliasMatch.ts): inside a longer word it named
      // trips by accident ("санал" held a four-letter alias and a thanks got a trip list).
      if (aliasOccursInQuery(alias, query, queryPhonetic) || (distinctQuery && aliasNorm.includes(query))) {
        aliasHit = 1;
        full = true;
      } else {
        const aliasPhonetic = phoneticLatinText(alias);
        if (aliasPhonetic && queryPhonetic && distinctQuery && aliasPhonetic.includes(queryPhonetic)) {
          aliasHit = 1;
          full = true;
        } else if (distinctQuery && hasLooseAliasMatch(query, queryWords, alias, queryPhonetic, queryPhoneticWords)) {
          const aliasTokenCount = Math.max(1, unique(keywordTokens(alias)).length);
          const looseStrength = aliasTokenCount <= 2 ? 1 : Math.min(1, 2 / aliasTokenCount);
          aliasHit = Math.max(aliasHit, looseStrength);
        }
      }
      // The hit came from a destination word other trips' names hold (sharedDestinationAliases).
      if (aliasHit > before && sharedAliases.get(trip.id)?.has(alias)) sharedHit = unique([...keywordTokens(alias), ...phoneticKeywordTokens(alias)]);
      else if (aliasHit > before) sharedHit = null;
      if (full) break;
    }

    const matchedWords = unique([
      ...routeKeywords.filter((word) => queryWords.includes(word)),
      ...routePhoneticKeywords.filter((word) =>
        queryPhoneticWords.some((queryWord) => phoneticTokenMatches(queryWord, word)),
      ),
    ]);
    const routeTokenPool = unique([...routeKeywords, ...routePhoneticKeywords]);
    const coverage = matchedWords.length / routeTokenPool.length;
    const exactRouteHit = query.includes(routeNorm) || (routePhonetic.length > 0 && queryPhonetic.includes(routePhonetic)) ? 1 : 0;
    const numberedStartHit = !exactRouteHit && namesNumberedStart(query, routeNorm) ? 1 : 0;
    const minMatchCount = routeTokenPool.length === 1 ? 1 : 2;
    const strongTokenHit = matchedWords.some((word) => word.length >= 4);

    if (matchedWords.length < minMatchCount && exactRouteHit === 0 && numberedStartHit === 0 && aliasHit === 0 && !strongTokenHit) continue;
    if (coverage < 0.5 && exactRouteHit === 0 && aliasHit === 0 && !strongTokenHit) continue;

    // Discount boost: when user asks about discounts, rank trips with discounts higher
    let discountBoost = 0;
    if (DISCOUNT_KEYWORDS_MN.some((kw) => query.includes(kw))) {
      const tripExtra = (trip.extra || {}) as Record<string, unknown>;
      const hasAdminDiscounts = Array.isArray(tripExtra.discounts) && (tripExtra.discounts as unknown[]).length > 0;
      const nameHasDiscount = DISCOUNT_KEYWORDS_MN.some((kw) =>
        normText(trip.route_name).includes(kw) ||
        normText(trip.source_description || "").includes(kw),
      );
      if (hasAdminDiscounts) discountBoost = 60;
      else if (nameHasDiscount) discountBoost = 40;
    }

    const isCombo = tripIsLandFlightCombo(trip);
    const isCruise = tripIsCruise(trip);
    const tripCat = normText(trip.category || "");
    let intentBoost = 0;
    if (landOnly) {
      if (tripCat.includes("газрын аялал")) intentBoost += 160;
      if (isCombo && !wantsFlight) intentBoost -= 220;
      if (!tripCat.includes("газрын аялал")) intentBoost -= 180;
      if (isCruise) intentBoost -= 260;
    }
    if (wantsCombo) {
      if (isCombo) intentBoost += 160;
      else if (tripMatchesLandFlightComboIntent(trip)) intentBoost += 120;
      else intentBoost -= 140;
    }
    if (wantsFlight && isCombo) intentBoost += 35;
    if (wantsSeaBeach && tripHasSeaBeach(trip)) intentBoost += 180;

    let dateBoost = 0;
    if (requestedMonthDays.length > 0) {
      dateBoost = requestedMonthDays.some((date) => tripHasMonthDay(trip, date))
        ? 180
        : -40;
    }

    const score =
      exactRouteHit * 100 +
      numberedStartHit * 90 +
      aliasHit * 80 +
      matchedWords.length * 20 +
      coverage * 10 -
      Math.max(0, routeKeywords.length - matchedWords.length) +
      discountBoost +
      intentBoost +
      dateBoost +
      multiPlaceScore(places, trip) +
      durationVariantScore(text, trip) +
      examFeeIntentScore(text, trip) -
      queryTripTokenCoveragePenalty(queryWords, trip);

    const match = { trip, matchedWords, keywordCoverage: coverage, score };
    if (sharedHit) sharedHits.set(match, sharedHit);
    matches.push(match);
  }
  // A shared-destination alias gives no lead over another candidate that the same word matched by its own name.
  for (const [match, forms] of sharedHits) {
    if (matches.some((other) => other !== match && other.matchedWords.some((word) => forms.includes(word)))) match.score -= 72;
  }

  return matches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.matchedWords.length !== a.matchedWords.length) {
      return b.matchedWords.length - a.matchedWords.length;
    }
    return a.trip.route_name.localeCompare(b.trip.route_name, "mn");
  });
}

const MAX_ROUTE_CANDIDATES = 8;

/**
 * When the customer's words don't single out one trip, offer every trip that
 * shares the best match's strong destination word (all six <city> trips), not
 * an arbitrary top 3. A real customer asking about <city> saw 3 of 6 and the
 * client reported the rest as missing. Falls back to the top 3 when the best
 * match has no strong word to share.
 */
function candidatesForSameDestination(matches: TripMatch[]): TravelTrip[] {
  const best = matches[0];
  const strong = best.matchedWords.filter((word) => word.length >= 4);
  if (strong.length === 0) return matches.slice(0, 3).map((match) => match.trip);
  // Must share at least half of the best match's strong words, so "<city> +
  // <city> + <city> + <city>" does not also pull in every trip that merely
  // contains "<city>", while a bare "<city>" still lists every <city> trip.
  const needed = Math.ceil(strong.length / 2);
  return matches
    .filter((match) => match.matchedWords.filter((word) => strong.includes(word)).length >= needed)
    .slice(0, MAX_ROUTE_CANDIDATES)
    .map((match) => match.trip);
}

/** A named outbound connection must be in the programme in the right order. A list of
 * destinations can include stops on the return journey and cannot prove a connection. */
export function resolveViaConnection(text: string, trips: TravelTrip[], options: TripMatchOptions = {}): TripResolution | null {
  const via = /(?:^|\s)дамжаад\s+/iu.exec(text);
  if (!via) return null;
  const before = normText(text.slice(0, via.index));
  const onward = queryNamedPlaces(text.slice(via.index + via[0].length), trips).places;
  const candidates = trips.filter(trip => {
    if (!canMatchTripStatus(trip, options) || !onward.length || !tripMentionsAllPlaces(trip, onward)) return false;
    const days = trip.extra?.itinerary_days;
    if (!Array.isArray(days)) return false;
    const leg = (day: number) => {
      const title = days.find(row => row && Number(row.day) === day)?.title;
      return typeof title === "string" ? title.split(/\s*[-–—→]\s*/u).map(normText) : [];
    };
    const first = leg(1), second = leg(2);
    if (first.length !== 2 || second.length !== 2 || !first[0] || !second[1]) return false;
    const hub = first[1];
    if (!hub || second[0] !== hub || second[1] === first[0] || second[1] === hub) return false;
    // A regional tour can land in a city the itinerary and the trip's own aliases both name.
    // A stop listed elsewhere on a multi-city tour is insufficient evidence for the onward leg.
    const arrival = second[1];
    const inName = (name: string) => onward.every(place => normText(name).split(/\s+/u).some(word => sameWordStem(word, place)
      || phoneticLatinText(word) === phoneticLatinText(place)));
    if (!inName(arrival) && !(inName(trip.route_name) && getAliases(trip).some(alias => normText(alias) === arrival))) return false;
    return ["", "аар", "ээр", "гаар", "гээр", "оор", "өөр", "гоор", "гөөр"].some(ending => (" " + before).endsWith(" " + hub + ending));
  });
  if (candidates.length === 1) return { status: "verified", trip: candidates[0], candidates: [] };
  return candidates.length ? { status: "ambiguous", trip: null, candidates } : { status: "not_found", trip: null, candidates: [] };
}

export function resolveTripFromUserMessage(
  rawText: string,
  trips: TravelTrip[],
  options: { allowLooseFallback?: boolean } & TripMatchOptions = {},
): TripResolution {
  if (isNoTripText(rawText)) return { status: "not_found", trip: null, candidates: [] };
  // «<place> чөлөөт аялал» where that place has no free trip: the place decides, never other places' free trips.
  const placeOnly = withoutFreeWord(rawText);
  const atPlace = placeOnly ? resolveTripFromUserMessage(placeOnly, trips, options) : null;
  if (atPlace && placeSettlesFree(rawText, [atPlace.trip, ...atPlace.candidates].filter((trip): trip is TravelTrip => Boolean(trip)), trips)) return atPlace;
  if (atPlace?.status === "not_found" && countryWithoutFree(rawText, trips)) return atPlace;
  const website = websiteTripLinksInText(rawText);
  if (website.slugs.length > 0) {
    const linkedTrips: TravelTrip[] = [];
    for (const slug of website.slugs) {
      const matches = tripsForWebsiteReference(slug, trips).filter((trip) =>
        canMatchTripStatus(trip, options) && publishedTripWebsiteLink(trip)
        && storedWebsiteTripSlug(trip)?.toLowerCase() === slug.toLowerCase());
      // A missing or hidden page must not be reinterpreted as a similarly named trip.
      if (matches.length === 0) return { status: "not_found", trip: null, candidates: [] };
      for (const trip of matches) if (!linkedTrips.some((linked) => linked.id === trip.id)) linkedTrips.push(trip);
    }
    return linkedTrips.length === 1
      ? { status: "verified", trip: linkedTrips[0], candidates: [] }
      : { status: "ambiguous", trip: null, candidates: linkedTrips.slice(0, MAX_ROUTE_CANDIDATES) };
  }
  // "Амралтын өдрүүдээр" means "at the weekend", not a school-holiday trip. A holiday
  // ("шинэ жилийн", "цагаан сарын") is a time: the date paths read it, it names no trip.
  const typed = website.textWithoutUrls.replace(/амралтын\s+өдр\S*/giu, " ");
  const text = withoutHolidayNames(typed);
  // A trip whose own name holds a holiday («… ШИНЭ ОНЫ <place> АЯЛАЛ») typed in full is that trip: with the holiday
  // words taken out, its name's other words named a sibling, and a pick of it from a list was answered about the
  // sibling, then held back as ungrounded (live 12-11: one row of a numbered list got silence). Only a long name: a
  // short «шинэ оны <place> аялал» typed by a customer still asks about the holiday's time.
  if (text !== typed) {
    const typedNorm = normText(typed);
    const named = trips.filter((trip) => canMatchTripStatus(trip, options) && typedNorm.includes(normText(trip.route_name))
      && normText(withoutHolidayNames(trip.route_name)).split(/\s+/u).filter((word) => word.length > 1).length >= 4);
    const longest = named.filter((trip) => !named.some((other) => other !== trip
      && normText(other.route_name).length > normText(trip.route_name).length && normText(other.route_name).includes(normText(trip.route_name))));
    if (longest.length === 1) return { status: "verified", trip: longest[0], candidates: [] };
  }
  const connection = resolveViaConnection(text, trips, options);
  if (connection) return connection;
  const allowLooseFallback = options.allowLooseFallback === true;
  const matches = findTripMatches(text, trips, options);
  if (!matches.length) {
    const looseBest = allowLooseFallback ? findLooseTripMatch(text, trips, options) : null;
    return looseBest
      ? { status: "verified", trip: looseBest, candidates: [] }
      : { status: "not_found", trip: null, candidates: [] };
  }

  const [best, second] = matches;
  const hasSpecificTripPreference =
    queryWantsLandOnlyEnhanced(text) ||
    queryWantsLandFlightCombo(text) ||
    queryWantsDirectFlight(text) ||
    queryWantsFlight(text) ||
    queryWantsSeaBeach(text) ||
    hasDisambiguatingModifier(text);
  // Strongest possible signal: the customer typed one tour's COMPLETE name.
  // Checked before the ambiguity test below, because sibling tours are often
  // supersets of each other's names ("<хот>-<хот>-<хот> аялал" is a
  // prefix of "…-<хот> - <хот> хотын аялал"), so name-word coverage alone
  // would call a fully-typed name ambiguous and ask a pointless question.
  const normalizedQuery = normText(text);
  const fullNameMentions = matches.filter((match) => {
    const name = normText(match.trip.route_name);
    return name.length >= 8 && normalizedQuery.includes(name);
  });
  if (fullNameMentions.length === 1) {
    return { status: "verified", trip: fullNameMentions[0].trip, candidates: [] };
  }
  // Nearly the full name, in order ("<A> хаалга газар нислэг хослосон аялал???"
  // — a case ending and a typo away from "<A> <хот> газар нислэг хосолсон
  // аялал"). A sibling that merely contains the same words in another order
  // ("<B>- <C> (<A> хаалга / <D>) газар нислэг хосолсон аялал") must not win on
  // score, as it did for a real customer on 2026-09-22.
  const inOrderMentions = matches.filter((match) => nameContainsPhraseInOrder(match.trip.route_name, text));
  if (inOrderMentions.length === 1) {
    return { status: "verified", trip: inOrderMentions[0].trip, candidates: [] };
  }
  // The start of one trip's name through its numbers ("УБ-<хот> хотын 1,2,3-р сарын аялал"): that trip.
  const numberedStartMentions = matches.filter((match) => namesNumberedStart(normalizedQuery, normText(tripIdentityName(match.trip.route_name))));
  if (numberedStartMentions.length === 1) {
    return { status: "verified", trip: numberedStartMentions[0].trip, candidates: [] };
  }

  // A requested departure narrows a destination's variants only after an
  // explicit trip identity has had its say. A sibling leaving on that date
  // cannot replace the fully named trip whose schedule the customer asked.
  const requestedMonthDays = extractQueryMonthDays(text);
  if (requestedMonthDays.length > 0) {
    // Only among the trips the words point to: "12.20 хавьцаа <хот> + <уул> ХААЛГА + АВАТАРЫН ЕРТӨНЦ аялал" matched
    // its trip by seven words, and the date handed it to a trip that matched one word ("аватар") but left on 12/20
    // (replay gate, 2026-11-23). A variant of the same destination shares at least half of the best match's words.
    const credible = Math.ceil(best.matchedWords.length / 2);
    const datedMatches = matches.filter((match) =>
      match.matchedWords.length >= credible && requestedMonthDays.some((date) => tripHasMonthDay(match.trip, date) || weeklyScheduleRunsOn(match.trip, date)),
    );
    if (datedMatches.length === 1) {
      return { status: "verified", trip: datedMatches[0].trip, candidates: [] };
    }
  }

  const { places, occasions } = queryNamedPlaces(text, trips);
  // Honour "шууд нислэгтэй" / "газрын" / "хосолсон" in every place-based pick —
  // unless no trip of that kind visits the named places (a trip's transport
  // is often not recorded), in which case the places decide.
  const allBookable = trips.filter((trip) => canMatchTripStatus(trip, options));
  const ofKind = hasSpecificTripPreference ? filterTripsByTransportIntent(text, allBookable) : allBookable;
  const bookable = places.length > 0 && !ofKind.some((trip) => tripMentionsAllPlaces(trip, places.slice(0, 1)))
    ? allBookable
    : ofKind;
  // Two spellings of the same city in the catalogue are one clue. Requiring both aliases
  // picked a trip with a stop there over the trip whose title and departure fit the question.
  if (places.length > 1 && new Set(places.map(phoneticLatinText)).size === 1) {
    const place = phoneticLatinText(places[0]);
    const atCity = bookable.filter(trip => tripMentionsAllPlaces(trip, places)
      || phoneticKeywordTokens(tripIdentityName(trip.route_name)).some(word => phoneticTokenMatches(place, word)));
    if (atCity.length > 1) return { status: "ambiguous", trip: null, candidates: atCity.slice(0, MAX_ROUTE_CANDIDATES) };
  }
  // Several places named, and exactly one trip covers all of them.
  const allPlaceMentions = places.length >= 2
    ? bookable.filter((trip) => tripMentionsAllPlaces(trip, places))
    : [];
  const allPlaceAnyKind = places.length >= 2 && allPlaceMentions.length === 0
    ? allBookable.filter((trip) => tripMentionsAllPlaces(trip, places))
    : [];
  if (allPlaceAnyKind.length === 1) {
    return { status: "verified", trip: allPlaceAnyKind[0], candidates: [] };
  }
  if (allPlaceMentions.length === 1) {
    return { status: "verified", trip: allPlaceMentions[0], candidates: [] };
  }
  // A place plus an occasion ("<хот> сурагчдын амралтаар"): the occasion picks
  // among THAT place's trips — it never pulls in another city's trip.
  if (places.length >= 1 && occasions.length >= 1) {
    const atPlace = bookable.filter((trip) => tripMentionsAllPlaces(trip, places));
    const forOccasion = atPlace.filter((trip) => tripMentionsAllPlaces(trip, occasions));
    if (forOccasion.length === 1) return { status: "verified", trip: forOccasion[0], candidates: [] };
    if (forOccasion.length > 1 && !hasSpecificTripPreference) {
      return { status: "ambiguous", trip: null, candidates: forOccasion.slice(0, MAX_ROUTE_CANDIDATES) };
    }
    // The occasion fits none of this place's trips: the place still decides,
    // through the ordinary matching below — never another city's trip.
    if (atPlace.length === 1) return { status: "verified", trip: atPlace[0], candidates: [] };
  }
  // Two cities, no trip visiting both ("<хот> болон <хот>"): offer each city's
  // trips rather than silently answering for only one of them.
  if (places.length >= 2 && allPlaceMentions.length === 0) {
    const perPlace = places.map((place) => bookable.filter((trip) => tripMentionsAllPlaces(trip, [place])));
    if (perPlace.every((list) => list.length > 0)) {
      const union: TravelTrip[] = [];
      for (let index = 0; union.length < MAX_ROUTE_CANDIDATES && perPlace.some((list) => index < list.length); index += 1) {
        for (const list of perPlace) {
          const trip = list[index];
          if (trip && !union.includes(trip) && union.length < MAX_ROUTE_CANDIDATES) union.push(trip);
        }
      }
      return { status: "ambiguous", trip: null, candidates: union };
    }
  }

  // Trips the customer's words do not rule out: every route word they typed
  // appears in the trip's own name. When several qualify, their message simply
  // does not say which tour they mean — "<хот>" is the name of three
  // different ones — so the top score is not evidence of intent. Committing to
  // it ships a wrong price, programme AND poster at full confidence, which is
  // how a customer ends up holding a poster for the tour they did not ask
  // about. Ask the question a human agent would ask instead.
  //
  // Only a word some trip's name or alias holds can tell the trips apart. Any other word
  // ("гарах", "явмаар", a bare number, a typo, a word nobody put on a stopword list) says
  // nothing about WHICH trip, yet it used to count as a route word: no name covered it, so the
  // shared-city test above failed and the top score was returned as "verified" (live
  // 2026-11-13: "<date> гарах <хот>" got the one flight trip of a city with six ground trips).
  const typedRouteTokens = withoutBareDayCount(text, trips)(routeContentTokens(text));
  // A bare number is never a place: it matched digits inside some trip's text and picked that trip.
  // A travel-mode word ("нисэх", "газраар") does say something about WHICH trip, so it stays.
  //
  // "Some trip's name holds the word" is judged word by word, never by substring: a short filler such as
  // "гэр", "бүл" or "том" sits inside longer name words, and counted as a place it made a long family message
  // name one trip (found by replaying 2,121 real messages old against new).
  const nameWords = allBookable.map((trip) => {
    const identity = tripIdentityText(trip);
    return { words: identity.split(/\s+/).filter(Boolean), latin: phoneticLatinText(identity).split(/\s+/).filter(Boolean) };
  });
  const sameWord = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));
  const namesSomeTrip = (token: string) => {
    const latin = phoneticLatinText(token);
    return nameWords.some(({ words, latin: latinWords }) => words.some((word) => sameWord(word, token))
      || (latin.length >= 4 && latinWords.some((word) => phoneticTokenMatches(latin, word))));
  };
  // A case-inflected generic word ("аялалд", "аялалаар", "аялалыг": "on / by / about the trip") is the generic
  // word, never a place; without this it matched the one name that held "аялал" and a shared city collapsed to
  // that trip (found by independent review: "<city> аялалд явна" got one trip's card instead of the question).
  const isGenericInflection = (token: string) => !isAttributeWord(token) && token.length >= 5
    && [...GENERIC_ROUTE_WORDS].some((word) => word.length >= 5 && token !== word && token.startsWith(word));
  const catalogueRouteTokens = typedRouteTokens.filter((token) => !/^\d+$/.test(token) && !isGenericInflection(token) && (isAttributeWord(token) || namesSomeTrip(token)));
  const queryRouteTokens = catalogueRouteTokens.length ? catalogueRouteTokens : typedRouteTokens;
  const indistinguishable = hasSpecificTripPreference
    ? []
    : matches.filter((match) => tripNameCoversQuery(match.trip, queryRouteTokens));
  const routeOnlyQuestion =
    !hasSpecificTripPreference &&
    matches.length > 1 &&
    (queryRouteTokens.length === 1 || indistinguishable.length > 1);
  if (routeOnlyQuestion) {
    const candidates = indistinguishable.length > 1 ? indistinguishable : matches;
    return {
      status: "ambiguous",
      trip: null,
      // Everything the destination covers, not just the top 3: a customer asking
      // about "<city>" must be able to see all six <city> trips, and the
      // numbered buttons / clarification state cover the same set.
      candidates: candidates.slice(0, MAX_ROUTE_CANDIDATES).map((match) => match.trip),
    };
  }
  // Exactly one trip's own name contains everything the customer typed, and it
  // is also the top match. That is a direct naming of that tour, so the
  // near-tie test below must not turn it into a "which one did you mean?" —
  // a rival that merely shares one generic word ("онгоцны") can sit within the
  // score margin without being a plausible reading of the question at all.
  // Gated on `best` so a weak covering match cannot outrank a stronger one.
  if (indistinguishable.length === 1 && indistinguishable[0].trip.id === best.trip.id) {
    return { status: "verified", trip: indistinguishable[0].trip, candidates: [] };
  }

  if (
    second &&
    best.score - second.score <= 5 &&
    Math.abs(best.keywordCoverage - second.keywordCoverage) <= 0.15
  ) {
    return { status: "ambiguous", trip: null, candidates: candidatesForSameDestination(matches) };
  }

  // Exactly one trip's own name contains everything the customer typed. That is
  // a direct naming of that tour: it outranks the similarity score (which can
  // favour a shorter name that merely shares tokens) and it settles the query,
  // so the weak-evidence guard below must not second-guess it.
  if (indistinguishable.length === 1) {
    return { status: "verified", trip: indistinguishable[0].trip, candidates: [] };
  }

  // Every candidate scored negative: the query shares only weak, generic signal
  // with these names — typically romanised input that did not transliterate
  // cleanly ("<city>" vs "<хот>" → "<city>"). A negative best score is not
  // evidence of intent, and guessing on it is how "<city> <city> <city>"
  // returned the standalone <хот> tour instead of the <хот> one.
  if (best.score <= 0 && matches.length > 1) {
    return {
      status: "ambiguous",
      trip: null,
      candidates: candidatesForSameDestination(matches),
    };
  }

  return { status: "verified", trip: best.trip, candidates: [] };
}

export function findBestTripMatch(text: string, trips: TravelTrip[], options?: TripMatchOptions) {
  const resolution = resolveTripFromUserMessage(text, trips, options);
  if (resolution.status === "verified") return { best: resolution.trip, ambiguous: [] as TravelTrip[] };
  if (resolution.status === "ambiguous") return { best: null, ambiguous: resolution.candidates };
  return { best: null, ambiguous: [] as TravelTrip[] };
}

function hasLooseAliasMatch(
  query: string,
  queryKeywords: string[],
  alias: string,
  queryPhonetic = "",
  queryPhoneticKeywords: string[] = [],
): boolean {
  const aliasNorm = normText(alias);
  if (aliasOccursInQuery(alias, query, queryPhonetic) || aliasNorm.includes(query)) return true;

  const aliasPhonetic = phoneticLatinText(alias);
  if (aliasPhonetic && queryPhonetic && aliasPhonetic.includes(queryPhonetic)) {
    return true;
  }

  const aliasTokens = unique(keywordTokens(alias));
  const aliasPhoneticTokens = unique(phoneticKeywordTokens(alias));
  if (!aliasTokens.length && !aliasPhoneticTokens.length) return false;

  const overlap = aliasTokens.filter((token) => queryKeywords.includes(token)).length;
  const phoneticOverlap = aliasPhoneticTokens.filter((token) => queryPhoneticKeywords.includes(token)).length;
  const requiredOverlap = aliasTokens.length === 1 ? 1 : Math.min(2, aliasTokens.length);
  const requiredPhoneticOverlap = aliasPhoneticTokens.length === 1 ? 1 : Math.min(2, aliasPhoneticTokens.length);
  return overlap >= requiredOverlap || phoneticOverlap >= requiredPhoneticOverlap;
}

export function queryExplicitlyRejectsFlight(query: string): boolean {
  const normalized = normText(query);
  const namesGroundLeg = /газраар|автобусаар|галт тэрэг/.test(normalized);
  const namesFlightLeg = /нисэх|нислэг|онгоц/.test(normalized);
  if (namesGroundLeg && namesFlightLeg) return false;
  return (
    normalized.includes("нислэггүй") ||
    normalized.includes("газрын аялал") ||
    normalized.includes("газрын аяллын") ||
    normalized.includes("газраар") ||
    normalized.includes("автобусаар") ||
    normalized.includes("галт тэрэг") ||
    normalized.includes("no flight") ||
    normalized.includes("land tour")
  );
}

export function queryWantsLandOnlyEnhanced(query: string): boolean {
  if (asksLandOrFlight(query)) return false;
  const normalized = normText(query);
  if (queryExplicitlyRejectsFlight(query)) return true;

  const explicitlyWantsFlight =
    normalized.includes("газар нислэг") ||
    normalized.includes("хосолсон") ||
    normalized.includes("онгоц") ||
    normalized.includes("нислэгтэй");
  if (explicitlyWantsFlight) return false;

  return (
    normalized.includes("газрын аялал") ||
    normalized.includes("газрын аяллын") ||
    normalized.includes("газрын") ||
    normalized.includes("газраар") ||
    normalized.includes("автобусаар") ||
    normalized.includes("галт тэрэг") ||
    normalized.includes("land tour")
  );
}

export function queryWantsLandFlightCombo(query: string): boolean {
  if (asksLandOrFlight(query)) return false;
  const normalized = normText(query);
  if (queryExplicitlyRejectsFlight(query)) return false;
  return (
    normalized.includes("газар нислэг") ||
    normalized.includes("нислэг хосолсон") ||
    normalized.includes("хосолсон") ||
    (/(?:газраар|автобусаар|галт тэрэг)/.test(normalized) && /(?:нисэх|нислэг|онгоц)/.test(normalized))
  );
}

// Whether the query explicitly mentions a flight component.
export function queryWantsFlight(query: string): boolean {
  if (queryExplicitlyRejectsFlight(query)) return false;
  // "Онгоцны тийз багтсан уу?" asks what the fare covers — it is not a request
  // for a flight-based tour. Left in, the bare "онгоц" made this read as a trip
  // preference, which suppressed the name-coverage check and let the cruise
  // ("Усан онгоцны аялал") stand as a rival candidate to a tour the customer
  // had already named. Drop the ticket phrase before judging preference.
  const withoutTicketPhrases = query.replace(
    /(?:онгоцны|нислэгийн)?\s*тийз(?:ний|гүй|тэй)?/gi,
    " ",
  );
  return /нислэг|онгоц|хосолсон|нислэгтэй/i.test(withoutTicketPhrases);
}

export function queryWantsDirectFlight(query: string): boolean {
  const normalized = normText(query);
  return (
    normalized.includes("шууд нислэг") ||
    normalized.includes("шууд нислэгтэй") ||
    normalized.includes("shuud nisleg") ||
    normalized.includes("shuud nislegtei") ||
    normalized.includes("shuud нислэг") ||
    normalized.includes("shuud нислэгтэй") ||
    normalized.includes("direct flight") ||
    // A bare «Shuud» is the direct flight, not a trip whose title happens to hold the word (live 12-18: a sold-out one).
    /^\s*(?:shuud|шууд)(?:\s+(?:uu|yu|үү|уу|юу))?\s*[?.!]*\s*$/.test(normalized) ||
    // Typed fast on a phone: "shuud nudleg", "shud nisleg", "shiud nislegtei", «шуул нтслэгтэй» (live 12-15).
    // (normText already turns a correctly typed "nislegtei" into Cyrillic.)
    /(?:^|\s)(?:sh(?:uu?|iu+|yy|vv)[dl]|шуу?[дл])\s+(?:n[iu][sd]?l[ei]g|н[иүт]с?лэг|нтслэг|нислэг)/.test(normalized)
  );
}

export function queryWantsSeaBeach(query: string): boolean {
  return isSeaWordText(normText(query));
}

/** A word that means sea or beach — whole words, so "Зэрэглээ" (эрэг inside) or "season" are not the sea. */
function isSeaWordText(text: string): boolean {
  return text.split(/[^\p{L}]+/u).some((word) =>
    word.startsWith("далай") || word.startsWith("тэнгис") ||
    (word.startsWith("эрэг") && !word.startsWith("эрэгтэй")) ||
    word === "beach" || word === "sea" || word === "seaside");
}

export function tripHasSeaBeach(trip: TravelTrip): boolean {
  const haystack = normText(
    [
      trip.category || "",
      trip.route_name,
      trip.source_description || "",
      trip.notes || "",
      ...getAliases(trip),
    ].join(" "),
  );
  // Whole words only: "sea" inside "season" and "эрэг" inside "эрэгтэй" made a health-check
  // trip with no coast a "sea" trip.
  return isSeaWordText(haystack);
}

/**
 * "эхний 7 хоног", "сүүлийн 7 хоног", "ирэх долоо хоног", "ehnii 7 honog": a calendar
 * WEEK (a span of dates), not a trip that lasts seven days. "<сар> эхний 7 хоногт байгаа
 * юу" ("anything in the first week of <month>?") was answered with one trip's length
 * and "shall I find one that long?" (2026-10-17). A bare "7 хоногийн аялал" stays a length.
 */
export function isCalendarWeekPhrase(query: string): boolean {
  const normalized = normText(query);
  return /(?:эхний|сүүлийн|сүүлчийн|дараагийн|дараа|ирэх|энэ|өнгөрсөн|\d\s*(?:дахь|дэх|дугаар)|хоёр\s*дахь|гурав\s*дахь|ehnii|suuliin|daraagiin|ireh|ene)\s+(?:[1-4]\s+)?(?:7|долоо|doloo)\s*(?:хоног|honog)/u.test(normalized);
}

/**
 * Day-count the customer asked for ("5-6 хоногт", "7 хоногийн", "5 өдрийн
 * аялал"), as [min, max] inclusive — or null when the message names no
 * length. A live customer asked "5-6 хоногт... боломж байдаг уу?" for a
 * destination whose only matches are 8-10 day tours, got those unfiltered,
 * said so explicitly, and got the identical answer again (2026-10-02) — the
 * day count was never read at all. "хоног" (full day) is treated the same as
 * "өдөр" (the catalog's own word, which counts the travel/arrival day too).
 */
export function queryRequestsDurationDays(query: string): [number, number] | null {
  if (isCalendarWeekPhrase(query)) return null;
  const normalized = normText(query);
  // normText intentionally removes punctuation, so "5-6 хоног" reaches this
  // function as "5 6 хоног". Accept either representation and Mongolian case
  // endings such as "хоногт".
  const range = /(\d{1,2})\s*(?:[-–~]|\s+)\s*(\d{1,2})\s*(?:хоног|өдөр)(?:т|ийн|өөр|тэй)?/.exec(normalized);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    return a <= b ? [a, b] : [b, a];
  }
  const single = /(\d{1,2})\s*(?:хоног|өдөр)(?:ийн|т|өөр|тэй)?/.exec(normalized);
  if (single) {
    const n = Number(single[1]);
    return [n, n];
  }
  return null;
}

/** "8 өдөр 7 шөнө" / "5 шөнө / 6 өдөр" → 8 / 6. Null when unparseable. */
export function tripDurationDays(trip: TravelTrip): number | null {
  const structured = trip.extra?.duration_days;
  if (typeof structured === "number" && Number.isInteger(structured) && structured > 0) return structured;
  const text = trip.duration_text || "";
  const match = /(\d{1,2})\s*өдөр/.exec(text);
  return match ? Number(match[1]) : null;
}

/**
 * Stated duration requirements are exact. Nearby tours may be suggested as
 * alternatives, but cannot be returned as satisfying this requirement.
 */
export function tripMatchesRequestedDuration(trip: TravelTrip, range: [number, number]): boolean {
  const days = tripDurationDays(trip);
  if (days == null) return false;
  return days >= range[0] && days <= range[1];
}

function hasDisambiguatingModifier(query: string): boolean {
  const normalized = normText(query);
  return (
    normalized.includes("наадам") ||
    normalized.includes("наадмын") ||
    normalized.includes("парк") ||
    normalized.includes("усан") ||
    normalized.includes("shopping") ||
    normalized.includes("дэлгүүр") ||
    normalized.includes("хямд") ||
    normalized.includes("хамгийн") ||
    normalized.includes("тусгай") ||
    /(\d{1,2})\s*(өдөр|шөнө)/.test(normalized)
  );
}

function tripSearchText(trip: TravelTrip): string {
  return normText([
    trip.route_name,
    trip.duration_text,
    trip.category,
    trip.notes,
    trip.source_description,
    ...getAliases(trip),
  ].filter(Boolean).join(" "));
}

function durationVariantScore(query: string, trip: TravelTrip): number {
  const normalized = normText(query);
  const haystack = tripSearchText(trip);
  let score = 0;
  for (const match of normalized.matchAll(/(\d{1,2})\s*(өдөр|шөнө)/g)) {
    const amount = match[1];
    const unit = match[2];
    const target = `${amount} ${unit}`;
    const hasTarget = haystack.includes(target);
    const hasCompetingSameUnit = new RegExp(`\\d{1,2}\\s*${unit}`).test(haystack);
    if (hasTarget) score += 120;
    else if (hasCompetingSameUnit) score -= 120;
  }
  return score;
}

function examFeeIntentScore(query: string, trip: TravelTrip): number {
  const normalized = normText(query);
  const asksFreeExam = normalized.includes("үнэгүй шинжилгээ");
  const asksPaidExam = normalized.includes("үнэтэй шинжилгээ") || normalized.includes("төлбөртэй шинжилгээ");
  if (!asksFreeExam && !asksPaidExam) return 0;

  const haystack = tripSearchText(trip);
  const extra = (trip.extra || {}) as Record<string, unknown>;
  const hasExamFees = Array.isArray(extra.extra_fees) &&
    (extra.extra_fees as Array<Record<string, unknown>>).some((fee) =>
      typeof fee.label === "string" && normText(fee.label).includes("шинжилгээ"),
    );

  if (asksFreeExam) {
    if (haystack.includes("үнэгүй шинжилгээ")) return 180;
    if (haystack.includes("үнэтэй шинжилгээ") || hasExamFees) return -180;
  }
  if (asksPaidExam) {
    if (haystack.includes("үнэтэй шинжилгээ") || hasExamFees) return 180;
    if (haystack.includes("үнэгүй шинжилгээ")) return -180;
  }
  return 0;
}

/**
 * A trip's own identity text — route name plus aliases, nothing else. Notes,
 * descriptions and day-by-day itineraries are deliberately excluded: a city
 * mentioned in passing inside a programme must not make that trip look like a
 * name match for the city the customer asked about.
 */
function tripIdentityText(trip: TravelTrip): string {
  return normText([tripIdentityName(trip.route_name), ...getAliases(trip)].join(" "));
}

/**
 * True when every route word the customer typed appears in this trip's own
 * name — i.e. nothing in their message rules this trip out.
 *
 * Checked against the Cyrillic name AND its phonetic Latin form, because real
 * customers type romanised Mongolian ("<city> <city> <city>"). Comparing
 * Latin input to a Cyrillic-only name matches nothing, which would make an
 * ambiguous query look specific and send one tour's price and poster.
 */
function tripNameCoversQuery(trip: TravelTrip, tokens: string[]): boolean {
  if (!tokens.length) return false;
  const identity = tripIdentityText(trip);
  const identityLatin = phoneticLatinText(identity);
  const identityLatinTokens = identityLatin.split(/\s+/).filter(Boolean);
  return tokens.every((token) => {
    if (identity.includes(token)) return true;
    const latinToken = phoneticLatinText(token);
    if (!latinToken) return false;
    if (identityLatin.includes(latinToken)) return true;
    // Case endings: "<city>" (<хот>) must cover a name that spells it
    // "хаалга". Substring matching only accepted the one trip whose name happens
    // to use the same ending, so three "<хот>" trips looked like one
    // unique match and a price + poster were sent for a guess.
    return identityLatinTokens.some((identityToken) => phoneticTokenMatches(latinToken, identityToken));
  });
}

function isAdjacentSwap(a: string, b: string): boolean {
  if (a.length !== b.length || a.length < 5) return false;
  const diff = [...a].map((char, index) => (char === b[index] ? -1 : index)).filter((index) => index >= 0);
  return diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]];
}

const PHRASE_FILLER_LATIN = new Set(
  ["hi", "hii", "hello", "сайн", "байна", "уу", "юу", "вэ", "бэ", "үнэ", "хэд", "мэдээлэл", "авъя", "авья"].map(
    (word) => phoneticLatinText(word),
  ),
);

/**
 * True when the customer's words (4 or more) appear IN ORDER as a contiguous
 * run in the trip name, tolerating case endings, one-letter typos and swapped
 * letters ("хослосон" ~ "хосолсон").
 */
function nameContainsPhraseInOrder(routeName: string, query: string): boolean {
  const words = phoneticLatinText(query)
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !PHRASE_FILLER_LATIN.has(token));
  if (words.length < 4) return false;
  const nameTokens = phoneticLatinText(routeName).split(/\s+/).filter((token) => token.length >= 2);
  const same = (a: string, b: string) => a === b || phoneticTokenMatches(a, b) || isAdjacentSwap(a, b);
  for (let start = 0; start + words.length <= nameTokens.length; start += 1) {
    if (words.every((word, offset) => same(word, nameTokens[start + offset]))) return true;
  }
  return false;
}

function routeContentTokens(query: string): string[] {
  const filler = new Set([
    "хэд",
    "юу",
    "вэ",
    "уу",
    "байна",
    "байгаа",
    "бол",
    "болно",
    "талаар",
    "мэдээлэл",
    "мэдээ",
    "авах",
    "авъя",
    "авя",
    "awy",
    "medeelel",
    "medee",
    "une",
    "hed",
    "ve",
    "uu",
    "baina",
    "yu",
    // Cyrillic counterparts of the Latin filler above. Without these, "<хот>
    // хаалга үнэ хэд вэ?" keeps "үнэ" as a route token, no trip name contains
    // it, and the ambiguity check below silently concludes the query is
    // specific — the exact path that answered a 3-way ambiguous name with one
    // confident price.
    "үнэ",
    "үнийн",
    "зураг",
    "зургууд",
    "хөтөлбөр",
    "хөтөлбөрийг",
    "үзэх",
    "үзүүлээч",
    "харах",
    "харуулаач",
    // Words that belong to the QUESTION, not to a destination. "онгоцны тийз"
    // ("plane ticket") made "<аялал> онгоцны тийз багтсан уу?" nominate the
    // cruise tour, whose name contains "онгоцны" ("Усан онгоцны аялал"), so a
    // customer who named their trip was asked which trip they meant.
    "онгоц",
    "онгоцны",
    "нислэгийн",
    "тийз",
    "тийзний",
    "багтсан",
    "багтаагүй",
    "орсон",
    "хоол",
    "хооллолт",
    // "<хот> руу" / "<хот> рүү явах" ("to <city>"): a postposition. Fuzzy-matched against trip names it picked
    // a trip whose title merely held a similar sound ("<city> руу" chose one of six trips of that city).
    "руу",
    "рүү",
    "ruu",
    "ruugaa",
  ]);
  return unique(keywordTokens(query).filter((token) => !filler.has(token)));
}

// Whether a trip is a land+flight combo based on its category or name.
export function tripIsLandFlightCombo(trip: TravelTrip): boolean {
  const structured = trip.extra?.transport_type;
  if (["direct_flight", "land", "land_flight", "cruise"].includes(String(structured))) return structured === "land_flight";
  const haystack = normText(
    [
      trip.category || "",
      trip.route_name,
      trip.source_description || "",
      trip.notes || "",
      ...getAliases(trip),
    ].join(" "),
  );
  return (
    haystack.includes("газар нислэг") ||
    (haystack.includes("газар") &&
      haystack.includes("нислэг") &&
      haystack.includes("хосолсон"))
  );
}

export function tripMatchesLandFlightComboIntent(trip: TravelTrip): boolean {
  if (tripIsLandFlightCombo(trip)) return true;
  const haystack = normText(
    [
      trip.category || "",
      trip.route_name,
      trip.source_description || "",
      trip.notes || "",
      ...getAliases(trip),
    ].join(" "),
  );
  // Some imported combo products say only "хосолсон аялал" in the source
  // description, not the stricter "газар нислэг хосолсон" category. When the
  // customer explicitly asks for a land+flight/combo variant, include these
  // inferred combo trips so the resolver does not fall through to the model
  // and guess the plain direct-flight sibling.
  return haystack.includes("хосолсон") && !tripIsDirectFlight(trip);
}

function tripIsLandOnly(trip: TravelTrip): boolean {
  const structured = trip.extra?.transport_type;
  if (["direct_flight", "land", "land_flight", "cruise"].includes(String(structured))) return structured === "land";
  if (tripIsLandFlightCombo(trip)) return false;
  const haystack = normText(
    [
      trip.category || "",
      trip.route_name,
      trip.source_description || "",
      trip.notes || "",
      ...getAliases(trip),
    ].join(" "),
  );
  return (
    haystack.includes("газрын аялал") ||
    haystack.includes("газрын") ||
    haystack.includes("газраар") ||
    haystack.includes("автобус") ||
    haystack.includes("галт тэрэг") ||
    haystack.includes("нислэггүй")
  );
}

export function tripIsDirectFlight(trip: TravelTrip): boolean {
  // A title that says the flight connects through another city («… дамжин нислэгтэй», «… -ээр дамжих») is no direct flight,
  // whatever transport type was saved with it (live 12-10: «шууд нислэг» listed a connecting trip saved as direct_flight first).
  const title = normText(trip.route_name || "");
  if (/дамж(?:ин|их|уулж|ина)|transit/u.test(title) && !title.includes("шууд")) return false;
  const structured = trip.extra?.transport_type;
  if (["direct_flight", "land", "land_flight", "cruise"].includes(String(structured))) return structured === "direct_flight";
  if (tripIsLandFlightCombo(trip)) return false;
  const haystack = normText(
    [
      trip.category || "",
      trip.route_name,
      trip.source_description || "",
      trip.notes || "",
      ...getAliases(trip),
    ].join(" "),
  );
  if (haystack.includes("шууд нислэг") || haystack.includes("шууд нислэгтэй") || haystack.includes("direct flight")) return true;
  // No transport saved and no "шууд нислэг" in its words: a program whose first day flies out of Ulaanbaatar is a direct
  // flight (2026-11-30: «Shanghai ruu 12.21 shuud nisleg» left out the 12/22 Shanghai trip, saved with no transport type).
  const days = Array.isArray(trip.extra?.itinerary_days) ? (trip.extra.itinerary_days as ItineraryDay[]) : [];
  if (!days.length) return false;
  const read = detectTransportType({ title: trip.route_name, days });
  return read.sure && read.transport === "direct_flight";
}

/**
 * Narrows a catalog to the transport type the customer asked for, so a date
 * question ("10 сарын 20-27 хооронд явах шууд нислэгтэй ямар аялал байгаа вэ")
 * lists only direct-flight trips. The date-availability answer used to list every
 * trip that departs, so a customer asking for direct flights was shown land tours
 * and land+flight combos. Mirrors the same intent filters findTripMatches applies.
 */
export function filterTripsByTransportIntent(text: string, trips: TravelTrip[]): TravelTrip[] {
  const wantsCombo = queryWantsLandFlightCombo(text);
  const wantsDirect = queryWantsDirectFlight(text) && !wantsCombo;
  const wantsLandOnly = queryWantsLandOnlyEnhanced(text) && !queryWantsFlight(text);
  if (wantsCombo) return trips.filter(tripMatchesLandFlightComboIntent);
  if (wantsDirect) return trips.filter(tripIsDirectFlight);
  if (wantsLandOnly) return trips.filter((trip) => tripIsLandOnly(trip) && !tripIsCruise(trip));
  return trips;
}

export function tripIsCruise(trip: TravelTrip): boolean {
  const structured = trip.extra?.transport_type;
  if (["direct_flight", "land", "land_flight", "cruise"].includes(String(structured))) return structured === "cruise";
  const category = normText(trip.category || "");
  const name = normText(trip.route_name);
  return (
    category.includes("круз") ||
    category.includes("усан онгоц") ||
    name.includes("круз") ||
    name.includes("усан онгоц")
  );
}

function findLooseTripMatch(text: string, trips: TravelTrip[], options?: { hasBrochureIntent?: boolean } & TripMatchOptions) {
  if (isNoTripText(text)) return null;
  const query = normText(text);
  const queryPhonetic = phoneticLatinText(text);
  // Use keywordTokens() so generic route words (газар, нислэг, аялал, хосолсон…)
  // don't act as false-positive boosters and rank the wrong trip higher.
  const dropDayCount = withoutBareDayCount(text, trips);
  const queryKeywords = dropDayCount(unique(keywordTokens(text)));
  const queryPhoneticKeywords = dropDayCount(unique(phoneticKeywordTokens(text)));
  // Nothing but generic words ("aylal", "аялал") names no trip. The strict
  // matcher already bails here; without the same check, a bare "aylal" matched
  // one trip whose alias happens to end in "аялал" and got its full card.
  if (!queryKeywords.length && !queryPhoneticKeywords.length) return null;
  const landOnly = queryWantsLandOnlyEnhanced(text);
  const wantsCombo = queryWantsLandFlightCombo(text);
  const wantsDirectFlight = queryWantsDirectFlight(text) && !wantsCombo;
  const wantsFlight = queryWantsFlight(text);
  const wantsSeaBeach = queryWantsSeaBeach(text);
  const hasBrochure = options?.hasBrochureIntent ?? false;
  const requestedMonthDays = extractQueryMonthDays(text);
  let best: TravelTrip | null = null;
  let bestScore = 0;
  let secondScore = 0;

  for (const trip of trips) {
    if (!canMatchTripStatus(trip, options)) continue;
    if (wantsCombo && !tripIsLandFlightCombo(trip)) continue;
    if (wantsDirectFlight && !tripIsDirectFlight(trip)) continue;
    if (landOnly && !wantsFlight && !tripIsLandOnly(trip)) continue;
    if (wantsSeaBeach && !tripHasSeaBeach(trip)) continue;
    if (landOnly && tripIsCruise(trip)) continue;
    const routeNorm = normText(trip.route_name);
    const routePhonetic = phoneticLatinText(trip.route_name);
    // Filter route words through keywordTokens as well (strips GENERIC_ROUTE_WORDS).
    const routeKeywords = unique(keywordTokens(trip.route_name));
    const routePhoneticKeywords = unique(phoneticKeywordTokens(trip.route_name));
    const matchedWordCount = routeKeywords.filter((word) => queryKeywords.includes(word)).length;
    const phoneticMatchedWordCount = routePhoneticKeywords.filter((word) => queryPhoneticKeywords.includes(word)).length;
    const aliases = getAliases(trip);
    const aliasExactHit = aliases.some((alias) => aliasOccursInQuery(alias, query, queryPhonetic)) ? 1 : 0;
    const aliasTokenHit = aliases.some((alias) =>
      hasLooseAliasMatch(query, queryKeywords, alias, queryPhonetic, queryPhoneticKeywords),
    ) ? 1 : 0;
    const exactRouteHit = query.includes(routeNorm) || (routePhonetic.length > 0 && queryPhonetic.includes(routePhonetic)) ? 1 : 0;
    // Date, transport, beach and brochure bonuses only rank trips the customer
    // actually named. Alone they once made "<date> 2 том хүн 1 хүүхэд" (no place
    // at all) a confident answer for whichever trip departs that day.
    if (!exactRouteHit && !aliasExactHit && !aliasTokenHit && !matchedWordCount && !phoneticMatchedWordCount) continue;
    let score =
      exactRouteHit * 10 +
      aliasExactHit * 8 +
      aliasTokenHit * 6 +
      Math.max(matchedWordCount, phoneticMatchedWordCount) * 3;

    // Category-intent alignment bonuses and penalties.
    const isCombo = tripIsLandFlightCombo(trip);
    const isCruise = tripIsCruise(trip);
    const tripCat = (trip.category || "").toLowerCase();
    if (landOnly) {
      if (tripCat === "газрын аялал") score += 100;
      // Penalise land+flight combos heavily when user said "газрын аялал".
      if (isCombo && !wantsFlight) score -= 100;
      if (!tripCat.includes("газрын") || !tripCat.includes("аялал")) score -= 180;
      if (isCruise) score -= 260;
    }
    if (wantsCombo && isCombo) score += 180;
    if (wantsCombo && !isCombo) score -= 180;
    if (wantsFlight && isCombo) score += 50;
    if (wantsSeaBeach && tripHasSeaBeach(trip)) score += 180;
    if (landOnly && tripCat.includes("газрын") && tripCat.includes("аялал")) score += 20;
    if (landOnly && isCombo && !wantsFlight) score -= 50;
    score += durationVariantScore(text, trip);
    score += examFeeIntentScore(text, trip);

    // Bonus when alias is a precise land-only spelling variant.
    const landAliasHit = getAliases(trip).some((alias) => {
      const an = normText(alias);
      const ap = phoneticLatinText(alias);
      return an.includes("газрын") && (query.includes(an) || (ap.length > 0 && queryPhonetic.includes(ap)));
    });
    if (landAliasHit) score += 80;
    const enhancedLandAliasHit = aliases.some((alias) => {
      const an = normText(alias);
      return (
        (an.includes("газрын") || an.includes("газраар") || an.includes("нислэггүй")) &&
        hasLooseAliasMatch(query, queryKeywords, alias, queryPhonetic, queryPhoneticKeywords)
      );
    });
    if (enhancedLandAliasHit && !landAliasHit) score += 100;
    else if (enhancedLandAliasHit) score += 20;

    // Bonus when user wants a brochure and this trip actually has one.
    if (hasBrochure && getTripBrochureAsset(trip)) score += 100;
    if (requestedMonthDays.length > 0) {
      score += requestedMonthDays.some((date) => tripHasMonthDay(trip, date))
        ? 120
        : -30;
    }

    if (score > bestScore) {
      secondScore = bestScore;
      bestScore = score;
      best = trip;
    } else if (score > secondScore) {
      secondScore = score;
    }
  }

  if (!best || bestScore === 0) return null;
  if (bestScore - secondScore <= 1) return null;
  return best;
}

export function isStructuredTripQuestion(text: string) {
  // "хөтөлбөр" (programme) literally contains "төлбөр" (payment): хө+төлбөр. A
  // bare "Хөтөлбөр" was therefore a "structured price question", found no trip
  // and was handed to staff as no-data. Blank the word out before matching so
  // it is left to the programme path, which knows about the conversation.
  const normalized = normText(text).replace(/хөтөлбөр\S*/g, " ");
  return STRUCTURED_QUERY_SIGNALS.some((signal) => normalized.includes(signal));
}

/**
 * True when the message asks for prices / programme / information but names no
 * destination at all ("Үнэ", "Хэд хоногийн аялал хэдэн төг вээ", "Aylaluud").
 * The right response is the question a person would ask — which trip? — not a
 * hand-off to staff with the bot paused for that customer.
 *
 * Deliberately strict: every word must be a known request/filler word, and a
 * number disqualifies it (a bare digit answers a clarification, "10 сар" names
 * a date). An unknown word — a city, a trip name — means the customer named
 * something we may simply not offer ("<хот>"), which staff should see.
 */
/**
 * The text Messenger pre-fills when someone taps "Send message" on an ad ("Can you tell me
 * more about your ad?", "Is this still available?"). It asks for information but names no
 * trip — the ad does, through the referral, which is not always delivered. Without a trip
 * selected from the referral it is the same request as a bare "мэдээлэл авъя"; one such
 * customer got silence while the ads were running (2026-10-16).
 */
const AD_PREFILL_RE = /^(?:hi|hello)?[!.,\s]*(?:can\s+(?:you|i)\s+(?:tell\s+me|get)\s+more\s+(?:about|info(?:rmation)?\s+(?:on|about))\s+(?:your|this)\s+ad|can\s+i\s+get\s+more\s+info(?:rmation)?\s+(?:on|about)\s+this|is\s+this\s+(?:still\s+)?available|i'?m\s+interested(?:\s+in\s+this)?|tell\s+me\s+more(?:\s+about\s+(?:this|your\s+ad))?)\s*[?.!]*$/i;

/** Meta's other stock ad buttons seen live: "Can I learn more about your business?" (12-06). */
const AD_PREFILL_MORE_RE = /^(?:hi|hello)?[!.,\s]*can\s+i\s+learn\s+more\s+about\s+(?:your\s+business|this|your\s+ad)\s*[?.!]*$/i;

/**
 * Meta's price button on an ad, as Mongolian Facebook shows it: «Аяллын үнийг түрээслэх боломжтой юу?» (a machine
 * translation; it asks the trip's price). Ten customers sent it 12-03 .. 12-06 and every one got silence.
 * The same button on a newer ad reads «Аяллын үнийг төлбөртэй эсэх?» (15 people 12-22 .. 12-23, silence again).
 */
const AD_PRICE_PRESET_RE = /^аяллын\s+үнийг\s+(?:түрээслэх\s+боломжтой\s+юу|төлбөртэй\s+эсэх)\s*[?.!]*$/iu;

export function isAdPricePreset(text: string): boolean {
  return AD_PRICE_PRESET_RE.test(text.trim());
}

export function isAdPrefillMessage(text: string): boolean {
  return AD_PREFILL_RE.test(text.trim()) || AD_PREFILL_MORE_RE.test(text.trim()) || isAdPricePreset(text);
}

/** «Suudal bnu» on its own: seats of which trip? (12-26: silence). */
const SEATS_ONLY = /^(?:суудал|suudal|sudal)\s*(?:бай?на|бий|бга|байгаа|бн\p{L}*|bai?na|bii|bga+|baigaa|bn\p{L}*)?\s*(?:уу|юу|uu|yu+)?[\s?.!]*$/iu;

export function isGenericTripRequest(text: string): boolean {
  if (isAdPrefillMessage(text) || SEATS_ONLY.test(text.trim()) || isRouteOnly(text)) return true;
  const tokens = normText(text).split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 10) return false;
  return tokens.every((token, index) => {
    if (/\d/.test(token)) {
      // "5tom hun 1huuhed", "2 том хүн": a passenger count is still no trip.
      // Any other number ("10 сар") names a date and disqualifies it.
      return PASSENGER_COUNT_TOKEN.test(token) ||
        (/^\d{1,2}$/.test(token) && PASSENGER_WORDS.has(phoneticLatinText(tokens[index + 1] || "")));
    }
    return GENERIC_ROUTE_WORDS.has(token) || GENERIC_REQUEST_WORDS.has(token) ||
      GENERIC_REQUEST_PHONETIC.has(phoneticLatinText(token));
  });
}

const PASSENGER_WORDS = new Set(["tom", "hun", "huuhed", "huuhd", "nyrai", "narai", "huuhdiin"].map((w) => phoneticLatinText(w)));
const PASSENGER_COUNT_TOKEN = /^\d{1,2}(?:том|хүн|хүүхэд|нярай|tom|hun|huuhed|huuhd|nyrai)$/;
// The same request words as typed in Latin letters, plus the everyday verbs
// around them ("hutulbur unii medeelel ywuulj uguuch", "дэлгэрэнгүй явуулаач").
const GENERIC_REQUEST_PHONETIC = new Set(
  [
    ...GENERIC_REQUEST_WORDS, ...GENERIC_ROUTE_WORDS,
    "hutulbur", "hutulbr", "xutulbur", "hotolbor", "delgerengui", "delgerengvi", "дэлгэрэнгүй",
    "ywuulj", "yvuulj", "yavuulj", "явуулж", "явуулна", "явуулаач", "yavuulaach", "uguuch", "ugnuu",
    "yavuulsaad", "yawuulsaad", "ywuulaad", "yavuulaad", "явуулаад", "явуулчих", "yavuulchih",
    "uguurei", "ugnu", "avei", "авей", "avay", "өгөөч", "өгнө", "өгөөрэй", "avii", "awii", "awah", "awya", "avya", "авмаар",
    "hergtei", "heregtei", "хэрэгтэй", "medmeer", "мэдмээр", "bn", "bnu", "bna", "bga", "baigaa", "tom",
    "hun", "hari", "harii", "xarii", "xari", "хари", "харъя", "harya", "том", "хүн", "хүүхэд", "huuhed", "нярай", "nyrai", "tanai", "манайх", "sonirhoj", "сонирхож",
  ].map((word) => phoneticLatinText(word)),
);

export function hasProgramIntent(text: string) {
  const normalized = normText(text);
  return (
    PROGRAM_QUERY_SIGNALS.some((signal) => normalized.includes(signal)) ||
    // «Хөдөлбөр» is «хөтөлбөр» typed with д (live 2026-12-16: «Хөдөлбөр сонирхоё» got no programme).
    /х[аөо][тд][өо]лб[өо]р|зураг|өдөр\s*өдөр|program|pdf|itinerary|day\s*by\s*day/i.test(text) ||
    // Latin typing: "hutulbur hary", "hotolbor", "hutulbut" (a real typo), "hudulbur", "zurag".
    /\b(?:k?h|x)[uoөv][td][uoөv]lb[uoөv][rt]\w*|\bzurag\w*/i.test(text)
  );
}

export function getTripBrochureAsset(trip: TravelTrip): ProgramAsset | null {
  // A poster-linked trip's brochure is whatever the poster renders to right
  // now, so it wins over both a Facebook attachment cached before the last
  // edit and a copy uploaded to storage that may no longer be deliverable.
  const posterId = getTripLooseField(trip, "poster_trip_id");
  if (typeof posterId === "string" && posterId.trim().length > 0) {
    const posterPdfUrl = getPosterPdfPublicUrl(posterId.trim());
    if (posterPdfUrl) return { type: "url", value: posterPdfUrl };
  }

  const id = getTripLooseField(trip, "source_file_attachment_id");
  if (typeof id === "string" && id.length > 0) return { type: "id", value: id };

  const url = getTripLooseField(trip, "brochure_pdf_url");
  if (isUsableStoredPdfUrl(url)) return { type: "url", value: url.trim() };

  return null;
}

/**
 * The persisted, published website page stays current after a trip edit.
 * A generated slug is valid too: the website routes by its saved slug,
 * regardless of whether staff have renamed it.
 */
export function getTripWebsiteLink(trip: TravelTrip): string | null {
  return publishedTripWebsiteLink(trip);
}

export function isPosterLinkedTrip(trip: TravelTrip | null | undefined): boolean {
  if (!trip) return false;
  const posterTripId = getTripLooseField(trip, "poster_trip_id");
  return typeof posterTripId === "string" && posterTripId.trim().length > 0;
}

// getGroupDateTexts lives in travelFastPathsPricing.ts, but getTripSearchHaystack
// (defined above) needs it — re-declared here to avoid a circular import since
// pricing imports search helpers. Kept byte-identical to the pricing copy.
function getGroupDateTexts(group: Record<string, unknown> | DepartureDateGroup): string[] {
  const values: string[] = [];
  const raw = group as Record<string, unknown>;
  for (const key of ["dates", "date_keys", "display_dates"]) {
    const input = raw[key];
    if (!Array.isArray(input)) continue;
    for (const item of input) {
      if (typeof item === "string" && item.trim()) values.push(item.trim());
    }
  }
  return unique(values);
}
