/**
 * The trips of the ad a customer came from, kept beside the conversation. It is NOT a selected trip: a customer who then
 * asks for «шууд нислэгтэй» or another date asks about the whole catalogue. It answers only what names no trip by itself
 * («Аяллын хөтөлбөр», «Une», «3», «Энэ аялал…»), which met «Аль аялал вэ?» or silence 60 times in three days (12-16..18).
 */
import { asksForTripInfo } from "./reply";
import { buildCatalogListingReply } from "./catalogListing";
import { isKnownGreetingPhrase, isBareNumber } from "./greetingPhrases";
import { getClarificationState } from "./clarificationState";
import { offeredList } from "./listFollowUps";
import { getTripSelection } from "./tripSelectionState";
import { sharedMap } from "./processState";
import { withRedis } from "./redisState";
import { matchAdTrips } from "./adTrips";
import { BOOKING_WEBSITE_URL } from "./bookingWebsite";
import { pointsBackAtTrip } from "./tripIdentity";
import { refersToThisTrip } from "./endedTrip";
import { unknownPlaceTokens } from "./placeLikeTokens";
import { holidayWindowOf } from "./askedWindow";
import { departureMatchesScope, requestedDepartureScope } from "./travelDates";
import { isPassengerCountOnly } from "./travelFastPathsPricing";
import { isAdPricePreset, isGenericTripRequest, queryWantsDirectFlight, queryWantsLandFlightCombo, queryWantsLandOnlyEnhanced, resolveTripFromUserMessage } from "./travelFastPathsSearch";
import { dateIsOnSale, upcomingDepartures } from "./tripFareBlock";
import { buildTripRequest } from "./tripRequest";
import type { TravelTrip } from "./travelTypes";

export type AdContext = { adId: string; tripIds: string[]; createdAt: number;
  /** The ad's own title: a customer often repeats its words (adEcho.ts). */
  title?: string };

const MAX_TRIPS = 12;
const TTL_MS = 6 * 60 * 60 * 1000;
const memStore = sharedMap<string, AdContext>("ad_context.mem");
const key = (senderId: string) => `ad_context:${senderId}`;

export async function setAdContext(senderId: string, context: Omit<AdContext, "createdAt"> | null): Promise<void> {
  const value = context ? { ...context, createdAt: Date.now() } : null;
  const applied = await withRedis("ad_context.set", async (redis) => {
    if (value) await redis.set(key(senderId), JSON.stringify(value), "EX", TTL_MS / 1000);
    else await redis.del(key(senderId));
    return true;
  });
  if (applied) return;
  if (value) memStore.set(senderId, value); else memStore.delete(senderId);
}

export async function getAdContext(senderId: string): Promise<AdContext | null> {
  const stored = await withRedis("ad_context.get", async (redis) => {
    const raw = await redis.get(key(senderId));
    return raw ? JSON.parse(raw) as AdContext : null;
  }) ?? memStore.get(senderId) ?? null;
  return stored && Date.now() - stored.createdAt <= TTL_MS ? stored : null;
}

const CHECKUP = /шинжилгээ/iu;

/**
 * The trips an ad sells: what staff set, else what its picture prints, else what its title names, else the kind of trip.
 * `earlierTripId`: the trip its earlier customers were matched to. An advertised day that was cancelled or changed its fare
 * leaves the picture fitting no trip, but the ad still sells that one (12-23: 52 people's ad turned into a list of twelve).
 */
