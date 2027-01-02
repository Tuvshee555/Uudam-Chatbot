/** Customer evidence at the delivery boundary must predate the answer's selection. */
import { asksOnlyIfFeatureIncluded } from "./includedItems";
import type { TravelTrip } from "./travelTypes";
import { normText } from "./travelTextNorm";
import { queryNamedPlaces, resolveTripFromUserMessage, tripMentionsAllPlaces } from "./travelFastPathsSearch";
import { websiteTripLinksInText } from "./bookingWebsite";
import { tripFromRecentMenu, tripMenuQuestionIndex } from "./tripMenuChoice";
import { CITY_COUNT, respelledPlaces, slippedPlaces, tripsOfCityCount } from "./placeLikeTokens";
import { detectContrastCue } from "./tripContrast";
import { placeSettlesFree } from "./freeTrips";
import { withoutFreeWord } from "./programmeFacts";
import { verdictAgainstAnchor } from "./tripIdentity";

export type GroundingContext = {
  /** The customer's message this turn. */
  customerText: string;
  /** Earlier turns, oldest first (without this turn). */
  history: Array<{ role: "user" | "assistant"; text: string }>;
  /** Trips of the bot's last "which trip?" list, when one is open. */
  pendingTripIds?: string[];
  /** The trip the customer is on (picked earlier, or opened from an ad / the website). */
  selectionTripId?: string | null;
  /**
   * The trips the customer was on before the selected one (tripSelectionState.ts). They count as
   * evidence only for a message that points BACK at one ("not that one, the other one").
   */
  recentTripIds?: string[];
  /**
   * Trips the customer ruled out this turn ("<нэр> биш", "<нэр> хэрэггүй", negatedTrip.ts). Ruling one out
   * points away from it as "not that one" does, so the earlier trips count as evidence the same way.
   */
  ruledOutTripIds?: string[];
  /**
   * What the customer is looking at without naming it: the trips of the ad that opened the chat, or the numbered list a
   * row was already picked from when they type another number (adContext.ts openedTripIds).
   */
  openedTripIds?: string[];
  /** Legacy caller field. A router's newly selected IDs cannot authorize themselves. */
  routedTripIds?: string[];
  /** Explicit alternatives produced by a deterministic catalog/clarification builder. */
  catalogTripIds?: string[];
  trips: TravelTrip[];
};

const RECENT_TURNS = 12;

/** Trips whose full name appears in the text, longest names first so a name inside another does not count twice. */
export function tripsNamedIn(text: string, trips: TravelTrip[]): TravelTrip[] {
  let rest = normText(text);
  const named: TravelTrip[] = [];
  for (const trip of [...trips].sort((a, b) => b.route_name.length - a.route_name.length)) {
    const name = normText(trip.route_name);
    if (name.length < 6 || !rest.includes(name)) continue;
    named.push(trip);
    rest = rest.split(name).join(" ");
  }
  return named;
}

/** Trips the customer's own words name or narrow to (a trip name, an alias, a place). */
function tripsFromWords(text: string, trips: TravelTrip[]): TravelTrip[] {
  if (!text.trim()) return [];
  // «<place> чөлөөт аялал»: the place, in whatever spelling, before the trips sold as free ones elsewhere.
  const placeOnly = withoutFreeWord(text);
  const atPlace = placeOnly ? tripsFromWords(placeOnly, trips) : [];
  if (placeSettlesFree(text, atPlace, trips)) return atPlace;
  const website = websiteTripLinksInText(text);
  // A fully booked trip the customer names is still the trip their words point to.
  const resolution = resolveTripFromUserMessage(text, trips, { allowLooseFallback: false, includeSoldOut: true });
  const resolved = resolution.status === "verified" && resolution.trip ? [resolution.trip]
    : resolution.status === "ambiguous" ? resolution.candidates : [];
  if (website.slugs.length > 0) return resolved;
  const words = website.textWithoutUrls;
  const named = tripsNamedIn(words, trips);
  if (named.length) return named;
  if (resolved.length) return resolved;
  const shared = tripsSharingNameWords(words, trips);
  if (shared.length) return shared;
  const places = queryNamedPlaces(words, trips).places;
  const byPlace = places.length ? trips.filter((trip) => tripMentionsAllPlaces(trip, places)) : [];
  if (byPlace.length) return byPlace;
  // The routing's own readings of a name: «4hotiin aylal», and a place typed with its letters swapped.
  const counted = tripsOfCityCount(words, trips);
  if (counted.length) return counted;
  const respelled = slippedPlaces(words, trips) ?? respelledPlaces(words, trips);
  return respelled ? tripsFromWords(respelled, trips) : [];
}

