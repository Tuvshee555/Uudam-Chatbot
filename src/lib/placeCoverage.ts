/**
 * Every place the customer names must be in the trip the bot answers about.
 *
 * Live 2026-11-07: "Shanghai Janjiaje 2 hotiin aylal ni 1 sard garah" (a two-city trip: Shanghai AND
 * Zhangjiajie) picked a Beijing trip through a look-alike of the second city and ignored "Shanghai";
 * the next "Vne" quoted that trip's price. Live 2026-11-11: "жухай хайлины хөтөлбөр" (a city AND an
 * island of a trip that has ended) got the card of another trip that only shares the city.
 *
 * A trip is chosen from the customer's words only if none of the place words in those words is
 * missing from it. A place word is a word that names some OTHER catalogue trip on its own: an active
 * one, or one that has ended. An ordinary word the catalogue does not hold ("хувцас", "нөгөө") is not
 * a place here: only the catalogue decides what a place is. When a place is missing the bot does not
 * know the answer: the caller hands the turn to staff and remembers no trip.
 *
 * No place, trip or price lives here: places come from the catalogue only.
 */

import { isVerbOrFunctionWord } from "./placeLikeTokens";
import { withoutFreeWord } from "./programmeFacts";
import { isAttributeWord } from "./travelModeWords";
import { getTripNameHaystack, resolveTripFromUserMessage } from "./travelFastPathsSearch";
import { isHomeCityWord, phoneticLatinText } from "./travelTextNorm";
import type { TravelTrip } from "./travelTypes";

const MIN_PLACE_WORD = 4;

/**
 * The trip's names and the places its programme visits. An ad named four cities of an open trip, one of them only among
 * its places: the title typed back was read as an ended trip's city and got silence (live 2026-12-28).
 */
function namesAndPlaces(trip: TravelTrip): string {
  const places = (trip.extra as { destinations?: unknown } | undefined)?.destinations;
  return [getTripNameHaystack(trip), ...(Array.isArray(places) ? places.filter((place) => typeof place === "string") : [])].join(" ").toLowerCase();
}

function stemOf(word: string): string {
  return word.slice(0, Math.max(4, word.length - 3));
}

const placeWordsOf = (text: string): string[] => [...new Set(String(text || "")
  .split(/[^\p{L}]+/u)
  .map((word) => word.toLowerCase())
  // A travel mode or trip kind ("газраар", "нислэгтэй", "хосолсон") is how a trip travels, never where it
  // goes: an ended trip's own text holding "газраар" made every "<city> газраар ..." question silence.
  .filter((word) => word.length >= MIN_PLACE_WORD && !isHomeCityWord(word) && !isVerbOrFunctionWord(word) && !isAttributeWord(word)))];

/** Is `word` (any script) one of the trip's own name / alias words, case endings allowed? */
function tripHasWord(trip: TravelTrip, word: string, haystack = getTripNameHaystack(trip)): boolean {
  if (haystack.includes(stemOf(word))) return true;
  const latin = phoneticLatinText(word);
  if (latin.length < MIN_PLACE_WORD) return false;
  return phoneticLatinText(haystack).includes(stemOf(latin));
}

/**
 * Does one of the trip's own words BEGIN with `word`? Asked of ended trips, where a match makes the word a place the bot
 * does not have. Live 2026-12-26: «… аяллын талаарх мэдээлэл» ("about") was found in the middle of an ended trip's city,
 * so a question every open trip answered got silence.
 */
function tripWordBegins(trip: TravelTrip, word: string): boolean {
  const words = getTripNameHaystack(trip).split(/[^\p{L}\d]+/u);
  if (words.some((own) => own.startsWith(stemOf(word)))) return true;
  const latin = phoneticLatinText(word);
  return latin.length >= MIN_PLACE_WORD && words.some((own) => phoneticLatinText(own).startsWith(stemOf(latin)));
}

/**
 * Is `word` in the trip's own description (its website summary or source text), with the same spelling tolerance?
 * Weaker than a name word: used only to choose among trips that each miss a place («<country> <city>»: the city's trips
 * say «… <country>ын …» in their summary, the country's other trip never names the city).
 */
export function tripDescribesWord(trip: TravelTrip, word: string): boolean {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  const text = [extra.website_summary, extra.summary, trip.source_description]
    .filter((value): value is string => typeof value === "string").join(" ").toLowerCase();
  if (!text) return false;
  if (text.includes(stemOf(word))) return true;
  const latin = phoneticLatinText(word);
  return latin.length >= MIN_PLACE_WORD && phoneticLatinText(text).includes(stemOf(latin));
}

/** Is a word typed (no travel mode, no verb) that this trip's names and places do not hold? */
export function placesMissingIn(text: string, trip: TravelTrip): boolean {
  const held = namesAndPlaces(trip);
  return placeWordsOf(text).some((word) => !tripHasWord(trip, word, held));
}

/** Does `word` alone name a trip of `pool` other than `trip`? */
function namesAnotherTrip(word: string, trip: TravelTrip, pool: TravelTrip[]): boolean {
  if (!pool.length) return false;
  const alone = resolveTripFromUserMessage(word, pool, { allowLooseFallback: false, includeSoldOut: true } as never);
  if (alone.status === "verified") return alone.trip?.id !== trip.id;
  if (alone.status === "ambiguous") return alone.candidates.length > 0 && !alone.candidates.some((candidate) => candidate.id === trip.id);
  return false;
}

/**
 * The place words of `text` the trip does not have. Empty = the trip covers every place named.
 * `trips` is the active catalogue; `endedTrips` (archived, loaded only when a word is left unexplained)
 * lets a place that only an ended trip holds count too.
 */
export async function placesMissingFromTrip(text: string, trip: TravelTrip, trips: TravelTrip[],
  endedTrips?: () => Promise<TravelTrip[]>): Promise<string[]> {
  // «Чөлөөт» is how one travels, never a place the trip lacks.
  const words = placeWordsOf(withoutFreeWord(text) ?? text).filter((word) => !tripHasWord(trip, word, namesAndPlaces(trip)));
  if (!words.length) return [];
  const missing = words.filter((word) => namesAnotherTrip(word, trip, trips));
  const unexplained = words.filter((word) => !missing.includes(word) && !trips.some((other) => tripHasWord(other, word)));
  if (unexplained.length && endedTrips) {
    const ended = await endedTrips().catch(() => [] as TravelTrip[]);
    for (const word of unexplained) if (ended.some((other) => other.id !== trip.id && tripWordBegins(other, word))) missing.push(word);
  }
  return missing;
}