export function tripsOfAd(input: { title: string; imageText: string; staffTripIds: string[]; earlierTripId?: string | null; trips: TravelTrip[]; now?: Date }): { trips: TravelTrip[]; priceDiffers: boolean; by: "staff" | "picture" | "title" | "earlier" | "kind" | "none" } {
  const now = input.now ?? new Date();
  const open = input.trips.filter((trip) => trip.status === "active");
  const set = input.staffTripIds.map((id) => open.find((trip) => trip.id === id)).filter((trip): trip is TravelTrip => Boolean(trip));
  if (set.length) return { trips: set, priceDiffers: false, by: "staff" };
  const words = `${input.title} ${input.imageText}`.trim();
  const matched = input.imageText ? matchAdTrips(words, open, now) : null;
  if (matched) return { trips: matched.trips, priceDiffers: matched.priceDiffers, by: "picture" };
  const named = input.title.trim() ? resolveTripFromUserMessage(input.title, open, { allowLooseFallback: false }) : null;
  if (named?.status === "verified") return { trips: [named.trip], priceDiffers: false, by: "title" };
  const earlier = input.earlierTripId ? open.find((trip) => trip.id === input.earlierTripId && upcomingDepartures(trip, now).length > 0) : undefined;
  if (earlier) return { trips: [earlier], priceDiffers: false, by: "earlier" };
  if (named?.status === "ambiguous") return { trips: named.candidates.slice(0, MAX_TRIPS), priceDiffers: false, by: "title" };
  // «ГАЗРЫН АЯЛЛУУД», «ШИНЖИЛГЭЭТЭЙ АЯЛАЛ», «ШИНЭ ЖИЛ»: the kind of trip advertised, read as the same words typed.
  const ask = kindWords(words);
  const kind = ask ? buildCatalogListingReply(ask, open, now) : null;
  const listed = CHECKUP.test(words) ? open.filter((trip) => CHECKUP.test(trip.route_name) && upcomingDepartures(trip, now).length > 0)
    : kind && !kind.unknownPlace ? [...kind.listed, ...(kind.pool ?? [])] : [];
  const distinct = listed.filter((trip, index) => listed.findIndex((other) => other.id === trip.id) === index);
  return distinct.length ? { trips: distinct.slice(0, MAX_TRIPS), priceDiffers: false, by: "kind" } : { trips: [], priceDiffers: false, by: "none" };
}

/** The kinds of trip an ad's words name, as a customer would type them; "" when it names none. */
function kindWords(words: string): string {
  if (/газар\p{L}*\s*[+,]?\s*нислэг\s*хосол/iu.test(words)) return "газар нислэг хосолсон аяллууд";
  if (/газрын\s+аял/iu.test(words)) return "газрын аяллууд";
  if (/шууд\s+нислэг/iu.test(words)) return "шууд нислэгтэй аяллууд";
  return /шинэ\s*(?:жил|он)/iu.test(words) ? "шинэ жилийн аяллууд" : "";
}

/** Asked when an ad says nothing about a trip, or a first message is only a number («3»). */
export const WHERE_TO_REPLY = `Та хаашаа аялахаар сонирхож байна вэ? 😊\nГарах өдрүүд: ${BOOKING_WEBSITE_URL}/departures`;

const AD_GREETING_TAIL = "аяллын мэдээллийг авах уу? 😊";
/** A first «Hi» from an ad that sells one trip: that trip is offered, not «which trip?». */
export const adGreeting = (trip: TravelTrip): string => `Сайн байна уу! «${trip.route_name.trim()}» ${AD_GREETING_TAIL}\nБусад аялал: ${BOOKING_WEBSITE_URL}`;
const YES = /^(?:тийм(?:ээ?)?|тиим|за+|ок|ok(?:ey|ay)?|аан|авъ?[яь]а?|авна|авии|тэгье|болно|сонирхож\s*байна|tiim(?:ee?)?|za+|avya+|avna|avii|awya|awii|tegye|bolno|yes)[\s!.🙂😊👍]*$/iu;

/** The message names no trip, place, day or kind of its own: it is about what the customer is looking at. */
function namesNothing(text: string, trips: TravelTrip[], now: Date, timed = false): boolean {
  return (timed || !requestedDepartureScope(text, now)) && !queryWantsDirectFlight(text) && !queryWantsLandFlightCombo(text) && !queryWantsLandOnlyEnhanced(text)
    // «… ямар байна?» asks how something is, not which trips there are.
    && !/(?:^|\s)(?:өөр|бусад|бүх|бүгд|ямар|хаашаа|uur|busad|buh|bvh|yamar|haashaa)(?=\s|$)/iu.test(text.replace(/(?:ямар|yamar)\s+(?:байна|байдаг|вэ|бэ|baina|baidag|ve|be)(?=[\s?.!]|$)/giu, " "))
    && resolveTripFromUserMessage(text, trips, { allowLooseFallback: false }).status === "not_found" && !unknownPlaceTokens(text, trips).length;
}

const INFO_ASK = /маршрут|marshrut|мэдээл|medeel|medel|дэлгэрэнгүй|delgeren|танилцуулга|taniltsuulga|хөтөлбөр|h[ou]t[ou]lb|\binfo/iu;
const PRICE_ASK = /(?:^|\s)(?:хэд|үнэ\p{L}*|hed|une\p{L}*|vne\p{L}*)(?=\s|$|[?.!])/iu;

