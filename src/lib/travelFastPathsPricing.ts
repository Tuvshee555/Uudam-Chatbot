/**
 * Date/price parsing utilities and price-formatting reply builders for the
 * fast-path layer: intent detectors (price/duration/schedule/flight/etc.),
 * Mongolian date-text parsing, price-group lookups, and the price-focused
 * reply fragments reused by the top-level structured-reply builder.
 */

import { departureMatchesScope, filterFutureDepartureDates, isPlaceholderDepartureText, parseDepartureDateText, requestedDepartureScope, type RequestedDepartureScope, type ResolvedDepartureDate } from "./travelDates";
import { formatPriceRange } from "./priceRange";
import { INFANT_FARE_ASK } from "./infantFareAsk";
import { lowestAdultFareFrom, resolveTripOffer, resolveTripOfferFareCard, type PassengerKind, type ResolvedTripOffer } from "./tripOffers";
import { buildFarePriceLines, dateIsOnSale, displayAgeBand, onSaleDepartureText, shortDate, upcomingDepartures } from "./tripFareBlock";
import { verifyTripReply } from "./tripReplyVerification";
import { customerDate } from "./customerDate";
import { BOOKING_WEBSITE_URL } from "./bookingWebsite";
import { holidayWindowOf } from "./askedWindow";
import { stripTripNamesForIntent } from "./customerTurn";
import { holidayDatesFor, holidayDatesToShow, type ResolvedHoliday } from "./holidayDepartures";
import type { TravelTrip } from "./travelOps";
import {
  withFutureDepartureDates,
  formatMoney,
  getPriceGroups,
  getStructuredPriceGroups,
  isDocumentedFreeFare,
  isInfantShapedAge,
  normText,
  unique,
  uniqueMonthDays,
  type DepartureDateGroup,
  type MonthDay,
} from "./travelFastPathsSearch";
import { canonicalPartyWords } from "./travelTextNorm";

/**
 * Passenger fares only. A 0₮ adult/child/infant price is missing data from an
 * extracted poster, not a real free seat — and rendered verbatim it tells the
 * customer "Нярай: 0₮", i.e. this passenger travels free, which the agency then
 * has to either honour or argue out of a screenshot. Treat non-positive fares as
 * absent so the caller falls back to a real price or stays silent.
 *
 * Deliberately NOT applied to deposits, discounts or extra fees: a genuine 0
 * there ("no deposit required") is meaningful, so those keep using formatMoney.
 */
/** The years each departure was frozen to when the trip was saved (see resolveDepartureDatesAtWrite). */
export function tripResolvedDates(trip: TravelTrip): ResolvedDepartureDate[] | undefined {
  const resolved = ((trip.extra || {}) as Record<string, unknown>).departure_dates_resolved;
  return Array.isArray(resolved) ? (resolved as ResolvedDepartureDate[]) : undefined;
}

export function formatPassengerMoney(value: number | null | undefined, currency: string) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  if (isPlaceholderTugrikFare(value, currency)) return null;
  return formatMoney(value, currency);
}

/**
 * A tugrik fare under 1,000₮ is a placeholder typed to get past a required
 * field, not a price: the bot listed "нярай 1₮" to customers. Real fares in
 * this catalog start in the hundreds of thousands.
 */
function isPlaceholderTugrikFare(value: number, currency: string) {
  return (currency || "MNT").toUpperCase() === "MNT" && value < 1000;
}

const DIRECT_FLIGHT_POSITIVE_PATTERNS = [/шууд\s+нислэг/i];
const DIRECT_FLIGHT_NEGATIVE_PATTERNS = [
  /газар\s*\+\s*нислэг/i,
  /газар\s+нислэг\s+хосолсон/i,
  /газар\s+аялал/i,
  /газрын\s+аялал/i,
];

/** «tom hun 3say690, huuhed 2say690, zuw uu»: the fares read back to be confirmed (live 12-17: silence). */
export const confirmsFares = (text: string): boolean => /\d\s*(?:сая|say)(?!\p{L})[\s\S]*(?:зөв|зүв|z[ouö][wv])\s*(?:үү|уу|uu|vv)/iu.test(text);

export function hasPriceIntent(text: string) {
  return (
    /үнэ|хэд\s+вэ|хэдээр|хэд\s+болох|нийт|price|cost|total/i.test(text) ||
    // The payment word must start a word; it also occurs inside "хөтөлбөр".
    /(?:^|[^\p{L}])төлбөр/iu.test(text) ||
    // "хэд байсан бэ?", "хэд бэ", "хэдэн төгрөг": asked in the customer's own
    // words, not borrowed from an "үнэ" in the bot's previous reply.
    /хэд(?:эн)?\s*(?:байсан|бэ|билээ|билүү|төг\S*|мөнгө|болж)/i.test(text) ||
    confirmsFares(text) ||
    // The same asked in Latin letters ("une hed ve", "huuhed hed ve"): read as
    // no question at all, it went to the model, which answered "anything else?".
    // "vne": ү typed as v ("<attraction> bagtsan vne" got the inclusions without the price whenever
    // the model was not consulted, e.g. during the 2026-10-30 credit outage).
    /(?:^|[^a-z])(?:une|unee|unii|uniin|unetei|vne|vnee|vnii|vniin|vnetei)(?:[^a-z]|$)|(?:^|[^a-z])hed(?:en)?\s*(?:ve|vee|be|bile+|bilu+|bolh\S*|tug\S*|mungu)(?:[^a-z]|$)/i.test(text) ||
    /(\d{1,2}\s*(?:настай|нас|сар|сартай)\s*(?:хүүхэд|нярай)?|(?:хүүхэд|нярай)\s*\d{1,2}\s*(?:настай|нас|сар|сартай))/i.test(text) ||
    // "huuhed hed", "nyarai hed", "хүүхэд хэд": a fare kind and "how much" with no "вэ" (held-out 2026-11-02).
    /(?:^|[^\p{L}])(?:huuhed|huuhdiin|nyarai|tom\s*hun|хүүхэд|хүүхдийн|нярай|том\s*хүн)\s+(?:hed|heden|хэд|хэдэн)(?:[^\p{L}]|$)/iu.test(text) ||
    isPassengerCountOnly(text)
  );
}

export function hasDurationIntent(text: string) {
  // "Үнэ хэдэн хоног" asked both; "хэдэн хоног" alone was missed and the
  // card came back without its duration.
  // «өдрийн» / «шөнийн» ("how many days' trip") lose the vowel before the ending: «хэдэн өдрийн вэ?» is asked this way all the time.
  return /хэд(?:эн)?\s*(?:өдөр|өдр|хоног|хоно(?:х|но)(?!\p{L})|шөнө|шөн)|үргэлжил|duration|how long|\bhed(?:en)?\s*(?:honog|hono[hx]|udur|udr|shun|shon)/iu.test(text);
}

export function hasScheduleIntent(text: string) {
  return /гарах|огноо|хуваарь|хэзээ|schedule|date/i.test(text);
}

export function hasDirectFlightIntent(text: string) {
  return /шууд\s+нислэг|нислэгтэй\s+юу|flight/i.test(text);
}

export function hasExistenceIntent(text: string) {
  return /байна\s+уу|байгаа\s+юу|байх\s+уу|available/i.test(text);
}

export function hasSamePriceComparisonIntent(text: string) {
  return hasPriceIntent(text) && /адилхан|ижил|ялгаатай|өөр\s+үү/i.test(text);
}

export function detectDirectFlight(trip: TravelTrip) {
  const haystack = normText(
    [trip.route_name, trip.source_description, trip.notes].filter(Boolean).join(" "),
  );

  if (DIRECT_FLIGHT_NEGATIVE_PATTERNS.some((pattern) => pattern.test(haystack))) {
    return false;
  }
  if (DIRECT_FLIGHT_POSITIVE_PATTERNS.some((pattern) => pattern.test(haystack))) {
    return true;
  }
  return null;
}

export function isLandFlightCombo(trip: TravelTrip) {
  const raw = [trip.route_name, trip.source_description, trip.notes]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const normalized = normText(raw);
  return (
    /газар\s*\+\s*нислэг/.test(raw) ||
    normalized.includes("газар нислэг хосолсон") ||
    normalized.includes("газар нислэг")
  );
}

/**
 * "Энэ нь газар + нислэг хосолсон аялал." only when the title does not already
 * say so: under "…ГАЗАР НИСЛЭГ ХОСОЛСОН" it repeated the heading (owner, 2026-10-30).
 */
export function needsLandFlightComboNote(trip: TravelTrip): boolean {
  if (!isLandFlightCombo(trip)) return false;
  const name = normText(trip.route_name.toLowerCase());
  return !/газар\s*\+\s*нислэг/.test(trip.route_name.toLowerCase()) && !name.includes("газар нислэг");
}

export function formatDepartureDates(trip: TravelTrip, now = new Date()) {
  if (!trip.departure_dates.length) return "Гарах өдрийн мэдээлэл одоогоор баталгаажаагүй байна.";
  // Bookable departures from the canonical resolver; the raw list (past,
  // sold-out and ISO dates) only for weekly schedules it cannot date.
  return onSaleDepartureText(trip, now) ?? trip.departure_dates.join(", ");
}

export function formatRouteName(routeName: string) {
  return routeName.replace(/\s*\+\s*/g, " + ").replace(/\s{2,}/g, " ").trim();
}

export function formatPassengerPriceLines(input: {
  adult?: number | null;
  adultText?: string | null;
  child?: number | null;
  infant?: number | null;
  childAge?: string | null;
  infantAge?: string | null;
  currency: string;
  // Set when the catalog documents this fare as genuinely free (child_rules
  // note "Үнэгүй"), NOT merely absent — see isDocumentedFreeFare. Without
  // this, a real 0₮ policy and a missing-data 0 both look identical, and
  // formatPassengerMoney's default of treating <=0 as absent would hide a
  // fare the agency actually wants advertised.
  childFree?: boolean;
  infantFree?: boolean;
}) {
  const lines: string[] = [];
  const adult = input.adultText || formatPassengerMoney(input.adult ?? null, input.currency);
  const child = input.childFree ? "Үнэгүй" : formatPassengerMoney(input.child ?? null, input.currency);
  const infant = input.infantFree ? "Үнэгүй" : formatPassengerMoney(input.infant ?? null, input.currency);
  const childAge = input.childAge?.trim() ? ` /${displayAgeBand(input.childAge)}/` : "";
  const infantAge = input.infantAge?.trim() ? ` /${displayAgeBand(input.infantAge)}/` : "";

  if (adult) lines.push(`• Том хүн: ${adult}`);
  if (child) lines.push(`• Хүүхэд${childAge}: ${child}`);
  if (infant) lines.push(`• Нярай${infantAge}: ${infant}`);
  // No infant fare given: said, not left out (infantFareAsk.ts).
  else if (adult || child) lines.push(`• Нярай${infantAge}: ${INFANT_FARE_ASK}`);
  return lines;
}

export function getImportantNotes(trip: TravelTrip): string[] {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  return Array.isArray(extra.important_notes)
    ? (extra.important_notes as string[]).filter((value) => typeof value === "string" && value.trim())
    : [];
}

export function getTicketPreference(text: string): "with" | "without" | null {
  const normalized = normText(text);
  if (
    normalized.includes("тийзгүй") ||
    normalized.includes("ticketless") ||
    normalized.includes("without ticket")
  ) {
    return "without";
  }
  if (
    normalized.includes("тийзтэй") ||
    normalized.includes("with ticket") ||
    normalized.includes("ticket included")
  ) {
    return "with";
  }
  return null;
}

export function priceGroupMatchesTicketPreference(
  group: Record<string, unknown>,
  preference: "with" | "without",
): boolean {
  const haystack = normText([
    typeof group.label === "string" ? group.label : "",
    typeof group.note === "string" ? group.note : "",
    typeof group.notes === "string" ? group.notes : "",
  ].join(" "));

  if (preference === "without") {
    return haystack.includes("тийзгүй") || haystack.includes("without ticket") || haystack.includes("ticketless");
  }

  return (
    (haystack.includes("тийзтэй") || haystack.includes("with ticket") || haystack.includes("ticket included")) &&
    !haystack.includes("тийзгүй")
  );
}

