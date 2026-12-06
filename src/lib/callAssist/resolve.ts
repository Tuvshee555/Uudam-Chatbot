/**
 * Which trip is the caller talking about? The bot's own resolver decides (resolveTripFromUserMessage): one trip,
 * several that fit ("which one?"), or none. A name that matches nothing is never forced onto the closest trip: it is
 * offered as "did you mean", and the card says the catalogue has no such trip.
 */
import { endedTripNamedIn, isEndedTrip } from "../endedTrip";
import { phoneticLatinText } from "../travelTextNorm";
import { resolveTripFromUserMessage } from "../travelFastPathsSearch";
import type { TravelTrip } from "../travelTypes";
import type { CallState } from "./types";

export type CallTripResolution =
  | { kind: "keep" }
  | { kind: "trip"; trip: TravelTrip }
  | { kind: "ended"; trip: TravelTrip }
  | { kind: "pick"; candidates: TravelTrip[] }
  | { kind: "none"; words: string[]; suggestions: TravelTrip[] };

const MAX_CANDIDATES = 5;
// A full or paused trip is still the trip being asked about: the card says it is full.
const ANY_STATUS = { includeSoldOut: true, includePaused: true } as const;

const stringList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

function distance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 9;
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Trips whose own words are one or two letters away from a typed word ("zenra" → "zenora", "lingkok" → "lingkong"): offered, never chosen. */
export function suggestTrips(words: string[], trips: TravelTrip[]): TravelTrip[] {
  const typed = words.map(phoneticLatinText).filter((word) => word.length >= 4);
  if (!typed.length) return [];
  const scored = trips.filter((trip) => trip.status === "active").flatMap((trip) => {
    const own = [trip.route_name, ...stringList(trip.extra?.aliases), ...stringList(trip.extra?.destinations)]
      .flatMap((value) => phoneticLatinText(value).split(/[^\p{L}\p{N}]+/u)).filter((word) => word.length >= 4);
    let best = 9;
    // One letter off is a typo; two letters off only counts for a longer word that starts the same way.
    for (const word of typed) for (const candidate of own) {
      const off = distance(word, candidate);
      if (off <= 1 || (off === 2 && word.length >= 6 && word[0] === candidate[0])) best = Math.min(best, off);
    }
    return best <= 2 ? [{ trip, best }] : [];
  });
  return scored.sort((a, b) => a.best - b.best).slice(0, 3).map((row) => row.trip);
}

const placeWordsOf = (trip: TravelTrip): string[] =>
  [...stringList(trip.extra?.destinations), ...stringList(trip.extra?.aliases)]
    .flatMap((value) => phoneticLatinText(value).split(/[^\p{L}\p{N}]+/u)).filter((word) => word.length >= 4 && !/\d/.test(word));

/**
 * One typed place that exactly matches a place only ONE ended trip lists, and no open trip lists, names that ended
 * trip. The bot asks for two name words here because a customer's single word may belong to any trip; a caller sees
 * the card and reads the trip's name on it, so the single exact word is enough. A close spelling is never enough.
 */
function endedByOnePlace(words: string[], ended: TravelTrip[], open: TravelTrip[]): TravelTrip | null {
  const typed = words.map(phoneticLatinText).filter((word) => word.length >= 4);
  if (!typed.length) return null;
  const listsAny = (trip: TravelTrip) => placeWordsOf(trip).some((place) => typed.includes(place));
  if (open.some(listsAny)) return null;
  const named = ended.filter((trip) => isEndedTrip(trip) && listsAny(trip));
  return named.length === 1 ? named[0] : null;
}

/** A bare "2" after "which one?" picks the second trip offered. */
function pickedByNumber(text: string, state: CallState): string | null {
  const match = /^\s*#?(\d{1,2})\.?\s*$/.exec(text);
  if (!match || !state.candidateIds.length) return null;
  return state.candidateIds[Number(match[1]) - 1] ?? null;
}

export async function resolveCallTrip(input: {
  text: string;
  words: string[];
  trips: TravelTrip[];
  state: CallState;
  loadEnded: () => Promise<TravelTrip[]>;
}): Promise<CallTripResolution> {
  const { text, words, trips, state } = input;
  const numbered = pickedByNumber(text, state);
  const byId = (id: string | null) => (id ? trips.find((trip) => trip.id === id) ?? null : null);
  if (numbered && byId(numbered)) return { kind: "trip", trip: byId(numbered)! };
  // The line names no place: it changes the day or the party of the trip already in focus.
  if (!words.length) return { kind: "keep" };
  // The trips just offered are looked at first: "lunaria" after "which one?" means one of those two.
  const offered = state.candidateIds.map(byId).filter((trip): trip is TravelTrip => Boolean(trip));
  if (offered.length > 1) {
    const among = resolveTripFromUserMessage(text, offered, ANY_STATUS);
    if (among.status === "verified") return { kind: "trip", trip: among.trip };
  }
  const found = resolveTripFromUserMessage(text, trips, ANY_STATUS);
  if (found.status === "verified") return { kind: "trip", trip: found.trip };
  if (found.status === "ambiguous") return { kind: "pick", candidates: found.candidates.slice(0, MAX_CANDIDATES) };
  const ended = await input.loadEnded();
  const endedTrip = ended.length ? endedTripNamedIn(text, ended, trips) ?? endedByOnePlace(words, ended, trips) : null;
  if (endedTrip) return { kind: "ended", trip: endedTrip };
  return { kind: "none", words, suggestions: suggestTrips(words, trips) };
}