/** «Ene Хайнан aylal sonirhoj bna»: this one, with the place between the words. */
const THIS_ONE = /(?:^|\s)(?:энэ|ene)\s+(?:\p{L}+\s+){0,2}(?:аял|a[iy]a?l)/iu;

/** «<sight> очих уу», «үзэх үү»: a question about what the trip does. */
const VISITS = /(?:оч|үз|ор|och|uz|or)(?:их|эх|ох|но|нэ|ih|eh|oh|no|ne)\s*(?:юу|уу|үү|yu|uu|vv)(?!\p{L})/iu;
const ASKS_FOR_TRIPS = /аял|ayl|ayal|гар(?:ах|на)|gar(?:ah|na)/iu;
/** «Хугацаа», «hugatsaa»: how long the advertised trip takes. */
const LENGTH_WORD = /^\s*(?:аяллын\s+|aylaliin\s+)?(?:хугацаа|hugats?aa?|hugacaa?)(?:\s*(?:нь|ni))?\s*[?.!]*\s*$/iu;

const OTHER_COSTS = /(?:зардал|zardal).{0,20}(?:хэрэг|hereg)|(?:нэмэлт|nemelt)\s+(?:зардал|zardal)/iu;
export type AdAnswer = { trip: TravelTrip; pick: boolean } | { list: TravelTrip[]; first?: TravelTrip } | null;

/**
 * What the ad settles for this message, or null when the message speaks for itself.
 * `lastUserText` is the customer's message before this one: after they moved on to something else, the ad is forgotten.
 */
export function answerFromAd(input: { context: AdContext | null; text: string; trips: TravelTrip[]; previousReply?: string; lastUserText?: string; now: Date }): AdAnswer {
  const { context, text, now } = input;
  if (!context) return null;
  const open = input.trips.filter((trip) => trip.status === "active");
  const own = context.tripIds.map((id) => open.find((trip) => trip.id === id)).filter((trip): trip is TravelTrip => Boolean(trip));
  if (!own.length) return null;
  const one = own.length === 1 ? own[0] : null;
  if (one && YES.test(text.trim()) && input.previousReply?.includes(AD_GREETING_TAIL)) return { trip: one, pick: true };
  const resolved = resolveTripFromUserMessage(text, open, { allowLooseFallback: false });
  // «Хайнан» from the ad of one of the island's trips: that trip is the first row of the list; «энэ …» is that trip.
  if (resolved.status === "ambiguous") {
    const candidate = one && resolved.candidates.some((trip) => trip.id === one.id) ? one : null;
    const asked = requestedDepartureScope(text, now);
    // The place and the day both fit the advertised trip: it is the trip they are asking about, not a list of others.
    if (candidate && asked?.kind === "dates" && asked.dates.some((date) => upcomingDepartures(candidate, now).includes(date))) return { trip: candidate, pick: false };
    if (!candidate || asked) return null;
    return refersToThisTrip(text) || THIS_ONE.test(text) || VISITS.test(text) ? { trip: candidate, pick: false } : { list: resolved.candidates, first: candidate };
  }
  if (resolved.status === "verified") return null;
  // «Тэнд зардал хэд хэрэгтэй вэ», «нэмэлт зардал»: the ad's fare is no answer.
  if (OTHER_COSTS.test(text)) return null;
  const last = input.lastUserText;
  const scope = requestedDepartureScope(text, now);
  if (scope) {
    // «2 сард гарах аялал», «2.3-2.10» after one trip's ad: that trip when nothing else is asked for, else the trips
    // leaving then with the advertised one first (2027-01-01: silence).
    const onAd = last === undefined || context.createdAt > now.getTime() - 60_000 || isKnownGreetingPhrase(last) || isBareNumber(last) || namesNothing(last.replace(/\d[\d./-]*/gu, " "), open, now, true);
    if (one && onAd && scope.kind !== "dates" && scope.kind !== "unsupported" && !holidayWindowOf(text, now) && namesNothing(text.replace(/\d[\d./-]*/gu, " "), open, now, true)) {
      const leaves = (trip: TravelTrip) => upcomingDepartures(trip, now).some((date) => departureMatchesScope(date, scope) && dateIsOnSale(trip, date, now));
      if (!ASKS_FOR_TRIPS.test(text)) return { trip: one, pick: false };
      const then = open.filter((trip) => trip.extra?.customer_visible !== false && leaves(trip));
      return leaves(one) && then.length > 1 ? { list: then, first: one } : null;
    }
    // A day the ad's trip leaves on, with no place or kind typed, is about that trip.
    if (scope.kind !== "dates" || scope.dates.length !== 1) return null;
    const leaving = own.filter((trip) => upcomingDepartures(trip, now).includes(scope.dates[0]));
    // «12/28 хөтөлбөр авъя», «1.4 д 2 том 3 хүүхэд» about the one advertised trip, full or not leaving that day: that is
    // said, with its other days (12-21, 12-22: silence). «12/28-нд гарах аялал» asks for any trip.
    // Several of its trips leave that day: the day's whole list answers, as before.
    if (leaving.length > 1) return null;
    const about = leaving.length ? leaving : one && (!ASKS_FOR_TRIPS.test(text)
      // «12-28 аялал байгаа юу» when no trip at all leaves that day: the ad's trip and its other days (12-23: silence).
      || !open.some((trip) => upcomingDepartures(trip, now).some((date) => date === scope.dates[0] && dateIsOnSale(trip, date, now)))) ? [one] : [];
    return about.length && namesNothing(text.replace(/\d[\d./-]*/gu, " "), open, now) ? { trip: about[0], pick: false } : null;
  }
  if (!namesNothing(text, open, now) || isKnownGreetingPhrase(text)) return null;
  const stillOnAd = last === undefined || context.createdAt > now.getTime() - 60_000 || isKnownGreetingPhrase(last) || isBareNumber(last) || namesNothing(last, open, now);
  if (!stillOnAd) return null;
  const topics = buildTripRequest(text, open, undefined, now).topics;
  const about = isBareNumber(text) || isGenericTripRequest(text) || isAdPricePreset(text) || asksForTripInfo(text) || INFO_ASK.test(text) || PRICE_ASK.test(text) || LENGTH_WORD.test(text)
    || isPassengerCountOnly(text) || topics.length > 0 || pointsBackAtTrip(text);
  if (!about) return null;
  return one ? { trip: one, pick: isBareNumber(text) || !topics.length } : { list: own };
}