export function formatSelectedPriceGroups(
  trip: TravelTrip,
  groups: Array<Record<string, unknown>>,
  now = new Date(),
): string | null {
  if (!groups.length) return null;
  const currency = trip.currency || "MNT";
  const childFree = isDocumentedFreeFare(trip, "child");
  const infantFree = isDocumentedFreeFare(trip, "infant");
  const lines: string[] = [`✈️ ${trip.route_name}`, "💰 Үнэ:"];
  let pricedGroups = 0;
  for (const group of groups) {
    const groupLabel = typeof group.label === "string" ? group.label : "";
    const rawDates = getPriceGroupDisplayDates(group);
    const futureDates = filterFutureDepartureDates(rawDates, now, tripResolvedDates(trip));
    if (rawDates.length > 0 && futureDates.length === 0) continue;
    // Suppressed 0₮ fares can leave a group with no price lines at all; emitting
    // its label and dates anyway would show the customer a date heading with no
    // number under it, so skip the whole group instead.
    const priceLines = formatPassengerPriceLines({
      adult: typeof group.adult_price === "number" ? group.adult_price : null,
      adultText: formatPriceRange(group.adult_price_range, currency),
      child: typeof group.child_price === "number" ? group.child_price : null,
      infant: typeof group.infant_price === "number" ? group.infant_price : null,
      childAge: typeof group.child_age === "string" ? group.child_age : "",
      infantAge: typeof group.infant_age === "string" ? group.infant_age : "",
      currency,
      childFree,
      infantFree,
    });
    if (priceLines.length === 0) continue;
    const dateLabel = futureDates.length > 0
      ? formatGroupDateLabel(futureDates)
      : "";
    const labelHasDates = normalizeMnDate(groupLabel).length > 0;
    if (groupLabel && !labelHasDates) lines.push("", groupLabel);
    if (dateLabel && dateLabel !== groupLabel) lines.push(dateLabel);
    if (typeof group.hotel === "string" && group.hotel.trim()) lines.push(`Буудал: ${group.hotel.trim()}`);
    lines.push(...priceLines);
    pricedGroups += 1;
  }
  if (pricedGroups === 0) return null;
  const feesLine = formatExtraFeesLine(trip);
  if (feesLine) lines.push(feesLine);
  return lines.join("\n");
}

export function extractAgeRangeIntent(text: string): { min: number; max: number; target: "child" | "infant" } | null {
  const match = /(хүүхэд|нярай)?\s*(\d{1,2})\s*[-–]\s*(\d{1,2})\s*(нас|сар|сартай|age)/i.exec(text);
  if (!match) return null;

  const min = Number.parseInt(match[2], 10);
  const max = Number.parseInt(match[3], 10);
  if (Number.isNaN(min) || Number.isNaN(max)) return null;

  const unit = match[4];
  const explicitTarget = match[1];
  const target = explicitTarget === "нярай" || unit.includes("сар") || max <= 2 ? "infant" : "child";
  return { min, max, target };
}

export function extractSingleAgeIntent(
  text: string,
): { age: number; target: "child" | "infant"; unit: "year" | "month" } | null {
  const beforeTarget = /(хүүхэд|нярай)?\s*(\d{1,2})\s*(настай|нас|сар|сартай)\b/i.exec(text);
  const afterTarget = /(?:^|[^\d-])(\d{1,2})\s*(настай|нас|сар|сартай)\s*(хүүхэд|нярай)?/i.exec(text);
  const match = beforeTarget || afterTarget;
  if (!match) return null;

  const age = Number.parseInt(beforeTarget ? match[2] : match[1], 10);
  if (Number.isNaN(age)) return null;
  const unit = beforeTarget ? match[3] : match[2];
  const explicitTarget = beforeTarget ? match[1] : match[3];
  const target = explicitTarget === "нярай" || unit.includes("сар")
    ? "infant"
    : explicitTarget === "хүүхэд"
      ? "child"
      : age <= 1
        ? "infant"
        : "child";
  // "6 сартай" is six MONTHS old. Carried out so callers compare against a
  // tier's band in the right unit instead of reading 6 as six years.
  return { age, target, unit: unit.includes("сар") ? "month" : "year" };
}

export function extractRangePriceFromText(
  text: string,
  target: "child" | "infant",
  min: number,
  max: number,
): number | null {
  const role = target === "infant" ? "(нярай|infant)" : "(хүүхэд|child)";
  const pattern = new RegExp(`${role}[^\\d]{0,10}${min}\\s*[-–]\\s*${max}\\s*(?:нас|сар|сартай|age)[^\\d]{0,10}([\\d,\\.\\s]+)\\s*₮?`, "i");
  const match = pattern.exec(text);
  if (!match) return null;
  const value = Number.parseInt(match[2].replace(/[^\d]/g, ""), 10);
  return Number.isNaN(value) ? null : value;
}

function parseAgeRange(text: string): { min: number; max: number } | null {
  const rangeMatch = /(\d{1,2})\s*[-–]\s*(\d{1,2})/.exec(text);
  if (!rangeMatch) return null;
  const min = Number.parseInt(rangeMatch[1], 10);
  const max = Number.parseInt(rangeMatch[2], 10);
  if (Number.isNaN(min) || Number.isNaN(max)) return null;
  return { min, max };
}

/**
 * Does a fare tier's stated age band cover this passenger?
 *
 * The catalog writes bands in three different units, and comparing the raw
 * numbers across them is how a 1-year-old ended up quoted the 2-12 child fare:
 *   - years   — "2-12 нас", "11 нас доош"
 *   - months  — "0-23 сар"          (23 is months, not years)
 *   - birth years — "2015-2022 он", "2014-2015 онд төрсөн"
 *
 * Everything is normalised to months before comparing. Returns null when the
 * band carries no usable bound (empty string), so callers can tell "outside
 * this tier" apart from "this tier does not say".
 */
export function ageBandCoversAge(
  ageRange: string,
  age: number,
  unit: "year" | "month",
  now = new Date(),
): boolean | null {
  const text = (ageRange || "").trim();
  if (!text) return null;
  const ageMonths = unit === "month" ? age : age * 12;

  // Birth-year band: "2015-2022 он" → anyone born in those years.
  const birthYears = /(\d{4})\s*[-–]\s*(\d{4})/.exec(text);
  if (birthYears) {
    const youngestBirthYear = Math.max(Number(birthYears[1]), Number(birthYears[2]));
    const oldestBirthYear = Math.min(Number(birthYears[1]), Number(birthYears[2]));
    const currentYear = now.getFullYear();
    const minAgeYears = currentYear - youngestBirthYear;
    const maxAgeYears = currentYear - oldestBirthYear;
    const ageYears = unit === "month" ? age / 12 : age;
    return ageYears >= minAgeYears && ageYears <= maxAgeYears;
  }

  const bandUnit: "year" | "month" = /сар/.test(text) ? "month" : "year";
  const toMonths = (value: number) => (bandUnit === "month" ? value : value * 12);

  // Open-ended band: "11 нас доош" / "12 хүртэл".
  const openEnded = /(\d{1,2})\s*(?:(?:нас|сар)(?:н?аас)?)?\s*(?:доош|хүртэл|болон\s*доош)/.exec(text);
  const range = parseAgeRange(text);
  if (!range && openEnded) {
    return ageMonths <= toMonths(Number(openEnded[1]));
  }
  if (!range) return null;

  return ageMonths >= toMonths(range.min) && ageMonths <= toMonths(range.max);
}

type AgeTier = {
  rule: Record<string, unknown>;
  label: string;
  ageRange: string;
  price: number | null;
  documentedFree: boolean;
};

/**
 * The trip's own infant/child/adult age bands (extra.age_rules), exactly as the
 * admin saved them — empty when unset, so nothing invented is ever quoted.
 */
export function tripAgeBands(trip: TravelTrip): { infant: string; child: string; adult: string } {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  const raw = (extra.age_rules && typeof extra.age_rules === "object"
    ? extra.age_rules
    : {}) as Record<string, unknown>;
  const band = (key: string) => (typeof raw[key] === "string" ? (raw[key] as string).trim() : "");
  return { infant: band("infant"), child: band("child"), adult: band("adult") };
}

function readAgeTiers(trip: TravelTrip): AgeTier[] {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  const rules = [extra.child_rules, extra.child_price_rules].flatMap((value) =>
    Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [],
  );
  // No hand-written child rules: the trip's flat fares plus its saved age
  // bands ARE the tiers ("Нярай 0-23 сар 1,111,111₮ / Хүүхэд 2-11 нас …"), so a
  // "5 настай хүүхэд хэд вэ?" answers from the band that covers age 5, and a
  // 7-year-old on a trip whose child band ends at 6 is priced as an adult.
  if (rules.length === 0) {
    const bands = tripAgeBands(trip);
    const synthesized: Array<Record<string, unknown>> = [];
    if (bands.infant && typeof trip.infant_price === "number") {
      synthesized.push({ label: "Нярай", age_range: bands.infant, price: trip.infant_price });
    }
    if (bands.child && typeof trip.child_price === "number") {
      synthesized.push({ label: "Хүүхэд", age_range: bands.child, price: trip.child_price });
    }
    rules.push(...synthesized);
  }
  return rules.map((rule) => {
    const note = normText(typeof rule.note === "string" ? rule.note : "");
    const price = typeof rule.price === "number" ? rule.price : null;
    return {
      rule,
      label: typeof rule.label === "string" ? rule.label.trim() : "",
      ageRange: typeof rule.age_range === "string" ? rule.age_range : "",
      price,
      // Same convention as isDocumentedFreeFare: a 0 only means "free" when the
      // operator wrote it down. Never inferred from a bare 0.
      documentedFree: price === 0 && (note.includes("үнэгүй") || note.includes("free")),
    };
  });
}

function formatTierPrice(tier: AgeTier, currency: string): string | null {
  if (tier.documentedFree) return "Үнэгүй";
  return formatPassengerMoney(tier.price, currency);
}

function ruleMatchesTarget(rule: Record<string, unknown>, target: "child" | "infant"): boolean {
  const label = typeof rule.label === "string" ? normText(rule.label) : "";
  const range = typeof rule.age_range === "string" ? normText(rule.age_range) : "";
  const haystack = `${label} ${range}`;
  if (target === "infant") return haystack.includes("нярай") || haystack.includes("infant") || haystack.includes("сар");
  return !haystack.includes("нярай") && !haystack.includes("infant") && !haystack.includes("сар");
}

function findSingleAgePriceInText(text: string, target: "child" | "infant", age: number): number | null {
  const role = target === "infant" ? "(нярай|infant)" : "(хүүхэд|child)";
  const pattern = new RegExp(`${role}[^\\d]{0,10}(\\d{1,2})\\s*[-–]\\s*(\\d{1,2})\\s*(?:нас|сар|сартай|age)[^\\d]{0,10}([\\d,\\.\\s]+)\\s*₮?`, "gi");
  for (const match of text.matchAll(pattern)) {
    const min = Number.parseInt(match[2], 10);
    const max = Number.parseInt(match[3], 10);
    if (Number.isNaN(min) || Number.isNaN(max) || age < min || age > max) continue;
    const value = Number.parseInt(match[4].replace(/[^\d]/g, ""), 10);
    if (!Number.isNaN(value)) return value;
  }
  return null;
}

