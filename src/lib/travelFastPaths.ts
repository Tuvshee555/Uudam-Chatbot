/**
 * Fast-path helpers that answer common structured travel questions directly
 * from the DB instead of letting the model guess.
 *
 * This file holds the top-level reply builders (discount/seats/compare/
 * structured trip replies). The supporting logic lives in sibling modules
 * and is re-exported here so every existing import path
 * (`from "../../lib/travelFastPaths"`) keeps working unchanged:
 *   - travelFastPathsSearch.ts   — trip matching/search core
 *   - travelFastPathsProgram.ts  — program/itinerary replies
 *   - travelFastPathsPricing.ts  — date/price parsing + price formatting
 */

import { hasInfantFareAsk, withInfantAskButton } from "./infantFareAsk";
import { buildPassengerTotalReply } from "./passengerTotalReply";
import { websiteTripLinksInText } from "./bookingWebsite";
import { dateSeatNote, departureAvailability, departureIsClosed } from "./departureAvailability";
import { buildHotelReply } from "./tripHotelReply";
import { buildPlaceDaysReply } from "./tripPlaceDaysReply";
import { buildFareSection, dateIsOnSale, onSaleDepartureText, onSaleLowDates, shortDate, tripsAtPrice, upcomingDepartures } from "./tripFareBlock";
import { budgetReplyForQuotedPrice, quotedPriceRows, safeDurationText } from "./quotedPriceReply";
import { buildTripRequest } from "./tripRequest";
import { canonicalPartyWords } from "./travelTextNorm";
import { isUnknownPartyFareLine, partyFareChoiceLine, unknownPartyFareLine } from "./partyFareLine";
import { lowestAdultFareFrom, renderTripOfferReply, resolveTripOffer, type OfferFare, type PassengerKind, type ResolvedTripOffer } from "./tripOffers";
import { compactReplyOptions, replyPreferences } from "./chatbotReplyPolicy";
import {
  buildDepartureDateAvailabilityReply,
  filterFutureDepartureDates,
  hasUnsupportedCalendarWeekWindow,
  parseDepartureDateText,
  requestedDepartureScope,
  departureMatchesScope,
  tripMatchesRequestedDate,
} from "./travelDates";
import type { TravelTrip } from "./travelOps";
import {
  DISCOUNT_KEYWORDS_EN,
  DISCOUNT_KEYWORDS_MN,
  filterTripsByTransportIntent,
  formatMoney,
  getAliases,
  getStructuredDiscounts,
  getStructuredPriceGroups,
  getTripNameHaystack,
  getTripSearchHaystack,
  keywordTokens,
  matchScoreForPriceKind,
  normText,
  phoneticLatinText,
  resolveTripFromUserMessage,
  queryNamedPlaces,
  tripMentionsAllPlaces,
  findBestTripMatch,
  findTripMatches,
  getPriceGroups,
  getPriceValuesFromGroup,
  isStructuredTripQuestion,
  tripIsDirectFlight,
  tripHasMonthDay,
  tripIsLandFlightCombo,
  unique,
  withFutureDepartureDates,
  type CombinedDatePriceMatch,
  type DepartureDateGroup,
  type MonthDay,
  type TripProgramReplyResult,
} from "./travelFastPathsSearch";
import { buildTripProgramReply } from "./travelFastPathsProgram";
import { GENERIC_ROUTE_WORDS, phoneticTokenMatches } from "./travelTextNorm";
import { aliasOccursInText } from "./aliasMatch";
import { OPEN_ALTERNATIVES_HEADING } from "./endedTripWording";
import { CUSTOMER_TURN_MARK, customerTurn, intentTextOf, joinContextAndTurn } from "./customerTurn";
import { TRIP_MEDIA_UNAVAILABLE_SILENT } from "./reply";
import {
  AMBIGUOUS_REPLY_MARKER,
  buildAmbiguousTripReply,
  adultFareOnDate,
  formatStructuredDayPrice,
  tripResolvedDates,
  buildAgeSpecificPriceReply,
  isPassengerCountOnly,
  buildIncludedInPriceReply,
  buildPassengerTypePriceReply,
  buildSameTripPriceComparisonReply,
  compactDates,
  detectDirectFlight,
  extractDatesFromText,
  extractMonthOnlyFromText,
  extractNormalizedPrice,
  extractStructuredDates,
  filterPriceGroupsByMonth,
  findPriceGroupByMonthDay,
  formatChildRules,
  formatCompactDepartureList,
  formatAlternativeTripLine,
  formatDepartureDates,
  formatExtraFeesLine,
  formatPassengerMoney,
  formatRouteName,
  formatSelectedPriceGroups,
  formatSpecificDatePrice,
  formatTripBasePricePremium,
  getImportantNotes,
  getTicketPreference,
  groupMatchesMonthDay,
  hasDatePriceConstraint,
  hasDirectFlightIntent,
  hasDurationIntent,
  hasExistenceIntent,
  hasPriceIntent,
  hasSamePriceComparisonIntent,
  hasScheduleIntent,
  isLandFlightCombo,
  needsLandFlightComboNote,
  normalizeMnDate,
  parseLooseMonthDays,
  priceGroupMatchesTicketPreference,
} from "./travelFastPathsPricing";

function hasInfantPrice(trip: TravelTrip): boolean {
  if (typeof trip.infant_price === "number" && trip.infant_price > 0) return true;
  if (
    getStructuredPriceGroups(trip).some((group) => typeof group.infant_price === "number") ||
    getPriceGroups(trip).some((group) => typeof group.infant_price === "number")
  ) {
    return true;
  }
  const extra = (trip.extra || {}) as Record<string, unknown>;
  const rules = [extra.child_rules, extra.child_price_rules]
    .flatMap((value) => Array.isArray(value) ? value : []) as Array<Record<string, unknown>>;
  return rules.some(
    (rule) =>
      typeof rule.price === "number" &&
      /нярай|infant/i.test([rule.label, rule.type, rule.age_range].filter(Boolean).join(" ")),
  );
}