/** A greeting right after an ad that sells one trip offers that trip; null otherwise, and once a trip or a list is in play. */
export async function adGreetingFor(senderId: string, getTrips: () => Promise<TravelTrip[]>): Promise<{ reply: string; tripId: string } | null> {
  const context = await getAdContext(senderId);
  if (context?.tripIds.length !== 1) return null;
  const [selection, pending] = await Promise.all([getTripSelection(senderId), getClarificationState(senderId)]);
  // The title of an ad that names its trip also selects it (adReferral.ts): untouched, it is still only the ad's.
  const untouched = selection?.tripId === context.tripIds[0] && !selection.date && !selection.passengers.length;
  if ((selection && !untouched) || pending?.candidateTripIds.length) return null;
  const trip = (await getTrips().catch(() => [])).find((own) => own.id === context.tripIds[0] && own.status === "active");
  return trip ? { reply: adGreeting(trip), tripId: trip.id } : null;
}

/**
 * A lone number with no open list: "known" when the ad or the list it was picked from explains it, "ask" when it is all
 * the customer has said (their first words after an ad are often «3»: 28 people in three days, every one met silence),
 * else "none" (staff).
 */
export async function numberWithoutList(senderId: string, text: string, firstMessage: boolean): Promise<"known" | "ask" | "none"> {
  const [context, selection, rows] = await Promise.all([getAdContext(senderId), getTripSelection(senderId), offeredList(senderId)]);
  if (context?.tripIds.length && (!selection || selection.tripId === context.tripIds[0])) return "known";
  if (selection && rows.length >= Number(text.replace(/\D/gu, ""))) return "known";
  return context || firstMessage ? "ask" : "none";
}

/** What the customer is looking at without naming it: the ad's trips while none is chosen, and the rows of the list on screen for a number. */
export async function openedTripIds(senderId: string, text: string): Promise<string[]> {
  const [context, selection, rows] = await Promise.all([getAdContext(senderId), getTripSelection(senderId), isBareNumber(text) ? offeredList(senderId) : []]);
  return [...new Set([...(selection ? [] : context?.tripIds ?? []), ...rows])];
}
