/**
 * «<Улс> аялал байна уу», «<улс> улсад аялах хөтөлбөр байгаа юу»: a country several open trips go to, with no city and no
 * day. No trip carries the country in its name, so the question met silence (chats of 12-22..28). It is answered with the
 * question a consultant asks back: which city, which month. The countries come from the trips' own places.
 */
import { BOOKING_WEBSITE_URL } from "./bookingWebsite";
import type { ReadyReply } from "./listFollowUps";
import { isGenericTripRequest } from "./travelFastPathsSearch";
import { phoneticLatinText } from "./travelTextNorm";
import type { TravelTrip } from "./travelTypes";
import { upcomingDepartures } from "./tripFareBlock";

/** Fewer trips than this is a handful of places, not «which city». */
const MIN_TRIPS = 3;
/** A case ending after the country's name: «…ын», «… руу», «…ад», «…аас». */
const MAX_ENDING = 4;
const COUNTRY_WORD = /(?<!\p{L})(?:улс\p{L}*|uls\p{L}*)/giu;

function countriesOf(trips: TravelTrip[], now: Date): string[] {
  const count = new Map<string, number>();
  for (const trip of trips) {
    if (trip.status !== "active" || !upcomingDepartures(trip, now).length) continue;
    const places = (trip.extra as { website_details?: { weather?: { places?: Array<{ country?: unknown }> } } } | undefined)?.website_details?.weather?.places;
    const own = new Set((Array.isArray(places) ? places : []).map((place) => place?.country).filter((name): name is string => typeof name === "string" && name.trim().length >= 4));
    for (const name of own) count.set(name.trim(), (count.get(name.trim()) ?? 0) + 1);
  }
  return [...count].filter(([, trips]) => trips >= MIN_TRIPS).map(([name]) => name);
}

/** The country the message names and the rest of the message without it; null when it names none. */
export function namedCountry(text: string, trips: TravelTrip[], now = new Date()): { country: string; rest: string } | null {
  for (const country of countriesOf(trips, now)) {
    const sound = phoneticLatinText(country);
    let found = false;
    const rest = text.replace(/\p{L}+/gu, (word) => {
      const typed = phoneticLatinText(word);
      if (!typed.startsWith(sound) || typed.length - sound.length > MAX_ENDING) return word;
      found = true;
      return " ";
    });
    if (found) return { country, rest: rest.replace(COUNTRY_WORD, " ").replace(/\s+/g, " ").trim() };
  }
  return null;
}

export function countryAskReply(text: string, trips: TravelTrip[], now = new Date()): ReadyReply | null {
  const named = namedCountry(text, trips, now);
  if (!named || (named.rest && !isGenericTripRequest(named.rest))) return null;
  const towards = /р$/iu.test(named.country) ? "луу" : "руу";
  return { tag: "country_ask", tripIds: [],
    reply: `Тийм ээ, ${named.country} ${towards} хэд хэдэн аялал байна 😊 Аль хот руу, хэдэн сард явмаар байна вэ?\nГарах өдрүүд: ${BOOKING_WEBSITE_URL}/departures` };
}