const nameWords = (text: string) => normText(text).split(/[^\p{L}]+/u).filter((word) => word.length >= 4);
const sameStem = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

/** "Жининь, Хөх хот Мини Аватар Ордос": two or more words of a trip's own name, in any order and spelling of the ending. */
function tripsSharingNameWords(text: string, trips: TravelTrip[]): TravelTrip[] {
  const said = nameWords(text);
  const scored = trips.map((trip) => {
    const own = [...new Set(nameWords(trip.route_name))].filter((word) => !/^(?:аялал|аялл|хотын|нислэг|газар|хосолсон|шууд)/u.test(word));
    return { trip, hits: own.filter((word) => said.some((typed) => sameStem(typed, word))).length };
  });
  // Only the trip(s) the words fit BEST: sibling trips share words ("<A> <B>" inside "<C>-<A> <B>").
  const best = Math.max(0, ...scored.map((row) => row.hits));
  return best >= 2 ? scored.filter((row) => row.hits === best).map((row) => row.trip) : [];
}

/** Every trip this conversation gives the bot a reason to talk about. */
export function groundedTripIds(context: GroundingContext): Set<string> {
  const current = tripsFromWords(context.customerText, context.trips).map(trip => trip.id);
  const catalog = context.catalogTripIds || [];
  if (websiteTripLinksInText(context.customerText).slugs.length > 0) {
    // A newly shared page replaces prior chat context, including a stale
    // selection. An unknown page gives no permission to answer about an old trip.
    // The alternatives this turn's own builder lists are not old context: the page of an ended trip is answered
    // "it has ended; these are open" (endedTrip.ts), and those open trips were held back as unrelated (2026-11-22).
    return new Set([...current, ...catalog]);
  }
  if (current.length) {
    // "<town>-оос нисэх юм уу" on a land trip that visits that town: the words also fit a sibling's
    // title, but they do not leave the trip the customer is on (tripIdentity.ts), so it stays grounded.
    const selected = context.selectionTripId ? context.trips.find((trip) => trip.id === context.selectionTripId) : undefined;
    const stays = Boolean(selected && !current.includes(selected.id) && (asksOnlyIfFeatureIncluded(context.customerText) || verdictAgainstAnchor(context.customerText,
      context.trips.filter((trip) => current.includes(trip.id)), [selected!], context.trips).kind === "stay"));
    // «4 хотын аялал» are the words of the ad as much as of another trip's name (adEcho.ts).
    const echoed = CITY_COUNT.test(context.customerText) ? [...(context.openedTripIds || []), ...(selected ? [selected.id] : [])] : [];
    return new Set([...current, ...echoed, ...(stays ? [selected!.id] : []), ...catalog]);
  }
  if (tripMenuQuestionIndex(context.customerText) !== null) {
    const trip = tripFromRecentMenu(context.customerText, context.history, context.trips);
    return new Set(trip ? [trip.id] : []);
  }
  const opened = context.openedTripIds || [];
  const back = detectContrastCue(context.customerText) || context.ruledOutTripIds?.length ? context.recentTripIds || [] : [];
  if (context.pendingTripIds?.length) return new Set([...context.pendingTripIds, ...back, ...opened, ...catalog]);
  if (context.selectionTripId) return new Set([context.selectionTripId, ...back, ...opened, ...catalog]);
  if (opened.length) return new Set([...opened, ...catalog]);
  const recent = context.history.slice(-RECENT_TURNS).reverse();
  for (const role of ["user", "assistant"] as const) {
    for (const message of recent) {
      if (message.role !== role) continue;
      const trips = role === "user" ? tripsFromWords(message.text, context.trips) : tripsNamedIn(message.text, context.trips);
      if (trips.length) return new Set([...trips.map(trip => trip.id), ...catalog]);
    }
  }
  return new Set(catalog);
}

/**
 * Formatting and the number of named trips confer no authority. Catalog builders
 * supply their explicit result IDs; model prose must use existing customer scope.
 */
export function ungroundedTripInReply(reply: string, context: GroundingContext): TravelTrip | null {
  const named = tripsNamedIn(reply, context.trips);
  if (!named.length) return null;
  const allowed = groundedTripIds(context);
  return named.find(trip => !allowed.has(trip.id)) || null;
}
