/**
 * «<Улс> аялал байна уу», «<улс> улсад аялах хөтөлбөр байгаа юу»: a country several open trips go to, with no city and no
 * day. No trip carries the country in its name, so the question met silence (chats of 12-22..28). It is answered with the
 * question a consultant asks back: which city, which month. The countries come from the trips' own places.
 */
import { BOOKING_WEBSITE_URL } from "./bookingWebsite";
import { withoutFreeWord } from "./programmeFacts";
import type { ReadyReply } from "./listFollowUps";
import { editWithin } from "./catalogue/intent";
import { CITY_COUNT } from "./placeLikeTokens";
import { isGenericTripRequest } from "./travelFastPathsSearch";
import { requestedDepartureScope } from "./travelDates";
import { phoneticLatinText } from "./travelTextNorm";
import type { TravelTrip } from "./travelTypes";
import { upcomingDepartures } from "./tripFareBlock";

/** Fewer trips than this is a handful of places, not «which city». */
const MIN_TRIPS = 3;
/** A case ending after the country's name: «…ын», «… руу», «…ад», «…аас». */
const MAX_ENDING = 4;
/** A shorter name with a letter off is another word. */
const MIN_SLIPPED = 6;
/** More trips than this in one country are asked about, not listed. */
const MAX_LISTED = 8;
const COUNTRY_WORD = /(?<!\p{L})(?:улс\p{L}*|uls\p{L}*)/giu;

/** The countries one open trip goes to; none for a trip with no departure left. */
function countriesOfTrip(trip: TravelTrip, now: Date): Set<string> {
  if (trip.status !== "active" || !upcomingDepartures(trip, now).length) return new Set();
  const places = (trip.extra as { website_details?: { weather?: { places?: Array<{ country?: unknown }> } } } | undefined)?.website_details?.weather?.places;
  return new Set((Array.isArray(places) ? places : []).map((place) => place?.country)
    .filter((name): name is string => typeof name === "string" && name.trim().length >= 4).map((name) => name.trim()));
}

function countriesOf(trips: TravelTrip[], now: Date): string[] {
  const count = new Map<string, number>();
  for (const trip of trips) for (const name of countriesOfTrip(trip, now)) count.set(name, (count.get(name) ?? 0) + 1);
  return [...count].filter(([, trips]) => trips >= MIN_TRIPS).map(([name]) => name);
}

/** «Вьетнам» typed «vietnam», «vitnam», «vetnamiin»: the sound of the name, one letter off for a long name, then an ending. */
function isCountryWord(word: string, sound: string): boolean {
  const typed = phoneticLatinText(word).replace(/[iy]e/g, "e");
  if (typed.startsWith(sound)) return typed.length - sound.length <= MAX_ENDING;
  if (sound.length < MIN_SLIPPED || typed.slice(0, 1) !== sound.slice(0, 1)) return false;
  return typed.length >= sound.length && typed.length - sound.length <= MAX_ENDING && typed.slice(sound.length - 3, sound.length) === sound.slice(-3)
    && editWithin(typed.slice(0, sound.length), sound, 1);
}

/** Every open trip of a country the message names, however few they are. */
export function tripsInNamedCountry(text: string, trips: TravelTrip[], now = new Date()): TravelTrip[] {
  const words = text.match(/\p{L}+/gu) ?? [];
  const named = new Set<string>();
  const ofTrip = trips.map((trip) => ({ trip, countries: countriesOfTrip(trip, now) }));
  for (const country of new Set(ofTrip.flatMap(({ countries }) => [...countries]))) {
    const sound = phoneticLatinText(country).replace(/[iy]e/g, "e");
    if (words.some((word) => isCountryWord(word, sound))) named.add(country);
  }
  return named.size ? ofTrip.filter(({ countries }) => [...countries].some((country) => named.has(country))).map(({ trip }) => trip) : [];
}

/** The country the message names and the rest of the message without it; null when it names none. */
export function namedCountry(text: string, trips: TravelTrip[], now = new Date()): { country: string; rest: string } | null {
  for (const country of countriesOf(trips, now)) {
    const sound = phoneticLatinText(country).replace(/[iy]e/g, "e");
    let found = false;
    const rest = text.replace(/\p{L}+/gu, (word) => {
      if (!isCountryWord(word, sound)) return word;
      found = true;
      return " ";
    });
    if (found) return { country, rest: rest.replace(COUNTRY_WORD, " ").replace(/\s+/g, " ").trim() };
  }
  return null;
}

/**
 * «<Улс> аялал 1 сард» when one trip has the country in its name: that trip alone was the answer and the country's other
 * trips went unsaid (12-22). All of them, or null when the message names no country or only one trip goes there.
 */
export function tripsOfNamedCountry(text: string, trips: TravelTrip[], now = new Date()): { trips: TravelTrip[]; rest: string } | null {
  const named = namedCountry(text, trips, now);
  const all = named ? trips.filter((trip) => countriesOfTrip(trip, now).has(named.country)) : [];
  // A country many trips pass through: only those that stay in it, and only when a day or a month narrows them; without
  // one the city is asked (countryAskReply).
  const there = all.length <= MAX_LISTED ? all : named && requestedDepartureScope(named.rest, now) ? all.filter((trip) => countriesOfTrip(trip, now).size === 1) : [];
  return named && there.length > 1 ? { trips: there, rest: named.rest } : null;
}

export function countryAskReply(text: string, trips: TravelTrip[], now = new Date()): ReadyReply | null {
  const plain = withoutFreeWord(text);
  const named = namedCountry(plain ?? text, trips, now);
  // «<Улс>ын 3 хотын аялал»: no trip is named by that count of cities, so which cities is the question to ask.
  const rest = named?.rest.replace(CITY_COUNT, " ").trim();
  if (!named || (rest && !isGenericTripRequest(rest))) return null;
  const towards = /р$/iu.test(named.country) ? "луу" : "руу";
  return { tag: "country_ask", tripIds: [],
    reply: `${plain === null ? `Тийм ээ, ${named.country} ${towards} хэд хэдэн` : `${named.country} ${towards} чөлөөт аялал одоогоор алга. Хөтөлбөртэй хэд хэдэн`} аялал байна 😊 Аль хот руу, хэдэн сард явмаар байна вэ?\nГарах өдрүүд: ${BOOKING_WEBSITE_URL}/departures` };
}