export function buildAgeSpecificPriceReply(trip: TravelTrip, text: string, now = new Date()): string | null {
  const lines = text.split("\n");
  const currentLine = lines[lines.length - 1] || text;
  if (extractDatesFromText(currentLine).length > 0) return null;
  const ageRangeIntent = extractAgeRangeIntent(currentLine);
  const singleAgeIntent = ageRangeIntent ? null : extractSingleAgeIntent(currentLine);
  if (!ageRangeIntent && !singleAgeIntent) return null;

  const currency = trip.currency || "MNT";
  const extra = (trip.extra || {}) as Record<string, unknown>;

  // A stated age is a hard constraint. Answer from the tier that actually
  // covers it — and when no tier does, say something true rather than falling
  // through to the generic "хүүхэд" fare, which quoted a 1-year-old the 2-12
  // child price (infants travel free) and a 15-year-old the same 2-12 price
  // while printing the very range that excludes them.
  if (singleAgeIntent) {
    const ageUnit = singleAgeIntent.unit;
    // Detailed passenger_prices are the source of truth for posters with two
    // child bands. The legacy trip.child_price/age_rules pair is only a
    // one-child-tier summary and can point at the older child's fare.
    const currentGroups = getStructuredPriceGroups(trip).filter((group) => {
      const dates = getPriceGroupDisplayDates(group);
      return dates.length === 0 || filterFutureDepartureDates(dates, now, tripResolvedDates(trip)).length > 0;
    });
    const groupTiers = currentGroups.flatMap((group) =>
      (Array.isArray(group.passenger_prices) ? group.passenger_prices : [])
        .filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === "object")
        .map((rule) => {
          const note = normText(typeof rule.note === "string" ? rule.note : "");
          const price = typeof rule.price === "number" ? rule.price : null;
          return {
            rule,
            label: typeof rule.label === "string" ? rule.label.trim() : "",
            ageRange: typeof rule.age_range === "string" ? rule.age_range : "",
            price,
            documentedFree: price === 0 && (note.includes("үнэгүй") || note.includes("free")),
          } satisfies AgeTier;
        }),
    );
    const tiers = (groupTiers.length > 0 ? groupTiers : readAgeTiers(trip))
      .filter((tier) => tier.ageRange.trim().length > 0);
    if (tiers.length > 0) {
      const covering = tiers.filter(
        (tier) => ageBandCoversAge(tier.ageRange, singleAgeIntent.age, ageUnit) === true,
      );
      // Printed ranges such as 0-2 and 2-5 share the completed age 2. The
      // poster does not say which endpoint is exclusive, so choosing either
      // fare would be an invented policy. Let staff confirm it.
      const coveringKinds = unique(covering.map((tier) =>
        ruleMatchesTarget(tier.rule, "infant") ? "infant" : "child",
      ));
      if (coveringKinds.length > 1) return "REFER";

      const quotable = covering.filter((tier) => Boolean(formatTierPrice(tier, currency)));
      const distinctFares = unique(quotable.map((tier) => `${tier.price}|${tier.documentedFree}`));
      // The same age can cost differently by departure/hotel/package. Without
      // one of those selections, show the full grounded table instead of
      // taking whichever price group happened to be stored first.
      if (distinctFares.length > 1) {
        return `✈️ ${trip.route_name}\n${formatTripBasePricePremium(trip, now)}`;
      }
      // Prefer a tier whose kind matches how the customer described the child
      // ("нярай" vs "хүүхэд"); otherwise the narrowest covering tier wins.
      const preferred =
        quotable.find((tier) =>
          ruleMatchesTarget(tier.rule, singleAgeIntent.target),
        ) || quotable[0];
      if (preferred) {
        const priceText = formatTierPrice(preferred, currency);
        if (priceText) {
          const label = preferred.label || (singleAgeIntent.target === "infant" ? "Нярай" : "Хүүхэд");
          // The tier label often already states its band ("Хүүхэд 2-6 нас").
          const band = label.includes(preferred.ageRange) ? "" : ` /${preferred.ageRange}/`;
          return `✈️ ${trip.route_name}\n💰 ${label}${band} үнэ: ${priceText}`;
        }
      }
      if (covering.length === 0) {
        // Above every child/infant band the operator published → adult fare.
        const olderThanEveryTier = tiers.every(
          (tier) => ageBandCoversAge(tier.ageRange, singleAgeIntent.age, ageUnit) === false,
        );
        const adultText = formatPassengerMoney(trip.adult_price, currency);
        const ageLabel = ageUnit === "month"
          ? `${singleAgeIntent.age} сартай`
          : `${singleAgeIntent.age} настай`;
        if (olderThanEveryTier && adultText) {
          // Only the child bands, deduplicated — the same band repeats once per
          // priced variant (ticketed / non-ticketed), and quoting the infant
          // band back to a teenager is noise.
          const bands = unique(
            tiers
              .filter((tier) => !isInfantShapedAge(normText(tier.label), tier.ageRange))
              .map((tier) => tier.ageRange.trim())
              .filter(Boolean),
          );
          const bandNote = bands.length > 0
            ? ` (хүүхдийн үнэ ${bands.join(", ")}-д хамаарна)`
            : "";
          return `✈️ ${trip.route_name}\n💰 ${ageLabel} аялагч том хүний үнээр бодогдоно: ${adultText}${bandNote}`;
        }
      }
    }
  }

  if (Array.isArray(extra.child_rules)) {
    for (const rule of extra.child_rules as Array<Record<string, unknown>>) {
      const ageRange = typeof rule.age_range === "string" ? rule.age_range : "";
      const range = parseAgeRange(ageRange);
      if (!range) continue;
      if (ageRangeIntent && (range.min !== ageRangeIntent.min || range.max !== ageRangeIntent.max)) continue;
      if (singleAgeIntent) {
        if (singleAgeIntent.age < range.min || singleAgeIntent.age > range.max) continue;
        if (!ruleMatchesTarget(rule, singleAgeIntent.target)) continue;
      }

      const target = ageRangeIntent?.target || singleAgeIntent?.target || "child";
      const label = typeof rule.label === "string" && rule.label.trim() ? rule.label.trim() : (target === "infant" ? "Нярай" : "Хүүхэд");
      const price = formatPassengerMoney(typeof rule.price === "number" ? rule.price : null, currency);
      if (!price) continue;
      return `✈️ ${trip.route_name}\n💰 ${label} ${range.min}-${range.max} насны үнэ: ${price}`;
    }
  }

  const textBlocks: string[] = [
    trip.notes,
    trip.source_description,
    ...getImportantNotes(trip),
  ];
  for (const group of getStructuredPriceGroups(trip)) {
    if (typeof group.note === "string") textBlocks.push(group.note);
    if (typeof group.notes === "string") textBlocks.push(group.notes);
  }

  for (const block of textBlocks) {
    if (!block) continue;
    const priceValue = ageRangeIntent
      ? extractRangePriceFromText(block, ageRangeIntent.target, ageRangeIntent.min, ageRangeIntent.max)
      : singleAgeIntent
        ? findSingleAgePriceInText(block, singleAgeIntent.target, singleAgeIntent.age)
        : null;
    if (priceValue === null) continue;
    const priceText = formatPassengerMoney(priceValue, currency);
    if (!priceText) continue;
    const label = (ageRangeIntent?.target || singleAgeIntent?.target) === "infant" ? "Нярай" : "Хүүхэд";
    const ageText = ageRangeIntent
      ? `${ageRangeIntent.min}-${ageRangeIntent.max} насны`
      : `${singleAgeIntent?.age} настай`;
    return `✈️ ${trip.route_name}\n💰 ${label} ${ageText} үнэ: ${priceText}`;
  }

  return null;
}

export function buildPassengerTypePriceReply(
  trip: TravelTrip,
  text: string,
  now = new Date(),
): string | null {
  // `text` can be a contextual blob with an earlier turn (often the bot's own
  // previous reply) prepended before the customer's actual current message —
  // see contextualText.ts. That old text can mention "хүүхэд"/"том хүн" from a
  // DIFFERENT question (e.g. "хүүхдийн үнэ хэд вэ?" answered last turn), which
  // must not hijack a new question like "тэр шууд нислэгтэй нь хэд байсан бэ?"
  // into a stale child-price answer. Only the customer's current line (the
  // last line) decides which passenger type is being asked about now.
  const lines = text.split("\n");
  const currentLine = lines[lines.length - 1] || text;
  if (extractDatesFromText(currentLine).length > 0) return null;
  const normalized = normText(currentLine);
  const target = normalized.includes("нярай") || normalized.includes("infant")
    ? "infant"
    : normalized.includes("хүүхэд") || normalized.includes("хүүхдийн") || normalized.includes("child")
      ? "child"
      : normalized.includes("том хүн") || normalized.includes("adult")
        ? "adult"
        : null;
  if (!target) return null;

  const label = target === "infant" ? "Нярай" : target === "child" ? "Хүүхэд" : "Том хүн";
  const possessiveLabel = target === "infant" ? "нярайн" : target === "child" ? "хүүхдийн" : "том хүний";
  const currency = trip.currency || "MNT";
  const requestedMonth = extractMonthOnlyFromText(currentLine);
  const allGroups = getStructuredPriceGroups(trip);
  const groups = requestedMonth === null
    ? allGroups
    : filterPriceGroupsByMonth(allGroups, requestedMonth);
  if (groups.length > 0) {
    const heading = requestedMonth === null
      ? `💰 ${label} үнэ:`
      : `💰 ${requestedMonth} сарын ${possessiveLabel} үнэ:`;
    const lines = [`✈️ ${trip.route_name}`, heading];
    let found = false;
    for (const group of groups) {
      const rawDates = Array.isArray(group.dates) ? group.dates as string[] : [];
      const futureDates = filterFutureDepartureDates(rawDates, now, tripResolvedDates(trip));
      const relevantDates = requestedMonth === null
        ? futureDates
        : futureDates.filter((date) => normalizeMnDate(date).some((value) => value.month === requestedMonth));
      if (rawDates.length > 0 && relevantDates.length === 0) continue;
      const dateLabel = relevantDates.length > 0 ? formatGroupDateLabel(relevantDates) : "";
      const hotel = typeof group.hotel === "string" && group.hotel.trim() ? group.hotel.trim() : "";

      // A poster may publish younger-child and older-child fares separately.
      // Never collapse those rows into group.child_price when the customer
      // asks the otherwise-ambiguous generic "child price?" question.
      const childTiers = target === "child" ? groupChildTierLines(group, currency) : [];
      if (childTiers.length > 0) {
        found = true;
        const scope = [dateLabel, hotel].filter(Boolean).join(" · ");
        if (scope) lines.push(`${scope}:`);
        lines.push(...childTiers);
        continue;
      }

      const price = target === "infant"
        ? (typeof group.infant_price === "number" ? group.infant_price : null)
        : target === "child"
          ? (typeof group.child_price === "number" ? group.child_price : null)
          : (typeof group.adult_price === "number" ? group.adult_price : null);
      const isFree = target === "infant"
        ? group.infant_price_free === true
        : target === "child"
          ? group.child_price_free === true
          : false;
      const priceText = isFree ? "Үнэгүй" : formatPassengerMoney(price, currency);
      const adultPriceText = target === "adult"
        ? formatPriceRange(group.adult_price_range, currency) || priceText
        : priceText;
      if (!adultPriceText) continue;
      const age = target === "infant"
        ? (typeof group.infant_age === "string" ? group.infant_age.trim() : "")
        : target === "child"
          ? (typeof group.child_age === "string" ? group.child_age.trim() : "")
          : "";
      found = true;
      const ageText = age ? ` /${age}/` : "";
      const hotelPrefix = hotel ? `${hotel} · ` : "";
      lines.push(`${dateLabel ? `${dateLabel}: ` : ""}${hotelPrefix}${label}${ageText}: ${adultPriceText}`);
    }
    if (found) return lines.join("\n");
  }

  if (requestedMonth !== null && allGroups.length > 0) return null;

  if (target === "infant" || target === "child") {
    if (isDocumentedFreeFare(trip, target)) {
      return `✈️ ${trip.route_name}\n💰 ${label} үнэ: Үнэгүй`;
    }
  }

  const price = target === "infant" ? trip.infant_price : target === "child" ? trip.child_price : trip.adult_price;
  const flatPriceText = target === "adult"
    ? formatPriceRange((trip.extra || {}).adult_price_range, currency) || formatPassengerMoney(price, currency)
    : formatPassengerMoney(price, currency);
  if (flatPriceText) {
    const band = tripAgeBands(trip)[target];
    const bandText = band ? ` /${band}/` : "";
    return `✈️ ${trip.route_name}\n💰 ${label}${bandText} үнэ: ${flatPriceText}`;
  }

  // The catalog claims a fare for this passenger type but every value is 0 —
  // suppressed above as missing data. Return a definite "we don't know this one"
  // rather than falling through to a generic adult/child block that never
  // mentions the passenger type asked about.
  //
  // NOTE: this wording intentionally matches shouldSilenceNoDataReply(), so the
  // webhook and demo both swallow it and hand off to staff — the owner's rule is
  // that what the bot cannot provide, it does not talk around. The value of
  // returning it here rather than null is that the handoff becomes deterministic
  // and costs no model call. If that policy is ever relaxed, this is the text
  // the customer would see.
  const claimsFare = allGroups.some((group) => {
    const value = target === "infant"
      ? group.infant_price
      : target === "child"
        ? group.child_price
        : group.adult_price;
    return typeof value === "number";
  });
  // "Нярайн үнэ хэд?" and the trip gives none: said plainly, with the button (infantFareAsk.ts).
  if (target === "infant") {
    const band = tripAgeBands(trip).infant;
    return `✈️ ${trip.route_name}\n💰 Нярай${band ? ` /${band}/` : ""}: ${INFANT_FARE_ASK}`;
  }
  if (claimsFare) {
    const possessive = possessiveLabel.charAt(0).toUpperCase() + possessiveLabel.slice(1);
    return `✈️ ${trip.route_name}\n💰 ${possessive} үнэ тодорхойгүй байгаа тул аяллын зөвлөх тодруулж хэлэх болно. Холбогдох дугаараа үлдээгээрэй 🙏`;
  }

  return null;
}

