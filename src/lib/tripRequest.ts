import type { Understanding } from "./tripUnderstanding";
import type { TravelTrip } from "./travelTypes";
import { stripTripNamesForIntent } from "./customerTurn";
import { requestedDepartureScope, resolveRequestedDate, resolveRequestedMonth, resolveRequestedRange } from "./travelDates";
import { hasDurationIntent, hasIncludedInPriceIntent, hasPriceIntent, hasScheduleIntent } from "./travelFastPathsPricing";
import { queryRequestsDurationDays, queryWantsDirectFlight, queryWantsLandFlightCombo, queryWantsLandOnlyEnhanced } from "./travelFastPathsSearch";
import { normalizeTripOffers } from "./tripOffers";
import { ALL_OF_US, GENERIC_ROUTE_WORDS, canonicalPartyWords, normText, phoneticLatinText } from "./travelTextNorm";
import type { TripTransport } from "./tripFacts";
import { parseRequestedFacts, requestedFactsFromText, type RequestedFact } from "./requestedFacts";
import { namesAHotel } from "./tripHotelNames";
import { asksAboutGoingAlone } from "./wayOfTravel";

export const TRIP_TOPICS = ["price", "availability", "dates", "hotel", "duration", "transport", "program", "includes", "booking_terms", "weather", "photos", "comparison", "budget", "discount"] as const;
export type TripTopic = typeof TRIP_TOPICS[number];
export type RequestedPassenger = { kind: "adult" | "child" | "infant"; count: number; age?: number; ageUnit?: "year" | "month"; /** Typed by the customer, never worked out from an age. */ birthYear?: number };
export type TripDateScope = { month: number | null; year: number | null; range: [string, string] | null; dates?: string[] };
export type TripSelection = { tripId: string; date: string | null; hotel: string | null; package: string | null; passengers: RequestedPassenger[]; dateScope?: TripDateScope };
export type TripRequest = {
  topics: TripTopic[];
  date: string | null;
  hotel: string | null;
  package: string | null;
  packagePreference?: "with_program" | "without_program";
  passengers: RequestedPassenger[];
  days: [number, number] | null;
  month: number | null;
  year: number | null;
  range?: [string, string] | null;
  dates?: string[];
  transport?: TripTransport | null;
  unsupportedDateWindow?: boolean;
  unsupportedPassengerSelection?: boolean;
  passengerAgeFollowup?: boolean;
  /** "зөвхөн 3 том хүн", "хүүхэдгүй": the stated people are the whole party. */
  passengersExclusive?: boolean;
  /** "Одоо 3 том хүн": a change to the stated kind only; the rest of the party stays. */
  passengersUpdate?: boolean;
  requestedFacts?: RequestedFact[];
  /** A villa/resort preference: passed to staff, never answered from data. */
  lodging?: { evidence: string; kinds: string[]; dative: string };
  /** "3 дахь өдөр": the one programme day asked about. */
  itineraryDay?: number;
  /** "50 хүн явна": a group of ten or more. Its total and terms are staff's; seats are checked against it. */
  groupSize?: number;
};

export function parseRequestedPassengers(value: unknown): RequestedPassenger[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    const count = Number(row.count);
    const age = row.age === null || row.age === undefined ? undefined : Number(row.age);
    const ageUnit = row.ageUnit;
    if (ageUnit !== undefined && ageUnit !== "year" && ageUnit !== "month") return [];
    if (!Number.isInteger(count) || count < 1 || count > 100 || (age !== undefined && (!Number.isFinite(age) || age < 0 || age > (ageUnit === "month" ? 1440 : 120)))) return [];
    const kind = row.kind;
    if (kind !== "adult" && kind !== "child" && kind !== "infant") return [];
    const birthYear = Number(row.birthYear);
    return [{ kind, count, ...(age === undefined ? {} : { age }), ...(ageUnit ? { ageUnit } : {}), ...(Number.isInteger(birthYear) && birthYear > 1900 && birthYear < 2200 ? { birthYear } : {}) }];
  });
}

const PARTY_WORD = "том\\s*хүн|tom\\s*hun|хүүхэд|huuhed|нярай|nyarai";
/** A traveller word with its count after it; never an age, a date or the first number of a list of ages. */
const WORD_THEN_COUNT = `(?:${PARTY_WORD})\\s*[:-]?\\s*\\d{1,2}(?![\\d./:]|\\s*,\\s*\\d|\\s*-?\\s*(?:р\\s|нас|nas|сар|sar|өдөр|udur|хоног|honog|шөнө|shunu|цаг|tsag)|\\s*(?:ба|ba|болон|bolon|and)\\s*\\d)`;
const WORD_THEN_COUNT_CHAIN = new RegExp(`(?<![\\p{L}\\d]|\\d\\s+)${WORD_THEN_COUNT}(?:\\s*[,;]?\\s*${WORD_THEN_COUNT})+`, "giu");
const WORD_THEN_COUNT_PAIR = new RegExp(`(${PARTY_WORD})\\s*[:-]?\\s*(\\d{1,2})\\s*[,;]?\\s*`, "giu");

/** «13 настай 2 хүүхэд»: one age said for the counted children right after it, so every one of them is that age. */
const AGES_THEN_CHILDREN = /(?<![\d.,/-])((?:\d{1,2}\s*[,\s]\s*)+\d{1,2})\s*-?\s*(?:тай|тэй|той|tai|tei|toi)\s+([2-9])\s*(?=хүүхэд)/giu;
/** «Аав ээж 2 хүүхэдтэй»: both parents travel. «Аав ээжтэйгээ» is somebody with their parents, not this. */
const BOTH_PARENTS = /(?<!\p{L})(?:аав|aa[wv])\s*,?\s*(?:(?:ба|болон|ba|bolon)\s+)?(?:ээж|eej)(?!\p{L})/iu;
const SAME_AGE_CHILDREN = /(?<![\d.,/-]|(?:\d|болон|ба|ba|bolon)\s+)(\d{1,2})\s*(?:настай|насны|nastai|nasnii|nasny)\s+([2-9])\s*(?=хүүх|huuh)/iu;

