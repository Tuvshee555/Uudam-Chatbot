/**
 * One typed line of a phone call → the request it carries and the call state after it.
 *
 * The caller types shorthand: "12/30 <place>", "2+1", "2 adults 1 kid", "3 сард". The date, party, hotel and topic are
 * read by buildTripRequest, the very reader the bot uses on customers' messages; this file only adds the phone-call
 * shorthand in front of it ("2+1", "kid", "pax") and keeps the call's state between lines.
 */
import { typedNameWords } from "../endedTrip";
import { normText, phoneticLatinText } from "../travelTextNorm";
import { mergeTripSelection, parseRequestedPassengers, type TripRequest } from "../tripRequest";
import { EMPTY_CALL_STATE, type CallState } from "./types";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const CHILD_WORDS = /хүүх|huuh|child|нярай|nyarai|infant|baby|babies/iu;

/** "2+1" is two adults and a child, "2+1+1" adds an infant; "kid", "pax" and "хүүх" are read as the words the parser knows. */
export function normalizeShorthand(raw: string): string {
  let text = String(raw ?? "").normalize("NFKC");
  const plus = /(?<![\d./,:+-])(\d{1,2})\s*\+\s*(\d{1,2})(?:\s*\+\s*(\d{1,2}))?(?![\d./,:+-])/.exec(text);
  if (plus && !CHILD_WORDS.test(text)) {
    const [whole, adults, children, infants] = plus;
    text = text.replace(whole, `${adults} том ${children} хүүхэд${infants ? ` ${infants} нярай` : ""}`);
  }
  return text
    .replace(/(?<![\p{L}])(?:kids?|children)(?![\p{L}])/giu, "child")
    .replace(/(?<![\p{L}])(?:babies|baby|inf)(?![\p{L}])/giu, "infant")
    .replace(/(?<![\p{L}])(?:nyarai|nyaray|nyaraid|nyalh|nyarain)(?![\p{L}])/giu, "нярай")
    .replace(/(\d)\s*(?:pax|ppl|people|persons?)(?![\p{L}])/giu, "$1 хүн")
    .replace(/хүүх(?![\p{L}])/giu, "хүүхэд");
}

/** Words that name what is asked or who travels, never a place ("үнэ", "visa", "huuhed"). */
const NOT_A_PLACE = new RegExp(`^(?:${[
  "tom", "том", "hun", "хүн", "huuhed", "huuhd", "huuhdiin", "хүүхэд", "хүүхдийн", "child", "children", "adult", "adults", "infant", "infants", "nyarai", "nyaray", "нярай", "pax",
  "nas", "нас", "настай", "nastai", "sar", "sard", "sariin", "сар", "сард", "сарын", "udur", "өдөр", "honog", "хоног", "hotel", "буудал", "buudal", "package", "багц",
  "price", "prices", "une", "uneer", "үнэ", "үнэтэй", "total", "нийт", "niit", "ayal", "аялал", "ayalal", "trip", "tour", "тур",
  "visa", "viz", "виз", "passport", "pasport", "паспорт", "deposit", "uridchilgaa", "urdchilgaa", "урьдчилгаа", "payment", "tulbur", "төлбөр", "cancel", "цуцлах",
  "discount", "hyamdral", "хямдрал", "cheap", "cheapest", "budget", "tusuv", "төсөв", "program", "hutulbur", "хөтөлбөр", "itinerary", "weather", "flight", "nisleg", "нислэг",
  "seat", "seats", "suudal", "суудал", "available", "photo", "zurag", "зураг", "compare", "includes", "included", "food", "meal", "hool", "хоол",
  "date", "dates", "ognoo", "огноо", "when", "hezee", "хэзээ", "cost", "how", "much", "hed", "хэд", "baigaa", "байгаа", "baina", "байна",
].join("|")})$`, "iu");

/** The words of the line that could name a trip: what is left after dates, party, hotel and topic words are taken out. */
export function callNameWords(text: string, request: TripRequest): string[] {
  const hotel = request.hotel ? `${normText(request.hotel)} ${phoneticLatinText(request.hotel)}` : "";
  return typedNameWords(normalizeShorthand(text)).filter((word) => !NOT_A_PLACE.test(word) && !(hotel && (hotel.includes(word) || hotel.includes(phoneticLatinText(word)))));
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : null);

/** The state a browser sends back is only a hint: every field is checked before it is used. */
export function sanitizeCallState(input: Partial<CallState> | null | undefined): CallState {
  const raw = (input && typeof input === "object" ? input : {}) as Partial<CallState>;
  const window = raw.window && typeof raw.window === "object" ? raw.window : null;
  const month = window && Number.isInteger(window.month) && window.month! >= 1 && window.month! <= 12 ? window.month : null;
  const year = window && Number.isInteger(window.year) && window.year! >= 2000 && window.year! <= 2200 ? window.year : null;
  const range = window?.range && Array.isArray(window.range) && window.range.length === 2 && window.range.every((value) => typeof value === "string" && ISO.test(value))
    ? [window.range[0], window.range[1]] as [string, string] : null;
  const groupSize = Number.isInteger(raw.groupSize) && raw.groupSize! >= 10 && raw.groupSize! <= 1000 ? raw.groupSize! : null;
  return {
    ...EMPTY_CALL_STATE,
    tripId: text(raw.tripId),
    candidateIds: Array.isArray(raw.candidateIds) ? raw.candidateIds.map(text).filter((id): id is string => Boolean(id)).slice(0, 8) : [],
    date: typeof raw.date === "string" && ISO.test(raw.date) ? raw.date : null,
    window: month || year || range ? { month: month ?? null, year: year ?? null, range } : null,
    passengers: parseRequestedPassengers(raw.passengers),
    hotel: text(raw.hotel),
    package: text(raw.package),
    groupSize,
  };
}

/**
 * The call state after one line. The party and the day belong to the customer, not to one trip, so they stay when
 * the caller moves to another trip; the hotel and the package belong to a trip and are cleared with it.
 */
export function applyCallLine(previous: CallState, request: TripRequest, trip: { tripId: string | null; candidateIds: string[] }): CallState {
  // mergeTripSelection already knows how a party is restated or changed ("2 том", "одоо 3 том", "зөвхөн 2 том"); a fixed id
  // makes it treat every line as the same call so only the party, hotel and package are merged by it.
  const merged = mergeTripSelection("call", request, {
    tripId: "call", date: previous.date, hotel: previous.hotel, package: previous.package, passengers: previous.passengers,
  }, null);
  const tripChanged = trip.tripId !== previous.tripId;
  const namesDay = Boolean(request.date);
  const namesWindow = !namesDay && Boolean(request.range || request.month || (request.dates && request.dates.length > 1));
  const dates = request.dates ? [...request.dates].sort() : [];
  const window: CallState["window"] = namesDay ? null
    : namesWindow ? { month: request.month, year: request.year, range: request.range || (dates.length > 1 ? [dates[0], dates[dates.length - 1]] : null) }
      : previous.window;
  return {
    tripId: trip.tripId,
    candidateIds: trip.candidateIds,
    date: namesDay ? request.date : namesWindow ? null : previous.date,
    window,
    passengers: merged.passengers,
    hotel: tripChanged ? request.hotel : merged.hotel,
    package: tripChanged ? request.package : merged.package,
    groupSize: request.groupSize && request.groupSize >= 10 ? request.groupSize : previous.groupSize,
  };
}