export function hasIncludedInPriceIntent(text: string): boolean {
  // "Юу багтдаг вэ", "тийз тусдаа юу" (is the ticket separate), "hool orson uu", "bagtsan uu": every
  // way of asking what the fare covers. Only the first two forms were read, so the rest got the
  // whole card or the model (dev evaluation 2026-11-02).
  return /багтсан\s+(?:уу|юу)|багтдаг|багтах\s+(?:уу|юу)|багтана\s+уу|багтаа\s+юу|орсон\s+(?:уу|юу)|included|include|үнэд\s+.*багтсан|юу\s+багт|тусдаа|bagtsan|bagtdag|bagtah|bagtana|orson\s*(?:uu|yu)|tusdaa/iu.test(text);
}

export function buildIncludedInPriceReply(trip: TravelTrip, text: string): string | null {
  if (!hasIncludedInPriceIntent(text)) return null;

  const normalized = normText(text);
  const asksAboutFlightTicket =
    normalized.includes("нислэгийн тийз") ||
    normalized.includes("онгоцны тийз") ||
    normalized.includes("тийз") ||
    normalized.includes("flight ticket") ||
    normalized.includes("ticket");
  const asksAboutMeals =
    normalized.includes("хоол") ||
    normalized.includes("хооллолт") ||
    normalized.includes("цай") ||
    normalized.includes("meal") ||
    normalized.includes("food") ||
    normalized.includes("breakfast");
  if (!asksAboutFlightTicket && !asksAboutMeals) return null;

  const extra = (trip.extra || {}) as Record<string, unknown>;
  const includedItems = Array.isArray(extra.included_items) ? (extra.included_items as string[]) : [];
  const excludedItems = Array.isArray(extra.excluded_items) ? (extra.excluded_items as string[]) : [];
  const evidenceBlocks = [
    trip.notes,
    trip.source_description,
    ...getImportantNotes(trip),
    ...includedItems,
    ...excludedItems,
  ];
  for (const group of getStructuredPriceGroups(trip)) {
    if (typeof group.note === "string") evidenceBlocks.push(group.note);
    if (typeof group.notes === "string") evidenceBlocks.push(group.notes);
  }
  const evidence = evidenceBlocks.filter(Boolean).join(" ");
  const currency = trip.currency || "MNT";
  const price = formatPassengerMoney(trip.adult_price, currency);

  // Meals are asked about at least as often as airfare, and the answer is
  // usually already written down — either in a note that spells out which
  // meals are covered, or in the has_food flag. Prefer the operator's own
  // wording: "breakfast and dinner included, lunch not" is the real answer,
  // where has_food alone would flatten it to a misleading "yes".
  if (asksAboutMeals && !asksAboutFlightTicket) {
    const isMealItem = (item: string) => /хоол|цай|хооллолт|breakfast|meal/i.test(item);
    const mealsIncluded = includedItems.filter(isMealItem).map((item) => item.trim()).filter(Boolean);
    const mealsExcluded = excludedItems.filter(isMealItem).map((item) => item.trim()).filter(Boolean);
    // included_items/excluded_items already carry the answer split the right
    // way round. Flattening them into one list turns "Хөтөлбөрт багтсан хоол"
    // and "Хөтөлбөрт багтаагүй хоол" into a contradictory jumble.
    if (mealsIncluded.length > 0 || mealsExcluded.length > 0) {
      const parts = [`✈️ ${trip.route_name}`];
      if (mealsIncluded.length > 0) parts.push(`🍽 Багтсан: ${unique(mealsIncluded).join(", ")}`);
      if (mealsExcluded.length > 0) parts.push(`🚫 Багтаагүй: ${unique(mealsExcluded).join(", ")}`);
      return parts.join("\n");
    }
    // Free-text notes: keep only sentences that actually talk about meals, so
    // an unrelated bonus/discount note does not get served as a food answer.
    const mealSentences = unique(
      [trip.notes, trip.source_description, ...getImportantNotes(trip)]
        .filter((block): block is string => typeof block === "string" && block.trim().length > 0)
        .flatMap((block) => block.split(/(?<=[.!?])\s+|\n+/))
        .map((sentence) => sentence.replace(/\s+/g, " ").trim())
        .filter((sentence) => /хоол|цай|хооллолт/i.test(sentence)),
    );
    if (mealSentences.length > 0) {
      return `✈️ ${trip.route_name}\n🍽 ${mealSentences.slice(0, 3).join(" ")}`;
    }
    if (trip.has_food === true) {
      return `✈️ ${trip.route_name}\n🍽 Тийм ээ, үнэд хоол багтсан гэж тэмдэглэгдсэн байна. Аль хоол багтсаныг аяллын зөвлөх тодруулж өгнө.`;
    }
    if (trip.has_food === false) {
      return `✈️ ${trip.route_name}\n🍽 Үгүй, үнэд хоол багтаагүй гэж тэмдэглэгдсэн байна.`;
    }
    return `✈️ ${trip.route_name}\n🍽 Хоол үнэд орсон эсэх мэдээлэл тодорхойгүй байна. Аяллын зөвлөхөөр баталгаажуулна уу.`;
  }

  // "Онгоцны тийзгүй үнэ" is how the catalog marks a fare that excludes
  // airfare, so it has to count as exclusion evidence alongside "багтаагүй".
  if (/нэмэгдэнэ|\+\s*тийз|багтаагүй|тусдаа|тийзгүй/i.test(evidence)) {
    const priceText = price ? `Одоогийн ${price} үнэд ` : "Одоогийн үнэд ";
    // Worded to state the fact rather than to defer. The old ending
    // ("...аяллын зөвлөхөөр баталгаажуулах хэрэгтэй") matched the no-data
    // silence guard in reply.ts, so this genuine answer was dropped every time
    // it fired and the customer got nothing.
    return `✈️ ${trip.route_name}\n${priceText}нислэгийн тийз багтаагүй, тусад нь нэмэгдэнэ гэж тэмдэглэгдсэн байна. Тийзтэй үнийн саналыг аяллын зөвлөх гаргаж өгнө 🙌`;
  }

  if (includedItems.some((item) => /нислэгийн?\s+тийз|онгоцны?\s+тийз/i.test(item))) {
    return `✈️ ${trip.route_name}\nТийм ээ, үнэд нислэгийн тийз багтсан гэж тэмдэглэгдсэн байна.`;
  }

  if (excludedItems.some((item) => /нислэгийн?\s+тийз|онгоцны?\s+тийз/i.test(item))) {
    return `✈️ ${trip.route_name}\nҮгүй, үнэд нислэгийн тийз багтаагүй гэж тэмдэглэгдсэн байна.`;
  }

  // Before giving up, check whether a note already answers it in prose —
  // A note like "Энэ аялалд ... чиглэлийн нислэг багтсан." is a complete answer
  // that the structured include/exclude lists simply do not carry.
  const flightSentences = unique(
    [trip.notes, trip.source_description, ...getImportantNotes(trip)]
      .filter((block): block is string => typeof block === "string" && block.trim().length > 0)
      .flatMap((block) => block.split(/(?<=[.!?])\s+|\n+/))
      .map((sentence) => sentence.replace(/\s+/g, " ").trim())
      .filter((sentence) => /нислэг|тийз/i.test(sentence)),
  );
  if (flightSentences.length > 0) {
    return `✈️ ${trip.route_name}\n✈️ ${flightSentences.slice(0, 3).join(" ")}`;
  }

  return `✈️ ${trip.route_name}\nНислэгийн тийз үнэд орсон эсэх мэдээлэл тодорхойгүй байна. Аяллын зөвлөхөөр баталгаажуулна уу.`;
}

export function groupDatesForDisplay(dates: string[]): Array<{ month: number | null; days: number[]; raw: string[] }> {
  const groups: Array<{ month: number | null; days: number[]; raw: string[] }> = [];
  for (const raw of dates) {
    const parsed = normalizeMnDate(raw);
    if (parsed.length === 0) {
      groups.push({ month: null, days: [], raw: [raw] });
      continue;
    }
    for (const value of parsed) {
      let group = groups.find((entry) => entry.month === value.month);
      if (!group) {
        group = { month: value.month, days: [], raw: [] };
        groups.push(group);
      }
      if (!group.days.includes(value.day)) group.days.push(value.day);
    }
  }
  for (const group of groups) group.days.sort((a, b) => a - b);
  return groups;
}

export function joinDayList(days: number[]) {
  if (days.length === 0) return "";
  if (days.length <= 2) return days.join(", ");
  return `${days.slice(0, -1).join(", ")}, ${days[days.length - 1]}`;
}

export function formatGroupDateLabel(dates: string[], suffix = "гаралт") {
  const grouped = groupDatesForDisplay(dates);
  if (grouped.length === 0) return "";
  if (grouped.every((entry) => entry.month !== null)) {
    const parts = grouped.map((entry) => `${entry.month} сарын ${joinDayList(entry.days)}-ны`);
    return parts.length === 1
      ? `${parts[0]} ${suffix}`
      : `${parts.slice(0, -1).join(", ")} болон ${parts[parts.length - 1]} ${suffix}`;
  }
  return dates.join(", ");
}

function getPriceGroupDisplayDates(group: Record<string, unknown> | DepartureDateGroup): string[] {
  const raw = group as Record<string, unknown>;
  const dates = Array.isArray(raw.dates)
    ? raw.dates.filter(
        (value): value is string =>
          typeof value === "string" && value.trim().length > 0 && !isPlaceholderDepartureText(value),
      )
    : [];
  if (dates.length > 0) {
    return dates.flatMap((dateText) => {
      const parsed = normalizeMnDate(dateText);
      return parsed.length > 0
        ? parsed.map((date) => `${date.month} сарын ${date.day}`)
        : [dateText];
    });
  }

  const label = typeof raw.label === "string" ? raw.label : "";
  return normalizeMnDate(label).map((date) => `${date.month} сарын ${date.day}`);
}

export function formatCompactDepartureList(dates: string[]) {
  const grouped = groupDatesForDisplay(dates);
  if (grouped.length === 0) return compactDates(dates);
  if (grouped.every((entry) => entry.month !== null)) {
    const values: string[] = [];
    for (const entry of grouped) {
      for (const day of entry.days) values.push(`${entry.month}/${day}`);
    }
    return values.join(", ");
  }
  return compactDates(dates);
}

/**
 * The adult fare for one departure: the price group that lists that date, else
 * the trip's base fare. Date answers quoted the base fare, so a customer asking
 * about a departure priced higher than the others was told the lower price.
 */
/**
 * The adult fare one departure sells at, from the same canonical offers the
 * reply verifier checks. Null when that date has no single adult fare (several
 * hotels or packages): quoting the base or first-found price there made the
 * verifier reject the whole answer, and the customer got silence.
 */
export function adultFareOnDate(trip: TravelTrip, ymd: string, now = new Date()): number | null {
  const result = resolveTripOfferFareCard(trip, { date: ymd }, now);
  return result.status === "ready" ? exactFare(result.offer, "adult") : null;
}

export function findPriceGroupByYmd(
  trip: TravelTrip,
  ymd: string,
  now = new Date(),
): DepartureDateGroup | null {
  for (const group of getPriceGroups(trip)) {
    const dates = Array.isArray(group.dates) ? group.dates : [];
    for (const dateText of dates) {
      const parsed = parseDepartureDateText(dateText, now);
      if (parsed.includes(ymd)) return group;
    }
  }
  return null;
}

/**
 * Parse Mongolian date text into an array of {month, day} objects.
 * Handles:
 *   "6 сарын 27"            → [{month:6, day:27}]
 *   "7 сарын 18, 8 сарын 8" → [{month:7, day:18}, {month:8, day:8}]
 *   "6 сарын 19, 26"        → [{month:6, day:19}, {month:6, day:26}]
 *   "2026-06-27"            → [{month:6, day:27}]
 *   "6/27"                  → [{month:6, day:27}]
 */