function tripHasDepartureMonthDay(
  trip: TravelTrip,
  month: number,
  day: number,
  now = new Date(),
): boolean {
  const target = `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const matchesYmd = (ymd: string) => ymd.slice(5, 10) === target;
  const resolved = (trip.extra as Record<string, unknown> | undefined)?.departure_dates_resolved;
  if (Array.isArray(resolved)) {
    for (const item of resolved) {
      if (!item || typeof item !== "object") continue;
      const ymd = (item as Record<string, unknown>).ymd;
      if (typeof ymd === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ymd) && matchesYmd(ymd)) {
        return true;
      }
    }
  }
  if ((trip.departure_dates || []).some((dateText) => parseDepartureDateText(dateText, now).some(matchesYmd))) {
    return true;
  }
  // A weekly schedule ("Пүрэв, Ням гариг") has no dates to compare: a pasted
  // poster asking about a Thursday of a Thursday/Sunday trip was answered
  // "no price for that date" and went silent.
  const requested = parseDepartureDateText(`${month} сарын ${day}`, now)[0];
  return Boolean(requested && tripMatchesRequestedDate(trip, requested, now));
}

function parsePassengerTotalRequest(text: string): { adultCount: number; childCount: number; infantCount: number } | null {
  const normalized = normText(canonicalPartyWords(text));
  // A bare head count ("2 том хүн 2 хүүхэд") under a list of trips asks the
  // same thing as "нийт хэд болох".
  if (!/(нийт|niit|total|хэд болох|hed boloh)/i.test(normalized) && !isPassengerCountOnly(customerTurn(text))) return null;

  const findCount = (patterns: RegExp[]) => {
    for (const pattern of patterns) {
      const match = pattern.exec(normalized);
      if (match) return Number.parseInt(match[1], 10);
    }
    return 0;
  };

  // A digit directly before "том хүн" ("2 том хүн") means the count comes BEFORE the
  // noun; otherwise ("том хүн 2") it comes after. Detecting the convention stops
  // "том хүн (\d+)" from greedily grabbing the NEXT group's number — e.g.
  // "2 том хүн 1 хүүхэд" must read 2 adults + 1 child, not 1 adult + 1 child.
  const numberFirst = /\d+\s*(?:том\s*хүн|насанд\s*хүрэгч|adult)/i.test(normalized);
  const ordered = (numFirst: RegExp[], nounFirst: RegExp[]) =>
    numberFirst ? [...numFirst, ...nounFirst] : [...nounFirst, ...numFirst];

  const adultCount = findCount(ordered(
    [/(\d+)\s*том(?:\s*хүн)?/i, /(\d+)\s*adult/i],
    [/том\s*хүн\s*(\d+)/i, /adult\s*(\d+)/i],
  ));
  const childCount = findCount(ordered(
    [/(\d+)\s*хүүхэд/i, /(\d+)\s*huuhed/i, /(\d+)\s*child/i],
    [/хүүхэд\s*(\d+)/i, /huuhed\s*(\d+)/i, /child\s*(\d+)/i],
  ));
  const infantCount = findCount(ordered(
    [/(\d+)\s*нярай/i, /(\d+)\s*infant/i],
    [/нярай\s*(\d+)/i, /infant\s*(\d+)/i],
  ));

  if (adultCount + childCount + infantCount <= 0) return null;
  return { adultCount, childCount, infantCount };
}

function formatPassengerTotalLine(trip: TravelTrip, text: string, counts: { adultCount: number; childCount: number; infantCount: number } | null, now: Date): string | null {
  const turn = customerTurn(text);
  const request = buildTripRequest(turn, [trip], undefined, now);
  if (request.unsupportedDateWindow || request.packagePreference && !request.package) return null;
  const passengers = request.passengers.length || !counts ? request.passengers : [
    { kind: "adult" as const, count: counts.adultCount },
    { kind: "child" as const, count: counts.childCount },
    { kind: "infant" as const, count: counts.infantCount },
  ].filter(passenger => passenger.count > 0);
  if (!passengers.length) return null;
  // A party named by ages, no count word ("4 болон 7 настай хүүхэд төлбөр хэд вэ"): each trip's fare for each, read through its age
  // bands. Children alone have no "total" (live 2026-10-30: read as the family's price): fares per person.
  const perPerson = !counts && !passengers.some(passenger => passenger.kind === "adult");
  const scope = requestedDepartureScope(turn, now);
  const dates = upcomingDepartures(trip, now).filter(date => departureMatchesScope(date, scope));
  const offers: ResolvedTripOffer[] = [];
  for (const date of dates) {
    const result = resolveTripOffer(trip, { date, hotel: request.hotel, packageId: request.package, passengers }, now);
    // No fare for that age: said per trip ("— энэ насны үнэ бүртгэгдээгүй"), never the trip's bare name.
    if (result.status !== "ready" || !result.offer.total) return result.status === "ready" ? null : unknownPartyFareLine(trip, result.reason);
    offers.push(result.offer);
  }
  if (!offers.length) return null;
  // An undated total is valid only when every available offer has the same
  // passenger fares, accommodation and package. Otherwise the customer chooses.
  const signature = (offer: ResolvedTripOffer) => JSON.stringify({
    total: offer.total, currency: offer.currency, hotel: offer.hotel, package: offer.packageId,
    passengers: offer.passengerPrices.map(passenger => ({ kind: passenger.kind, age: passenger.age, count: passenger.count, fare: passenger.fare, ageRange: passenger.ageRange })),
    conditions: offer.conditions,
  });
  const first = offers[0];
  if (offers.some(offer => signature(offer) !== signature(first))) return null;
  const money = (fare: OfferFare) => fare.kind === "free" ? "Үнэгүй" : fare.kind === "exact" ? formatMoney(fare.amount, first.currency)
    : fare.kind === "range" ? `${formatMoney(fare.min, first.currency)}–${formatMoney(fare.max, first.currency)}` : null;
  const labels = { adult: "том хүн", child: "хүүхэд", infant: "нярай" };
  const parts = first.passengerPrices.map(passenger => `${passenger.count} ${labels[passenger.kind]}${passenger.ageRange ? ` /${passenger.ageRange}/` : ""} x ${money(passenger.fare)}`);
  const qualifications = [first.hotel, first.packageId, ...first.conditions].filter(Boolean);
  if (perPerson) {
    // Same band and fare together: "2 хүүхэд /2-11 нас/ x 2,690,000₮", not one line per child.
    const grouped = new Map<string, { kind: PassengerKind; count: number; ageRange?: string | null; fare: OfferFare }>();
    for (const passenger of first.passengerPrices) {
      const key = `${passenger.kind}|${passenger.ageRange || ""}|${JSON.stringify(passenger.fare)}`;
      const row = grouped.get(key);
      if (row) row.count += passenger.count;
      else grouped.set(key, { kind: passenger.kind, count: passenger.count, ageRange: passenger.ageRange, fare: passenger.fare });
    }
    const rows = [...grouped.values()].map(row => `${row.count} ${labels[row.kind]}${row.ageRange ? ` /${row.ageRange}/` : ""} x ${money(row.fare)}`);
    return `• ${trip.route_name}: ${rows.join(" + ")}${qualifications.length ? ` · ${qualifications.join(" · ")}` : ""}`;
  }
  return `• ${trip.route_name}: ${money(first.total!)} (${parts.join(" + ")})${qualifications.length ? ` · ${qualifications.join(" · ")}` : ""}`;
}

export function buildAmbiguousPassengerTotalReply(
  text: string,
  trips: TravelTrip[],
  now = new Date(),
): string | null {
  if (trips.length < 2) return null;
  // «20 хүн» under a list: a group of ten or more is priced by a consultant, never a 20-seat total (live 12-11: the list
  // was sent again with nothing about the group).
  const group = largeGroupSize(text);
  if (group) return `${buildAmbiguousTripReply(trips, undefined, { customerText: text })}\n\n${group} хүний группийн нийт үнийг манай аяллын зөвлөх тооцоод хэлж өгнө.`;
  const counts = parsePassengerTotalRequest(text);
  if (!counts) {
    // No head count and no "нийт", but a party named by ages and a fare asked ("4 болон 7 настай хүүхэд төлбөр
    // хэд вэ"): the party's fare per trip. A discount or any other question with a party in it is not a fare ask.
    const asked = buildTripRequest(customerTurn(text), trips, undefined, now);
    if (!asked.passengers.length || !asked.topics.includes("price") || asked.topics.includes("discount")) return null;
  }
  const shown = trips.slice(0, replyPreferences(text).full ? 8 : 3);
  const totals = shown.map((trip) => formatPassengerTotalLine(trip, text, counts, now));
  // One trip whose total the data cannot give alone (no infant fare, or it depends on a date, hotel or
  // child age) must not throw away the totals the others give (live 2026-10-26); never an estimated total.
  // Every trip unknown is no answer at all (staff take it).
  if (shown.length < 2 || !totals.some((line) => line && !isUnknownPartyFareLine(line))) return null;
  const lines = totals.map((line, index) => line || partyFareChoiceLine(shown[index]));
  return [
    ...lines,
    ...(trips.length > lines.length ? [`Өөр ${trips.length - lines.length} сонголт бий.`] : []),
    "Аль аялал вэ?",
  ].join("\n");
}

// "тусгай" (special) is in DISCOUNT_KEYWORDS_MN for ranking, but as an intent it turned "тусгай маршрут" (a
// bespoke route) into a discount question. The Latin spellings customers type ("hymdral", "hyamdral",
// "hongololt", "uramshuulal") are read in phonetic space, as Cyrillic is.
const DISCOUNT_INTENT_MN = DISCOUNT_KEYWORDS_MN.filter((keyword) => keyword !== "тусгай");
const DISCOUNT_INTENT_EN = DISCOUNT_KEYWORDS_EN.filter((keyword) => keyword !== "special");
const DISCOUNT_INTENT_PHONETIC = /\bh[iy]?[ae]?m?dral|\bh[ou]ng[ou]l(?:[ou]l)?t|\buram?sulal|\burimsulal/;

export function hasDiscountIntent(text: string): boolean {
  const normalized = normText(text);
  const hasMn = DISCOUNT_INTENT_MN.some((keyword) => normalized.includes(keyword));
  const hasEn = DISCOUNT_INTENT_EN.some((keyword) => normalized.includes(keyword));
  return hasMn || hasEn || /хямдрах|хямдруул|hyamdrah|hyamdruul/i.test(normalized) || DISCOUNT_INTENT_PHONETIC.test(phoneticLatinText(text));
}

export function hasPriceObjectionIntent(text: string): boolean {
  const normalized = normText(text);
  if (!normalized) return false;
  // A quoted price with nothing but chat words around it ("991000 гэсэн үнэтэй аялал байна
  // лээ") names an advertised fare, it does not call it expensive: the price lookup answers it.
  if (isBarePriceMessage(text)) return false;
  if (
    /(?:үнэтэй|unetei).{0,24}(?:үнэгүй|unegui)|(?:үнэгүй|unegui).{0,24}(?:үнэтэй|unetei)/i.test(normalized) ||
    /төлбөртэй.{0,24}төлбөргүй|төлбөргүй.{0,24}төлбөртэй/i.test(normalized)
  ) {
    return false;
  }
  if (
    /хямдруул|хөнгөлж\s*болох|үнэ\s*буулга|үнээ\s*буулга|hyamdruul|hongolj\s*boloh|une\s*buulg/i.test(
      normalized,
    )
  ) {
    return true;
  }
  // "Нярай хүүхэд үнэтэй юу?" and "ямар үнэтэй вэ?" are real price questions. `\b` is an ASCII boundary that
  // never fires beside a Cyrillic letter, so "12/30 ямар үнэтэй бна" (no "?", live 2026-11-17) was read as a
  // complaint and answered "Төсөв хэд вэ?"; the boundaries are letter-aware.
  if (/[?？]/.test(text) || /(?<!\p{L})(хэд|хэдэн|hed|heden|ямар|yamar|ymar)(?!\p{L})/iu.test(normalized) || /юу|уу|үү|вэ|ve/i.test(normalized)) {
    return false;
  }
  return (
    /\b(expensive|too expensive|pricey)\b/i.test(normalized) ||
    /үнэтэй|үнэ өндөр|арай үнэтэй|их үнэтэй|unetei|une ondor/i.test(normalized)
  );
}

export function buildPriceObjectionReply(text: string): string | null {
  if (!hasPriceObjectionIntent(text)) return null;
  return /\d[\d,. ]*\s*(?:₮|төгрөг|сая|мянга)|төсөв.{0,20}\d/iu.test(text)
    ? "Ойлголоо 😊 Ямар чиглэл, хэдэн сард явмаар байна вэ?"
    : "Ойлголоо 😊 Хэдэн төгрөгт багтаамаар байна вэ? Тохирох аяллыг нь хайгаад өгье.";
}

export function buildDiscountReply(
  text: string,
  trips: TravelTrip[],
  now = new Date(),
): string | null {
  const { best: bestRaw, ambiguous } = findBestTripMatch(text, trips);
  if (!bestRaw) {
    if (ambiguous.length) {
      const totalReply = buildAmbiguousPassengerTotalReply(text, ambiguous, now);
      if (totalReply) return totalReply;
      return buildAmbiguousTripReply(ambiguous);
    }
    const soldOut = buildSoldOutTripReply(text, trips);
    if (soldOut) return soldOut;
    const directUnavailable = buildDirectFlightUnavailableReply(text, trips);
    if (directUnavailable) return directUnavailable;
    return null;
  }
  const best = withFutureDepartureDates(bestRaw, now);

  const extra = (best.extra || {}) as Record<string, unknown>;
  const currency = best.currency || "MNT";

  // Check admin-entered discounts first, then fall back to AI-imported discount_groups
  const adminDiscounts = getStructuredDiscounts(best);
  const aiDiscountGroups = Array.isArray(extra.discount_groups)
    ? (extra.discount_groups as Array<Record<string, unknown>>)
    : [];
  const discountGroups = adminDiscounts.length > 0 ? adminDiscounts : aiDiscountGroups;

  // Check notes and source_description for discount info
  const discountText = [
    best.notes,
    best.source_description,
    ...getImportantNotes(best),
    ...getStructuredPriceGroups(best).flatMap((group) => [
      typeof group.note === "string" ? group.note : "",
      typeof group.notes === "string" ? group.notes : "",
    ]),
  ]
    .filter(Boolean)
    .join(" ");
  const hasDiscountInText = /хямдрал|тусгай|үнэгүй|хөнгөлөлт|bonus|бонус|discount|promo|2\+1|5\+1/i.test(discountText);

  if (discountGroups.length === 0 && !hasDiscountInText) {
    const lines = [
      `✈️ ${best.route_name}`,
      "💡 Хямдралтай үнийн мэдээлэл одоогоор тусдаа баталгаажаагүй байна.",
      formatTripBasePricePremium(best, now),
    ];
    if (best.departure_dates.length > 0) {
      lines.push(`📅 Гарах өдрүүд: ${formatDepartureDates(best, now)}`);
    }
    lines.push("Дэлгэрэнгүйг манай аяллын зөвлөхөөс лавлаарай.");
    return lines.join("\n");
  }

  const lines: string[] = [`✈️ ${best.route_name} — Хямдралтай үнэ:`];

  if (discountGroups.length > 0) {
    for (const g of discountGroups) {
      const dates = Array.isArray(g.dates) ? (g.dates as string[]).join(", ") : String(g.dates ?? "");
      const adult = formatPassengerMoney(typeof g.adult_price === "number" ? g.adult_price : null, currency);
      const child = formatPassengerMoney(typeof g.child_price === "number" ? g.child_price : null, currency);
      const infant = formatPassengerMoney(typeof g.infant_price === "number" ? g.infant_price : null, currency);
      const label = typeof g.label === "string" && g.label ? `${g.label}: ` : "";
      const cond = typeof g.condition === "string" && g.condition ? ` (${g.condition})` : "";
      const note = typeof g.note === "string" && g.note ? ` — ${g.note}` : "";
      const priceParts: string[] = [];
      if (adult) priceParts.push(`Том хүн: ${adult}`);
      if (child) priceParts.push(`Хүүхэд: ${child}`);
      if (infant) priceParts.push(`Нярай: ${infant}`);
      const priceStr = priceParts.join(" | ");
      if (dates) lines.push(`  ${label}${dates}: ${priceStr}${cond}${note}`);
      else lines.push(`  ${label}${priceStr}${cond}${note}`);
    }
  }

  // Show regular price for comparison
  const regularAdult = formatPassengerMoney(best.adult_price, currency);
  const regularChild = formatPassengerMoney(best.child_price, currency);
  if (regularAdult || regularChild) {
    const regular: string[] = [];
    if (regularAdult) regular.push(`Том хүн: ${regularAdult}`);
    if (regularChild) regular.push(`Хүүхэд: ${regularChild}`);
    lines.push(`Үндсэн үнэ: ${regular.join(" | ")}`);
  }

  // Append child rules if available
  const childRulesStr = formatChildRules(best, currency);
  if (childRulesStr) lines.push(childRulesStr);

  if (hasDiscountInText) {
    lines.push(`\n${discountText.trim()}`);
  }

  return lines.join("\n");
}

const SEATS_KEYWORDS_MN = [
  "суудал",
  "зай",
  "хоосон",
  "үлдсэн",
  "бий юу",
  "бий эсэх",
  "хүрэлцэх",
];
// "suudal bga yu" (live 2026-11-12, 11-15): the Latin spelling of "суудал" was no seats question.
const SEATS_KEYWORDS_EN = ["seat", "seats", "available", "left", "space", "vacancy", "suudal", "suudl", "sudal"];

export function hasSeatsIntent(text: string): boolean {
  const normalized = normText(text);
  const hasMn = SEATS_KEYWORDS_MN.some((keyword) => normalized.includes(keyword));
  const hasEn = SEATS_KEYWORDS_EN.some((keyword) => normalized.includes(keyword));
  return hasMn || hasEn;
}

function getSeatSalesMessage(trip: TravelTrip): string | null {
  if (typeof trip.seats_left !== "number" || Number.isNaN(trip.seats_left)) {
    return null;
  }

  if (trip.seats_left === 0) {
    return "Уучлаарай, энэ гаралтын суудал дүүрсэн байна.\nДараагийн гарах өдрийг санал болгоё.";
  }

  // A trip-wide count never says "few seats": that is flagged on the one date it
  // is true for (lowSeatDates), and shown beside that date, not over the whole trip.
  return null;
}

function buildTripInfoReply(rawTrip: TravelTrip, now = new Date(), intentText = "") {
  const trip = withFutureDepartureDates(rawTrip, now);
  // A picked or named trip gets the full card (title, length, fares, dates): the
  // owner prefers it to a bare "which date?" (2026-10-30). Specific questions are
  // answered by the answer plan. The short form stays for a seat question and for
  // a trip whose fares differ by date or hotel: its card is a whole fare table.
  const fareGroups = (buildFareSection(rawTrip, now) || []).filter((line) => /^\s*•\s*Том хүн/i.test(line)).length;
  if (!replyPreferences(intentText).full && (hasSeatsIntent(intentText) || fareGroups > 1)) {
    const lines = [formatRouteName(trip.route_name)];
    if (hasSeatsIntent(intentText) && rawTrip.seats_left === 0) return `${lines[0]}\nСуудал дүүрсэн.`;
    let offer = resolveTripOffer(rawTrip, {}, now);
    if (offer.status === "needs_selection" && offer.fields[0] === "date") {
      const dates = offer.options.filter((date) => dateIsOnSale(rawTrip, date, now));
      if (dates.length === 1) offer = resolveTripOffer(rawTrip, { date: dates[0] }, now);
      else if (dates.length > 1) offer = { ...offer, options: dates };
      else return "REFER";
    }
    if (offer.status === "needs_selection") {
      const field = offer.fields[0];
      const question = field === "date" ? "Аль гарах өдрөөр аялах вэ?"
        : field === "hotel" ? "Аль буудлын хувилбарыг сонгох вэ?"
          : field === "package" ? "Аль багцыг сонгох вэ?" : null;
      if (question) {
        const seatNotes = hasSeatsIntent(intentText);
        lines.push(question, ...compactReplyOptions(offer.options, intentText).map((option) => {
          const date = field === "date" && /^\d{4}-\d{2}-\d{2}$/.test(option);
          return `• ${date ? shortDate(option, now) + (seatNotes && dateSeatNote(rawTrip, option) ? ` (${dateSeatNote(rawTrip, option)})` : "") : option}`;
        }));
        return lines.join("\n");
      }
    }
    if (offer.status === "ready") {
      const fare = renderTripOfferReply(offer, { fareKinds: ["adult", "child"] });
      if (fare) {
        if (offer.offer.packageId && !fare.includes(offer.offer.packageId)) lines.push(offer.offer.packageId);
        lines.push(fare);
        const fees = formatExtraFeesLine(rawTrip);
        if (fees) lines.push(fees);
      }
    } else {
      const duration = safeDurationText(trip.duration_text);
      if (duration) lines.push(duration);
      else return "REFER";
    }
    return lines.join("\n");
  }
  const lines = [`✈️ ${formatRouteName(trip.route_name)}`, ""];

  const infoDuration = safeDurationText(trip.duration_text);
  if (infoDuration) {
    lines.push(`🗓 Хугацаа: ${infoDuration}`, "");
  }

  // Prices and dates come from the canonical resolver (tripFareBlock.ts), the
  // same one the reply checker uses, so the card can no longer be rejected as
  // contradicting itself. Every trip gets it: a weekly "<гараг> бүр" schedule
  // prints under its own text, and a trip with no fare prints the no-data
  // sentence (silence and a staff lead). Mandatory extra fees sit under the prices.
  const fees = formatExtraFeesLine(rawTrip);
  const fareSection = buildFareSection(rawTrip, now, fees ? [fees] : []);
  lines.push(...fareSection);
  const showDepartureSection = fareSection.includes("📅 Гарах өдрүүд:");

  const seatMessage = getSeatSalesMessage(trip);
  if (seatMessage) {
    lines.push("", seatMessage);
  } else if (onSaleLowDates(rawTrip, now).length > 0) {
    lines.push("", "Цөөн суудалтай гэж тэмдэглэсэн өдрөөр захиалга өгөх бол аяллын зөвлөхтэй хурдан холбогдоорой.");
  }

  if (needsLandFlightComboNote(trip)) {
    // No route claim here: the flight leg differs per trip. Naming a route
    // in code once told customers every combo trip flies UB–<city>.
    lines.push("", "Энэ нь газар + нислэг хосолсон аялал.");
  }

  // "Which date?" only when there is a choice — asked under a single date it
  // reads as if the bot did not see its own list.
  if (showDepartureSection && trip.departure_dates.length > 1) {
    lines.push("", "Аль өдөр нь тохирох вэ? 😊");
  }
  return lines.join("\n");
}

export function buildSeatsReply(text: string, trips: TravelTrip[], now = new Date()): string | null {
  const departureReply = buildDepartureUnavailableReply(text, trips);
  if (departureReply) return departureReply;
  if (hasPriceIntent(intentTextOf(text, trips))) return buildStructuredTripReply(text, trips, now);
  const { best, ambiguous } = findBestTripMatch(text, trips);
  if (!best) {
    const soldOut = buildSoldOutTripReply(text, trips);
    if (soldOut) return soldOut;
    if (ambiguous.length) {
      const totalReply = buildAmbiguousPassengerTotalReply(text, ambiguous, now);
      if (totalReply) return totalReply;
      return buildAmbiguousTripReply(ambiguous);
    }
    return null;
  }

  return buildTripInfoReply(best, now, intentTextOf(text, trips));
}

const COMPARE_KEYWORDS_MN = [
  "харьцуул",
  "ялгаа",
  "аль нь дээр",
  "аль нь сайн",
  "ялгаатай",
  "зэрэгцүүл",
  "vs",
];
const COMPARE_KEYWORDS_EN = ["compare", "comparison", "vs", "versus", "difference", "better"];
const COMPARE_KEYWORDS_LATIN_MN = ["ylgaa", "ylgaatai", "yalgaa", "yalgatai", "yugaaraa", "yugara"];
const COMPARE_QUERY_STOP_WORDS = new Set([
  "аль",
  "дээр",
  "сайн",
  "ямар",
  "эсвэл",
  "хооронд",
  "ялгаа",
  "ялгаатай",
  "харьцуул",
  "харьцуулна",
  "харьцуулаач",
  "байна",
  "байгаа",
  // Connectors and counters. These carry no destination meaning, but they do
  // occur inside trip text, so leaving them in let the word "and" select a
  // trip. See getTripNameHaystack.
  "болон",
  "бол",
  "хоёр",
  "хоёрын",
  "хоёрыг",
  "гурав",
  "гурван",
  "аялал",
  "аялл",
  "аяллын",
  "аялалд",
  "тухай",
  "юу",
  "юм",
  "вэ",
  "уу",
  "үү",
  "нь",
  "better",
  "compare",
  "comparison",
  "versus",
]);

export function hasCompareIntent(text: string): boolean {
  const normalized = normText(text);
  const hasMn = COMPARE_KEYWORDS_MN.some((keyword) => normalized.includes(keyword));
  const hasEn = COMPARE_KEYWORDS_EN.some((keyword) => normalized.includes(keyword));
  const hasLatinMn = COMPARE_KEYWORDS_LATIN_MN.some((keyword) => normalized.includes(keyword));
  return hasMn || hasEn || hasLatinMn;
}

const BUDGET_PHRASES = [
  "хамгийн хямд",
  "хямд аялал",
  // "2 саяд багтах аялал байна уу?" — the everyday way to ask for a price
  // ceiling, and previously unmatched: the ask fell through to the trip
  // matcher, resolved to nothing, and the customer got silence.
  "багтах",
  "багтаад",
  "хямдхан",
  "хямд нь",
  // The priciest-tour question routes through the same builder, so it has to
  // pass this gate too — otherwise buildBudgetReply is never reached.
  "хамгийн үнэтэй",
  "хамгийн өндөр үнэтэй",
  "most expensive",
  "priciest",
  "төсөв",
  "саяас доош",
  "сая дотор",
  "доош үнэтэй",
  "cheapest",
  "under budget",
];

export function hasBudgetIntent(text: string): boolean {
  const normalized = normText(text);
  if (BUDGET_PHRASES.some((phrase) => normalized.includes(phrase))) return true;
  // "хүртэл" on its own is ordinary Mongolian ("8 сар хүртэл"), so it only
  // reads as a budget ceiling when it follows an amount.
  return /(?:сая|төгрөг|мянга)\S*\s+хүртэл/.test(normalized);
}

function extractBudgetLimit(text: string): number | null {
  // Read from the customer's own text: normText turns "1.5" into "1 5", and "1.5 сая" became
  // a 5-million ceiling that listed trips above the customer's budget (found 2026-11-02).
  const million = /(\d+(?:[.,]\d+)?)\s*(?:сая|saya|say)(?!\p{L})|(\d+(?:[.,]\d+)?)\s*(?:сая|saya)\p{L}*/iu.exec(text.toLowerCase());
  if (million) {
    const value = Number((million[1] || million[2]).replace(",", "."));
    if (Number.isFinite(value) && value > 0) return Math.round(value * 1_000_000);
  }
  const normalized = normText(text);
  const millionNormalized = /(\d+(?:[.,]\d+)?)\s*сая/.exec(normalized);
  if (millionNormalized) {
    const value = Number(millionNormalized[1].replace(",", "."));
    if (Number.isFinite(value) && value > 0) return Math.round(value * 1_000_000);
  }
  const numeric = /(\d[\d\s,.]{4,})\s*(?:₮|mnt|төгрөг)/i.exec(text);
  if (numeric) {
    const value = Number.parseInt(numeric[1].replace(/[^\d]/g, ""), 10);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

/**
 * True when the text spells out this trip's own name — either because the
 * customer typed it, or because the routing layer resolved it and prepended the
 * canonical name. Either way the trip is settled, and a builder must answer for
 * that trip rather than substituting a sibling.
 */
function textNamesTrip(text: string, trip: TravelTrip): boolean {
  const name = normText(trip.route_name || "");
  if (!name) return false;
  return normText(text).includes(name);
}

type LowestAdultFare = {
  price: number;
  // The departures this fare actually covers, when it comes from a dated price
  // group rather than the trip's base fare. Null means "applies trip-wide".
  groupDates: string[] | null;
  groupChildPrice: number | null;
};

function groupDateList(group: Record<string, unknown>): string[] {
  for (const key of ["display_dates", "dates"]) {
    const value = group[key];
    if (Array.isArray(value)) {
      const dates = value.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "");
      if (dates.length > 0) return dates;
    }
  }
  return [];
}

function sameDeparture(a: string, b: string): boolean {
  return normText(a) === normText(b);
}

/**
 * The cheapest adult fare a customer could actually book, together with the
 * departures it applies to.
 *
 * A dated price group is only considered when at least one of its departures is
 * still in the trip's (already future-filtered) date list. Otherwise a cheap
 * tier that has already departed keeps setting the headline price and
 * under-quotes every remaining date.
 */
function lowestAdultFare(trip: TravelTrip): LowestAdultFare | null {
  let best: LowestAdultFare | null = null;
  const consider = (value: unknown, fare: Omit<LowestAdultFare, "price">) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return;
    // Ties keep the earlier (trip-wide) candidate, so an identically priced
    // group never needlessly narrows the dates shown.
    if (best && best.price <= value) return;
    best = { price: value, ...fare };
  };

  consider(trip.adult_price, { groupDates: null, groupChildPrice: null });
  for (const group of getStructuredPriceGroups(trip)) {
    const dates = groupDateList(group);
    if (dates.length === 0) {
      // An undated group is a trip-wide tier, not a departure-specific one.
      consider(group.adult_price, { groupDates: null, groupChildPrice: null });
      continue;
    }
    const bookable = trip.departure_dates.filter((departure) =>
      dates.some((date) => sameDeparture(date, departure)),
    );
    if (bookable.length === 0) continue;
    consider(group.adult_price, {
      groupDates: bookable,
      groupChildPrice: typeof group.child_price === "number" ? group.child_price : null,
    });
  }
  return best;
}

/**
 * The customer's own ceiling in words ("2 сая", "800 мянга"). Written as "2,000,000₮" it read as a
 * fare no trip has, the exit check held the whole list back, and the customer heard nothing
 * (held-out evaluation 2026-11-02).
 */
function budgetWords(limit: number | null): string {
  if (!limit) return "";
  if (limit >= 1_000_000) return `${Number((limit / 1_000_000).toFixed(2))} сая`;
  return `${Math.round(limit / 1_000)} мянга`;
}

export function buildBudgetReply(
  text: string,
  trips: TravelTrip[],
  now = new Date(),
): string | null {
  const normalized = normText(text);
  const wantsCheapest = normalized.includes("хамгийн хямд") || normalized.includes("cheapest");
  // "Хамгийн үнэтэй аялал аль вэ?" is as ordinary a question as its opposite,
  // but only the cheapest side existed, so the priciest-tour question fell
  // through to the model and came back silent.
  const wantsPriciest =
    !wantsCheapest &&
    (normalized.includes("хамгийн үнэтэй") ||
      normalized.includes("хамгийн өндөр үнэтэй") ||
      normalized.includes("most expensive") ||
      normalized.includes("priciest"));
  const wantsDirect = hasDirectFlightIntent(text);
  const budgetLimit = extractBudgetLimit(text);
  if (!wantsCheapest && !wantsPriciest && budgetLimit === null) return null;

  const ranked = trips
    .filter((trip) => trip.status === "active")
    .map((trip) => withFutureDepartureDates(trip, now))
    .filter((trip) => !wantsDirect || tripIsDirectFlight(trip))
    .map((trip) => ({ trip, fare: lowestAdultFare(trip) }))
    .filter((item): item is { trip: TravelTrip; fare: LowestAdultFare } =>
      item.fare !== null && (budgetLimit === null || item.fare.price <= budgetLimit),
    )
    .sort((a, b) => {
      if (a.fare.price !== b.fare.price) {
        return wantsPriciest ? b.fare.price - a.fare.price : a.fare.price - b.fare.price;
      }
      return a.trip.route_name.localeCompare(b.trip.route_name, "mn");
    });

  // Superlative questions want the trips AT that fare. Slicing to one hid two
  // other tours selling at the very same 1,111,111₮ and made the plural heading
  // ("Хамгийн хямд аяллууд:") a lie.
  const superlative = (wantsCheapest || wantsPriciest) && budgetLimit === null;
  const candidates = superlative
    ? ranked.filter((item) => item.fare.price === ranked[0]?.fare.price).slice(0, 5)
    : ranked.slice(0, 7);

  if (candidates.length === 0) {
    const directText = wantsDirect ? " шууд нислэгтэй" : "";
    const budgetText = budgetLimit ? ` ${budgetWords(budgetLimit)}-аас доош` : "";
    return `Одоогоор${budgetText}${directText} аялал тодорхой олдсонгүй. Аяллын зөвлөхөөр ойролцоо хувилбар шалгуулъя.`;
  }

  const title = wantsCheapest
    ? (wantsDirect ? "Хамгийн хямд шууд нислэгтэй аяллууд:" : "Хамгийн хямд аяллууд:")
    : wantsPriciest
      ? (wantsDirect ? "Хамгийн үнэтэй шууд нислэгтэй аяллууд:" : "Хамгийн үнэтэй аяллууд:")
      : `${budgetWords(budgetLimit)}-аас доош үнэтэй аяллууд:`;
  const lines = [title];
  for (const { trip, fare } of candidates) {
    const parts = [`• ${trip.route_name}`];
    const duration = safeDurationText(trip.duration_text);
    if (duration) parts.push(duration);
    const adultText = formatPassengerMoney(fare.price, trip.currency || "MNT");
    if (adultText) parts.push(`том хүн ${adultText}`);
    // Keep the child fare from the same tier as the adult fare shown. Pairing a
    // date-group adult price with the trip's base child price quotes a couple
    // that no single departure actually sells at.
    const childPrice = fare.groupDates ? fare.groupChildPrice : trip.child_price;
    const childText = formatPassengerMoney(childPrice, trip.currency || "MNT");
    if (childText) parts.push(`хүүхэд ${childText}`);
    // Show only the departures the quoted fare covers. Listing every date beside
    // a cheaper tier's price under-quotes the dates that sell at the higher one.
    // The dates the canonical offer resolver sells at exactly this fare. A base fare that only
    // one per-date price row charges was listed with every departure; the exit check then held
    // the whole list back as an under-quote and the customer heard nothing (held-out evaluation
    // 2026-11-02). Weekly schedules have no dated offer and keep their own text.
    const atFare = tripsAtPrice([trip], fare.price, now)[0]?.dates || [];
    const departures = atFare.length ? atFare.map((date) => shortDate(date, now)) : fare.groupDates || trip.departure_dates;
    if (departures.length > 0) {
      parts.push(`гарах: ${atFare.length ? departures.join(", ") : formatCompactDepartureList(departures)}`);
    }
    lines.push(parts.join(" — "));
  }
  lines.push("Аль аяллыг нь сонирхож байна вэ?");
  return lines.join("\n");
}

export function hasStandalonePriceLookupIntent(text: string): boolean {
  const normalized = normText(text);
  if (extractNormalizedPrice(text) === null) return false;
  if (
    normalized.includes("төлсөн") ||
    normalized.includes("шилжүүл") ||
    normalized.includes("баримт") ||
    normalized.includes("баталгааж")
  ) {
    return false;
  }
  return (
    normalized.includes("гэсэн аялал") ||
    normalized.includes("аль аялал") ||
    normalized.includes("ямар аялал") ||
    normalized.includes("аль нь") ||
    normalized.includes("үнэтэй аялал")
  );
}

/**
 * True when the whole message is just a price ("4,990,000", "5.89 сая", "3 сая 990",
 * "2,690,000₮ аялал"): what a customer pastes straight from an advert. Anything
 * else around the number (a date, a place, a question) is a different message.
 */
export function isBarePriceMessage(text: string): boolean {
  if (extractNormalizedPrice(text) === null) return false;
  const rest = normText(text)
    // "990k", "990К": the unit written against the number is part of the price, not a word.
    .replace(/(\d)\s*[кk](?![\p{L}\d])/giu, "$1")
    // The unit of an amount said in words, in any case ending: "990 мянган төгрөг", "1 саяын".
    .replace(/(?<![\p{L}])(?:сая(?:ын|д|тай|аас|аар|н)?|мянга(?:н|ны|нд|тай|аас|аар)?|myanga(?:n|tai)?|mynga(?:n|tai)?)(?![\p{L}])/giu, " ")
    .replace(/\d+(?:[.,]\d+)*/g, " ")
    .replace(/[₮.,:;!?()\-–—]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .filter((word) => !BARE_PRICE_FILLER.has(word));
  return rest.length === 0;
}
// Besides money words, the chat words a customer wraps a quoted price in: "991,000 гээд байгаа
// юм", "991000 geed bga yum", "… гэсэн үнэтэй аялал байна лээ" (the price from the agency's
// post). Live 2026-11-04 the Latin one ended in a staff hand-off while the trip at that price was
// in the catalogue. A word that changes the meaning ("төлсөн", "2 хүн") is still not filler.
const BARE_PRICE_FILLER = new Set(["аялал", "аяллын", "аяллууд", "үнэ", "үнэтэй", "төгрөг", "төгрөгийн", "мнт", "mnt", "сая", "саяын", "саяд", "саятай", "мянга", "мянгатай", "мянганы", "орчим", "хавьцаа", "багц", "багцын", "багцтай", "bagts", "bagc", "bagtsiin", "package", "aylal", "ayalal", "une", "unetei", "orchim",
  "гээд", "гэсэн", "гэж", "гэдэг", "байгаа", "байна", "байсан", "бга", "бгаа", "бна", "юм", "юмаа", "юу", "уу", "үү", "вэ", "бэ", "лээ", "шүү", "л", "энэ", "тэр", "ийм", "дээр", "зар", "зарын", "зард", "пост", "постон", "бичсэн",
  "geed", "gesen", "gej", "gedeg", "baigaa", "baina", "baisan", "bga", "bgaa", "bna", "bn", "yum", "ym", "yu", "uu", "ve", "be", "lee", "shuu", "l", "ene", "ter", "iim", "deer", "zar", "zariin", "post", "bichsen"]);

/**
 * The trips that have exactly this price, or null. A bare price with no exact
 * match returns null and changes nothing: it is not a lookup the bot can answer,
 * so it goes on to the other paths instead of being handed to staff.
 */
export function buildBarePriceReply(text: string, trips: TravelTrip[]): string | null {
  if (!isBarePriceMessage(text)) return null;
  return priceLookupReply(extractNormalizedPrice(text) as number, trips);
}

export function buildStandalonePriceLookupReply(text: string, trips: TravelTrip[]): string | null {
  if (!hasStandalonePriceLookupIntent(text)) return null;
  const price = extractNormalizedPrice(text);
  if (price === null) return null;
  return priceLookupReply(price, trips);
}

function priceLookupReply(price: number, trips: TravelTrip[]): string | null {
  // Fares come from the shared resolver-based writer (tripFareBlock.ts), the same
  // one the reply checker reads: the raw-field version quoted prices and dates the
  // checker rejected, so a customer pasting an advertised price got silence.
  const matches = tripsAtPrice(trips, price);
  if (matches.length === 0) return null;
  const priceText = formatMoney(price, "MNT") || `${price}`;
  const lines = [`${priceText} үнэтэй тохирох аяллууд:`];
  lines.push(...quotedPriceRows(matches));
  if (matches.length > 6) lines.push(`... нийт ${matches.length} тохирол байна.`);
  // The price alone does not say which advert it came from: never claim to know which trip it is.
  lines.push("Зарын постер эсвэл линкээ илгээвэл яг аль аялал болохыг баталгаажуулъя.");
  lines.push("Аль аяллыг нь сонирхож байна вэ?");
  return lines.join("\n");
}

/**
 * A quoted price (a pasted advert price, "990k", "1 саяын аялал") as the customer meant it. Trips that
 * sell an ADULT fare at exactly that amount come first. When none does, a round amount is read as a
 * budget (quotedPriceReply.ts): never silence for a price that is simply between two fares, and never
 * the claim that a trip IS the advertised one.
 */
export function buildBarePriceOrBudgetReply(text: string, trips: TravelTrip[], now = new Date()): string | null {
  if (!isBarePriceMessage(text)) return null;
  const price = extractNormalizedPrice(text) as number;
  return priceLookupReply(price, trips) ?? budgetReplyForQuotedPrice(text, price, trips, now);
}

/**
 * "1. <full trip name>". The label is the quick-reply PAYLOAD, so it carries
 * the whole name; Messenger shows a shortened title (messenger.ts). A label cut
 * to 20 characters came back as "1. <first 20 characters>..." — no longer a unique
 * trip once several names share their first 20 characters.
 */
export function buildClarificationButtons(trips: TravelTrip[]): string[] {
  return trips
    .slice(0, 10)
    .map((trip, index) => `${index + 1}. ${formatRouteName(trip.route_name).replace(/\s+/g, " ").trim()}`);
}

export { SMART_BUTTON_LABELS, SMART_BUTTON_LABEL_LIST } from "./smartButtonLabels";

export function buildSmartButtons(replyText: string, trips: TravelTrip[]): string[] | null {
  // A fare whose infant price is not given carries the «Нярайн үнэ тодруулах» button (infantFareAsk.ts).
  if (!replyText.includes(AMBIGUOUS_REPLY_MARKER)) return hasInfantFareAsk(replyText) ? withInfantAskButton(replyText) : null;
  // Same order as the numbered list on screen, so button "2." is the list's 2.
  const listed = trips.filter((trip) => replyText.includes(trip.route_name))
    .sort((a, b) => replyText.indexOf(a.route_name) - replyText.indexOf(b.route_name));
  return listed.length > 1 ? buildClarificationButtons(listed) : null;
}

/**
 * The single trip a date question is about, or null when the customer asked
 * catalog-wide ("8 сарын 20-нд ямар аялал байна?").
 *
 * Feeds `buildDepartureDateAvailabilityReply`'s `focusTrip`. Deliberately
 * strict: only an unambiguous, non-loose match counts, so a vague question
 * still gets the catalog-wide answer rather than a guess.
 */
export function resolveFocusTripForDateQuestion(
  text: string,
  trips: TravelTrip[],
): TravelTrip | null {
  const resolution = resolveTripFromUserMessage(text, trips, { allowLooseFallback: false });
  if (resolution.status !== "verified" || !resolution.trip) return null;
  return resolution.trip.status === "active" ? resolution.trip : null;
}

const DATE_TOKENS_RE =
  /\d{1,4}\s*[./-]\s*\d{1,2}(?:\s*[./-]\s*\d{1,4})?|\d{1,2}\s*(?:-?\s*р)?\s*(?:сарын|сард|сар|sariin|sard|sar)(?:\s*\d{1,2})?/gi;

/**
 * Which trips a date question is about.
 *   - One named trip → `focusTrip`.
 *   - A destination several trips share ("<хот> 10 сард") → `trips` is just
 *     those; the catalog-wide answer used to list every trip leaving that
 *     month, whatever the destination.
 *   - Nothing named → `trips` is the whole catalog.
 * The customer's dates are read out of their turn first: "<хот> 10/28 11/3"
 * picked the one trip whose NAME ends in "-11/3" and answered only for it.
 */
export function resolveDateQuestionScope(
  text: string,
  trips: TravelTrip[],
): { focusTrip: TravelTrip | null; trips: TravelTrip[] } {
  const markIndex = text.lastIndexOf(CUSTOMER_TURN_MARK);
  const context = markIndex >= 0 ? text.slice(0, markIndex).trim() : "";
  const dateless = customerTurn(text).replace(DATE_TOKENS_RE, " ").replace(/\s+/g, " ").trim();
  const resolve = (value: string) => resolveTripFromUserMessage(value, trips, { allowLooseFallback: false });
  const isActive = (trip: TravelTrip | null | undefined): trip is TravelTrip => trip?.status === "active";
  // 1. The customer's own words (dates removed).
  const own = dateless ? resolve(dateless) : null;
  if (own?.status === "verified" && isActive(own.trip)) return { focusTrip: own.trip, trips };
  if (own?.status === "ambiguous") {
    const scoped = own.candidates.filter(isActive);
    if (scoped.length > 1) return { focusTrip: null, trips: scoped };
    if (scoped.length === 1) return { focusTrip: scoped[0], trips };
  }
  const shortCity = /([\p{L}]{2,})\s+хот(?:ын|од|оос)?/u.exec(normText(dateless));
  if (shortCity) {
    const phrase = `${shortCity[1]} хот`;
    const scoped = trips.filter(
      (trip) => isActive(trip) && getTripNameHaystack(trip).includes(phrase),
    );
    if (scoped.length === 1) return { focusTrip: scoped[0], trips };
    if (scoped.length > 1) return { focusTrip: null, trips: scoped };
  }
  // A short "<хот> хот" destination can be too weak for the strict
  // single-trip resolver because several tours share it. It still scopes the
  // date question: never answer one destination's date ask with another
  // destination's departure.
  const namedPlaces = dateless ? queryNamedPlaces(dateless, trips).places : [];
  if (namedPlaces.length > 0) {
    const scoped = trips.filter(
      (trip) => isActive(trip) && tripMentionsAllPlaces(trip, namedPlaces),
    );
    if (scoped.length === 1) return { focusTrip: scoped[0], trips };
    if (scoped.length > 1) return { focusTrip: null, trips: scoped };
  }
  // 2. The trip the conversation is on. Only a context that settles ONE trip
  // counts — a previous list is not a scope (it hid a trip it had cut off).
  if (context) {
    const fromContext = resolve(joinContextAndTurn(context, dateless));
    if (fromContext.status === "verified" && isActive(fromContext.trip)) {
      return { focusTrip: fromContext.trip, trips };
    }
  }
  // 3. A date that is part of the trip's own name ("…-12/3" typed in full).
  const whole = resolve(customerTurn(text));
  if (whole.status === "verified" && isActive(whole.trip)) return { focusTrip: whole.trip, trips };
  return { focusTrip: null, trips };
}

const GROUP_SIZE_RE =
  /^\s*(?:бид\s*|bid\s*)?(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?\s*(?:хүн|hun)\S*\s*(?:байна|бна|bna|байгаа|явна|yavna|болно|bolno)?\s*[.!]?\s*$/i;

/** "20 хүн", "бид 12-15 хүн явна": a bare head count of ten or more (a group), as typed; null otherwise. */
export function largeGroupSize(matchText: string): string | null {
  const size = GROUP_SIZE_RE.exec(customerTurn(matchText));
  if (!size || Number(size[2] || size[1]) < 10) return null;
  return size[2] ? `${size[1]}-${size[2]}` : size[1];
}

/**
 * "11-13хүн байна" right after a trip card: the group size for THAT trip.
 * With no fast path it reached the model, which answered about an unrelated
 * trip (replayed from a real 2026-09-21 chat). Quote the per-person price and
 * leave the group terms to an advisor.
 */
export function buildGroupSizeReply(matchText: string, trips: TravelTrip[]): string | null {
  const size = GROUP_SIZE_RE.exec(customerTurn(matchText));
  if (!size) return null;
  const resolution = resolveTripFromUserMessage(matchText, trips, { allowLooseFallback: false });
  if (resolution.status !== "verified" || resolution.trip?.status !== "active") return null;
  const trip = resolution.trip;
  const label = size[2] ? `${size[1]}-${size[2]}` : size[1];
  const price = formatPassengerMoney(trip.adult_price, trip.currency || "MNT");
  const lines = [`✈️ ${formatRouteName(trip.route_name)}`];
  if (price) lines.push(`💰 Том хүн: ${price} (нэг хүний үнэ)`);
  lines.push("", `${label} хүний группийн нийт үнийг манай аяллын зөвлөх тооцоод хэлж өгнө.`);
  return lines.join("\n");
}

/** The date-availability answer shared by the webhook and the demo endpoint. */
export function buildDateQuestionReply(
  intentText: string,
  matchText: string,
  trips: TravelTrip[],
): string | null {
  if (hasUnsupportedCalendarWeekWindow(intentText)) return "REFER";
  const departureReply = buildDepartureUnavailableReply(joinContextAndTurn(matchText, intentText), trips);
  if (departureReply) return departureReply;
  const scope = resolveDateQuestionScope(matchText, trips);
  return buildDepartureDateAvailabilityReply({
    userText: intentText,
    // Catalog-wide answers honour "шууд нислэгтэй" / "газрын" / "хосолсон".
    trips: filterTripsByTransportIntent(intentText, scope.trips),
    focusTrip: scope.focusTrip,
    adultFareOn: Object.assign((trip: TravelTrip, ymd: string) => adultFareOnDate(trip, ymd), {
      from: (trip: TravelTrip, ymds: string[]) => lowestAdultFareFrom(trip, ymds)?.amount ?? null,
    }),
  });
}

/** Row numbers typed in a comparison («6 bolon 2 yugaaraa yalgaatai»): never a date, a head count or a price. */
function comparedRowNumbers(text: string): number[] {
  const numbers = [...text.matchAll(/(?<![\d./,:-])(\d{1,2})(?![\d./,:%₮])(?!-\d)(?!\s*(?:[./]\d|сар|sar|нд|nd|хүн|hun|том|tom|хүүхэд|huuhed|нас|nas|хоног|honog|өдөр|udur|шөнө|сая|saya))/giu)]
    .map((match) => Number(match[1])).filter((number) => number >= 1 && number <= 10);
  return [...new Set(numbers)];
}

/**
 * The trips a comparison points to by their numbers on the list the bot sent: «6 bolon 2» is rows 6 and 2. Matched by
 * name against that list, it compared whatever trips shared a word with the message (two other rows, 12-14).
 * null: no numbers, so the names are read; [] : numbers that cannot be read off a list, so nothing is compared.
 */
export function comparedListRows(text: string, previousReplies: readonly string[], trips: TravelTrip[]): TravelTrip[] | null {
  const numbers = comparedRowNumbers(text);
  if (numbers.length < 2) return null;
  for (let index = previousReplies.length - 1; index >= 0; index--) {
    const rows = new Map([...previousReplies[index].matchAll(/^(\d{1,2})\.\s+(.+?)(?:\s+·\s.*)?$/gmu)].map((row) => [Number(row[1]), normText(row[2])]));
    if (rows.size < 2) continue;
    const chosen = numbers.map((number) => trips.filter((trip) => trip.status === "active" && normText(trip.route_name) === rows.get(number)));
    return chosen.every((named) => named.length === 1) ? chosen.map((named) => named[0]) : [];
  }
  return [];
}

export function buildCompareReply(text: string, trips: TravelTrip[], picked: TravelTrip[] | null = null): string | null {
  const query = normText(text);
  const activeTrips = trips.filter((trip) => trip.status === "active");

  let matched = picked ?? activeTrips.filter((trip) => {
    const keywords = unique(keywordTokens(trip.route_name));
    const matchedWords = keywords.filter((word) => query.includes(word));
    return matchedWords.length >= Math.min(2, keywords.length);
  });

  if (!picked && matched.length < 2) {
    const broadTokens = unique(keywordTokens(query))
      .filter((word) => word.length >= 4 && !COMPARE_QUERY_STOP_WORDS.has(word));
    const broadMatches: TravelTrip[] = [];
    for (const token of broadTokens) {
      // Name/alias only: a comparison names trips, so a token that merely turns
      // up in some other trip's notes or date labels must not nominate it.
      const best = activeTrips
        .filter((trip) => {
          const name = getTripNameHaystack(trip);
          const tokenLatin = phoneticLatinText(token);
          const nameLatin = phoneticLatinText(name);
          return name.includes(token) || nameLatin.includes(tokenLatin) ||
            nameLatin.split(/\s+/).some((nameToken) => phoneticTokenMatches(tokenLatin, nameToken));
        })
        .sort((a, b) => {
          const aPrice = typeof a.adult_price === "number" ? a.adult_price : Number.MAX_SAFE_INTEGER;
          const bPrice = typeof b.adult_price === "number" ? b.adult_price : Number.MAX_SAFE_INTEGER;
          return aPrice - bPrice;
        })[0];
      if (best && !broadMatches.some((trip) => trip.id === best.id)) {
        broadMatches.push(best);
      }
    }
    if (broadMatches.length >= 2) matched = broadMatches;
  }

  if (matched.length < 2) return null;
  const candidates = matched.slice(0, 4).map((trip) => withFutureDepartureDates(trip));

  const lines: string[] = ["📊 Аялал харьцуулалт:", ""];
  for (const trip of candidates) {
    const price = formatPassengerMoney(trip.adult_price, trip.currency);
    lines.push(`▶ ${trip.route_name}`);
    lines.push(`Үнэ (том хүн): ${price || "тодорхойгүй"}`);
    lines.push(`Хугацаа: ${safeDurationText(trip.duration_text) || "тодорхойгүй"}`);
    lines.push(
      `Хоол: ${
        trip.has_food === true ? "багтсан" : trip.has_food === false ? "багтаагүй" : "тодорхойгүй"
      }`,
    );
    if (trip.departure_dates.length > 0) {
      lines.push(
        `Гарах өдрүүд: ${trip.departure_dates.slice(0, 3).map((date) => shortDate(date)).join(", ")}${
          trip.departure_dates.length > 3 ? " …" : ""
        }`,
      );
    }
    const seatMessage = getSeatSalesMessage(trip);
    const lowDates = onSaleLowDates(trip);
    if (seatMessage) {
      lines.push(seatMessage);
    } else if (lowDates.length > 0) {
      lines.push(`Цөөн суудалтай өдөр: ${lowDates.slice(0, 3).map((date) => shortDate(date)).join(", ")}`);
    }
    lines.push("");
  }

  lines.push("Дэлгэрэнгүй мэдээлэл эсвэл захиалга хийхийн тулд манай аяллын зөвлөхтэй холбогдоорой.");
  return lines.join("\n");
}

function findCombinedDatePriceMatches(
  text: string,
  trips: TravelTrip[],
): { date: MonthDay; price: number; matches: CombinedDatePriceMatch[]; hasExact: boolean } | null {
  const date = extractStructuredDates(text)[0];
  const price = extractNormalizedPrice(text);
  if (!date || price === null) return null;

  const query = normText(text);
  const matches: CombinedDatePriceMatch[] = [];

  for (const trip of trips) {
    if (trip.status !== "active") continue;
    if (!getTripSearchHaystack(trip)) continue;

    let bestForTrip: CombinedDatePriceMatch | null = null;
    const consider = (
      group: Record<string, unknown> | DepartureDateGroup | null,
      matchType: CombinedDatePriceMatch["matchType"],
      matchedPrice: number | null,
    ) => {
      const diff = matchedPrice === null ? Number.POSITIVE_INFINITY : Math.abs(matchedPrice - price);
      const candidate: CombinedDatePriceMatch = {
        trip,
        matchType,
        score: matchScoreForPriceKind(matchType) - Math.min(diff / 1000, 50),
        priceDiff: diff,
        matchedPrice,
        group,
      };
      if (
        !bestForTrip ||
        candidate.score > bestForTrip.score ||
        (candidate.score === bestForTrip.score && candidate.priceDiff < bestForTrip.priceDiff)
      ) {
        bestForTrip = candidate;
      }
    };

    const searchGroups = (
      groups: Array<Record<string, unknown> | DepartureDateGroup>,
      adultKind: "adult" | "discount",
    ) => {
      for (const group of groups) {
        if (!groupMatchesMonthDay(group, date.month, date.day)) continue;
        let added = false;
        for (const priceValue of getPriceValuesFromGroup(group, adultKind)) {
          added = true;
          consider(group, priceValue.value === price ? priceValue.kind : "date_only", priceValue.value);
        }
        if (!added) consider(group, "date_only", null);
      }
    };

    searchGroups(getStructuredPriceGroups(trip), "adult");
    searchGroups(getStructuredDiscounts(trip), "discount");
    searchGroups(getPriceGroups(trip), "adult");

    if (!bestForTrip) {
      const hasTripDate = trip.departure_dates.some((value) =>
        parseLooseMonthDays(value).some((dateValue) => dateValue.month === date.month && dateValue.day === date.day),
      );
      if (hasTripDate) {
        const fallbackPrices = [trip.adult_price, trip.child_price]
          .filter((value): value is number => typeof value === "number");
        const closest = fallbackPrices.length > 0
          ? fallbackPrices.reduce((bestValue, current) =>
            Math.abs(current - price) < Math.abs(bestValue - price) ? current : bestValue
          )
          : null;
        consider(null, "date_only", closest);
      }
    }

    if (bestForTrip) {
      const finalMatch = bestForTrip as CombinedDatePriceMatch;
      if (query.includes(normText(trip.route_name))) finalMatch.score += 8;
      if (getAliases(trip).some((alias) => aliasOccursInText(alias, query))) finalMatch.score += 5;
      matches.push(finalMatch);
    }
  }

  matches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.priceDiff !== b.priceDiff) return a.priceDiff - b.priceDiff;
    return a.trip.route_name.localeCompare(b.trip.route_name, "mn");
  });

  return {
    date,
    price,
    matches,
    hasExact: matches.some((match) => match.matchType !== "date_only" && match.priceDiff === 0),
  };
}

function getCombinedMatchPriceFields(match: CombinedDatePriceMatch): Array<{ label: string; value: number | null }> {
  const raw = (match.group || {}) as Record<string, unknown>;
  const fields: Array<{ label: string; value: number | null }> = [
    { label: "Том хүн", value: typeof raw.adult_price === "number" ? raw.adult_price : match.trip.adult_price },
    { label: "Хүүхэд", value: typeof raw.child_price === "number" ? raw.child_price : match.trip.child_price },
    { label: "Нярай", value: typeof raw.infant_price === "number" ? raw.infant_price : null },
  ];

  if (Array.isArray(raw.passenger_prices)) {
    for (const item of raw.passenger_prices) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      if (typeof record.price !== "number") continue;
      const label = typeof record.label === "string" && record.label.trim()
        ? record.label.trim()
        : "Зорчигч";
      fields.push({ label, value: record.price });
    }
  }

  return fields;
}

function formatCombinedDatePriceReply(
  result: { date: MonthDay; price: number; matches: CombinedDatePriceMatch[]; hasExact: boolean },
): string | null {
  if (result.matches.length === 0) return null;

  const dateLabel = `${result.date.month} сарын ${result.date.day}`;
  const askedPrice = formatMoney(result.price, "MNT") || `${result.price}`;

  if (result.hasExact) {
    const exactMatches = result.matches
      .filter((match) => match.matchType !== "date_only" && match.priceDiff === 0)
      .slice(0, 3);
    const intro = exactMatches.length > 1
      ? `${dateLabel}-нд энэ үнэтэй хэд хэдэн аялал байна:`
      : `Тийм ээ. ${dateLabel}-нд гарах ${askedPrice}-ийн аялал байна:`;
    const blocks = exactMatches.map((match) => {
      const lines = [`✈️ ${match.trip.route_name}`];
      const blockDuration = safeDurationText(match.trip.duration_text);
      if (blockDuration) lines.push(`🗓 Хугацаа: ${blockDuration}`);
      for (const field of getCombinedMatchPriceFields(match)) {
        const formatted = formatMoney(field.value, match.trip.currency || "MNT");
        if (formatted) lines.push(`💰 ${field.label}: ${formatted}`);
      }
      if (needsLandFlightComboNote(match.trip)) {
        lines.push("Энэ нь газар + нислэг хосолсон аялал.");
      }
      return lines.join("\n");
    });
    return [intro, ...blocks].join("\n\n");
  }

  const closeMatches = result.matches.slice(0, 3);
  const lines = [
    `${dateLabel}-нд ${askedPrice}-өөр яг таарах аялал олдсонгүй. Харин ${dateLabel}-нд гарах ойролцоо үнэтэй аяллууд байна:`,
  ];
  for (const match of closeMatches) {
    const closeDuration = safeDurationText(match.trip.duration_text);
    const duration = closeDuration ? ` • ${closeDuration}` : "";
    const priceText = formatMoney(match.matchedPrice, match.trip.currency || "MNT");
    lines.push(`• ${match.trip.route_name}${duration}${priceText ? ` • ${priceText}` : ""}`);
  }
  return lines.join("\n");
}

function buildDirectFlightUnavailableReply(text: string, trips: TravelTrip[]): string | null {
  if (!hasDirectFlightIntent(text)) return null;
  const nearby = findBestTripMatch(
    text
      .replace(/шууд\s+нислэгтэй/gi, "")
      .replace(/шууд\s+нислэг/gi, "")
      .replace(/direct\s+flight/gi, ""),
    trips,
  );
  const options = nearby.ambiguous.length
    ? nearby.ambiguous
    : nearby.best
      ? [nearby.best]
      : [];
  if (options.length === 0) return null;
  const names = options
    .slice(0, 3)
    .map((trip) => {
      const kind = tripIsLandFlightCombo(trip)
        ? "газар + нислэг хосолсон"
        : trip.category || "өөр хувилбар";
      return `• ${trip.route_name} (${kind})`;
    });
  return [
    "Тэр чиглэлд яг шууд нислэгтэй аялал одоогоор тодорхой олдсонгүй.",
    "Ойролцоо байгаа хувилбарууд:",
    ...names,
    "Та эдгээрээс алийг нь сонирхож байна вэ?",
  ].join("\n");
}

/**
 * "sold_out" (capacity ran out) and "paused" (staff pulled bookings for any
 * other reason — schedule being redone, temporarily off sale) share the same
 * shape of answer: the trip stays visible and answerable, but must never
 * read as bookable, and a human asking about it deserves the same nudge
 * toward what IS currently bookable rather than a dead end.
 */
const UNAVAILABLE_STATUS_WORDING: Record<"sold_out" | "paused", {
  ambiguousIntro: string;
  inlineSuffix: string;
  standaloneLine: string;
}> = {
  sold_out: {
    ambiguousIntro: "Таны асуусан нэрээр суудал дууссан хэд хэдэн аялал байна.",
    inlineSuffix: "энэ аяллын суудал дууссан байна.",
    standaloneLine: "Энэ аяллын суудал дууссан байна.",
  },
  paused: {
    ambiguousIntro: "Таны асуусан нэрээр түр зогссон хэд хэдэн аялал байна.",
    inlineSuffix: "энэ аялал одоогоор идэвхгүй байна.",
    standaloneLine: "Энэ аялал одоогоор идэвхгүй тул захиалга авахгүй байна.",
  },
};

/**
 * Active trips sharing the unavailable trip's destination words (data-driven, never
 * hardcoded names), cheapest first — what a human agent would offer instead.
 */
function sameDestinationOpenTrips(best: TravelTrip, trips: TravelTrip[]): TravelTrip[] {
  // A weekly schedule has no dated list (null) and stays; a trip whose every date is full goes.
  const isBookable = (trip: TravelTrip) => !onSaleDepartureText(trip)?.startsWith("Ойрын");
  const matchTokens = unique([
    ...keywordTokens(best.route_name),
    ...getAliases(best).flatMap((alias) => keywordTokens(alias)),
  ]).filter((token) => token.length >= 4 && !GENERIC_ROUTE_WORDS.has(token));
  return trips
    // Only trips that can still be booked: an "open" alternative with no open date is not one.
    .filter((trip) => trip.status === "active" && trip.id !== best.id && isBookable(trip))
    .map((trip) => {
      const candidateTokens = new Set([
        ...keywordTokens(trip.route_name),
        ...getAliases(trip).flatMap((alias) => keywordTokens(alias)),
      ]);
      // Names and aliases only: a place mentioned in another trip's long text made it «ижил чиглэлд» (2027-01-02).
      const overlap = matchTokens.filter((token) => candidateTokens.has(token));
      return { trip, score: overlap.length, overlap };
    })
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const aPrice = typeof a.trip.adult_price === "number" ? a.trip.adult_price : Number.MAX_SAFE_INTEGER;
      const bPrice = typeof b.trip.adult_price === "number" ? b.trip.adult_price : Number.MAX_SAFE_INTEGER;
      return aPrice - bPrice;
    })
    .slice(0, 3)
    .map((candidate) => candidate.trip);
}

function buildUnavailableTripReply(
  text: string,
  trips: TravelTrip[],
  status: "sold_out" | "paused",
): string | null {
  const wording = UNAVAILABLE_STATUS_WORDING[status];
  const matchTrips = trips.filter((trip) => trip.status === status);
  if (matchTrips.length === 0) return null;

  const matchOptions = status === "sold_out" ? { includeSoldOut: true } : { includePaused: true };
  const { best, ambiguous } = findBestTripMatch(text, matchTrips, matchOptions);
  if (!best && ambiguous.length === 0) return null;

  if (!best && ambiguous.length > 0) {
    return [
      wording.ambiguousIntro,
      "Алийг нь хэлж байгаагаа нэг тодруулаад бичээрэй:",
      ...ambiguous.slice(0, 3).map((trip) => `• ${trip.route_name}`),
    ].join("\n");
  }
  if (!best) return null;
  return buildUnavailableReplyForTrip(best, trips, status);
}

/**
 * "This trip is full / paused" for a trip already identified (by the customer's words or by the
 * router), with the open trips of the same destination. soldOutNamed.ts uses it when the router has
 * chosen the unavailable trip itself.
 */
export function buildUnavailableReplyForTrip(best: TravelTrip, trips: TravelTrip[], status: "sold_out" | "paused"): string {
  const wording = UNAVAILABLE_STATUS_WORDING[status];
  // An unavailable answer that stops there buries the sellable catalog: a
  // generic "<хот>" question was leading with the dead <city> trip while
  // three bookable <city> trips went unmentioned. Pitch ACTIVE trips that
  // share the unavailable trip's destination words (data-driven — never
  // hardcoded names) in the same breath, like a human agent would.
  const alternatives = sameDestinationOpenTrips(best, trips);

  if (alternatives.length > 0) {
    const altLines = alternatives.map((trip) => formatAlternativeTripLine(trip, safeDurationText(trip.duration_text)));
    return [
      `✈️ ${best.route_name} — ${wording.inlineSuffix}`,
      "",
      OPEN_ALTERNATIVES_HEADING,
      ...altLines,
      "",
      "Аль нь сонирхол татаж байна вэ? 😊",
    ].join("\n");
  }

  return [
    `✈️ ${best.route_name}`,
    wording.standaloneLine,
    "Ижил төстэй өөр хувилбарыг аяллын зөвлөхөөс тодруулж өгье.",
  ].join("\n");
}

/**
 * The customer's own message names a trip that is SOLD OUT (or paused) more
 * specifically than any active trip. Every other matcher only looks at active
 * trips, so an unavailable trip named exactly lost to a near-name sibling:
 * "<хот> - <хот>-10/08 үнэ хэд вэ" was answered with the 11/3 trip's price
 * as if it were the same tour. Say it is unavailable and offer the alternatives
 * at the same destination instead.
 *
 * Deliberately strict — the full trip name, or a clear score lead over the best
 * active match — so a bare "<хот>" never gets an unavailable answer.
 */
export function buildDepartureUnavailableReply(text: string, trips: TravelTrip[]): string | null {
  const turn = websiteTripLinksInText(customerTurn(text)).textWithoutUrls;
  const dates = extractStructuredDates(turn);
  if (!dates.length) return null;
  const matches = findTripMatches(text, trips, { includeSoldOut: true, includePaused: true });
  const match = matches[0];
  if (!match || !match.matchedWords.some((word) => /\p{L}{4,}/u.test(word))) return null;
  if (matches[1] && matches[1].score >= match.score - 5 && !normText(text).includes(normText(match.trip.route_name))) return null;
  const explicitYear = /\b20\d{2}\b/.test(turn);
  const requested = parseDepartureDateText(turn);
  const closed = departureAvailability(match.trip).find((row) => departureIsClosed(row) &&
    (!explicitYear || requested.includes(row.date)) &&
    dates.some((date) => row.date.slice(5) === `${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`));
  if (!closed) return null;
  const wording = closed.status === "SOLD_OUT" || closed.seatsLeft === 0 ? "Суудал дүүрсэн" : "Захиалга авах боломжгүй";
  // The open dates come from the same on-sale list as the trip card: sorted,
  // without departed or copied-year dates (it used to print every raw row).
  const open = onSaleDepartureText(match.trip);
  if (open && !open.startsWith("Ойрын")) {
    return [`${match.trip.route_name}`, `${shortDate(closed.date)} — ${wording}.`, `Нээлттэй гарах өдрүүд: ${open}`].join("\n");
  }
  // Nothing else open on this trip: offer the same destination's open trips, as the
  // whole-trip sold-out answer does. "Өөр гарах өдрийг аяллын зөвлөхөөс тодруулъя." sent a
  // customer away while other trips to the same city were open (2026-10-21).
  const alternatives = sameDestinationOpenTrips(match.trip, trips);
  if (alternatives.length) {
    return [`${match.trip.route_name}`, `${shortDate(closed.date)} — ${wording}.`, "", OPEN_ALTERNATIVES_HEADING,
      ...alternatives.map((trip) => formatAlternativeTripLine(trip, safeDurationText(trip.duration_text))), "", "Аль нь сонирхол татаж байна вэ? 😊"].join("\n");
  }
  return [`${match.trip.route_name}`, `${shortDate(closed.date)} — ${wording}.`, "Өөр гарах өдрийг аяллын зөвлөхөөс тодруулъя."].join("\n");
}

export function buildSoldOutPrecedenceReply(text: string, trips: TravelTrip[]): string | null {
  const departureReply = buildDepartureUnavailableReply(text, trips);
  if (departureReply) return departureReply;
  const unavailableTrips = trips.filter((trip) => trip.status === "sold_out" || trip.status === "paused");
  if (unavailableTrips.length === 0) return null;
  const unavailableMatches = findTripMatches(text, unavailableTrips, {
    includeSoldOut: true,
    includePaused: true,
  });
  if (unavailableMatches.length === 0) return null;
  const topUnavailable = unavailableMatches[0];
  // A date is not a name: "[сар].[өдөр] nd yavaad …" matched a sold-out trip
  // whose NAME ends in that date on its digits alone and was told that trip
  // was full, though the customer never named any destination (2026-09-22).
  // Nor is a kind of trip: a bare «Shuud» was told a sold-out direct-flight trip was full (live 12-18).
  if (!topUnavailable.matchedWords.some((word) => /\p{L}{4,}/u.test(word) && !GENERIC_ROUTE_WORDS.has(word))) return null;
  const topActive = findTripMatches(
    text,
    trips.filter((trip) => trip.status === "active"),
  )[0];
  const fullName = normText(topUnavailable.trip.route_name);
  const namedFully = fullName.length >= 8 && normText(text).includes(fullName);
  const clearlyBeatsActive = !topActive || topUnavailable.score > topActive.score + 5;
  if (!namedFully && !clearlyBeatsActive) return null;
  // A score lead from an alias is not the customer naming that trip: "Hi hainan aylal 1/10 naas" (live 2026-11-17)
  // matched an open trip by the same one word, but a full trip carrying "Hainan" as an alias scored far ahead, and the
  // customer was told about that full trip instead of getting the destination's open trips. More specific means a
  // word the open trips do not match, or an asked day only the full trip leaves on ("10 сарын 8-ны <trip>").
  const activeWords = new Set(topActive?.matchedWords ?? []);
  const askedDays = extractStructuredDates(text);
  const dayOnlyThere = askedDays.some((day) => tripHasMonthDay(topUnavailable.trip, day))
    && !(topActive && askedDays.some((day) => tripHasMonthDay(topActive.trip, day)));
  if (!namedFully && topActive && !dayOnlyThere
    && !topUnavailable.matchedWords.some((word) => /\p{L}{4,}/u.test(word) && !activeWords.has(word))) return null;
  return buildUnavailableTripReply(
    text,
    trips,
    topUnavailable.trip.status === "paused" ? "paused" : "sold_out",
  );
}

function buildSoldOutTripReply(text: string, trips: TravelTrip[]): string | null {
  return buildDepartureUnavailableReply(text, trips) ?? buildUnavailableTripReply(text, trips, "sold_out") ?? buildUnavailableTripReply(text, trips, "paused");
}

/** True when the customer's own words point at a trip, without the routed context. */
function namesTripItself(turn: string, trips: TravelTrip[]): boolean {
  if (!turn.trim()) return false;
  const match = findBestTripMatch(turn, trips);
  return Boolean(match.best) || match.ambiguous.length > 0;
}

export function buildStructuredTripReply(
  text: string,
  trips: TravelTrip[],
  now = new Date(),
): string | null {
  const departureReply = buildDepartureUnavailableReply(text, trips);
  if (departureReply) return departureReply;
  // `text` = context that identifies the trip (a trip name, or the bot's own
  // previous reply full of real dates and prices) + the customer's marked
  // turn (customerTurn.ts). `text` is used ONLY to find the trip; every
  // "what are they asking" check reads `intentText` — the customer's turn with
  // trip names removed. Stray numbers from a previous reply (an age range
  // "2-10 нас" read as a date, an old price) and words inside trip names
  // ("…[сар]-р сарын аяллын хөтөлбөр", "…шууд нислэгтэй…", "…-[сар]/[өдөр]") used to be
  // answered as if the customer had asked them.
  const intentText = intentTextOf(text, trips);
  const currentLine = intentText.replace(/\s*\n\s*/g, " ").trim();
  // "Which trip costs X₮ / leaves on D?" searches the whole catalog — but not
  // when the message names one trip: a pasted poster (name + dates + price)
  // was told "no trip matches that price" about the very trip it named.
  // Only words that tell trips apart count as naming one — a word in most trip
  // names ("аялал") names none.
  const distinctivePlaces = queryNamedPlaces(text, trips).places.filter(
    (place) => trips.filter((trip) => tripMentionsAllPlaces(trip, [place])).length <= Math.max(1, trips.length / 2),
  );
  const namesOneTrip =
    distinctivePlaces.length > 0 &&
    resolveTripFromUserMessage(text, trips, { allowLooseFallback: false }).status === "verified";
  if (!namesOneTrip) {
    const standalonePriceLookupReply = buildStandalonePriceLookupReply(currentLine, trips);
    if (standalonePriceLookupReply) return standalonePriceLookupReply;

    const combinedDatePrice = findCombinedDatePriceMatches(currentLine, trips);
    if (combinedDatePrice) {
      const combinedReply = formatCombinedDatePriceReply(combinedDatePrice);
      if (combinedReply) return combinedReply;
    }
  }

  // A bare head count ("2том хүн 2 хүүхэд") about the trip on screen is a
  // price question: it used to get the same card back, with no total.
  const asksStructured =
    isStructuredTripQuestion(intentText) || hasDatePriceConstraint(intentText) || isPassengerCountOnly(intentText);
  const routeOnlyCandidate = !asksStructured ? findBestTripMatch(text, trips) : null;
  if (!asksStructured) {
    if (!routeOnlyCandidate?.best) {
      if (routeOnlyCandidate?.ambiguous?.length) {
        const totalReply = buildAmbiguousPassengerTotalReply(currentLine, routeOnlyCandidate.ambiguous, now);
        if (totalReply) return totalReply;
        return buildAmbiguousTripReply(routeOnlyCandidate.ambiguous, undefined, { customerText: customerTurn(text) }, now);
      }
      const soldOut = buildSoldOutTripReply(text, trips);
      if (soldOut) return soldOut;
      const directUnavailable = buildDirectFlightUnavailableReply(text, trips);
      if (directUnavailable) return directUnavailable;
      return null;
    }
    // "Энэ аялалд хоол багтсан уу?" is not a structured price/date question, so
    // it lands here — and used to get the generic trip card, which never
    // answers it even though the operator wrote the answer into notes/has_food.
    const routeOnlyIncluded = buildIncludedInPriceReply(routeOnlyCandidate.best, intentText);
    if (routeOnlyIncluded) return routeOnlyIncluded;
    const routeOnlyHotel = buildHotelReply(routeOnlyCandidate.best, intentText);
    if (routeOnlyHotel) return routeOnlyHotel;
    const placeDays = buildPlaceDaysReply(routeOnlyCandidate.best, customerTurn(text));
    if (placeDays) return placeDays;
    if (hasCompareIntent(intentText) && /тийз|ticket/i.test(intentText)) {
      return `${routeOnlyCandidate.best.route_name}\n${formatTripBasePricePremium(routeOnlyCandidate.best, now)}`;
    }
    // The trip came only from context and the customer's own words neither name
    // a trip nor ask anything this card answers ("За ойлголоо", "Гэрээ болж
    // байна уу?", "<хот> орохгүй юм биш үү?"). Re-sending the card is not an
    // answer: one customer got the same card three times while asking for the
    // bank account. Leave it to the paths that read the whole conversation.
    if (text.includes(CUSTOMER_TURN_MARK) && !namesTripItself(customerTurn(text), trips)) return null;
    return buildTripInfoReply(routeOnlyCandidate.best, now, intentText);
  }

  const matchedTrip = findBestTripMatch(text, trips);
  let bestRaw = matchedTrip.best;
  const { ambiguous } = matchedTrip;
  if (
    !bestRaw &&
    hasPriceIntent(currentLine) &&
    /нярай|infant/i.test(currentLine)
  ) {
    const candidatesWithInfantPrice = ambiguous.filter(hasInfantPrice);
    if (candidatesWithInfantPrice.length === 1) {
      bestRaw = candidatesWithInfantPrice[0];
    }
  }
  if (!bestRaw) {
    if (ambiguous.length) {
      const totalReply = buildAmbiguousPassengerTotalReply(currentLine, ambiguous, now);
      if (totalReply) return totalReply;
      return buildAmbiguousTripReply(ambiguous, undefined, { customerText: customerTurn(text) }, now);
    }
    const soldOut = buildSoldOutTripReply(text, trips);
    if (soldOut) return soldOut;
    const directUnavailable = buildDirectFlightUnavailableReply(text, trips);
    if (directUnavailable) return directUnavailable;
    return null;
  }
  let best = withFutureDepartureDates(bestRaw, now);
  const currentMonthDays = extractDatesFromText(currentLine);
  if (currentMonthDays.length > 0 && !textNamesTrip(text, best)) {
    const bestHasRequestedDate = currentMonthDays.some((md) =>
      Boolean(findPriceGroupByMonthDay(best, md.month, md.day, now)) ||
      tripHasDepartureMonthDay(best, md.month, md.day, now),
    );
    if (!bestHasRequestedDate) {
      const datedTrips = trips.filter((trip) =>
        trip.status === "active" &&
        currentMonthDays.some((md) =>
          Boolean(findPriceGroupByMonthDay(trip, md.month, md.day, now)) ||
          tripHasDepartureMonthDay(trip, md.month, md.day, now),
        ),
      );
      const bestRouteTokens = unique(keywordTokens(best.route_name));
      const relatedByRoute = datedTrips
        .map((trip) => ({
          trip,
          overlap: unique(keywordTokens(trip.route_name)).filter((token) =>
            bestRouteTokens.includes(token),
          ).length,
        }))
        .filter((item) => item.overlap > 0)
        .sort((a, b) => b.overlap - a.overlap);
      if (relatedByRoute[0] && (!relatedByRoute[1] || relatedByRoute[0].overlap > relatedByRoute[1].overlap)) {
        best = withFutureDepartureDates(relatedByRoute[0].trip, now);
      } else {
        const datedMatch = datedTrips.length > 0 ? findBestTripMatch(text, datedTrips) : null;
        if (datedMatch?.best && datedMatch.best.id !== best.id) {
          best = withFutureDepartureDates(datedMatch.best, now);
        }
      }
    }
  }

  // If a broad destination match lands on a variant with no infant price,
  // prefer a uniquely matching sibling variant that actually has the detail
  // the customer requested. This avoids referring "<хот> нярай хэд вэ?"
  // when the combo itinerary has a stored infant price and the ground one does
  // not.
  if (
    hasPriceIntent(currentLine) &&
    /нярай|infant/i.test(currentLine) &&
    !hasInfantPrice(best) &&
    // ...but only while the trip is still a broad guess. Once the customer has
    // named it outright — or picked it from a clarification, which prepends the
    // chosen name — swapping answers about a tour they did not ask about: the
    // header shows the sibling's name and the fare is the sibling's fare.
    // Route names overlap heavily here (one trip's name is a substring of
    // another's), so a single shared token is enough to pull in a wrong tour.
    !textNamesTrip(text, best)
  ) {
    const routeTokens = unique(keywordTokens(best.route_name));
    const infantCandidates = trips.filter((trip) => {
      if (trip.status !== "active" || trip.id === best.id || !hasInfantPrice(trip)) return false;
      const candidateTokens = unique(keywordTokens(trip.route_name));
      return candidateTokens.some((token) => routeTokens.includes(token));
    });
    const infantMatch = infantCandidates.length > 0
      ? findBestTripMatch(text, infantCandidates)
      : null;
    if (infantMatch?.best) {
      best = withFutureDepartureDates(infantMatch.best, now);
    }
  }

  // A phrase such as "8 сарын хүүхдийн үнэ өөр үү?" contains comparison
  // wording, but its primary constraint is a passenger type in one month.
  // Resolve that exact slice before the broad same-price comparison fallback,
  // which otherwise prints the complete price table.
  const monthPassengerTypeReply = extractMonthOnlyFromText(currentLine) !== null && hasPriceIntent(currentLine)
    ? buildPassengerTypePriceReply(best, currentLine, now)
    : null;
  if (monthPassengerTypeReply) return monthPassengerTypeReply;

  const samePriceReply = buildSameTripPriceComparisonReply(best, intentText, now);
  if (samePriceReply && hasSamePriceComparisonIntent(intentText)) {
    return samePriceReply;
  }
  if (hasSamePriceComparisonIntent(intentText) && !samePriceReply) {
    const fallbackLines = [
      `✈️ ${best.route_name}`,
      formatTripBasePricePremium(best, now),
    ];
    if (best.departure_dates.length > 0) {
      fallbackLines.push(`📅 Гарах өдрүүд: ${formatDepartureDates(best, now)}`);
    }
    return fallbackLines.join("\n");
  }

  const includedReply = buildIncludedInPriceReply(best, intentText);
  if (includedReply) return includedReply;

  const lines: string[] = [];
  const askedPrice = hasPriceIntent(intentText);
  const askedDuration = hasDurationIntent(intentText);
  const askedSchedule = hasScheduleIntent(intentText);
  const askedDirectFlight = hasDirectFlightIntent(intentText);
  const askedExistence = hasExistenceIntent(intentText);
  const passengerTotalReply = askedPrice ? buildPassengerTotalReply(best, currentLine, now) : null;
  if (passengerTotalReply) return passengerTotalReply;
  const ageSpecificReply = askedPrice ? buildAgeSpecificPriceReply(best, currentLine, now) : null;
  if (ageSpecificReply) return ageSpecificReply;
  const passengerTypeReply = askedPrice ? buildPassengerTypePriceReply(best, currentLine, now) : null;
  if (passengerTypeReply) return passengerTypeReply;
  const ticketPreference = askedPrice ? getTicketPreference(intentText) : null;
  if (ticketPreference) {
    const matchingGroups = getStructuredPriceGroups(best).filter((group) => priceGroupMatchesTicketPreference(group, ticketPreference));
    const filteredReply = formatSelectedPriceGroups(best, matchingGroups, now);
    if (filteredReply) return filteredReply;
    return "REFER";
  }
  if (!askedPrice && !askedDuration && !askedSchedule && !askedDirectFlight && !askedExistence) {
    return buildTripInfoReply(best, now, intentText);
  }
  // Scoped to the current line only (see comment on `currentLine` above): a
  // bare "N-M" pattern like an age range "(2-10 нас)" surviving from a stale
  // prepended previous reply reads as a valid month/day and rolls forward to
  // a bogus future date otherwise.
  const requestedDates = unique(parseDepartureDateText(currentLine, now));

  if (askedExistence && !askedPrice && !askedDuration && !askedSchedule && !askedDirectFlight) {
    lines.push(`✈️ Тийм ээ, ${best.route_name} аялал манайд идэвхтэй байна.`);
  } else {
    lines.push(`✈️ ${best.route_name}`);
  }

  if (askedDirectFlight) {
    const directFlight = detectDirectFlight(best);
    if (directFlight === true) {
      lines.push("✈️ Энэ аялал шууд нислэгтэй.");
    } else if (directFlight === false) {
      // Check if it's a land+flight combo tour
      const isLandFlight = isLandFlightCombo(best);
      if (isLandFlight) {
        lines.push("✈️ Энэ нь газар + нислэг хосолсон аялал. Зөвхөн шууд нислэгтэй биш — газрын маршруттай хавсарсан аялал.");
      } else {
        lines.push("✈️ Энэ аялал шууд нислэгтэй биш.");
      }
    } else {
      if (isLandFlightCombo(best)) {
        lines.push("✈️ Энэ нь газар + нислэг хосолсон аялал. Зөвхөн шууд нислэгтэй биш — газрын маршруттай хавсарсан аялал.");
      } else {
        // Check source text for partial clues before giving up
        const srcText = [best.notes, best.source_description].filter(Boolean).join(" ");
        if (/нислэг|flight/i.test(srcText)) {
          lines.push("✈️ Нислэгийн дэлгэрэнгүй (шууд эсэх) нь аяллын зөвлөхөөр баталгаажуулна уу.");
        } else {
          lines.push("✈️ Нислэгийн мэдээлэл тодорхойгүй байна. Аяллын зөвлөхтэй холбогдоорой.");
        }
      }
    }
  }

  if (askedDuration) {
    lines.push(`🗓 Хугацаа: ${safeDurationText(best.duration_text) || "Хугацааны мэдээлэл алга байна."}`);
  }

  // Detect if user asked about a specific month only (without a specific day)
  const askedMonthOnly = extractMonthOnlyFromText(currentLine);

  if (askedPrice) {
    const mnDates = extractDatesFromText(currentLine);
    if (mnDates.length > 0) {
      // Specific day(s) requested — use month/day lookup
      const currency = best.currency || "MNT";
      for (const md of mnDates) {
        const label = `${md.month} сарын ${md.day}`;
        const fullCard = findPriceGroupByMonthDay(best, md.month, md.day, now)
          ? formatStructuredDayPrice(best, md.month, md.day, label, now)
          : null;
        if (fullCard) {
          lines.push(fullCard);
          continue;
        }
        const g = findPriceGroupByMonthDay(best, md.month, md.day, now);
        const fallbackToBasePrice = !g && tripHasDepartureMonthDay(best, md.month, md.day, now);
        if (!g && !fallbackToBasePrice) {
          lines.push(`💰 ${label}-д тохирох үнийн мэдээлэл олдсонгүй. Аяллын зөвлөхтэй холбогдоорой.`);
        } else {
          const priceSource = g || {
            adult_price: best.adult_price,
            child_price: best.child_price,
            infant_price: best.infant_price,
          };
          const adult = formatPassengerMoney(
            typeof (priceSource as Record<string, unknown>).adult_price === "number"
              ? (priceSource as Record<string, unknown>).adult_price as number
              : ((priceSource as DepartureDateGroup).adult_price ?? null),
            currency,
          );
          const child = formatPassengerMoney(
            typeof (priceSource as Record<string, unknown>).child_price === "number"
              ? (priceSource as Record<string, unknown>).child_price as number
              : ((priceSource as DepartureDateGroup).child_price ?? null),
            currency,
          );
          const infant = formatPassengerMoney(
            typeof (priceSource as Record<string, unknown>).infant_price === "number"
              ? (priceSource as Record<string, unknown>).infant_price as number
              : ((priceSource as DepartureDateGroup).infant_price ?? null),
            currency,
          );
          const parts: string[] = [];
          if (adult) parts.push(`Том хүн: ${adult}`);
          if (child) parts.push(`Хүүхэд: ${child}`);
          if (infant) parts.push(`Нярай: ${infant}`);
          lines.push(`💰 ${label}: ${parts.length ? parts.join(" | ") : "аяллын зөвлөхтэй холбогдоорой"}`);
        }
      }
      const feesLine = formatExtraFeesLine(best);
      if (feesLine) lines.push(feesLine);
    } else if (askedMonthOnly !== null) {
      // Month-only request: filter price_groups to that month
      const currency = best.currency || "MNT";
      const monthGroups = filterPriceGroupsByMonth(getStructuredPriceGroups(best), askedMonthOnly);
      if (monthGroups.length > 0) {
        lines.push(`💰 ${askedMonthOnly} сарын үнэ:`);
        for (const g of monthGroups) {
          const adult = formatPassengerMoney(typeof g.adult_price === "number" ? g.adult_price : null, currency);
          const child = formatPassengerMoney(typeof g.child_price === "number" ? g.child_price : null, currency);
          const infant = formatPassengerMoney(typeof g.infant_price === "number" ? g.infant_price : null, currency);
          const priceParts: string[] = [];
          if (adult) priceParts.push(`Том хүн: ${adult}`);
          if (child) {
            const childAge = typeof g.child_age === "string" && g.child_age.trim() ? ` (${g.child_age.trim()})` : "";
            priceParts.push(`Хүүхэд${childAge}: ${child}`);
          }
          if (infant) priceParts.push(`Нярай: ${infant}`);
          const rawDates = Array.isArray(g.dates) ? g.dates as string[] : [];
          const futureDates = filterFutureDepartureDates(rawDates, now, tripResolvedDates(best));
          // Only show dates belonging to this month
          const monthDates = futureDates.filter((d) => normalizeMnDate(d).some((nd) => nd.month === askedMonthOnly));
          if (rawDates.length > 0 && monthDates.length === 0) continue;
          const dateDisplay = monthDates.length > 0 ? compactDates(monthDates) : (typeof g.label === "string" ? g.label : "");
          if (dateDisplay) {
            lines.push(`  ${dateDisplay}: ${priceParts.join(" | ")}`);
          } else if (priceParts.length) {
            lines.push(`  ${priceParts.join(" | ")}`);
          }
        }
        const childRulesStr = formatChildRules(best, currency);
        if (childRulesStr) lines.push(childRulesStr);
        const feesLine = formatExtraFeesLine(best);
        if (feesLine) lines.push(feesLine);
      } else {
        // Fall back to full price table
        lines.push(formatTripBasePricePremium(best, now));
      }
    } else if (requestedDates.length > 0) {
      for (const ymd of requestedDates) {
        lines.push(formatSpecificDatePrice(best, ymd, ymd, now));
      }
      const feesLine = formatExtraFeesLine(best);
      if (feesLine) lines.push(feesLine);
    } else {
      lines.push(formatTripBasePricePremium(best, now));
    }
  }

  // Schedule: filter departure_dates to asked month if applicable
  if (askedSchedule || (askedPrice && best.departure_dates.length > 0)) {
    if (askedMonthOnly !== null && best.departure_dates.length > 0) {
      const monthDates = filterFutureDepartureDates(best.departure_dates, now, tripResolvedDates(best)).filter((d) => {
        // Match "N сарын D", "N/D", or ISO "YYYY-MM-DD"
        const mn = normalizeMnDate(d);
        if (mn.length > 0) return mn.some((nd) => nd.month === askedMonthOnly);
        // ISO check
        const isoM = /^\d{4}-(\d{2})-\d{2}$/.exec(d);
        if (isoM) return parseInt(isoM[1], 10) === askedMonthOnly;
        return false;
      });
      if (monthDates.length > 0) {
        lines.push(`📅 ${askedMonthOnly} сарын гарах өдрүүд: ${compactDates(monthDates)}`);
      } else {
        const departureText = formatDepartureDates(best, now).trim();
        if (departureText) lines.push(`📅 Гарах өдрүүд: ${departureText}`);
      }
    } else {
      const departureText = formatDepartureDates(best, now).trim();
      if (departureText) lines.push(`📅 Гарах өдрүүд: ${departureText}`);
    }
  }

  if (
    !askedPrice &&
    !askedDuration &&
    !askedSchedule &&
    !askedDirectFlight &&
    askedExistence
  ) {
    if (safeDurationText(best.duration_text)) lines.push(`🗓 Хугацаа: ${safeDurationText(best.duration_text)}`);
    lines.push(formatTripBasePricePremium(best, now));
    if (best.departure_dates.length > 0) {
      const departureText = formatDepartureDates(best, now).trim();
      if (departureText) lines.push(`📅 Гарах өдрүүд: ${departureText}`);
    }
  }

  // Only when known: "Хугацааны мэдээлэл алга байна" ("no duration info") was
  // sent to a real customer as if it were an answer (2026-09-16).
  if (askedDirectFlight && !askedDuration && safeDurationText(best.duration_text)) {
    lines.push(`🗓 Хугацаа: ${safeDurationText(best.duration_text)}`);
  }

  if (lines.length === 1) {
    if (safeDurationText(best.duration_text)) lines.push(`🗓 Хугацаа: ${safeDurationText(best.duration_text)}`);
    lines.push(formatTripBasePricePremium(best, now));
  }

  return lines.join("\n");
}

/**
 * The program/media fast path, with a fallback for when its ONLY answer would
 * be "this trip has no photos to show" (the TRIP_MEDIA_UNAVAILABLE_SILENT
 * sentinel). A caller that treats any non-null result as final loses the WHOLE
 * reply the instant that happens — not just the photo part — because it never
 * gets to try buildStructuredTripReply for a compound message that also asked
 * a real, answerable question ("Далянийн ... үнэ, ... зураг үзүүлээч" got
 * silence + human handoff for ALL of it, price included, purely because
 * <хот> happened to have zero photos at that moment).
 *
 * Silence is still correct and preserved when there is truly nothing else to
 * say — a bare "зураг" request for a photo-less trip must stay silent per
 * owner policy. This only changes the outcome when a REAL structured answer
 * exists for the same message.
 */
export function buildProgramOrStructuredReply(
  text: string,
  trips: TravelTrip[],
  now = new Date(),
): TripProgramReplyResult | null {
  const programReply = buildTripProgramReply(text, trips, now);
  if (!programReply || programReply.reply !== TRIP_MEDIA_UNAVAILABLE_SILENT) {
    return programReply;
  }
  // A BARE photo request ("зураг үзүүлээч" and nothing else) for a trip with
  // no photos must stay silent — that is deliberate owner policy (staff sees
  // an unanswered inquiry and follows up personally), not a gap to paper over
  // with whatever generic info happens to exist. Only fall back to a
  // structured answer when the message shows evidence of asking something
  // ELSE too; otherwise this would quietly turn every silent photo handoff
  // into an auto-answered one.
  const intentText = intentTextOf(text, trips);
  const asksSomethingElse =
    hasPriceIntent(intentText) ||
    hasDurationIntent(intentText) ||
    hasScheduleIntent(intentText) ||
    hasDirectFlightIntent(intentText) ||
    hasExistenceIntent(intentText);
  if (!asksSomethingElse) return programReply;
  const structuredReply = buildStructuredTripReply(text, trips, now);
  if (!structuredReply) return programReply;
  return {
    reply: structuredReply,
    trip: programReply.trip,
    brochure: null,
    mediaUrls: [],
  };
}

// Re-export every public symbol from the sibling modules so existing imports
// of `from "../../lib/travelFastPaths"` (webhook.ts, demo.ts, welcomeFlow.ts,
// tests) keep working unchanged after the split.
export * from "./travelFastPathsSearch";
export * from "./travelFastPathsProgram";
export * from "./travelFastPathsPricing";
