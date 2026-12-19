/**
 * Which trips an ad sells, read from the words on its picture and in its title. Meta cuts the title off («ШИНЭ ОНОО …
 * УГТААРАЙ!») and keeps the post's text to itself, but the picture prints what the customer saw: the place, the day and
 * the price. Two trips to one island share every word, so the fares and days decide, never the name alone.
 * No model decides here: what the picture says is compared with the trips' own places, departures and fares.
 */
import { skeleton } from "./placeDidYouMean";
import { tripDays } from "./returnDate";
import { upcomingDepartures } from "./tripFareBlock";
import { normalizeTripOffers } from "./tripOffers";
import type { TravelTrip } from "./travelTypes";

export type AdMatch = {
  trips: TravelTrip[];
  /** The one trip the ad sells, or the several it lists. */
  kind: "one" | "several";
  /** The picture prints an adult fare the trip no longer sells: staff should see it. */
  priceDiffers: boolean;
};

const MAX_TRIPS = 16;

/** «3,690,000₮», «3.690.000», «890000»: every fare printed on the ad. */
export function adPrices(text: string): number[] {
  return [...new Set([...text.matchAll(/(?<![\d.,])(\d{1,2}(?:[ ,.']\d{3}){2}|\d{3}[,.']\d{3}|\d{6,8})(?![\d]|[.,']\d)/gu)]
    .map((match) => Number(match[1].replace(/\D/g, ""))).filter((amount) => amount >= 400_000 && amount <= 60_000_000))];
}

/** Month and day of every date printed on the ad: «12/25», «2026.12.25», «12 сарын 27», «12-р сарын 07, 14». */
export function adDays(text: string): Array<{ month: number; day: number }> {
  const days: Array<{ month: number; day: number }> = [];
  const add = (month: number, day: number) => {
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && !days.some((seen) => seen.month === month && seen.day === day)) days.push({ month, day });
  };
  const rest = text
    .replace(/(?<!\d)20\d{2}\s*[./-]\s*(\d{1,2})\s*[./]\s*(\d{1,2})(?!\d)/gu, (_, month, day) => { add(Number(month), Number(day)); return " "; })
    // «2027.01-03» is a span of months, not a day.
    .replace(/(?<!\d)20\d{2}(?:\s*[./-]\s*\d{1,2}){0,2}/gu, " ")
    .replace(/(?<!\d)(\d{1,2})\s*-?\s*(?:р)?\s*сарын\s*(\d{1,2}(?:\s*[,·•&]\s*\d{1,2}(?!\s*[/.]\s*\d))*)/giu, (_, month, list) => {
      for (const day of String(list).match(/\d{1,2}/g) || []) add(Number(month), Number(day));
      return " ";
    });
  for (const match of rest.matchAll(/(?<![\d/.,])(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/]|[.,]\d)/gu)) add(Number(match[1]), Number(match[2]));
  return days;
}

/** The whole days printed on the ad («9 шөнө / 10 өдөр» → 10), or null. */
function adLength(text: string): number | null {
  const days = /(?<!\d)(\d{1,2})\s*(?:өдөр|хоног)/iu.exec(text)?.[1];
  const nights = /(?<!\d)(\d{1,2})\s*шөнө/iu.exec(text)?.[1];
  return days && nights ? Number(days) : null;
}

const words = (text: string) => text.split(/[^\p{L}\d]+/u).filter(Boolean);
const monthDay = (iso: string) => ({ month: Number(iso.slice(5, 7)), day: Number(iso.slice(8, 10)) });
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The trips' own places as one spelling each, longest first. */
function placesOf(trips: TravelTrip[]): string[] {
  const keys = new Set<string>();
  for (const trip of trips) for (const value of Array.isArray(trip.extra?.destinations) ? trip.extra.destinations : []) {
    const key = skeleton(String(value).replace(/\s+(?:хот|арал)$/iu, ""));
    if (key.length >= 4) keys.add(key);
  }
  return [...keys].sort((a, b) => b.length - a.length);
}

/** The places of `known` a text names: a word (or two words together) that starts with the place's spelling. */
function namedPlaces(text: string, known: string[]): Set<string> {
  const typed = words(text).map(skeleton);
  const heads = [...typed, ...typed.slice(1).map((word, index) => typed[index] + word)];
  return new Set(known.filter((place) => heads.some((head) => head.startsWith(place) && head.length - place.length <= 4)));
}

/** The share of the trip's own name the ad prints. */
function nameShare(trip: TravelTrip, adWords: Set<string>): number {
  const own = [...new Set(words(trip.route_name).map((word) => /^\d+$/.test(word) ? word : skeleton(word)).filter((word) => /^\d+$/.test(word) || word.length >= 3))];
  if (!own.length) return 0;
  const printed = (word: string) => /^\d+$/.test(word) ? adWords.has(word)
    : [...adWords].some((seen) => seen === word || (word.length >= 5 && seen.length >= 5 && (seen.startsWith(word.slice(0, 5)) && Math.abs(seen.length - word.length) <= 3)));
  return own.filter(printed).length / own.length;
}

/** A printed day that went by in the last two months. */
function justPassed(day: { month: number; day: number }, now: Date): boolean {
  const today = now.toISOString().slice(0, 10);
  return [now.getUTCFullYear(), now.getUTCFullYear() - 1].some((year) => {
    const iso = `${year}-${String(day.month).padStart(2, "0")}-${String(day.day).padStart(2, "0")}`;
    return iso < today && iso >= addDays(today, -60);
  });
}

/** The only entry with the highest score, or null when two share it. */
function onlyBest<T>(items: T[], score: (item: T) => number): T | null {
  const top = Math.max(...items.map(score));
  const best = items.filter((item) => score(item) === top);
  return best.length === 1 ? best[0] : null;
}

/**
 * The trips the ad sells, or null when the picture does not settle it.
 * 1. A trip to a named place that sells EVERY printed fare on the printed days is the ad's one trip.
 * 2. A table of trips: each row's place, day and fare is a trip; together they are the ad's list.
 * 3. No fare printed, or a fare that has changed since: the one trip that leaves on every printed day to the printed
 *    places with the printed length, or whose name the picture prints.
 */
export function matchAdTrips(text: string, trips: TravelTrip[], now = new Date()): AdMatch | null {
  const open = trips.filter((trip) => trip.status === "active" && upcomingDepartures(trip, now).length > 0);
  const known = placesOf(open);
  const named = namedPlaces(text, known);
  if (!open.length || !named.size) return null;
  const prices = adPrices(text);
  // An ad keeps running after its first days have passed: those say nothing about what it sells now.
  const printedDays = adDays(text);
  const days = printedDays.filter((day) => !justPassed(day, now));
  const length = adLength(text);
  const onAd = (iso: string) => days.some((day) => day.month === monthDay(iso).month && day.day === monthDay(iso).day);

  const rows = open.map((trip) => {
    const own = namedPlaces(`${trip.route_name} ${(Array.isArray(trip.extra?.destinations) ? trip.extra.destinations : []).join(" ")}`, known);
    const departures = upcomingDepartures(trip, now);
    const printed = departures.filter(onAd);
    const offers = normalizeTripOffers(trip, now);
    // The fare of the printed day is what the trip sells. The trip's plain base fare (also listed for its days) counts only
    // for a day no price row covers: there it can be a price the trip no longer has.
    const inScope = (iso: string) => !days.length || onAd(iso);
    const priceRows = (Array.isArray(trip.extra?.price_groups) ? trip.extra.price_groups : []) as Array<{ dates?: unknown; adult_price?: unknown }>;
    const rowDays = (row: { dates?: unknown }) => (Array.isArray(row.dates) ? row.dates : []).filter((date): date is string => typeof date === "string");
    const rowFareOn = (iso: string) => priceRows.filter((row) => Number(row.adult_price) > 0 && rowDays(row).includes(iso)).map((row) => Number(row.adult_price));
    const sellsOn = (offer: (typeof offers)[number], iso: string) => {
      const fares = rowFareOn(iso);
      return !fares.length || offer.fares.some((fare) => fare.kind === "adult" && fare.fare.kind === "exact" && fares.includes(fare.fare.amount));
    };
    const onDays = offers.filter((offer) => offer.dates.some((iso) => inScope(iso) && sellsOn(offer, iso)));
    const amounts = (from: typeof offers, adultOnly: boolean) => from.flatMap((offer) => offer.fares)
      .flatMap((fare) => fare.fare.kind === "exact" && (!adultOnly || fare.kind === "adult") ? [fare.fare.amount] : []);
    const selling = amounts(onDays, true).length ? onDays : offers.filter((offer) => !offer.dates.length);
    const fares = new Set(amounts(selling, false));
    const adults = new Set(amounts(selling, true));
    if (!adults.size && trip.adult_price) adults.add(trip.adult_price);
    const length = tripDays(trip);
    // A printed day is the trip's departure or the day that departure comes back («12/25 – 01/03»).
    const back = length ? printed.map((iso) => addDays(iso, length - 1)) : [];
    const explained = days.filter((day) => [...printed, ...back].some((iso) => monthDay(iso).month === day.month && monthDay(iso).day === day.day)).length;
    return {
      trip, length, explained, leaves: printed.length > 0,
      places: [...own].filter((place) => named.has(place)).length,
      sold: prices.filter((price) => fares.has(price) || adults.has(price)).length,
      adult: prices.some((price) => adults.has(price)),
    };
  }).filter((row) => row.places > 0 && (!days.length || row.leaves));
  if (!rows.length) return null;

  if (prices.length) {
    const whole = rows.filter((row) => row.adult && row.sold === prices.length);
    const one = whole.length === 1 ? whole[0] : whole.length ? onlyBest(whole, (row) => row.places * 100 + row.explained) : null;
    if (one) return { trips: [one.trip], kind: "one", priceDiffers: false };
    const table = rows.filter((row) => row.adult);
    if (prices.length >= 4 && table.length > 1) return { trips: table.slice(0, MAX_TRIPS).map((row) => row.trip), kind: "several", priceDiffers: false };
  }

  const covered = Math.max(...rows.map((row) => row.places));
  let left = rows.filter((row) => row.places === covered && (!days.length || row.explained === days.length));
  if (length && left.some((row) => row.length === length)) left = left.filter((row) => row.length === length);
  const printed = new Set(words(text).map((word) => /^\d+$/.test(word) ? word : skeleton(word)));
  const proven = days.length > 0 && left.length === 1 ? left[0]
    : left.length > 1 ? onlyBest(left, (row) => Math.round(nameShare(row.trip, printed) * 100)) : null;
  // One trip left by its days alone must also be the length printed, print its own name, or leave on three printed days.
  if (proven && (left.length === 1 ? (length !== null && proven.length === length) || days.length >= 3 || nameShare(proven.trip, printed) >= 0.6 : nameShare(proven.trip, printed) >= 0.8)) {
    return { trips: [proven.trip], kind: "one", priceDiffers: prices.length > 0 && !proven.adult };
  }
  return null;
}