export function normalizeMnDate(dateText: string): Array<{ month: number; day: number }> {
  const results: Array<{ month: number; day: number }> = [];
  const trimmed = dateText.trim();

  // ISO date: 2026-06-27
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    return [{ month: parseInt(isoMatch[2], 10), day: parseInt(isoMatch[3], 10) }];
  }

  // Slash format: 6/27
  const slashMatch = /^(\d{1,2})\/(\d{1,2})$/.exec(trimmed);
  if (slashMatch) {
    return [{ month: parseInt(slashMatch[1], 10), day: parseInt(slashMatch[2], 10) }];
  }

  // "(?<!\d)" / "(?!\d)": never read half a number. "10 сарын 29, 11 сарын 1"
  // was taking the last "1" of "11" as October 1st, then "1 сарын 1" as
  // January 1st — a date with no price, so a pasted poster went unanswered.
  const yearMonthDayPattern = /(?:\d{4}\s*он\s*)?(?<!\d)(\d{1,2})\s*сар(?:ын)?\s*(\d{1,2})(?!\d)((?:\s*,\s*\d{1,2}(?!\d)(?!\s*сар(?:ын)?))*)/g;
  let yearMonthDayMatch: RegExpExecArray | null;
  while ((yearMonthDayMatch = yearMonthDayPattern.exec(trimmed)) !== null) {
    const month = parseInt(yearMonthDayMatch[1], 10);
    results.push({
      month,
      day: parseInt(yearMonthDayMatch[2], 10),
    });
    const extras = yearMonthDayMatch[3];
    if (extras) {
      const extraDays = extras.split(",").map((s) => s.trim()).filter(Boolean);
      for (const ds of extraDays) {
        const day = parseInt(ds, 10);
        if (!isNaN(day)) results.push({ month, day });
      }
    }
  }
  if (results.length > 0) return results;

  // Mongolian format: parse all "N сарын D" segments, with optional trailing day numbers
  // Pattern: one or more "N сарын D[, D2, ...]" groups
  const segmentPattern = /(?<!\d)(\d{1,2})\s*сар(?:ын)?\s*(\d{1,2})(?!\d)((?:\s*,\s*\d{1,2}(?!\d)(?!\s*сар(?:ын)?))*)/g;
  let match: RegExpExecArray | null;
  while ((match = segmentPattern.exec(dateText)) !== null) {
    const month = parseInt(match[1], 10);
    const firstDay = parseInt(match[2], 10);
    results.push({ month, day: firstDay });
    // Extra days for same month: ", 26" etc.
    const extras = match[3];
    if (extras) {
      const extraDays = extras.split(",").map((s) => s.trim()).filter(Boolean);
      for (const ds of extraDays) {
        const d = parseInt(ds, 10);
        if (!isNaN(d)) results.push({ month, day: d });
      }
    }
  }

  return results;
}

/**
 * Extract date mentions from a user query string.
 * e.g. "6 сарын 27, 7 сарын 18 үнэ" → [{month:6,day:27},{month:7,day:18}]
 */
export function extractDatesFromText(text: string): Array<{ month: number; day: number }> {
  const results: Array<{ month: number; day: number }> = [];
  // Same rule as the stored-date parser above: never read half a number.
  const yearMonthDayPattern = /(?:\d{4}\s*он\s*)?(?<!\d)(\d{1,2})\s*сар(?:ын)?\s*(\d{1,2})(?!\d)((?:\s*,\s*\d{1,2}(?!\d)(?!\s*сар(?:ын)?))*)/g;
  let yearMonthDayMatch: RegExpExecArray | null;
  while ((yearMonthDayMatch = yearMonthDayPattern.exec(text)) !== null) {
    const month = parseInt(yearMonthDayMatch[1], 10);
    results.push({
      month,
      day: parseInt(yearMonthDayMatch[2], 10),
    });
    const extras = yearMonthDayMatch[3];
    if (extras) {
      const extraDays = extras.split(",").map((s) => s.trim()).filter(Boolean);
      for (const ds of extraDays) {
        const day = parseInt(ds, 10);
        if (!isNaN(day)) results.push({ month, day });
      }
    }
  }
  if (results.length > 0) return uniqueMonthDays(results);

  // Match "N сарын D" with optional extra days
  const segmentPattern = /(?<!\d)(\d{1,2})\s*сар(?:ын)?\s*(\d{1,2})(?!\d)((?:\s*,\s*\d{1,2}(?!\d)(?!\s*сар(?:ын)?))*)/g;
  let match: RegExpExecArray | null;
  while ((match = segmentPattern.exec(text)) !== null) {
    const month = parseInt(match[1], 10);
    const firstDay = parseInt(match[2], 10);
    results.push({ month, day: firstDay });
    const extras = match[3];
    if (extras) {
      const extraDays = extras.split(",").map((s) => s.trim()).filter(Boolean);
      for (const ds of extraDays) {
        const d = parseInt(ds, 10);
        if (!isNaN(d)) results.push({ month, day: d });
      }
    }
  }
  return results;
}

export function extractStructuredDates(text: string): MonthDay[] {
  return uniqueMonthDays(parseLooseMonthDays(text));
}

export function extractNormalizedPrice(text: string): number | null {
  const compact = text.replace(/\s+/g, " ").trim();

  const millionMatch = /(\d+(?:[.,]\d+)?)\s*сая(?:\s+(\d{1,4}))?/i.exec(compact);
  if (millionMatch) {
    const whole = Number.parseFloat(millionMatch[1].replace(",", "."));
    if (!Number.isNaN(whole)) {
      let price = Math.round(whole * 1_000_000);
      if (millionMatch[2]) {
        const tail = Number.parseInt(millionMatch[2], 10);
        if (!Number.isNaN(tail)) {
          price = Math.trunc(whole) * 1_000_000 + (tail < 1000 ? tail * 1000 : tail);
        }
      }
      return price;
    }
  }

  // "990k", "990К" and "990 мянга / мянгатай / мянганы": thousands, however it is typed.
  const kiloMatch = /(?:^|[^\d])(\d{3,5}(?:[.,]\d+)?)\s*(?:[кk](?![\p{L}\d])|(?:мянга|myanga|mynga)\p{L}*)/iu.exec(compact);
  if (kiloMatch) {
    const amount = Number.parseFloat(kiloMatch[1].replace(",", "."));
    if (!Number.isNaN(amount)) return Math.round(amount * 1000);
  }

  const groupedMatch = /(?:^|[^\d])(\d{1,3}(?:[.,]\d{3})+|\d{6,8})(?!\d)/.exec(compact);
  if (groupedMatch) {
    const digits = groupedMatch[1].replace(/[.,]/g, "");
    const amount = Number.parseInt(digits, 10);
    if (!Number.isNaN(amount)) return amount;
  }

  return null;
}

export function hasDatePriceConstraint(text: string) {
  return extractStructuredDates(text).length > 0 && extractNormalizedPrice(text) !== null;
}