function parsePassengerText(text: string, now = new Date()): { passengers: RequestedPassenger[]; unsupported: boolean } {
  // «явмаар байна..13 настай»: dots typed as a pause are not a decimal point.
  text = canonicalPartyWords(text.replace(/\.{2,}/gu, " "))
    // «15, 11, 4 тэй 3 хүүхэд»: as many numbers as children are their ages.
    .replace(AGES_THEN_CHILDREN, (whole, list: string, count: string) => {
      const ages = list.split(/[,\s]+/u).map(Number);
      return ages.length === Number(count) && ages.every((age) => age < 18) ? `${ages.join(", ")} настай ${count} ` : whole;
    })
    // «3н том хүн»: the case ending typed on the number, which left the party unread (live 12-17: no total).
    .replace(/(?<![\d.,-])(\d{1,2})\s*-?\s*(?:н|нь)(?=\s+(?:том|tom|хүүх|huuh|хүн))/giu, "$1")
    // «том хүн 3 хүүхэд 2», «tom hun 2, huuhed 1 nyarai 1»: every count stands after its word. Read as written it gave
    // three children and no adult, so the counts are put before their words first.
    .replace(WORD_THEN_COUNT_CHAIN, (chain) => chain.replace(WORD_THEN_COUNT_PAIR, "$2 $1, "))
    // «том хүн 2 хүүхэд 5 настай»: the same before a child's age.
    .replace(/(?<![\p{L}\d]|\d\s+)(том\s*хүн|tom\s*hun)\s*[:-]?\s*(\d{1,2})\s*,?\s*(?=(?:хүүхэд|huuhed|нярай|nyarai)\s*[:-]?\s*\(?\s*\d)/giu, "$2 $1, ");
  const result: RequestedPassenger[] = [];
  let unsupported = false;
  // "2 om" is "2 tom" with its first letter lost (typed on a phone); only right after a count.
  // "2 хүн явна" (two people): adult fares; ten or more is a group for staff (below).
  for (const match of text.matchAll(/(?<![\d.,-])(-?\d+(?:[.,]\d+)?)\s*(том\s*хүн|том|adult(?:s)?|tom\s*hun|tom(?![\p{L}])|om(?![\p{L}])|хүүхэд|huuhed|child(?:ren)?|нярай|nyarai|infant(?:s)?|(?:хүн|hun|hvn)(?!\p{L}))/giu)) {
    const kind = /нярай|nyarai|infant/i.test(match[2]) ? "infant" : /хүүхэд|huuhed|child/i.test(match[2]) ? "child" : "adult";
    const count = Number(match[1]);
    // "2 хүн явна" (two people): adult fares, as a consultant quotes them. Ten or more is a
    // group whose total and discount staff work out (the group reply), so it is left unread.
    if (/^(?:хүн|hun|hvn)$/i.test(match[2]) && (!(Number.isInteger(count) && count >= 1 && count < 10)
      // "5 хүн: 2 том хүн, 3 хүүхэд" states the party twice: "N хүн" counts only when nothing else is named.
      || /том|adult|tom|хүүх|huuhe|child|нярай|nyarai|infant|нас|nas|сартай/iu.test(text.replace(match[0], "")))) continue;
    if (!Number.isInteger(count) || count < 1 || count > 100) unsupported = true;
    else result.push({ kind, count });
  }
  // "том хүн 2, хүүхэд 2": the count after the word. Never an age ("хүүхэд 5 настай", "huuhed 4 ba 7
  // nastai"), a date ("хүүхэд 12 сарын 30") or the count of the next word ("том 2 хүүхэд").
  for (const match of text.matchAll(/(?<![\p{L}])(том\s*хүн|tom\s*hun|хүүхэд|huuhed|нярай|nyarai)\s*[:-]?\s*(\d{1,2})(?![\d./:]|,\d|\s*-?\s*(?:р\s|нас|nas|сар|sar|өдөр|udur|хоног|honog|шөнө|shunu|цаг|tsag|хүүх|huuh|том|tom|нярай|nyarai|хүн|hun)|\s*(?:,|ба|ba|болон|bolon|and)\s*\d)/giu)) {
    const kind = /том|tom/i.test(match[1]) ? "adult" : /нярай|nyarai/i.test(match[1]) ? "infant" : "child";
    const count = Number(match[2]);
    if (count >= 1 && !result.some((row) => row.kind === kind)) result.push({ kind, count });
  }
  // "2 хүн, 2 хүүхэдтэй": people counted beside the children are the adults ("4 хүн, 2 нь хүүхэд" is not this).
  const peopleAndChildren = /(?<![\d.,-])(\d{1,2})\s*(?:хүн|hun)\s*,?\s*(?:(?:ба|ba|болон|bolon|and)\s*)?\d{1,2}\s*(?:хүүх|huuh|нярай|nyarai)/iu.exec(text);
  if (peopleAndChildren && !result.some((row) => row.kind === "adult") && !/(?:том|tom)\s*$/iu.test(text.slice(0, peopleAndChildren.index))) {
    result.unshift({ kind: "adult", count: Number(peopleAndChildren[1]) });
  }
  // «2 охинтой, 1 охин 12 настай, 1 охин 5 настай»: the children counted together, then one by one.
  const children = result.filter((row) => row.kind === "child");
  if (children.length > 2 && children[0].count > 1 && children[0].count === children.slice(1).reduce((sum, row) => sum + row.count, 0)) {
    result.splice(result.indexOf(children[0]), 1);
  }
  if (children.length && !result.some((row) => row.kind === "adult") && BOTH_PARENTS.test(text)) result.unshift({ kind: "adult", count: 2 });
  const ages: Array<{ age: number; ageUnit: "year" | "month"; birthYear?: number }> = [];
  // "6 болон 2 насны 2 хүүхэдтэй" (Oct 24 shape): ages joined by "болон" and given as "насны"
  // were not read, so the family's children lost their ages.
  // A list may also be separated by spaces only ("2 хүүхэд 4 7 настай", "3 huuhed 4 7 10 nastai", live
  // 2026-11-12: the ages were dropped and the bot asked how many adults, with no child fare). It is read as
  // ages only when its length equals the stated number of children, the one reading that cannot be wrong;
  // otherwise only the last number is the age, as before.
  for (const match of text.matchAll(/(?<![\d.,/-])(-?\d+(?:\.\d+)?(?:(?:\s*(?:[,/]|болон|ба|bolon|ba|and)\s*|\s+)\d+(?:\.\d+)?)*)\s*(настай|насны|наст?(?!\p{L})|nas(?:tai|nii|ny|t)?(?!\p{L})|years?\s*old|сартай|months?\s*old)/giu)) {
    let parts = match[1].split(/\s*(?:[,/]|болон|ба|bolon|ba|and)\s*|\s+/iu);
    // An unspaced comma may mean a decimal age. Do not guess without a count.
    const childCount = result.filter((row) => row.kind !== "adult").reduce((sum, row) => sum + row.count, 0);
    // ...and every number must be a possible age: a phone number or a year typed just before the age word ("утас
    // 99112233 5 настай", "2026 5 настай") is not part of the list.
    if (parts.length > 1 && !/[,/]|болон|ба|bolon|ba|and/iu.test(match[1])
      && (childCount !== parts.length || parts.some((part) => !(Number(part) >= 0 && Number(part) <= 120)))) parts = [parts[parts.length - 1]];
    const hasCountedAdults = result.some(row => row.kind === "adult");
    const beforeAge = text.slice(0, match.index);
    const afterAge = text.slice((match.index || 0) + match[0].length);
    // «12 нас охин», «13 настай хүү»: a girl or a boy of that age is a traveller of her or his own (live 12-13: beside
    // «2 том хүн» the 12 was taken for an adult's age and the whole party was left unread).
    const childAfterAge = /^\s*(?:(?:\d+|нэг|one)\s+)?(?:хүүх|huuhe|child|нярай|nyarai|infant|охин|охид|хөвгүүн|хүү(?!\p{L}))/iu.test(afterAge);
    const ageUnit = /сартай|month/i.test(match[2]) ? "month" : "year";
    const hasAdultAge = parts.some(part => Number(part) / (ageUnit === "month" ? 12 : 1) >= 12);
    const adultAge = /^\s*(?:том\s*хүн|том|adult(?:s)?|tom\s*hun)(?!\p{L})/iu.test(afterAge)
      || hasAdultAge && !childAfterAge && /(?:том\s*хүн|том|adult(?:s)?|tom\s*hun)\s*[,;:]?\s*(?:(?:нь|is|are|aged|and|болон|ба)\s*)?$/iu.test(beforeAge);
    // A counted adult's age does not establish an additional traveler. The
    // parser cannot bind a shared age to counted adults without guessing.
    if (hasCountedAdults && (adultAge || hasAdultAge && !childAfterAge && !/хүүх|huuhe|child|нярай|nyarai|infant/iu.test(text))) unsupported = true;
    // «14,7,2 настай»: three or more whole numbers are a list of ages, never a decimal.
    // Two are a list too («6,9 настай») unless the second is a 5: «1,5 настай» is a year and a half.
    const plainList = parts.every((part) => /^\d{1,2}$/.test(part)) && (parts.length >= 3 || parts.length === 2 && parts[1] !== "5");
    if (/\d,\d/.test(match[1]) && childCount !== parts.length && !plainList) { unsupported = true; continue; }
    for (const part of parts) {
      const age = Number(part);
      if (!Number.isFinite(age) || age < 0 || age > (ageUnit === "month" ? 1440 : 120)) unsupported = true;
      // «төрсөн 14, 11 настай»: birth years the customer typed (customerSpelling.ts).
      else ages.push({ age, ageUnit, ...(/төрсөн\s*$/iu.test(beforeAge) ? { birthYear: now.getUTCFullYear() - age } : {}) });
    }
  }
  // «4үүлээ … 13 настай 2 хүүхэдтэй»: four in all, so the two who are not children are the adults. Never beside a count
  // of adults, which already says it, and never with children who were not counted («хүүхдүүдтэйгээ 4үүлээ»). Asked «how many adults?» the customer had just told us (live 12-20).
  const inAll = result.some((row) => row.kind === "adult") ? null : ALL_OF_US.exec(text);
  const minors = result.reduce((sum, row) => sum + row.count, 0);
  if (inAll && minors > 0 && Number(inAll[1] ?? inAll[2]) > minors) result.unshift({ kind: "adult", count: Number(inAll[1] ?? inAll[2]) - minors });
  // Explicit ages replace an unqualified child count, never silently invent ages.
  if (ages.length) {
    const adults = result.filter((row) => row.kind === "adult");
    const childCount = result.filter((row) => row.kind !== "adult").reduce((sum, row) => sum + row.count, 0);
    const shared = ages.length === 1 && SAME_AGE_CHILDREN.exec(text);
    if (shared && Number(shared[2]) === childCount) ages.push(...Array.from({ length: childCount - 1 }, () => ages[0]));
    if (childCount > ages.length) return { passengers: result, unsupported };
    return { passengers: [...adults, ...ages.map(({ age, ageUnit, birthYear }) => {
      const years = ageUnit === "month" ? age / 12 : age;
      return { kind: (years < 2 ? "infant" : years < 12 ? "child" : "adult") as RequestedPassenger["kind"], count: 1, age, ...(ageUnit === "month" ? { ageUnit } : {}), ...(birthYear ? { birthYear } : {}) };
    })], unsupported };
  }
  return { passengers: result, unsupported };
}

const LODGING_KINDS: Array<{ pattern: RegExp; label: string; dative: string }> = [
  { pattern: /^(?:вилл|villa)/iu, label: "вилла", dative: "виллад" },
  { pattern: /^(?:ресорт|resort)/iu, label: "ресорт", dative: "ресортод" },
  { pattern: /^(?:бунгало|bungalo)/iu, label: "бунгало", dative: "бунгалод" },
];
const LODGING_WORD = /(?<!\p{L})(?:вилл|villa|ресорт|resort|бунгало|bungalo)\p{L}*/giu;

/**
 * A lodging-type preference ("Вилла эсвэл ресортод байрлана"). The catalogue has no
 * lodging-type field, so it is never answered from data: it goes to staff with the lead,
 * while the rest of the message is still answered (Oct 24 shape).
 */
export function lodgingPreferenceFromText(text: string): { evidence: string; kinds: string[]; dative: string } | null {
  const words = [...text.matchAll(LODGING_WORD)].map((match) => match[0]);
  if (!words.length) return null;
  const kinds = LODGING_KINDS.filter((kind) => words.some((word) => kind.pattern.test(word)));
  const labels = kinds.map((kind) => kind.label);
  const dative = [...labels.slice(0, -1), kinds.at(-1)!.dative].join("/");
  return { evidence: words.join(", "), kinds: labels, dative };
}

export function requestedPassengersFromText(text: string): RequestedPassenger[] {
  const parsed = parsePassengerText(text);
  return parsed.unsupported ? [] : parsed.passengers;
}

/**
 * The evidence covers (nearly) every word of the message that is not identity (a trip, place or
 * hotel name) or a generic travel word: it isolates no sub-question beside what the message asks.
 */
function quotesWholeMessage(evidence: string, text: string, identity: string[] = []): boolean {
  const identityWords = new Set(identity.flatMap((phrase) => normText(phrase).split(/\s+/)).filter((word) => word.length > 1));
  const isIdentity = (word: string) => identityWords.has(word) || [...identityWords].some((name) => name.length >= 4 && word.length > name.length && word.startsWith(name));
  // Topic words stay: "хүүхдийн клуб байдаг уу" beside "үнэ хэд вэ" is still a separate question.
  const words = (value: string) => normText(value).split(/\s+/)
    .filter((word) => word.length > 1 && !isIdentity(word) && !GENERIC_ROUTE_WORDS.has(word) && !/^(?:аял|ayl|ayal)/u.test(word));
  const message = words(text);
  if (!message.length) return false;
  const quoted = new Set(words(evidence));
  return message.filter((word) => quoted.has(word)).length >= Math.ceil(message.length * 0.8);
}

const DAY_OF_PROGRAMME = /(?<![\d.,/-])(\d{1,2})\s*(?:-?р|-?r|дахь|дэх|dahi|dugaar|дугаар)\s*(?:өдөр|өдрийн|udur|odor|udriin)(?!\p{L})/iu;

/** «Хүүхдийн насны хязгаар», «huuhdiin nasnii hyazgaar». */
export const CHILD_AGE_LIMIT = /(?:хүүх|huuh)\p{L}*\s+(?:нас|nas)\p{L}*\s+(?:хязгаар|hya?zgaar)/iu;

/** "50 хүн", "12 hun": ten to 999 people, counted as one group (not priced as separate adults). */
function groupSizeOf(text: string): number | null {
  const match = /(?<![\d.,-])(\d{2,3})\s*(?:хүн|hun|hvn)(?:ий|ii)?(?!\p{L})/iu.exec(text);
  const count = match ? Number(match[1]) : 0;
  return count >= 10 && count <= 999 ? count : null;
}

function programPreference(text: string): TripRequest["packagePreference"] {
  const normalized = normText(text);
  if (/хөтөлбөргүй|(?:чөлөөт|ch[uo]l[uo]+t)\s+(?:аялал|багц|хувилбар|a[iy]a?lal|bagts?|huvilbar)|hutulburgui|hotolborgui|without\s+(?:a\s+)?(?:program|itinerary)/i.test(normalized)) return "without_program";
  if (/хөтөлбөртэй|hutulburtei|hotolbortei|with\s+(?:a\s+)?(?:program|itinerary)/i.test(normalized)) return "with_program";
  return undefined;
}

/** One topic set is reused by the answer planner and legacy fallbacks. */
export function buildTripRequest(text: string, trips: TravelTrip[], understanding?: Partial<Understanding>, now = new Date()): TripRequest {
  const turn = stripTripNamesForIntent(text, trips);
  const topics = new Set<TripTopic>(understanding?.topics || []);
  const asksIncludes = hasIncludedInPriceIntent(turn);
  const priceTurn = turn.replace(/(?<!\d)\d{1,2}\s*(?:-?р\s*)?сар(?:ын|д)(?!\p{L})/giu, " ");
  // "<feature> багтсан үнэ", "<feature> included price" ask the price of the trip that includes
  // the feature; the inclusion word describes the trip and must not drop the price.
  const featurePrice = /(?:багтсан|bagtsan|орсон|orson|included|including)\s+(?:аяллын\s+|ayalliin\s+|aylliin\s+|trip\s+|tour\s+)?(?:үнэ|une|vne|price|cost)/i.test(turn);
  if (hasPriceIntent(priceTurn) && (!asksIncludes || featurePrice || /үнэ.{0,12}хэд|хэд.{0,12}үнэ|хэдэн\s*төг|(?:price|cost|une|vne).{0,12}(?:how|hed)/i.test(turn))) topics.add("price");
  // «Хүүхдийн насны хязгаар ямар байна?» (an ad's stock question): the child fares with their ages.
  if (CHILD_AGE_LIMIT.test(turn)) topics.add("price");
  // "Урьдчилгаа хэд вэ" asks the deposit, not the trip price; "хэд вэ" alone made it a price question
  // and the customer got the full fare card instead of an answer about the deposit.
  if (/урьдчилгаа|deposit|uridchilgaa/i.test(turn) && !/үнэ|une|price|төгрөг/i.test(turn)) topics.delete("price");
  if (hasDurationIntent(turn)) topics.add("duration");
  if (hasScheduleIntent(turn)) topics.add("dates");
  if (asksIncludes) topics.add("includes");
  const patterns: Array<[TripTopic, RegExp]> = [
    ["availability", /суудал|дүүрсэн|сул|боломжтой|байгаа\s*юу|байна\s*уу|available|seat|suudal/i],
    ["hotel", /буудал|hotel|buudal|\d\s*(?:од|od)|одтой/i],
    ["transport", /нислэг|онгоц|газраар|автобус|галт\s*тэрэг|nisleg|flight|transport/i],
    ["program", /х[аөо][тд][өо]лб[өо]р|hutulbur|hudulbur|program|itinerary/i],
    ["booking_terms", /виз|паспорт|урьдчилгаа|цуца?л|буцаалт|бичиг\s*баримт|үлдэгд|(?:хэзээ|хэдийд)\s+төл|visa|deposit|cancel|(?:^|[^a-z])viz(?:[^a-z]|$)|uridchilgaa|urdchilgaa|pasport|bichig\s*barimt|tsutsa?l|butsaalt|uldegd|hezee\s+tul/i],
    ["weather", /цаг\s*агаар|weather|tsag\s*agaar|хүйтэн|дулаан/i],
    ["photos", /зураг|photo|zurag/i],
    ["comparison", /харьцуул|ялгаа|compare/i],
    ["budget", /хамгийн\s*хямд|төсөв|budget|cheapest/i],
    ["discount", /хямдрал|discount|promo|хөнгөлөлт|hyamdral|hiamdral|hymdral|hamdral|hungulult|hungulolt|hongolol/i],
    // Latin-typed follow-ups ("hezee garah ve", "hool bagtsan uu") and the meeting point / solo
    // traveller questions found no topic and fell to silence when the model was not consulted.
    ["dates", /hezee|garah\s*(?:udur|odor|ognoo)|ogno|хэзээ|огноо/i],
    ["duration", /hed\s*honog|honog|hugatsaa/i],
    ["includes", /bagts(?=[a-z]|\s+(?:uu|yu)\b)|hool|orson\s*(?:uu|yu)|single/i],
    ["program", /hotolbor|xutulbur|hutulbr|цуглах|уулзах|tsuglah|uulzah|marshrut|маршрут/i],
    // "3 дахь өдөр юу хийх вэ", "3 dahi udur": one day of the programme (held-out 2026-11-02).
    ["program", DAY_OF_PROGRAMME],
    ["availability", /\b(?:bga|bgaa|bn\s*uu|bnu|baigaa)\b/i],
  ];
  for (const [topic, pattern] of patterns) if (pattern.test(turn)) topics.add(topic);
  // «Ганцаараа явж болох уу»: the single-room lines, and only when nothing else is asked (live 12-29).
  if (!topics.size && asksAboutGoingAlone(turn)) topics.add("includes");
  // "Үлдэгдлээ хэзээ төлөх вэ" asks WHEN TO PAY, not when the trip departs (held-out 2026-11-02).
  if (/(?:хэзээ|хэдийд|hezee)\s+(?:төл|tul)|үлдэгд|uldegd/iu.test(turn)) { topics.delete("dates"); topics.delete("price"); }
  // "бээжин шууд нислэгтэй аялал" names the trip by its kind; it does not ask how one
  // travels. Read as a transport question it got only "Шууд нислэгтэй аялал." (2026-10-18).
  // Transport is the question only when the message asks something.
  if (!/[?？]|(?:^|[^\p{L}])(?:уу|үү|юу|юү|вэ|бэ|yu|uu|ve|be|vee|ямар|хэд\p{L}*|хэзээ|яаж|хэрхэн|эсэх|how|what|which|when|does|is)(?:[^\p{L}]|$)/iu.test(turn)) topics.delete("transport");
  // "1 сая төгрөгөөр болох уу": a bargain, not a transport question. The answer is the real fare
  // and what the data says about discounts (nothing → said so), never a negotiated figure.
  if (/(?<!\d)\d+(?:[.,]\d+)?\s*(?:сая|saya|мянга|myanga)?\s*(?:төгрөг\p{L}*|tugrug\p{L}*|tugrog\p{L}*|тугрик\p{L}*|₮|mnt)\s*(?:болох|болно|boloh|bolno|bolh|авч|avch|өгч|ugch|хийж|hiij|явж|yavj|явах|yavah)/iu.test(turn)) {
    topics.add("price");
    topics.add("discount");
    topics.delete("transport");
  }
  // Model fields supplement the customer's words; they never replace an
  // independently readable constraint or turn a span into one departure.
  const requestedRange = resolveRequestedRange(turn, now);
  const calendarScope = requestedDepartureScope(turn, now);
  const requestedDates = calendarScope?.kind === "dates" && calendarScope.dates.length > 1 ? calendarScope.dates : undefined;
  // "11 сарын 1-ээс хойш": a start date, not that single day (travelDates fromDateOnward).
  const onward = !requestedRange && calendarScope?.kind === "range" ? calendarScope : null;
  const explicitDate = requestedRange || requestedDates || onward ? null : resolveRequestedDate(turn, now)?.ymd || null;
  const requestedMonth = requestedRange || explicitDate || onward ? null : resolveRequestedMonth(turn, now);
  const date = explicitDate;
  const range: [string, string] | null = requestedRange && requestedRange !== "unsupported"
    ? [requestedRange.startYmd, requestedRange.endYmd]
    : onward ? [onward.startYmd, onward.endYmd] : null;
  if (date) topics.add("availability");
  const passengerText = parsePassengerText(turn, now);
  const explicitPassengers = passengerText.unsupported ? [] : passengerText.passengers;
  const passengerLanguage = /том\s*хүн|хүүх|нярай|настай|насны|сартай|tom\s*hun|huuhe|nyarai|nas(?:tai)?|adult|child|infant|years?\s*old|months?\s*old/i.test(turn);
  const passengers = explicitPassengers.length ? explicitPassengers : passengerLanguage && !passengerText.unsupported ? parseRequestedPassengers(understanding?.passengers) : [];
  if (passengers.length) topics.add("price");
  const hotels = [...new Set(trips.flatMap((trip) => [trip.hotel, ...normalizeTripOffers(trip, now).map((offer) => offer.hotel)]).filter((hotel): hotel is string => Boolean(hotel && hotel.length >= 3)))];
  const mentions = (value: string) => {
    const normalized = normText(value);
    const phonetic = phoneticLatinText(value);
    return normalized.length >= 3 && (normText(turn).includes(normalized)
      || phonetic.length >= 3 && phoneticLatinText(turn).includes(phonetic));
  };
  // "Norvel Grand" names the hotel sold as "Norvel Grand 5*": the star rating is not part of
  // what customers type, so the name is matched without it (dev evaluation 2026-11-02).
  const hotelKey = (hotel: string) => normText(hotel).replace(/(?:^|\s)\d\s*(?:\*|од(?:той|ны)?|star\w*)(?=\s|$)/giu, " ").replace(/\*/g, " ").replace(/\s+/g, " ").trim();
  // «5* буудал» without its stars is the word «буудал»: every hotel question "named" that hotel, so the trip in hand
  // (whose own line says «5 одтой зочид буудал») had no hotel to answer with and the customer got silence (12-12).
  const mentionsHotel = (hotel: string) => mentions(hotel) || (hotelKey(hotel).length >= 4 && namesAHotel(hotelKey(hotel)) && mentions(hotelKey(hotel)));
  const namedHotels = hotels.filter(mentionsHotel).sort((a, b) => b.length - a.length);
  const distinctHotels = namedHotels.filter(hotel => !namedHotels.some(other => other !== hotel && hotelKey(other).includes(hotelKey(hotel))));
  // The model's hotel reading is kept only as the catalogue's own name for it, and only when the
  // customer actually wrote it.
  const modelHotel = understanding?.hotel && mentions(understanding.hotel)
    ? hotels.filter((candidate) => hotelKey(candidate) === hotelKey(understanding.hotel!) || hotelKey(candidate).includes(hotelKey(understanding.hotel!)))
    : [];
  const hotel = distinctHotels.length === 1 ? distinctHotels[0] : distinctHotels.length ? null
    : modelHotel.length === 1 ? modelHotel[0] : null;
  if (hotel) { topics.add("hotel"); topics.add("price"); }
  const month = requestedMonth?.month || null;
  const clock = new Date(now.getTime() + 8 * 3_600_000);
  const explicitYear = /(?<!\d)(20\d{2})(?!\d)/.exec(turn);
  const year = explicitYear ? Number(explicitYear[1]) : requestedMonth?.year
    || (month ? clock.getUTCFullYear() + (month < clock.getUTCMonth() + 1 ? 1 : 0) : null);
  const lodging = lodgingPreferenceFromText(turn);
  // The model may file the lodging preference as an unsupported fact; it is a preference for
  // staff, not a question that silences the rest of the answer.
  // A model-proposed "unsupported" fact whose evidence is the whole message, when the customer's
  // own words already name a topic the data answers ("kaldor viz heregtei yu" → visa), is the
  // model not recognising the topic, not a separate question: it silenced answerable visa,
  // documents and hotel questions (live evaluation 2026-11-02). A fact quoting PART of the
  // message (a sub-question beside the recognised ones) still stands.
  // Held-out evaluation, same day: the model also quotes the question part alone ("pasport
  // heregtei yu" without the trip name, "гала оройн зоог багтсан уу"), and files hotel words
  // that name no property ("Норвел Inn буудалтай нь" as connectivity). So identity words (trip
  // names, aliases, places, hotels) and filler are left out of the comparison, and a hotel
  // property is kept only when code finds that property's own word in the evidence.
  const ownTopics = understanding ? buildTripRequest(text, trips, undefined, now).topics : [];
  const identity = [...trips.flatMap((trip) => [trip.route_name, ...(Array.isArray(trip.extra?.aliases) ? trip.extra.aliases.filter((alias): alias is string => typeof alias === "string") : []),
    ...(Array.isArray(trip.extra?.destinations) ? trip.extra.destinations.filter((place): place is string => typeof place === "string") : [])]), ...hotels];
  const modelFacts = parseRequestedFacts(understanding?.requestedFacts, text).filter((fact) => {
    if (fact.field.startsWith("hotel.")) {
      return requestedFactsFromText(fact.evidence, { ignoredPhrases: identity, hotelContext: true }).some((own) => own.field === fact.field);
    }
    return !(ownTopics.length && quotesWholeMessage(fact.evidence, text, identity));
  });
  const requestedFacts = [...new Map([
    ...modelFacts,
    ...requestedFactsFromText(text, { ignoredPhrases: [...trips.map(trip => trip.route_name), ...hotels], hotelContext: topics.has("hotel") || Boolean(hotel) }),
  ].filter(fact => !(lodging && lodgingPreferenceFromText(fact.evidence)))
    .map(fact => [`${fact.field}:${normText(fact.evidence)}`, fact])).values()];
  // A date window is itself the question when nothing else is asked ("Хүүхдийн амралт
  // 11.1-с эхлэх гээд бдаг"): answer with the departures inside it.
  if (!topics.size && (range || requestedDates || month)) topics.add("dates");
  const packages = [...new Set(trips.flatMap(trip => normalizeTripOffers(trip, now).map(offer => offer.packageId)).filter((value): value is string => Boolean(value)))];
  // «Хөтөлбөртэй» is a package choice only where a trip sells packages (Хөтөлбөртэй / Хөтөлбөргүй). Where none does it is
  // the word of a trip's own title ("…хотуудын хөтөлбөртэй аялал"): live 12-05 «1-7 hutulburtei ayalal» was handed to
  // staff, the customer got nothing.
  const programWord = programPreference(turn);
  if (programWord) {
    topics.add("price");
    if (!/явуул|үзэх|бүтэн|өдөр\s*бүр|send|show|full|day.by.day/i.test(turn)) topics.delete("program");
  }
  // A request for the programme-free variant of a trip that has none is still a miss for staff; the programme itself is no choice.
  const packagePreference = packages.length || programWord === "without_program" ? programWord : undefined;
  const namedPackages = packages.filter(mentions);
  const matchingPackages = packagePreference ? packages.filter(value => programPreference(value) === packagePreference) : [];
  const selectedPackage = namedPackages.length === 1 ? namedPackages[0]
    : matchingPackages.length === 1 ? matchingPackages[0]
      // The model's package reading counts only when it is one the catalogue sells: an invented
      // package name made the planner look for a package that does not exist (dev 2026-11-02).
      : understanding?.package && mentions(understanding.package) && packages.some((value) => normText(value) === normText(understanding.package!)) ? understanding.package : null;
  return {
    topics: [...topics], date, range, hotel,
    package: selectedPackage, ...(packagePreference ? { packagePreference } : {}),
    passengers, days: queryRequestsDurationDays(turn), month, year, requestedFacts,
    ...(requestedDates ? { dates: requestedDates } : {}),
    ...(lodging ? { lodging } : {}),
    ...(groupSizeOf(turn) ? { groupSize: groupSizeOf(turn)! } : {}),
    ...(DAY_OF_PROGRAMME.exec(turn) ? { itineraryDay: Number(DAY_OF_PROGRAMME.exec(turn)![1]) } : {}),
    transport: queryWantsLandFlightCombo(turn) ? "land_flight" : queryWantsDirectFlight(turn) ? "direct_flight"
      : queryWantsLandOnlyEnhanced(turn) ? "land" : /усан\s*онгоц|круз|cruise/i.test(turn) ? "cruise" : null,
    ...(requestedRange === "unsupported" || calendarScope?.kind === "unsupported" ? { unsupportedDateWindow: true } : {}),
    ...(passengerText.unsupported ? { unsupportedPassengerSelection: true } : {}),
    ...(passengers.length && passengers.every(passenger => passenger.age !== undefined)
      && !/том\s*хүн|(?:^|[^\p{L}])том(?:[^\p{L}]|$)|adult|tom\s*hun/iu.test(turn) ? { passengerAgeFollowup: true } : {}),
    ...(passengers.length && /зөвхөн|zuvhun|zovhon|хүүхэдгүй|huuhedgui|\bonly\b|\bjust\b/iu.test(turn) ? { passengersExclusive: true } : {}),
    ...(passengers.length && /одоо|odoo|болсон|bolson|нэмэгд|nemegd|хасагд|hasagd|\bnow\b|instead/iu.test(turn) ? { passengersUpdate: true } : {}),
  };
}

/**
 * «2014» after «12 настай»: the birth year of a child already in the party, not a new party. Null unless every year fits a
 * child of that age (or a year younger, the birthday still to come) whose year was not known.
 */
function withBirthYears(party: RequestedPassenger[], supplied: RequestedPassenger[]): RequestedPassenger[] | null {
  if (!party.length || !supplied.length || supplied.some((row) => row.birthYear === undefined)) return null;
  let rows = party;
  for (const [index, child] of supplied.entries()) {
    // Routing and the answer both merge the same turn: a year already written down (once per twin) is that merge.
    const known = party.reduce((sum, row) => sum + (row.birthYear === child.birthYear ? row.count : 0), 0);
    if (supplied.slice(0, index).filter((row) => row.birthYear === child.birthYear).length < known) continue;
    const at = rows.findIndex((row) => row.birthYear === undefined && row.ageUnit !== "month" && (row.age === child.age || row.age === child.age! - 1));
    if (at < 0) return null;
    const { count, ...row } = rows[at];
    rows = [...rows.slice(0, at), ...(count > 1 ? [{ ...row, count: count - 1 }] : []), { ...row, count: 1, birthYear: child.birthYear }, ...rows.slice(at + 1)];
  }
  return rows;
}

/**
 * `carry`: what the customer stated before this trip (constraintLedger.ts) — the party and the window
 * belong to the customer, not to one trip, so a trip that is new to the selection starts from them.
 * Absent or null, the merge is exactly the selection's own.
 */
export function mergeTripSelection(tripId: string, request: TripRequest, previous: TripSelection | null,
  carry?: { passengers: RequestedPassenger[]; dateScope: TripDateScope | null } | null): TripSelection {
  const same = previous?.tripId === tripId ? previous : null;
  const party = same ?? (carry ? { passengers: carry.passengers, ...(carry.dateScope ? { dateScope: carry.dateScope } : {}) } : null);
  const suppliedKinds = new Set(request.passengers.map((passenger) => passenger.kind));
  // Several groups ("2 том хүн 1 хүүхэд") or "зөвхөн" restate the party. Adults are kept
  // with the earlier children when they complete a party of minors (the answer to "Хэдэн
  // том хүн явах вэ?") or the message says it changes one count ("Одоо 3 том хүн"); both
  // used to drop the children (live replay 2026-10-30). Otherwise adults restate it.
  // A child old enough for the adult fare («14 настай») is not the grown-up who was still to be counted (live 12-26).
  const isTeen = (passenger: RequestedPassenger) => passenger.kind === "adult" && passenger.age !== undefined && passenger.age < 18;
  const previousHasAdults = Boolean(party?.passengers.some((passenger) => passenger.kind === "adult" && !isTeen(passenger)));
  const keepsOthers = !request.passengersExclusive && (!suppliedKinds.has("adult")
    || (request.passengers.length === 1 && (Boolean(request.passengersUpdate) || !previousHasAdults)));
  // Routing and the answer plan both merge the same turn: a selection that already holds
  // this single update is that merge, not an earlier party to restate.
  // The same holds for ages just added to the children («15, 12, 8 настай» after «1 том 3 хүүхэд», live 12-26: read a
  // second time, the 15- and 12-year-olds, who pay the adult fare, replaced the adult and the bot asked how many adults go).
  const agesMerged = Boolean(same && request.passengerAgeFollowup && request.passengers.length > 1 && same.passengers.length > request.passengers.length
    && request.passengers.every((passenger) => same.passengers.some((row) => row.kind === passenger.kind && row.age === passenger.age)));
  const alreadyMerged = agesMerged || request.passengers.length === 1 && !request.passengersExclusive && Boolean(party?.passengers.some((passenger) =>
    passenger.kind === request.passengers[0].kind && passenger.count === request.passengers[0].count && passenger.age === request.passengers[0].age));
  const dated = withBirthYears(party?.passengers || [], request.passengers);
  let passengers = dated ?? (request.passengers.length
    ? alreadyMerged ? party!.passengers
    : keepsOthers
      ? [...(party?.passengers || []).filter((passenger) => !suppliedKinds.has(passenger.kind)
        || isTeen(passenger) && request.passengers.every((row) => row.age === undefined)), ...request.passengers]
      : request.passengers
    : party?.passengers || []);
  // An answer to the child-age question refines the existing people even if
  // the supplied age moves them into another fare category.
  if (same && !dated && !alreadyMerged && request.passengerAgeFollowup && request.passengers.length && request.passengers.every(passenger => passenger.age !== undefined)) {
    const waiting = same.passengers.filter(passenger => passenger.kind !== "adult" && passenger.age === undefined);
    const waitingCount = waiting.reduce((count, passenger) => count + passenger.count, 0);
    const suppliedCount = request.passengers.reduce((count, passenger) => count + passenger.count, 0);
    if (waitingCount >= suppliedCount) {
      const slots = same.passengers.map(passenger => ({ passenger, remaining: passenger.count }));
      for (const supplied of request.passengers) {
        let remaining = supplied.count;
        const preferredKind = supplied.kind === "adult" ? "child" : supplied.kind;
        const candidates = slots.filter(slot => slot.passenger.kind !== "adult" && slot.passenger.age === undefined)
          .sort((left, right) => Number(right.passenger.kind === preferredKind) - Number(left.passenger.kind === preferredKind));
        for (const slot of candidates) {
          const filled = Math.min(remaining, slot.remaining);
          slot.remaining -= filled;
          remaining -= filled;
        }
      }
      const retained = slots.flatMap(slot => slot.remaining ? [{ ...slot.passenger, count: slot.remaining }] : []);
      passengers = [...retained, ...request.passengers];
    }
  }
  const dateScope = request.date ? undefined : request.range || request.month || request.year || request.dates
    ? { month: request.month, year: request.year, range: request.range || null, ...(request.dates ? { dates: request.dates } : {}) } : party?.dateScope;
  return {
    tripId, date: request.date || (request.range || request.dates && same?.date && !request.dates.includes(same.date) || request.month && same?.date
      && (Number(same.date.slice(5, 7)) !== request.month || request.year && Number(same.date.slice(0, 4)) !== request.year)
      ? null : same?.date || null),
    hotel: request.hotel || same?.hotel || null,
    package: request.package || (request.packagePreference || request.hotel && request.hotel !== same?.hotel ? null : same?.package || null),
    passengers,
    ...(dateScope ? { dateScope } : {}),
  };
}