export function parseLooseMonthDays(text: string): MonthDay[] {
  const results: MonthDay[] = [];
  for (const match of text.matchAll(/(?:^|[^\d])(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g)) {
    results.push({ month: parseInt(match[2], 10), day: parseInt(match[3], 10) });
  }
  for (const match of text.matchAll(/(?:^|[^\d])(\d{1,2})\/(\d{1,2})(?!\d)/g)) {
    results.push({ month: parseInt(match[1], 10), day: parseInt(match[2], 10) });
  }
  // "12 сарын 25", "1 sariin 9": only a month word joins the two numbers. Any word used to — "10 хүн 1 сард"
  // (ten people, in January) was read as the 1st of October and answered "10/1 — Захиалга авах боломжгүй"
  // (live 2026-11-14).
  for (const match of text.matchAll(/(\d{1,2})\s*(?:-?\s*р\s*)?(?:сарын|сарийн|сар|sariin|sarin|sar)\s*(\d{1,2})(?!\d)/giu)) {
    results.push({ month: parseInt(match[1], 10), day: parseInt(match[2], 10) });
  }
  return results;
}

export function getGroupDateTexts(group: Record<string, unknown> | DepartureDateGroup): string[] {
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

export function groupMatchesMonthDay(
  group: Record<string, unknown> | DepartureDateGroup,
  month: number,
  day: number,
): boolean {
  return getGroupDateTexts(group).some((dateText) =>
    parseLooseMonthDays(dateText).some((value) => value.month === month && value.day === day),
  );
}

/**
 * Find the price group for a given month+day, checking:
 * 1. extra.price_groups (admin-entered) using normalizeMnDate
 * 2. extra.departure_date_groups (AI-imported) using parseDepartureDateText + ISO compare
 */
function toYmdLocal(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/**
 * The full fare card (every child tier, solo price, per hotel) for one
 * departure given by month and day, from the trip's structured price groups.
 * Null when no structured group lists that day.
 */
export function formatStructuredDayPrice(trip: TravelTrip, month: number, day: number, label: string, now = new Date()): string | null {
  const ymd = `${now.getFullYear()}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (structuredGroupsOnDate(trip, ymd, now).length === 0) return null;
  return formatSpecificDatePrice(trip, ymd, label, now);
}

export function findPriceGroupByMonthDay(
  trip: TravelTrip,
  month: number,
  day: number,
  now = new Date(),
): Record<string, unknown> | DepartureDateGroup | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const requestedThisYear = new Date(now.getFullYear(), month - 1, day);
  // "1 сарын 25" asked in September is next January when the trip itself was
  // saved with that departure in next year; it only counts as past when the
  // trip froze it in the past (or, without a frozen year, when it has already
  // gone by this year). Returning null here made the caller quote the trip's
  // lowest base fare instead of that departure's own price.
  const monthDayKey = `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const frozenYmd = (tripResolvedDates(trip) || [])
    .map((entry) => entry?.ymd)
    .find((ymd): ymd is string => typeof ymd === "string" && ymd.slice(5) === monthDayKey);
  if (frozenYmd) {
    if (frozenYmd < toYmdLocal(today)) return null;
  } else if (requestedThisYear < today) {
    return null;
  }

  const mStr = String(month);
  const dStr = String(day);
  const mPad = mStr.padStart(2, "0");
  const dPad = dStr.padStart(2, "0");
  const mnVariants = new Set([
    `${mStr} сарын ${dStr}`,
    `${mPad} сарын ${dStr}`,
    `${mStr} сарын ${dPad}`,
    `${mPad} сарын ${dPad}`,
    `${mStr}/${dStr}`,
    `${mPad}/${dStr}`,
    `${mStr}/${dPad}`,
    `${mPad}/${dPad}`,
  ]);
  const yearCandidates = [now.getFullYear(), now.getFullYear() + 1];
  for (const yr of yearCandidates) mnVariants.add(`${yr}-${mPad}-${dPad}`);

  // 1. Check structured price_groups — prefer date_keys if populated, fall back to normalizeMnDate
  const structuredGroups = getStructuredPriceGroups(trip);
  for (const g of structuredGroups) {
    const dateKeys = Array.isArray(g.date_keys) ? (g.date_keys as string[]) : [];
    if (dateKeys.length > 0) {
      if (dateKeys.some((k) => mnVariants.has(k))) return g;
    } else {
      // fallback: parse dates on the fly
      const rawDates = Array.isArray(g.dates) ? (g.dates as string[]) : [];
      for (const dateText of rawDates) {
        const parsed = normalizeMnDate(dateText);
        if (parsed.some((d) => d.month === month && d.day === day)) return g;
      }
    }
  }

  // 2. Fall back to legacy departure_date_groups via ISO comparison
  for (const year of yearCandidates) {
    const ymd = `${year}-${mPad}-${dPad}`;
    for (const group of getPriceGroups(trip)) {
      const dates = Array.isArray(group.dates) ? group.dates : [];
      for (const dateText of dates) {
        const parsed = parseDepartureDateText(dateText, now);
        if (parsed.includes(ymd)) return group;
      }
    }
  }

  return null;
}

export function formatPriceLine(group: {
  label?: string | null;
  adult_price?: number | null;
  child_price?: number | null;
  infant_price?: number | null;
}) {
  const parts: string[] = [];
  const adult = formatPassengerMoney(group.adult_price ?? null, "MNT");
  const child = formatPassengerMoney(group.child_price ?? null, "MNT");
  const infant = formatPassengerMoney(group.infant_price ?? null, "MNT");

  if (adult) parts.push(`Том хүн: ${adult}`);
  if (child) parts.push(`Хүүхэд: ${child}`);
  if (infant) parts.push(`Нярай: ${infant}`);
  else if (parts.length) parts.push(`Нярай: ${INFANT_FARE_ASK}`);

  return parts.join(" | ");
}

export function formatChildRules(trip: TravelTrip, currency: string): string {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  if (!Array.isArray(extra.child_rules) || (extra.child_rules as unknown[]).length === 0) return "";
  const rules = extra.child_rules as Array<Record<string, unknown>>;
  const lines: string[] = ["👶 Хүүхдийн насны ангилал:"];
  for (const r of rules) {
    const label = typeof r.label === "string" && r.label ? r.label : "";
    const age = typeof r.age_range === "string" && r.age_range ? ` (${r.age_range})` : "";
    // This rule's own note is the direct, per-entry source of "genuinely free"
    // vs "price never got extracted" — no need to re-derive it trip-wide.
    const note = normText(typeof r.note === "string" ? r.note : "");
    const isFree = r.price === 0 && (note.includes("үнэгүй") || note.includes("free"));
    const price = isFree ? "Үнэгүй" : formatPassengerMoney(typeof r.price === "number" ? r.price : null, currency);
    const display = label ? `${label}${age}` : age.replace(/[()]/g, "").trim();
    if (display && price) {
      lines.push(`  ${display}: ${price}`);
    } else if (display) {
      lines.push(`  ${display}: үнэ тодорхойгүй`);
    }
  }
  return lines.length > 1 ? lines.join("\n") : "";
}

// Compact a list of date strings: if more than 4, show first 3 + "… (N нийт)"
export function compactDates(dates: string[]): string {
  if (dates.length <= 4) return dates.join(", ");
  return `${dates.slice(0, 3).join(", ")} … (нийт ${dates.length} өдөр)`;
}


/**
 * Extract a single month number from phrases like "7 сард", "7-р сард", "долоодугаар сард".
 * Returns null if no month-only mention found (without a specific day).
 */
/**
 * Mandatory add-on charges (exam fees, single-room supplements, etc.) stored
 * per-trip in extra.extra_fees. These are often in CNY/HKD while the base
 * price is in MNT — a customer asking for the TOTAL cost needs this line or
 * they are quoted a number that is not what they will actually pay.
 */
export function formatExtraFeesLine(trip: TravelTrip): string {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  const fees = Array.isArray(extra.extra_fees)
    ? (extra.extra_fees as Array<Record<string, unknown>>)
    : [];
  if (fees.length === 0) return "";
  const parts = fees
    .map((f) => {
      const label = typeof f.label === "string" && f.label ? f.label : "Нэмэлт төлбөр";
      const amount =
        typeof f.amount === "number"
          ? formatMoney(f.amount, typeof f.currency === "string" ? f.currency : "")
          : "";
      const appliesTo = typeof f.applies_to === "string" && f.applies_to ? ` (${f.applies_to})` : "";
      return amount ? `${label}${appliesTo}: ${amount}` : "";
    })
    .filter(Boolean);
  if (parts.length === 0) return "";
  return `⚠️ Дээрх үнэ дээр нэмэлт төлбөр орно: ${parts.join("; ")}`;
}

/**
 * A trip's price lines: the shared card's (tripFareBlock.ts), the same canonical fares the
 * trip card and the reply checker read, for every trip. A trip the resolver has no fare for
 * prints the no-data sentence, which the webhook turns into silence and a staff lead. The
 * extra-fees line sits under prices only: "on top of the price above" under no price was
 * nonsense.
 */
export function formatTripBasePricePremium(trip: TravelTrip, now = new Date()) {
  const block = buildFarePriceLines(trip, now);
  const priceBlock = block.lines.join("\n");
  const feesLine = block.kind === "no_fare" || block.kind === "sold_out" ? "" : formatExtraFeesLine(trip);
  return feesLine ? `${priceBlock}\n${feesLine}` : priceBlock;
}

/**
 * Every fare line for one structured price group: adult (or its range), each
 * child tier, infant, and the solo-traveller price. Shared by the full price
 * card and the single-date answer so both always quote the same numbers.
 */
function structuredGroupPriceLines(trip: TravelTrip, g: Record<string, unknown>, currency: string): string[] {
  // A group with no infant figure falls back to the trip's own infant
  // price, as the trip list already does — the card dropped "Нярай" while
  // the list right above it showed one.
  const groupHasInfant = typeof g.infant_price === "number" || g.infant_price_free === true;
  const priceLines = formatPassengerPriceLines({
    adult: typeof g.adult_price === "number" ? g.adult_price : null,
    adultText: formatPriceRange(g.adult_price_range, currency),
    child: typeof g.child_price === "number" ? g.child_price : null,
    infant: groupHasInfant ? (g.infant_price as number | null) : trip.infant_price,
    childAge: typeof g.child_age === "string" ? g.child_age : "",
    infantAge: typeof g.infant_age === "string" && g.infant_age ? g.infant_age : groupHasInfant ? "" : tripAgeBands(trip).infant,
    currency,
    childFree: g.child_price_free === true,
    infantFree: g.infant_price_free === true || (!groupHasInfant && isDocumentedFreeFare(trip, "infant")),
  });
  if (!priceLines.length) return [];
  // Several child fares in one group (born 2014-2015 vs 2016-2023): the
  // single child_price kept only the first and the other family paid a
  // price the bot never mentioned.
  const tierLines = groupChildTierLines(g, currency);
  if (tierLines.length > 0) {
    const adultLines = priceLines.filter((line) => line.startsWith("• Том"));
    const otherLines = priceLines.filter((line) => !line.startsWith("• Том") && !line.startsWith("• Хүүхэд"));
    priceLines.splice(0, priceLines.length, ...adultLines, ...tierLines, ...otherLines);
  }
  // One traveller with a room to themselves has its own fare per departure.
  const singleText = formatPassengerMoney(typeof g.single_price === "number" ? g.single_price : null, currency);
  if (singleText) priceLines.push(`• Ганцаараа явбал: ${singleText}`);
  return priceLines;
}

/** Structured price groups that list this departure (matched by month and day). */
function structuredGroupsOnDate(trip: TravelTrip, ymd: string, now: Date): Array<Record<string, unknown>> {
  const monthDay = ymd.slice(5);
  return getStructuredPriceGroups(trip).filter((group) =>
    getPriceGroupDisplayDates(group).some((dateText) =>
      parseDepartureDateText(dateText, now).some((date) => date.slice(5) === monthDay),
    ),
  );
}

/**
 * Distinct child fares by age band (birth-year bands included), from a price
 * group's passenger prices or the trip's child rules. [] when there is only
 * one child fare.
 */
export function childFareTiers(
  trip: TravelTrip,
  group?: Record<string, unknown> | null,
): Array<{ price: number; band: string }> {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  const fromGroup = group && Array.isArray(group.passenger_prices) ? group.passenger_prices : [];
  const fromRules = [extra.child_rules, extra.child_price_rules].flatMap((value) => (Array.isArray(value) ? value : []));
  for (const source of [fromGroup, fromRules]) {
    const tiers = (source as unknown[])
      .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
      .filter((entry) => typeof entry.price === "number" && entry.price > 0)
      .filter((entry) => !isInfantShapedAge(normText(String(entry.label ?? "")), String(entry.age_range ?? "")))
      .filter((entry) => !/том|adult|насанд/i.test(String(entry.label ?? "")))
      .map((entry) => ({
        price: entry.price as number,
        band: typeof entry.age_range === "string" ? displayAgeBand(entry.age_range) : "",
      }));
    if (new Set(tiers.map((tier) => tier.price)).size >= 2) return tiers;
  }
  return [];
}

/**
 * The whole message is a head count ("2том хүн 2 хүүхэд", "3 хүн") — after a
 * trip card that asks what it will cost them.
 */
export function isPassengerCountOnly(text: string): boolean {
  const normalized = canonicalPartyWords(text).toLowerCase().replace(/[.,!?]/g, " ").trim();
  // "2 том хүн 1 нярай хэд болох вэ" is still only a head count plus "how much".
  return /^(?:\d{1,2}\s*(?:том(?:\s*хүн)?|хүүхэд|нярай|хүн|tom\s*hun|huuhed|nyarai|adult|child|infant)\s*)+(?:байна|бна|явна|yavna|явах(?:\s*юм)?|явах\s+гэж\s+байна|yavah(?:\s*yum)?|yawah(?:\s*yum)?)?(?:\s*(?:нийт|үнэ|хэд|хэдэн|болох|бол|вэ|ве|niit|une|vne|hed|heden|boloh|ve))*$/i.test(normalized);
}

/** One "• Хүүхэд /band/: price" line per distinct non-infant fare in a price group. */
function groupChildTierLines(group: Record<string, unknown>, currency: string): string[] {
  const tiers = (Array.isArray(group.passenger_prices) ? group.passenger_prices : [])
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    .filter((entry) => typeof entry.price === "number" && entry.price > 0)
    .filter((entry) => !isInfantShapedAge(normText(String(entry.label ?? "")), String(entry.age_range ?? "")));
  // Separate printed bands remain separate categories even when this one
  // departure happens to charge them the same amount.
  if (new Set(tiers.map((entry) => String(entry.age_range || entry.label || "").trim())).size < 2) return [];
  return tiers
    .map((entry) => {
      const priceText = formatPassengerMoney(entry.price as number, currency);
      const band = typeof entry.age_range === "string" ? displayAgeBand(entry.age_range) : "";
      return priceText ? `• Хүүхэд${band ? ` /${band}/` : ""}: ${priceText}` : "";
    })
    .filter(Boolean);
}

export function extractMonthOnlyFromText(text: string): number | null {
  const MN_MONTH_WORDS: Record<string, number> = {
    "нэгдүгээр": 1, "хоёрдугаар": 2, "гуравдугаар": 3, "дөрөвдүгээр": 4,
    "тавдугаар": 5, "зургадугаар": 6, "долоодугаар": 7, "наймдугаар": 8,
    "есдүгээр": 9, "аравдугаар": 10, "арваннэгдүгээр": 11, "арвандолоодугаар": 12,
  };
  // "7 сард" / "7-р сард" / "7 сарын үнэ" — but not "7 сарын 9"
  // or an age such as "8 сартай". JavaScript's `\b` only understands ASCII
  // word characters, so it cannot safely delimit Mongolian suffixes here.
  const numMatch = /(\d{1,2})\s*(?:-\s*р|р)?\s*сар(ын|д|тай)?/iu.exec(text);
  if (numMatch) {
    const suffix = numMatch[2] || "";
    const remainder = text.slice((numMatch.index || 0) + numMatch[0].length);
    if (suffix !== "тай" && !/^\s*\d/.test(remainder)) {
      const month = parseInt(numMatch[1], 10);
      if (month >= 1 && month <= 12) return month;
    }
  }
  // Mongolian word forms
  for (const [word, month] of Object.entries(MN_MONTH_WORDS)) {
    if (text.toLowerCase().includes(word)) return month;
  }
  return null;
}

/** Filter price_groups to only those containing dates in the given month. */
export function filterPriceGroupsByMonth(
  groups: Array<Record<string, unknown>>,
  month: number,
): Array<Record<string, unknown>> {
  return groups.filter((g) => {
    const rawDates = Array.isArray(g.dates) ? g.dates as string[] : [];
    return rawDates.some((d) => normalizeMnDate(d).some((nd) => nd.month === month));
  });
}

export function formatSpecificDatePrice(
  trip: TravelTrip,
  ymd: string,
  label: string,
  now = new Date(),
) {
  // Date-specific fares first. Only the old departure_date_groups were read
  // here, so a trip priced per departure in price_groups answered "how much
  // on <date>" with its lowest base fare — a lower price than that date's.
  const structured = structuredGroupsOnDate(trip, ymd, now);
  if (structured.length > 0) {
    const currency = trip.currency || "MNT";
    const blocks = structured
      .map((g) => {
        const lines = structuredGroupPriceLines(trip, g, currency);
        const hotel = typeof g.hotel === "string" ? g.hotel.trim() : "";
        return lines.length ? [hotel ? `🏨 ${hotel}` : "", ...lines].filter(Boolean).join("\n") : "";
      })
      .filter(Boolean);
    if (blocks.length > 0) return `💰 ${label}:\n${blocks.join("\n\n")}`;
  }
  const group = findPriceGroupByYmd(trip, ymd, now);
  if (!group) {
    const requestedMonthDay = ymd.slice(5);
    const tripHasDeparture = (trip.departure_dates || []).some((dateText) =>
      parseDepartureDateText(dateText, now).some((date) => date.slice(5) === requestedMonthDay),
    );
    if (tripHasDeparture) {
      const currency = trip.currency || "MNT";
      const adult = formatPassengerMoney(trip.adult_price, currency);
      const child = formatPassengerMoney(trip.child_price, currency);
      const parts: string[] = [];
      if (adult) parts.push(`Том хүн: ${adult}`);
      if (child) parts.push(`Хүүхэд: ${child}`);
      if (parts.length > 0) return `💰 ${label}: ${parts.join(" | ")}`;
    }
    return `💰 ${label}-ны үнийн мэдээлэл одоогоор тодорхойгүй байна. Аяллын зөвлөх тодруулж өгнө 🙏`;
  }

  const currency = trip.currency || "MNT";
  const adult = formatPassengerMoney(group.adult_price ?? null, currency);
  const child = formatPassengerMoney(group.child_price ?? null, currency);
  const infant = formatPassengerMoney(group.infant_price ?? null, currency);
  const parts: string[] = [];
  if (adult) parts.push(`Том хүн: ${adult}`);
  if (child) parts.push(`Хүүхэд: ${child}`);
  if (infant) parts.push(`Нярай: ${infant}`);
  else if (parts.length) parts.push(`Нярай: ${INFANT_FARE_ASK}`);
  const suffix = parts.length ? parts.join(" | ") : "Аяллын зөвлөхтэй холбогдоорой.";
  return `💰 ${label}: ${suffix}`;
}

export const AMBIGUOUS_REPLY_MARKER = "Аль аяллыг нь сонирхож байна вэ?";

function firstStructuredPassengerPrice(trip: TravelTrip, key: "child_price" | "infant_price"): number | null {
  if (key === "child_price" && typeof trip.child_price === "number") return trip.child_price;
  // The trip's own base infant price ("Үндсэн Нярай" in the admin). Only the
  // child price used to have this fallback, so a trip whose price groups carry
  // no infant figure (<city>-<city> 10/29, UB-<city>-<city>) was listed to
  // customers without its "нярай" price even though the admin shows one.
  if (key === "infant_price" && typeof trip.infant_price === "number") return trip.infant_price;
  for (const group of getStructuredPriceGroups(trip)) {
    const value = group[key];
    if (typeof value === "number") return value;
  }
  for (const group of getPriceGroups(trip)) {
    const value = group[key];
    if (typeof value === "number") return value;
  }
  return null;
}

// A compact first menu avoids making the customer read the whole catalog.
const MAX_LISTED_TRIPS = 8;
const MAX_COMPACT_TRIPS = 3;
const FULL_LIST_RE = /(?:^|\s)(?:бүх|бүгд\S*|bvh|buh|bukh|bugd\S*|all|full)(?:\s|$)|бүтэн|дэлгэрэнгүй|buten|delgerengui|complete\s+list/i;

/** `heading` replaces the generic first line ("11 сард эдгээр аялал гарна:"). */
type ListedFares = { adult: number | null; child: number | null; infant: number | null };

function exactFare(offer: ResolvedTripOffer, kind: PassengerKind): number | null {
  const fare = offer.fares.find((entry) => entry.kind === kind && entry.fare.kind === "exact")?.fare;
  return fare?.kind === "exact" ? fare.amount : null;
}

const NOT_ON_SALE = new Set(["sold_out", "paused", "cancelled", "unavailable", "departed"]);

/**
 * The fares one listed line may quote, and the departures that sell at them.
 * The list used to pair the trip's flat base price with its next dates; when a
 * date sold at another price the reply verifier rightly rejected it, and the
 * whole "which trip?" question became silence plus a paused customer.
 */
function listedFaresAndDates(trip: TravelTrip, now = new Date(), scope: RequestedDepartureScope | null = null, holiday: ResolvedHoliday | null = null): { fares: ListedFares | null; dates: string[]; soldOut?: boolean; outsideScope?: boolean; qualifications?: string[]; ageLabels?: Partial<Record<PassengerKind, string>>; fromAdult?: number | null } {
  // The dated departures come from the same resolver the reply checker uses, so a
  // line can never print a date the checker does not know (a cancelled or copied
  // date made it reject the whole list). Weekly schedules ("Ням гараг бүр") have no
  // calendar dates and keep the trip's own text.
  const inScope = upcomingDepartures(trip, now).filter(date => departureMatchesScope(date, scope));
  // Under a holiday list the card prints the departures that list showed (the ones over the holiday),
  // not the earliest dates of the search window.
  const forHoliday = holiday ? holidayDatesToShow(holidayDatesFor(trip, holiday, now), 8).filter(date => inScope.includes(date)) : [];
  const dated = (forHoliday.length ? forHoliday : inScope).slice(0, scope?.kind === "dates" ? scope.dates.length : 8);
  if (scope && !dated.length) return { fares: null, dates: [], outsideScope: true };
  const future = dated.length ? dated : withFutureDepartureDates(trip, now).departure_dates.slice(0, 8);
  // A sold-out or closed departure is not on sale: listing it with a price made
  // the verifier reject the whole list, and the customer got silence.
  const upcoming = future.filter((date) => {
    const result = resolveTripOffer(trip, { date }, now);
    return result.status !== "unavailable" || !NOT_ON_SALE.has(result.reason);
  });
  if (future.length && !upcoming.length) return { fares: null, dates: [], soldOut: true };
  if (!upcoming.length) {
    return { fares: {
      adult: typeof trip.adult_price === "number" ? trip.adult_price : null,
      child: firstStructuredPassengerPrice(trip, "child_price"),
      infant: firstStructuredPassengerPrice(trip, "infant_price"),
    }, dates: [] };
  }
  const card = (date: string) => {
    const result = resolveTripOfferFareCard(trip, { date }, now);
    return result.status === "ready" ? result.offer : null;
  };
  const first = card(upcoming[0]);
  // Several hotels or packages on that date: no single price is true, so the
  // line names the trip and its dates and the price comes once they choose.
  if (!first) {
    const shownDates = upcoming.slice(0, scope?.kind === "dates" ? scope.dates.length : 3);
    // Their lowest real fare, said as "from" (2026-12-05: «ХАЙНАН – САНЬЯА АЯЛАЛ-Лхагва» was listed with no price).
    return { fares: null, dates: shownDates, fromAdult: lowestAdultFareFrom(trip, shownDates, now)?.amount ?? null };
  }
  const fares = { adult: exactFare(first, "adult"), child: exactFare(first, "child"), infant: exactFare(first, "infant") };
  const sameFares = (offer: ResolvedTripOffer | null) =>
    offer !== null && (["adult", "child", "infant"] as const).every((kind) => exactFare(offer, kind) === fares[kind])
      && offer.hotel === first.hotel && offer.packageId === first.packageId
      && JSON.stringify(offer.conditions) === JSON.stringify(first.conditions);
  return { fares, dates: upcoming.filter((date) => date === upcoming[0] || sameFares(card(date))).slice(0, scope?.kind === "dates" ? scope.dates.length : 3),
    qualifications: [first.hotel || first.hotelId, first.packageId, ...first.conditions].filter((value): value is string => Boolean(value)),
    ageLabels: Object.fromEntries((["adult", "child", "infant"] as const).map(kind =>
      [kind, [...new Set(first.fares.filter(fare => fare.kind === kind).map(fare => fare.ageRange).filter(Boolean))].join(", ")])) };
}

/**
 * "• <trip> (<length> — Том хүн: <fare>)": an open trip offered in place of a sold-out or
 * paused one. Reads the same fare the "which trip?" list prints, never the trip's top-level
 * adult_price — that field can be stale against the per-date fares, the reply checker then
 * rejected the whole sold-out answer, and two customers who named a sold-out trip got
 * silence (2026-10-16). A line the checker would still reject is cut back to the name.
 */
export function formatAlternativeTripLine(trip: TravelTrip, duration: string, now = new Date()): string {
  const adult = formatPassengerMoney(listedFaresAndDates(trip, now).fares?.adult, trip.currency || "MNT");
  const details = [duration, adult ? `Том хүн: ${adult}` : ""].filter(Boolean).join(" — ");
  const line = `• ${trip.route_name}${details ? ` (${details})` : ""}`;
  return details && verifyTripReply({ reply: line, trips: [trip], now }) !== line ? `• ${trip.route_name}` : line;
}

/**
 * The layout every list built inside `build` takes when its caller names none: a builder deep in the fast paths
 * (buildStructuredTripReply) can then be asked for its list either way. One synchronous call, like catalogListing's
 * cheapestFirst.
 */
let defaultListLayout: "cards" | "compact" = "cards";
export function withTripListLayout<T>(layout: "cards" | "compact", build: () => T): T {
  const previous = defaultListLayout;
  defaultListLayout = layout;
  try {
    return build();
  } finally {
    defaultListLayout = previous;
  }
}

export function buildAmbiguousTripReply(
  trips: TravelTrip[],
  heading?: string,
  options: { askToChoose?: boolean; customerText?: string; layout?: "cards" | "compact"; firstId?: string } = {},
  now = new Date(),
) {
  // The asked time is read without the trips' own names: "… 1,2,3-р сарын аялал хэзээ" is no question about March
  // (2026-11-23: the list showed only the March date).
  const askedTime = options.customerText ? stripTripNamesForIntent(options.customerText, trips) : "";
  const scope = askedTime ? requestedDepartureScope(askedTime, now) : null;
  const holiday = askedTime ? holidayWindowOf(askedTime, now) : null;
  if (scope?.kind === "unsupported") return "REFER";
  const inScope = scope ? trips.filter(trip => upcomingDepartures(trip, now).some(date => departureMatchesScope(date, scope))) : trips;
  const text = options.customerText || "";
  const full = FULL_LIST_RE.test(text);
  const compact = (options.layout ?? defaultListLayout) === "compact";
  const limit = compact ? PICTURE_LIST_MAX : full ? MAX_LISTED_TRIPS : MAX_COMPACT_TRIPS;
  // A list that cannot show every trip shows the soonest-leaving ones: customers pick by date, and the matcher's
  // order among equally fitting trips is arbitrary (2026-12-09: an island's list showed three late departures
  // and hid the soonest ones under «Өөр 5 сонголт бий»). A list that shows them all keeps its order.
  // Under numbered pictures the list is always soonest-first: the pictures follow the rows' order.
  const soonest = compact || inScope.length > limit ? soonestFirst(inScope, scope, now) : inScope;
  // The trip of the ad the customer came from leads the list (adContext.ts).
  const lead = options.firstId ? soonest.filter((trip) => trip.id === options.firstId) : [];
  const candidates = lead.length ? [...lead, ...soonest.filter((trip) => trip.id !== options.firstId)] : soonest;
  const asksPrice = /үнэ|үнэтэй|хэд|price|une|vne|hed/i.test(text);
  const asksAdult = /том\s*хүн|adult|tom\s*hun/i.test(text);
  const asksChild = /хүүх|child|huuh|huvh/i.test(text);
  const asksInfant = /нярай|infant|nyarai/i.test(text);
  const shown = candidates.slice(0, limit)
    .map((trip) => ({ trip, listed: listedFaresAndDates(trip, now, scope, holiday) }))
    .filter(({ listed }) => !listed.outsideScope);
  if (compact) {
    // One short line per trip: the numbered pages sent after the text carry the rest (owner, 2026-12-11).
    const rows = shown.map(({ trip, listed }, index) => {
      const currency = trip.currency || "MNT";
      const from = !listed.fares && listed.fromAdult ? formatPassengerMoney(listed.fromAdult, currency) : null;
      const adult = formatPassengerMoney(listed.fares?.adult, currency) || (from ? `${from}-аас` : null);
      const child = formatPassengerMoney(listed.fares?.child, currency);
      // A child or infant question keeps the passenger labels: a bare figure would read as the adult fare.
      const fare = asksChild || asksInfant
        ? [
          asksAdult && adult ? `Том хүн ${adult}` : "",
          asksChild && child ? `Хүүхэд ${child}` : "",
          asksInfant && (adult || child) ? `Нярай ${formatPassengerMoney(listed.fares?.infant, currency) || INFANT_FARE_ASK}` : "",
        ].filter(Boolean).join(" · ")
        : adult;
      const row = formatCompactTripRow(index + 1, trip, {
        duration: ASKS_LENGTH.test(askedTime) ? trip.duration_text : null,
        // The numbered picture shows the departures: the row repeats them only when the customer asked about time.
        dates: scope || holiday ? listed.dates.slice(0, scope?.kind === "dates" ? scope.dates.length : 2) : [],
        price: fare || null,
        note: listed.soldOut ? "Суудал дүүрсэн" : "",
      }, now);
      return row.includes(" · ") && verifyTripReply({ reply: row, trips: [trip], now }) !== row ? `${index + 1}. ${trip.route_name}` : row;
    });
    if (!rows.length) return "REFER";
    return [
      heading || "Аяллууд:",
      "",
      rows.join("\n"),
      ...(candidates.length > rows.length ? ["", `Өөр ${candidates.length - rows.length} сонголт бий.`] : []),
      ...(options.askToChoose === false ? [] : ["", ...compactChoiceFooter(rows.length)]),
    ].join("\n");
  }
  const cards = shown.map(({ trip, listed }, index) => {
    const currency = trip.currency || "MNT";
    const fromText = !listed.fares && listed.fromAdult ? formatPassengerMoney(listed.fromAdult, currency) : null;
    const adultText = formatPassengerMoney(listed.fares?.adult, currency) || (fromText ? `${fromText}-аас` : null);
    const childText = formatPassengerMoney(listed.fares?.child, currency);
    const infantText = formatPassengerMoney(listed.fares?.infant, currency);
    const fareLine = (kind: PassengerKind, label: string, value: string | null) => value
      ? `${label}${listed.ageLabels?.[kind] ? ` (${listed.ageLabels[kind]})` : ""} ${value}` : "";
    const fare = [
      full || asksAdult || (!asksChild && !asksInfant) ? fareLine("adult", "Том хүн", adultText) : "",
      full || asksChild || (asksPrice && !asksAdult && !asksInfant) ? fareLine("child", "Хүүхэд", childText) : "",
      full || asksInfant ? fareLine("infant", "Нярай", infantText || (adultText || childText ? INFANT_FARE_ASK : null)) : "",
      ...((adultText || childText || infantText) ? (listed.qualifications || []).filter((value) => asksAdult || asksChild || asksInfant || !isOnlyOffer(trip, value)) : []),
    ].filter(Boolean).join(" · ");
    // Next departures: customers pick by date, and a "none that month" re-ask
    // is useless without them.
    const dates = listed.dates.slice(0, scope?.kind === "dates" ? scope.dates.length : full ? 3 : 2);
    const card = formatTripListCard(index + 1, trip, { duration: full || ASKS_LENGTH.test(askedTime) ? trip.duration_text : null, fare, dates, moreDates: listed.dates.length > dates.length, note: listed.soldOut ? "Суудал дүүрсэн" : "" }, now);
    // A card the checker would reject is cut back to the trip's name: a name-only
    // row is always true, and a rejected list meant silence for the customer.
    return card.includes("\n") && verifyTripReply({ reply: card, trips: [trip], now }) !== card ? `${index + 1}. ${trip.route_name}` : card;
  });
  if (!cards.length) return "REFER";
  return [
    heading || "Аяллууд:",
    "",
    cards.join("\n\n"),
    ...(candidates.length > cards.length ? ["", `Өөр ${candidates.length - cards.length} сонголт бий.`] : []),
    ...(options.askToChoose === false ? [] : ["", ...tripChoiceFooter(cards.length)]),
  ].join("\n");
}

/**
 * Trips by their next departure on sale (inside the asked time, if any), stable for ties; trips with none come
 * last. A full or closed date does not count: the list card does not print it.
 */
export function soonestFirst(trips: TravelTrip[], scope: RequestedDepartureScope | null, now = new Date()): TravelTrip[] {
  const onSale = (trip: TravelTrip, date: string) => {
    const result = resolveTripOffer(trip, { date }, now);
    return result.status !== "unavailable" || !NOT_ON_SALE.has(result.reason);
  };
  const next = (trip: TravelTrip) => upcomingDepartures(trip, now)
    .find((date) => departureMatchesScope(date, scope) && onSale(trip, date)) ?? "9999-99-99";
  return trips.map((trip, index) => ({ trip, index, key: next(trip) }))
    .sort((a, b) => a.key.localeCompare(b.key) || a.index - b.index)
    .map(({ trip }) => trip);
}

/** The customer asks how long: only then (or in a full list) does a list row carry the trip's length. */
const ASKS_LENGTH = /хоног|хоно(?:х|но)(?!\p{L})|hono[hx](?!\p{L})|өдөр|шөнө|хугацаа|honog|honogiin|udur|odor|shono|hugatsaa|хэд(?:эн)?\s*(?:өдр|шөн)|\bhed(?:en)?\s*(?:udr|shon)/iu;

/** The hotel or package that every price row of the trip shares: it distinguishes nothing in a list. */
function isOnlyOffer(trip: TravelTrip, value: string): boolean {
  const rows = Array.isArray(trip.extra?.price_groups) ? trip.extra.price_groups as Array<Record<string, unknown>> : [];
  return rows.length > 0 && rows.every((row) => row && row.hotel === value);
}

/**
 * One trip of a "which trip?" list as a small card: the numbered name, then fare and dates on their own lines
 * (owner, 2026-10-30: one-line rows were a wall of text). The list itself gives no length unless the customer asks
 * (owner, 2026-12-03: "too much to read").
 */
export function formatTripListCard(
  number: number,
  trip: TravelTrip,
  details: { duration?: string | null; fare?: string; dates?: string[]; note?: string; moreDates?: boolean },
  now = new Date(),
): string {
  return [
    `${number}. ${trip.route_name}`,
    details.duration?.trim() ? `⏳ ${details.duration.trim()}` : "",
    details.fare ? `💰 ${details.fare}` : "",
    // A weekly schedule ("Ням гараг бүр") is text, not a date: printed as is. Run through
    // the month/day formatter it became "undefined/undefined" (live 2026-10-30).
    // "…": the trip leaves on more dates than the row shows (live 2026-12-03: "12/7, 12/9" read as the only two of five).
    details.dates?.length ? `📅 ${details.dates.map((date) => /^\d{4}-\d{2}-\d{2}$/.test(date) ? shortDate(date, now) : date).join(", ")}${details.moreDates ? " …" : ""}` : "",
    details.note || "",
  ].filter(Boolean).join("\n");
}

/** The most trips a list shows when their numbered pictures follow it (tripCards/listCovers.ts). */
export const PICTURE_LIST_MAX = 10;

/**
 * One trip of a list whose numbered pages follow it, on ONE line: «2. <trip> · 12/30, 1/9 · 4,790,000₮».
 * No emoji and no passenger label: the picture shows the rest. The «N. name» start keeps every list parser working
 * (displayedClarificationTrips, offeredDates, tripFromRecentMenu split the details off at « · »).
 */
export function formatCompactTripRow(
  number: number,
  trip: TravelTrip,
  details: { duration?: string | null; dates?: string[]; price?: string | null; note?: string },
  now = new Date(),
): string {
  return [
    `${number}. ${trip.route_name}`,
    details.duration?.trim() || "",
    (details.dates || []).map((date) => /^\d{4}-\d{2}-\d{2}$/.test(date) ? shortDate(date, now) : date).join(", "),
    details.price || "",
    details.note || "",
  ].filter(Boolean).join(" · ");
}

/**
 * The question under a list with numbered pictures. Never «дугаараа»: that word reads as the phone-number ask
 * (nextQuestion.ts next_step), which would then drop the party-and-phone line the reply still needs.
 */
export function compactChoiceFooter(count: number): string[] {
  return tripChoiceFooter(count);
}

/** The question under a numbered list, with how to answer it. */
export function tripChoiceFooter(count: number): string[] {
  return [count < 2 ? AMBIGUOUS_REPLY_MARKER : `${AMBIGUOUS_REPLY_MARKER} Дугаарыг нь бичээрэй 😊`];
}

/**
 * The customer asked for a date or month that none of the trips on screen
 * departs in. The schedule IS the data, so answer with it: the real upcoming
 * departures of those trips. This used to be a silent hand-off, and the
 * customer who asked "1 сарын 20-нд бга юу" under a list heard nothing (live
 * 2026-10-26). Null (still a hand-off) when no trip has a listed departure.
 */
export const DATE_NOT_SCHEDULED_HEADING = "Тэр хугацаанд гарах аялал алга. Гарах өдрүүд:";

export function buildDateNotScheduledReply(trips: TravelTrip[], now = new Date()): string | null {
  const scheduled = trips
    // Only dates still on sale: full ones were listed as «Гарах өдрүүд» (live 12-16).
    .map((trip) => ({ trip, dates: upcomingDepartures(trip, now).filter((date) => dateIsOnSale(trip, date, now)) }))
    .filter(({ trip, dates }) => trip.status === "active" && dates.length > 0);
  if (!scheduled.length) return null;
  const shown = scheduled.slice(0, MAX_COMPACT_TRIPS);
  return [
    DATE_NOT_SCHEDULED_HEADING,
    ...shown.map(({ trip, dates }) => `• ${trip.route_name}: ${dates.slice(0, 3).map((date) => customerDate(date, now)).join(", ")}`),
    ...(scheduled.length > shown.length ? [`Өөр ${scheduled.length - shown.length} сонголт бий.`] : []),
    // Owner 2026-11-11: point to every other trip too, and let the customer say which one.
    "", OTHER_TRIPS_LINK_LINE,
  ].join("\n");
}

/** The closing line of a "not then" reply: the whole catalogue on the website, and an invitation to name a trip. */
export const OTHER_TRIPS_LINK_LINE = `Бусад аялал: ${BOOKING_WEBSITE_URL}`;

/** Legacy text for integrations that explicitly request contact. */
export const LEAD_CAPTURE_CTA =
  "Утасны дугаараа үлдээж аяллын зөвлөхтэй холбогдож болно.";

/** Contact collection belongs to the customer's explicit booking flow.
 * Keep the existing call signature without adding a sales ask to answers. */
export function appendLeadCaptureCta(reply: string, phoneCollected: boolean): string {
  void phoneCollected;
  return reply;
}

export function buildSameTripPriceComparisonReply(
  trip: TravelTrip,
  text: string,
  now = new Date(),
) {
  // Extract {month, day} pairs from user text (handles Mongolian date text in price_groups)
  const mnDates = extractDatesFromText(text);

  if (mnDates.length >= 2) {
    // Use the new month/day-based lookup that covers both price_groups and departure_date_groups
    const groups = mnDates.map((md) => ({
      label: `${md.month} сарын ${md.day}`,
      month: md.month,
      day: md.day,
      group: findPriceGroupByMonthDay(trip, md.month, md.day, now),
    }));

    if (groups.some((entry) => !entry.group)) return null;

    const getPrice = (g: Record<string, unknown> | DepartureDateGroup) => ({
      adult: typeof (g as Record<string, unknown>).adult_price === "number"
        ? (g as Record<string, unknown>).adult_price as number
        : (g as DepartureDateGroup).adult_price ?? null,
      child: typeof (g as Record<string, unknown>).child_price === "number"
        ? (g as Record<string, unknown>).child_price as number
        : (g as DepartureDateGroup).child_price ?? null,
      infant: typeof (g as Record<string, unknown>).infant_price === "number"
        ? (g as Record<string, unknown>).infant_price as number
        : (g as DepartureDateGroup).infant_price ?? null,
    });

    const first = getPrice(groups[0].group!);
    const same = groups.every((entry) => {
      const p = getPrice(entry.group!);
      return p.adult === first.adult && p.child === first.child && p.infant === first.infant;
    });

    const currency = trip.currency || "MNT";
    const lines = [
      `✈️ ${trip.route_name} аяллын ${same ? "үнэ адилхан байна." : "үнэ адил биш байна."}`,
    ];

    for (const entry of groups) {
      const g = entry.group!;
      const p = getPrice(g);
      const adultStr = formatPassengerMoney(p.adult, currency);
      const childStr = formatPassengerMoney(p.child, currency);
      const infantStr = formatPassengerMoney(p.infant, currency);
      const priceParts: string[] = [];
      if (adultStr) priceParts.push(`Том хүн: ${adultStr}`);
      if (childStr) priceParts.push(`Хүүхэд: ${childStr}`);
      if (infantStr) priceParts.push(`Нярай: ${infantStr}`);
      else if (priceParts.length) priceParts.push(`Нярай: ${INFANT_FARE_ASK}`);
      const priceStr = priceParts.length ? priceParts.join(" | ") : "Үнийн мэдээлэл алга байна.";
      lines.push(`💰 ${entry.label}: ${priceStr}`);
    }

    return lines.join("\n");
  }

  // Fallback: use ISO date parsing (legacy path for departure_date_groups)
  const dates = unique(parseDepartureDateText(text, now));
  if (dates.length < 2) return null;

  const groups = dates.map((ymd) => ({
    ymd,
    group: findPriceGroupByYmd(trip, ymd, now),
  }));
  if (groups.some((entry) => !entry.group)) return null;

  const first = groups[0].group!;
  const same = groups.every(
    (entry) =>
      entry.group?.adult_price === first.adult_price &&
      entry.group?.child_price === first.child_price &&
      entry.group?.infant_price === first.infant_price,
  );

  const lines = [
    `✈️ ${trip.route_name} аяллын ${same ? "үнэ адилхан байна." : "үнэ адил биш байна."}`,
  ];

  for (const entry of groups) {
    const group = entry.group!;
    const label = Array.isArray(group.dates) && group.dates.length > 0 ? group.dates[0] : entry.ymd;
    lines.push(formatSpecificDatePrice(trip, entry.ymd, label, now));
  }

  return lines.join("\n");
}
