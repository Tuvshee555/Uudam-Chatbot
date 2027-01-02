/**
 * Stateful fast-path text routing: decides what text the deterministic trip
 * matchers see, remembering clarification questions across turns.
 *
 * Layered on top of the stateless priorities in contextualText.ts:
 *
 * 1. If we JUST asked "which of these trips?", the customer's answer is
 *    resolved against the OFFERED candidates first — never against the whole
 *    catalog, never against stale turns. An attribute answer that fits one
 *    candidate ("усан парктай", "<хот>-оос") selects it; one that fits several
 *    ("шууд нислэгтэй" when both offered trips are direct flights) keeps the
 *    clarification scoped to exactly those; one that fits none means the
 *    customer changed topic and the state is dropped.
 * 2. Otherwise current-message-first routing (pickFastPathMatchText), while
 *    capturing any new ambiguity into clarification state for the next turn.
 *
 * The returned matchText always marks the customer's own turn (customerTurn.ts)
 * so builders read intent from the customer's words, not from the trip name or
 * the bot's previous reply that was prepended to identify the trip.
 */

import { asksOnlyIfFeatureIncluded } from "./includedItems";
import {
  getClarificationState,
  setClarificationState,
  clearClarificationState,
  picksOnScreen,
  type ClarificationState,
} from "./clarificationState";
import { customerTurn, intentTextOf, joinContextAndTurn, markNoTrip } from "./customerTurn";
import { unmetNote, unknownRequirementNote, widenedNote, type Understanding } from "./tripUnderstanding";
import { NEAREST_DATES_MARKER } from "./dateAlternatives";
import { asksReturnDate, dayOfLengthQuestion, departureForReturn, departureReturningOn, lengthsOfList, returnDateReply, returnDaysReply, returningTripsReply, returnsOfList, tripsLeavingOn, typedLeavingDay, tripsReturningOn, wantedReturnDate } from "./returnDate";
import { answerFromAd, getAdContext } from "./adContext";
import { tripOfEchoedTitle, tripOfNamedFare } from "./adEcho";
import { asksWhereItStarts, daysInPlace, joinsFromThere, onlyStaffKnow, whereItStarts } from "./tripSmallQuestions";
import { onlyAboutParty, partySoFar } from "./partySoFar";
import { weekdayWishReply } from "./weekdayWish";
import { countryAskReply, namedCountry, tripsOfNamedCountry } from "./countryAsk";
import { departuresBefore, offeredList, programmesOfList, rememberOfferedList, type ReadyReply } from "./listFollowUps";
import { asksTestList, checkupTrips, testListAnswer, withoutTestWords } from "./checkupTests";
import { DATE_REJECTION_MARKER, buildDateRejectionReply, datesAlreadyOffered, doesNotSuit, isDateRejection, rejectedDates, rejectedDayOfMonth, rejectionPool, rejectionPreference } from "./dateRejection";
import { hasReferentialHint, isLikelyContextDependentText, lastAssistantReply, pickFastPathMatchText } from "./contextualText";
import { departureMatchesScope, hasDepartureDateAvailabilityIntent, parseDepartureDateText, requestedDepartureScope, requestsDateWindow, resolveRequestedDate, resolveRequestedMonth, tripMatchesRequestedDate, tripDepartsInMonth } from "./travelDates";
import {
  filterTripsByTransportIntent,
  getTripNameHaystack,
  getTripSearchHaystack,
  isAdPricePreset,
  isGenericTripRequest,
  phoneticLatinText,
  queryNamedPlaces,
  tripMentionsAllPlaces,
  queryWantsDirectFlight,
  queryWantsLandFlightCombo,
  queryWantsLandOnlyEnhanced,
  resolveTripFromUserMessage,
  resolveViaConnection,
  tripDurationDays,
} from "./travelFastPathsSearch";
import { AMBIGUOUS_REPLY_MARKER, DATE_NOT_SCHEDULED_HEADING, confirmsFares, isPassengerCountOnly } from "./travelFastPathsPricing";
import type { TravelTrip } from "./travelTypes";
import { isBareNumber, isKnownGreetingPhrase } from "./greetingPhrases";
import { SMART_BUTTON_LABEL_LIST } from "./smartButtonLabels";
import { buildTripRequest, mergeTripSelection, type TripSelection } from "./tripRequest";
import { getRecentTripIds, getTripSelection, getTripSelectionAgeMs, setTripSelection } from "./tripSelectionState";
import { contrastCandidates, detectContrastCue } from "./tripContrast";
import { destinationWords, getConstraintLedger, ledgerCarryFor, recordConstraints } from "./constraintLedger";
import { otherPlacesQuestion } from "./otherPlacesOffer";
import { noFlightThere, passedThroughOnly } from "./placeOffer";
import { parseNumberedChoice } from "./numberedChoice";
import { sightAnswer } from "./sightQuestion";
import { asksForCompanion, asksIfByFlight, asksLandOrFlight, asksToJoinThere, asksTravelDetail, travelDetailUnknown } from "./wayOfTravel";
import { pointsBackAtTrip, verdictAgainstAnchor } from "./tripIdentity";
import { websiteTripLinksInText } from "./bookingWebsite";
import { asksForTripInfo, WHICH_TRIP_CLARIFY_REPLY } from "./reply";
import { upcomingDepartures } from "./tripFareBlock";
import { tripFromRecentMenu, tripMenuQuestionIndex } from "./tripMenuChoice";
import { holidayWindowOf } from "./askedWindow";
import { asksWhatExists } from "./catalogListing";
import { DATE_FOLLOWUP_WORDS } from "./dateWords";
import { getInheritedDateScope } from "./inheritedDateScope";
import { unknownPlaceTokens, slippedPlaces, CITY_COUNT, tripsOfCityCount } from "./placeLikeTokens";
import { freeTripsAsked } from "./freeTrips";
import { placesMissingFromTrip, placesMissingIn, tripDescribesWord } from "./placeCoverage";
import { departureAvailability, departureIsClosed } from "./departureAvailability";
import { normalizeTripOffers } from "./tripOffers";
import { evaluateTripRequirement, tripTransport } from "./tripFacts";
import { quotedAdultFare, tripsSellingAdultFare } from "./quotedFare";
import { buildCatalogListingReply } from "./catalogListing";
import { isGenericRouteToken } from "./travelTextNorm";
import { endedTripFromLink, endedTripNamedIn, endedTripOfReply, refersToThisTrip, typedNameWords } from "./endedTrip";
import { ENDED_TRIP_MARKER, NEVER_DATED_LINE, OPEN_ALTERNATIVES_HEADING } from "./endedTripWording";
import { isSharedTripPost } from "./sharedTripPost";

/**
 * The asked day is one of the trip's listed departures that staff closed (sold out, paused,
 * cancelled). The customer-facing trip has that date removed, so the date matchers see no
 * departure; the trip's own answer must say "суудал дүүрсэн" rather than "no trip then" with
 * other dates (dev evaluation 2026-11-02).
 */
function hasClosedListedDeparture(trip: TravelTrip, dates: string[]): boolean {
  return departureAvailability(trip).some((row) => dates.includes(row.date) && departureIsClosed(row));
}

/** A general "trip information" ask this long after the last word about a trip starts over. */
const FRESH_START_AFTER_MS = 15 * 60_000;

// Filler around a pick from the offered list: "шууд нислэгтэй нь", "газрын аялал нь", "тэр нэгийг".
const PICK_FILLER = new Set(["нь", "ni", "тэр", "ter", "энэ", "ene", "нэг", "neg", "нэгийг", "negiig", "гэдэг", "gedeg", "гэсэн", "gesen",
  "сонирхож", "sonirhoj", "байна", "baina", "бна", "bna", "бн", "bn", "явъя", "явья", "yavya", "yavii", "авъя", "avya", "avii",
  "болно", "bolno", "за", "za", "тийм", "tiim", "юм", "yum", "дээр", "deer", "аялал", "aylal", "ayalal", "хувилбар", "huvilbar",
  // "газраар явдаг нь", "gazraar yavdag ni" (held-out 2026-11-02).
  "явдаг", "yavdag", "явах", "yavah", "гардаг", "gardag", "явдгийг", "yavdgiig",
  "газраар", "gazraar", "нислэгээр", "nislegeer", "автобусаар", "avtobusaar", "онгоцоор", "ongotsoor"]);

/**
 * "шууд нислэгтэй нь", "5 өдөр нь", "gazriin": the customer picks one of the offered trips by a
 * quality and asks nothing else. Answered like a tapped button — the trip's card — rather than
 * as a question about that quality ("Шууд нислэгтэй аялал." was the whole reply, dev evaluation
 * 2026-11-02).
 */
export function isAttributePickOnly(text: string): boolean {
  const words = text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 5
    && words.every((word) => /^\d+$/.test(word) || isGenericRouteToken(word) || PICK_FILLER.has(word));
}

/**
 * Did the customer tap one of OUR quick-reply buttons?
 *
 * The text that arrives is our own label, not the customer's words, so it
 * carries no trip identity — the trip is whatever the conversation was
 * already about. Several labels collide with live trip names ("Хөтөлбөр
 * үзэх" vs "…аяллын хөтөлбөр" and "<хот> -намрын тахилга үзэх аялал"), and
 * the name matcher "verified" one of those from the bare label: tapping
 * Хөтөлбөр үзэх under a <хот> reply sent the <хот> brochure instead
 * (confirmed in a real Messenger conversation, 2026-09-11).
 */
function isOwnButtonLabel(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  return SMART_BUTTON_LABEL_LIST.some((label) => label.toLowerCase() === normalized);
}

/**
 * Attribute answer matching against offered candidates: which of them contain
 * the customer's (normalized or transliterated) answer in their searchable
 * text? Handles answers that are qualities, not names — "шууд нислэгтэй",
 * "усан парктай", "газрын".
 *
 * Deliberately does NOT use keywordTokens/phoneticKeywordTokens: those filter
 * out generic route words ("шууд", "нислэгтэй") because they're useless for
 * whole-catalog matching — but inside a 2-3 candidate clarification they are
 * exactly the discriminating signal. Prefix matching in phonetic space also
 * absorbs transliteration variance ("nislegtein" vs "nislegtei").
 */
export function filterCandidatesByAttribute(
  text: string,
  candidates: TravelTrip[],
): TravelTrip[] {
  // Numbers ARE the discriminating signal between "…5 өдөр 4 шөнө" and
  // "…4 өдөр 3 шөнө" — the old length filter dropped them, so "5 өдөр нь"
  // degraded to just "өдөр" and matched every candidate with a duration.
  const phoneticTokens = (value: string) =>
    phoneticLatinText(value)
      .split(/\s+/)
      .filter((word) => word.length >= 3 || /^\d+$/.test(word));
  const queryTokens = phoneticTokens(text);
  if (queryTokens.length === 0) return [];
  // A lone bare digit ("1") is too weak to select a trip by containment.
  if (queryTokens.every((word) => /^\d$/.test(word))) return [];
  return candidates.filter((trip) => {
    const hayTokens = phoneticTokens(
      `${getTripSearchHaystack(trip)} ${trip.category || ""}`,
    );
    return queryTokens.every((query) =>
      hayTokens.some((hay) => hay.startsWith(query) || query.startsWith(hay)),
    );
  });
}

function addsNarrowing(text: string, candidates: TravelTrip[]): boolean {
  if (hasReferentialHint(text)) return true;
  const narrowed = filterCandidatesByAttribute(text, candidates);
  return narrowed.length > 0 && narrowed.length < candidates.length;
}

function looseNorm(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * The one active trip that sells a hotel named in the message (two or more words, star rating
 * ignored). Null when no hotel is named or the named hotels belong to several trips.
 */
export function tripByNamedHotel(text: string, trips: TravelTrip[], now = new Date()): TravelTrip | null {
  const message = ` ${looseNorm(text)} `;
  const key = (hotel: string) => looseNorm(hotel.replace(/\d\s*\*|\*|\d\s*(?:од\p{L}*|star\p{L}*)/giu, " "));
  const owners = new Map<string, Set<string>>();
  for (const trip of trips.filter((candidate) => candidate.status === "active")) {
    const hotels = [trip.hotel, ...normalizeTripOffers(trip, now).map((offer) => offer.hotel)].filter((hotel): hotel is string => Boolean(hotel?.trim()));
    for (const hotel of hotels) {
      const name = key(hotel);
      if (name.length < 6 || name.split(" ").length < 2) continue;
      owners.set(name, (owners.get(name) || new Set()).add(trip.id));
    }
  }
  const ids = new Set([...owners].filter(([name]) => message.includes(` ${name} `)).flatMap(([, owner]) => [...owner]));
  return ids.size === 1 ? trips.find((trip) => ids.has(trip.id)) || null : null;
}

// "<kind> аялал байна уу / бий юу / bga yu", "<kind> аяллууд": whether trips of a kind exist.
const WHICH_TRIPS_THEN = /(?:^|\s)(?:ямар|yamar|ymar)\s+(?:аял|a[iy]a?l)/iu;
/** «Цөөн хоногтой <place> аялал»: the trips there, each with its length. */
const SHORT_TRIPS = /(?<!\p{L})(?:цөөн|богино|ts[uo]{1,2}n|bogino)\s+(?:хоног|өдөр|хугаца|honog|udur|hugats)/iu;
/** «Цагаан сарын аялал», «Цагаан сараар гарах аялал»: the trips of that time, not the trip on screen. */
const TRIPS_OF_A_TIME = /(?<!\p{L})(?:аялал|аяллууд|a[iy]a?lal|a[iy]a?laluud|aylal)(?!\p{L})/iu;
/** «Цагаан сар тааруулсан ийм хөтөлбөртэй аялал гарах уу»: the trip on screen, at another time. */
const LIKE_THIS_ONE = /(?<!\p{L})(?:ийм|энэ|тэр|iim|ene|ter)(?!\p{L})/iu;
const ASKS_FOR_TRIP_KIND = /(?:аял\p{L}*|ayl\p{L}*|ayal\p{L}*)\s+(?:байна\s*уу|бна\s*уу|бну|бий\s*юу|байгаа\s*юу|бга\s*юу|байдаг\s*уу|bga\s*yu|bgaa\s*yu|bn\s*uu|bnuu|bnu|baigaa\s*yu|bii\s*yu)|(?:аяллууд|аялалууд|aylaluud)(?:[^\p{L}]|$)/iu;


/** Destination membership cannot establish where an itinerary starts. */
export function hasUnsupportedOriginRequest(text: string): boolean {
  const normalized = text.normalize("NFKC");
  return /\p{L}{2,}(?:аас|ээс|оос|өөс)\s+(?:(?:аялал\p{L}*|шууд|нислэг\p{L}*)\s+){0,3}(?:эхл\p{L}*|хөдл\p{L}*|гар(?:ах|даг|на|даггүй)\p{L}*)/iu.test(normalized)
    || /[a-z]{2,}(?:aas|ees|oos|uus)\s+(?:(?:aylal\w*|shuud|nisleg\w*)\s+){0,3}(?:ehle\w*|hodlo\w*|garah\w*)/iu.test(normalized)
    || /\b(?:depart(?:s|ing|ure)?|start(?:s|ing)?|leav(?:e|es|ing))\s+(?:from|in)\s+\p{L}/iu.test(normalized);
}

// «Өөр / бүх / аль нэг шууд нислэгтэй аялал»: asked beyond the destination on screen.
const BEYOND_THIS_PLACE = /(?<!\p{L})(?:өөр|бусад|бүх|бүгд|нийт|хаашаа|хаана|ямар\s+улс|uur|oor|uor|busad|buh|bvh|bugd|niit|haashaa|haana)/iu;
// «Өөр (чиглэлийн) шууд нислэгтэй»: that kind anywhere BUT the destination (otherPlacesOffer.ts).
const OTHER_THAN_THIS_PLACE = /(?<!\p{L})(?:өөр|бусад|uur|oor|uor|busad)(?!\p{L})/iu;
const kindWordOf = (text: string) => queryWantsLandFlightCombo(text) ? "газар + нислэг хосолсон"
  : queryWantsDirectFlight(text) ? "шууд нислэгтэй" : "газрын";
// A flight kind only: in «өөр газрын аялал» «газрын» is "another PLACE's", not "by land".
const asksFlightKind = (text: string) => queryWantsDirectFlight(text) || queryWantsLandFlightCombo(text);

/** The open trips going to the destination the customer asked for (constraint ledger), or none. */
async function tripsToAskedPlace(senderId: string, trips: TravelTrip[]): Promise<TravelTrip[]> {
  const asked = (await getConstraintLedger(senderId))?.destinations || [];
  return asked.length ? trips.filter((trip) => trip.status === "active" && tripGoesTo(trip, asked)) : [];
}

/** Open trips of the kind the text asks, going anywhere but `there`. */
function ofKindElsewhere(text: string, trips: TravelTrip[], there: TravelTrip[]): TravelTrip[] {
  return filterTripsByTransportIntent(text, trips.filter((trip) => trip.status === "active" && !there.includes(trip)));
}

/**
 * Owner, 12-16: «шууд нислэгтэй юу» after a destination gets that destination's trips, then «Өөр чиглэлийн шууд
 * нислэгтэй аялал сонирхож байна уу?» when other places have such trips. Only a list of the destination's own trips,
 * for a kind asked with no place named.
 */
async function withOtherPlacesQuestion(input: { senderId: string; text: string; trips: TravelTrip[] }, route: FastPathRoute): Promise<FastPathRoute> {
  const { text, trips } = input;
  if (!route.scopedClarify?.length || route.closingQuestion || !asksFlightKind(text) || BEYOND_THIS_PLACE.test(text)
    || queryNamedPlaces(text, trips).places.length || destinationWords(text, trips).length) return route;
  const there = await tripsToAskedPlace(input.senderId, trips);
  if (!there.length || !route.scopedClarify.every((trip) => there.some((own) => own.id === trip.id))) return route;
  return ofKindElsewhere(text, trips, there).length ? { ...route, closingQuestion: otherPlacesQuestion(kindWordOf(text)) } : route;
}

/** A destination word of the conversation on this trip: its name, its aliases or its stored destinations. */
function tripGoesTo(trip: TravelTrip, places: string[]): boolean {
  const stored = (trip.extra as { destinations?: unknown } | null | undefined)?.destinations;
  const words = phoneticLatinText([getTripNameHaystack(trip), ...(Array.isArray(stored) ? stored : [])].join(" ")).split(/\s+/);
  return places.map(phoneticLatinText).some((place) => words.some((word) => word === place || (place.length >= 5 && word.startsWith(place.slice(0, 5)))));
}

// «7,8 honog», «5 өдрийн аялал бна уу»: a trip length and nothing else.
const LENGTH_ONLY = /^\s*(\d{1,2})(?:\s+(\d{1,2}))?\s*(?:хоног|өдөр|өдрийн|honog|udur|udriin)\p{L}*(?:\s+(?:аял\p{L}*|a[iy]\p{L}*|нь|ni|юу|уу|yu|uu|бна|бн|байна|bna|bn|бгаа|бга|bga|bgaa))*[\s?.!]*$/iu;

const DATES_ONLY_RE = /^(?:огноо|огноог|өдөр|өдрүүд|гарах\s+өдөр(?:үүд)?|хэзээ|ogno|udur|hezee)(?:\s+(?:нь|ni|вэ|ve|юу|yu))*\s*[?.!]*$/iu;

// A fare question that names nothing else: "хүүхдийн үнэ", "үнэ хэд вэ", "нярай хэд вэ",
// "huuhdiin une hed ve". Every word must be a fare word, a passenger word or a filler.
const FARE_WORDS = new Set(["үнэ", "үнийг", "үнийн", "үнэтэй", "vne", "une", "price", "хэд", "hed"]);
const PASSENGER_WORDS = new Set(["хүүхэд", "хүүхдийн", "хүүхдэд", "хүүхдүүд", "хүүхдүүдийн", "том", "хүн", "хүний", "томчуудын",
  "нярай", "нярайн", "нярайд", "huuhed", "huuhdiin", "huuhded", "tom", "hun", "hunii", "nyarai", "nyarain", "child", "adult", "infant"]);
const FARE_FILLER = new Set(["нь", "ni", "вэ", "ve", "бэ", "be", "юу", "yu", "уу", "uu", "байна", "бна", "bna", "bn", "бол", "bol"]);
export function isFareOnlyQuestion(text: string): boolean {
  const words = text.toLowerCase().replace(/[?.!,]+/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 6 && words.some((word) => FARE_WORDS.has(word))
    && words.every((word) => FARE_WORDS.has(word) || PASSENGER_WORDS.has(word) || FARE_FILLER.has(word));
}

/** «Өөр сонголт харуулаач», «uur songt harii», «бусад аялал бий юу»: the rest of a shortened list, in a few words. */
const OTHER_OPTIONS_RE = /(?:^|\s)(?:өөр|бусад|uur|oor|busad)\s*(?:сонголт\p{L}*|songo?l?t\p{L}*|хувилбар\p{L}*|huvilbar\p{L}*|аялал\p{L}*|аялл\p{L}*|aylal\p{L}*|ayl\p{L}*)(?:\s|$|[?.!])/iu;
export function asksForOtherOptions(text: string): boolean {
  const words = text.trim().split(/\s+/u).filter(Boolean);
  return words.length > 0 && words.length <= 6 && OTHER_OPTIONS_RE.test(text);
}

/** A fare question for a named party under a list: "4 болон 7 настай хүүхэд төлбөр хэд вэ", "2 том 2 хүүхэдтэй явбал нийт". */
function asksFareForParty(text: string, listed: TravelTrip[], now: Date): boolean {
  const request = buildTripRequest(text, listed, undefined, now);
  // A date in the message picks the trip that departs then ("3/20 nd 2 hun" under a list).
  if (request.date || request.range || request.dates?.length) return false;
  return request.topics.includes("price") && request.passengers.length > 0 && !request.unsupportedPassengerSelection
    && resolveTripFromUserMessage(text, listed, { allowLooseFallback: false }).status === "not_found";
}

/** A date and generic question words carry no new destination identity. */
function dateFollowup(text: string, now: Date): string | null {
  if (!hasDepartureDateAvailabilityIntent(text, now) || requestsDateWindow(text, now)) return null;
  const requested = resolveRequestedDate(text, now);
  if (!requested) return null;
  const words = text.normalize("NFKC").toLowerCase().replace(/[^\p{L}]+/gu, " ").trim().split(/\s+/).filter(Boolean);
  return words.every(word => DATE_FOLLOWUP_WORDS.has(word)) ? requested.ymd : null;
}

export { parseNumberedChoice };

// ── Several picks at once under a numbered list («4, 7», «4 болон 7», «2 ба 5 нь») ──────────────────────────
// Owner 2026-12-11: customers look at the numbered pictures and name two or three of them in one message. The
// model read «4, 7» as it liked (or the turn went silent with a lead). Numbers that are not list positions —
// a head count «2 хүн», «4 том хүн 1 хүүхэд», a date «12/30», «3 өдөр», a price, a phone number — never pass:
// every word of the message must be a position, a joiner or a pick filler.
const MULTI_PICK_POSITION = /^(\d{1,2})(?:-?(?:р|r|дугаар|dugaar|дахь|dahi))?(?:-?(?:г|ийг|ыг|ийн|ын|iig|yg|g|iin))?$/u;
const MULTI_PICK_JOINERS = new Set([",", "ба", "болон", "бас", "мөн", "and", "ba", "bolon", "bas", "&", "+"]);
const MULTI_PICK_TAIL = new Set(["хоёул", "хоёулаа", "хоёуланг", "гурвуулаа", "гурвууланг", "hoyuul", "hoyulaa", "hoyulang", "gurvuulaa"]);
/** «Аль алийг нь үзчихье», «хоёуланг нь», «бүгдийг нь»: every row of the list (12-23: silence). */
const EVERY_ROW = /^(?:аль\s*алийг(?:\s*нь)?|хоёуланг(?:\s*нь)?|гурвууланг(?:\s*нь)?|бүгдийг(?:\s*нь)?|ali\s*aliig(?:\s*ni)?|hoyuulang(?:\s*ni)?|b[uv]gdiig(?:\s*ni)?)(?=\s|$)/iu;
const MULTI_PICK_CASE = /^-?(?:г|ийг|ыг|g|iig)$/u;
// «5 3 iig hari», «2, 4-ийг үзүүлээч», «3 5 ilgeegeech»: the asked-for look, with the rows. Unknown, the pick went to the
// model, which had nothing to say, and the customer met silence (owner's own test, 2026-12-13).
const MULTI_PICK_SHOW = /^(?:хар(?:и|ий|ъя|ья|ах|уул\p{L}*)|har(?:i|ii|ya|ah|uul\p{L}*)|үз(?:ье|ий|эх|чих\p{L}*|үүл\p{L}*)|[uv]z(?:ye|ii|iy|eh|chih\p{L}*|[uv][uv]l\p{L}*)|явуул\p{L}*|ya?v(?:uul|ul)\p{L}*|илгээ\p{L}*|ilgee\p{L}*|өг(?:өөч|нө|өөрэй)?|[ou]g(?:ooch|uuch|noo)?|мэдээл\p{L}*|medeel\p{L}*|дэлгэрэнгүй\p{L}*|delgerengu?i\p{L}*|авья|awya|awii|хэрэгтэй|heregtei)$/u;
/** At most this many trips are answered in full for one message; more gets one short line asking for 1–3. */
export const MULTI_PICK_MAX = 3;
/**
 * Asked when the customer names more than {@link MULTI_PICK_MAX} rows at once. Carries the list marker so the list
 * stays the open question (isTripChoiceQuestion), and never says «дугаараа» (that word reads as the phone ask).
 */
export const MULTI_PICK_LIMIT_REPLY = `Нэг дор 3 хүртэлх аяллын дэлгэрэнгүйг илгээе.\n${AMBIGUOUS_REPLY_MARKER} Дугаарыг нь бичээрэй 😊`;
/** Before the answers, when a number is not on the list («3 7 9» under seven trips). */
export const notOnListLine = (numbers: number[], count: number): string => `Жагсаалт 1–${count} хүртэл байгаа тул ${numbers.join(", ")} дугаар байхгүй 🙂 Бусдыг нь илгээе.`;

/** «4, 7», «4 7», «4 болон 7», «4,7-г», «2 ба 5 нь», «4 and 7»: two or more distinct list positions, ascending; else null. */
export function parseNumberedChoices(text: string, partyAsked = true): number[] | null {
  const normalized = text.normalize("NFKC").toLowerCase().trim()
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, " ").replace(/[\s.!?)]+$/u, "").trim();
  if (!normalized || /[/:]|\d\s*[.-]\s*\d|\d{3,}/u.test(normalized)) return null;
  const positions: number[] = [];
  // A word that only a pick has: a joiner word («болон», «and»), a case or rank ending («4-г», «2-р»), «хоёулаа».
  let marked = false;
  for (const token of normalized.replace(/[,，、;]/gu, " , ").split(/\s+/u).filter(Boolean)) {
    const position = MULTI_PICK_POSITION.exec(token);
    if (position) { positions.push(Number(position[1])); if (token !== position[1]) marked = true; continue; }
    if (MULTI_PICK_JOINERS.has(token) || MULTI_PICK_TAIL.has(token) || PICK_FILLER.has(token) || MULTI_PICK_SHOW.test(token) || MULTI_PICK_CASE.test(token)) {
      if (token !== ",") marked = true;
      continue;
    }
    return null;
  }
  // A list sent as text also asks «Хэдэн хүн явах вэ?» (its cards do not: `partyAsked`). There two bare numbers, the larger first and a party's size («2 1», «2, 1»,
  // «3 2»), answer that as well as they pick rows. Read as rows 1 and 2 they got two full trip answers and the party
  // was lost (review 12-11); unread, staff get the message as a lead.
  if (partyAsked && !marked && positions.length === 2 && positions[0] > positions[1] && positions[0] <= 6) return null;
  const distinct = [...new Set(positions.filter((n) => n >= 1))].sort((a, b) => a - b);
  return distinct.length >= 2 ? distinct : null;
}

/**
 * Several rows picked from the numbered list the bot just sent: `positions` (1-based, ascending, each a row of the
 * open list), or `tooMany` past {@link MULTI_PICK_MAX}. Null unless the last reply asked which trip, the open list has
 * at least two trips, and every number is one of its rows («2 5» under a 3-trip list is not a pick). Three or more
 * bare numbers are no party and no date, so there the rows that exist are picked and the rest named in `missing`
 * (2026-12-12: «3 7 9» under seven trips went to the model, which wrongly said trip 7 had no dates yet).
 */
export function listMultiPick(
  text: string,
  history: Array<{ role: "user" | "assistant"; text: string }>,
  pending: ClarificationState | null,
): { positions: number[]; missing?: number[] } | { tooMany: number[] } | null {
  const listed = pending?.candidateTripIds.length ?? 0;
  const rest = text.normalize("NFKC").toLowerCase().trim().replace(/[\s.!?]+$/u, "");
  const every = EVERY_ROW.exec(rest);
  const wantsEvery = every && rest.slice(every[0].length).split(/\s+/u).filter(Boolean).every((word) => PICK_FILLER.has(word) || MULTI_PICK_SHOW.test(word));
  const picked = wantsEvery ? Array.from({ length: listed }, (_, index) => index + 1)
    : parseNumberedChoices(text, /хэдэн\s+хүн|хэдүүлээ/iu.test(history.findLast((message) => message.role === "assistant")?.text ?? ""));
  if (!picked || listed < 2) return null;
  const last = lastAssistantReply(history);
  // Also right after several rows were answered: their list stays open (picksOnScreen).
  if (!last || !(isTripChoiceQuestion(last) || picksOnScreen(pending, last))) return null;
  const missing = picked.filter((n) => n > listed);
  if (missing.length) {
    const positions = picked.filter((n) => n <= listed);
    // «5 3 iig hari» under three rows: the asked-for look makes it a pick, so row 3 is answered and 5 named as missing.
    const asksToSee = text.normalize("NFKC").toLowerCase().split(/[\s,.!?]+/u).some((word) => MULTI_PICK_SHOW.test(word));
    const enough = asksToSee ? positions.length >= 1 : picked.length >= 3 && positions.length >= 2;
    return enough && positions.length <= MULTI_PICK_MAX ? { positions, missing } : null;
  }
  return picked.length > MULTI_PICK_MAX ? { tooMany: picked } : { positions: picked };
}

/** «2 зүгээр санагдаж байна, шууд нислэгтэй юу»: row 2, and what is asked about it (12-23: every direct flight was listed). */
/** What is left of «4-н хотын аялала» without the count: the word for a trip in any ending or slip, so nothing more was asked. */
const ONLY_TRIP_WORD = /^[\s?!.]*(?:аял\p{L}*|a[yj]a?l\p{L}*)?[\s?!.]*$/iu;
/** What a list of trips answers by itself: fares and days. «<Улс> виз хэрэгтэй юу» is no request for a list. */
const LISTED_TOPICS = new Set<string>(["price", "availability", "dates"]);
const LIKED_ROW = /^\s*(\d{1,2})\s*(?:-?\s*(?:р|дахь|dahi)\s*)?(?:нь\s+|ni\s+)?(?:зүгээр|гоё|дажгүй|таалагд\p{L}*|сонирх\p{L}*|z[uv]geer|goy|taalagd\p{L}*|sonirh\p{L}*)(?!\p{L})(?:\s+(?:санагд\p{L}*|sanagd\p{L}*|юм|yum|шиг|shig|байна|baina|бна|bna|бн|bn))*[\s,.!]*([\s\S]*)$/iu;

/** Trips whose name starts with a (possibly truncated) button title. */
function tripsNamedByPrefix(prefix: string, pool: TravelTrip[]): TravelTrip[] {
  const wanted = looseNorm(prefix);
  if (wanted.replace(/\s/g, "").length < 3) return [];
  const named = pool.filter((trip) => trip.status !== "draft" && looseNorm(trip.route_name).startsWith(wanted));
  // A sold-out sibling with the same opening words must not turn a tapped,
  // bookable trip into a "which one?" question.
  const bookable = named.filter((trip) => trip.status === "active");
  return bookable.length > 0 ? bookable : named;
}

export type FastPathRoute = {
  /** Text the deterministic matchers should see. */
  matchText: string;
  /**
   * Non-null when the customer's answer narrows to SEVERAL of the offered
   * candidates ("шууд нислэгтэй" when both offered trips are direct flights).
   * The caller must send a clarification listing exactly these trips instead
   * of running the matchers — handing a builder several names lets it rescore
   * and confidently pick one, which is a guess, not an answer.
   */
  scopedClarify: TravelTrip[] | null;
  /**
   * Optional context line for the scoped clarification ("8 сарын 24-нд эдгээр
   * аяллууд гарна:") so a date answer that fits several candidates reads as
   * an informed follow-up, not a blind re-ask.
   */
  scopedClarifyNote?: string;
  /** Asked after the list and its pages: «Өөр чиглэлийн шууд нислэгтэй аялал сонирхож байна уу?» (otherPlacesOffer.ts). */
  closingQuestion?: string;
  /**
   * The exact trip the customer picked from our list. `matchText` carries
   * only its NAME, and two catalogue trips can share a name (a cheaper and
   * a dearer hotel tier) — re-matching the name then re-asks forever.
   */
  chosenTripId?: string;
  /** What the understanding step read from the message, when it ran. */
  understanding?: Understanding;
  /** A destination the customer asked for that no trip goes to — answer that honestly. */
  notInCatalog?: string;
  /** The list is informational because a stated requirement failed or is unknown. */
  informationalAlternatives?: boolean;
  selection?: TripSelection;
  /** No offered/selected trip has this requested date: silently hand the question to staff. */
  unavailableDateWithinScope?: boolean;
  /** A requested property or new identity cannot be established from the available source. */
  unsupportedRequest?: boolean;
  /** Original customer question answered by a bare choice in the last trip menu. */
  requestText?: string;
  /** The trip enters the conversation this turn (no earlier selection of it): the answer names it. */
  newTrip?: boolean;
  /** The customer turned down the date(s) on the table: the nearest other departures (dateRejection.ts). */
  dateAlternatives?: { reply: string; tripIds: string[] };
  /** «3 нд яваад хэдэнд ирэх үү» under a chosen trip: when it gets back, from its departure and length (returnDate.ts). */
  returnDate?: { reply: string; tripId: string };
  /** A whole answer built from the trips' own data (listFollowUps.ts, returnDate.ts): sent as it is. */
  ready?: ReadyReply;
  /** Part of the question is staff's to answer: the lead written with this reply. */
  staffNote?: string;
  /** The trip of the ad the customer came from: the first row of the list. */
  leadTripId?: string;
  /**
   * The customer means a trip whose dates have ended (endedTrip.ts): named, shared as a link, or pointed back at
   * ("энэ аялал") right after its notice. The answer is about that trip; `requestText` carries the time asked.
   */
  endedTrip?: TravelTrip;
  /** The message is our own post of the chosen trip, shared into the chat (sharedTripPost.ts): answer with its card. */
  sharedPost?: boolean;
};

/** The message asks something besides when the trip departs. */
function asksBeyondDate(text: string, trips: TravelTrip[], now: Date): boolean {
  const request = buildTripRequest(text, trips, undefined, now);
  return request.passengers.length > 0 || Boolean(request.lodging)
    || request.topics.some((topic) => topic !== "availability" && topic !== "dates");
}

/** A reply that asked the customer to pick a trip — the only kind a pending clarification belongs to. */
export function isTripChoiceQuestion(reply: string): boolean {
  // "Not then; these trips depart on …" keeps those trips in scope: "hoyor sard" right after it
  // asks about them and got silence once the list counted as stale (live replay 2026-10-30).
  // "This trip is full / has ended; these are open": the customer's next words pick from those open trips
  // ("2-р сарын" is the one leaving in February). It got the earlier list's trip instead (live 2026-11-22).
  return reply.includes(AMBIGUOUS_REPLY_MARKER) || /аль\s+аялл/i.test(reply) || reply.startsWith(DATE_NOT_SCHEDULED_HEADING) || reply.includes(NEAREST_DATES_MARKER) || reply.includes(DATE_REJECTION_MARKER)
    || reply.includes(OPEN_ALTERNATIVES_HEADING) || reply.includes(ENDED_TRIP_MARKER) || reply.includes(NEVER_DATED_LINE);
}

/**
 * Every place the customer names must be in what the bot shows (placeCoverage.ts): a scoped list made
 * from this message keeps only the trips that hold all of them, and none left means the bot does not
 * know (staff take it). Live 2026-11-07: a two-city ask got a list of one trip that held neither city.
 */
export async function routeFastPathText(typed: Parameters<typeof routeFastPathTextInner>[0]): Promise<FastPathRoute> {
  // A place typed with its letters swapped, or one letter off beside a place of the same trip, is read as that place.
  const respelled = parseNumberedChoice(typed.text) ? null : slippedPlaces(typed.text, typed.trips);
  const input = respelled ? { ...typed, text: respelled, contextualUserText: (typed.contextualUserText ?? "").replace(typed.text, () => respelled) } : typed;
  const read = await testListRoute(input) ?? await testListOfPick(await routeCoveringPlaces(input), input.trips);
  const named = respelled && !read.requestText ? { ...read, requestText: respelled } : read;
  // «Бээжин» from the ad of one of the city's trips: that trip is the first row, also when the ad's title selected it.
  const ad = (named.scopedClarify?.length ?? 0) > 1 && !named.leadTripId && !named.unavailableDateWithinScope ? await getAdContext(input.senderId) : null;
  const advertised = ad?.tripIds.length === 1 ? named.scopedClarify!.find((trip) => trip.id === ad.tripIds[0]) : undefined;
  const routed = advertised ? { ...named, leadTripId: advertised.id, scopedClarify: [advertised, ...named.scopedClarify!.filter((trip) => trip !== advertised)] } : named;
  const route = await withOtherPlacesQuestion(input, routed).catch(() => routed);
  // The customer's constraints outlive any one trip (constraintLedger.ts); never a reason to fail a turn.
  await recordConstraints(input.senderId, { text: route.requestText || input.text, trips: input.trips,
    request: buildTripRequest(route.requestText || input.text, input.trips, route.understanding, input.now || new Date()) }).catch(() => {});
  return route;
}

/** «Шинжилгээний жагсаалт»: about the trip named, else the list on screen, the trip in hand, the ad's trips, every check-up trip. */
async function testListRoute(input: Parameters<typeof routeFastPathTextInner>[0]): Promise<FastPathRoute | null> {
  const { senderId, text, trips, history } = input;
  if (!asksTestList(text)) return null;
  const now = input.now || new Date();
  const open = checkupTrips(trips).filter((trip) => upcomingDepartures(trip, now).length > 0);
  const rest = withoutTestWords(text);
  const about = resolveTripFromUserMessage(rest, trips, { allowLooseFallback: false });
  if (!open.length || about.status === "not_found" && unknownPlaceTokens(rest, trips).length) return null;
  const within = (ids: Array<string | undefined>) => open.filter((trip) => ids.includes(trip.id));
  const previousReply = history && lastAssistantReply(history);
  const selection = await getTripSelection(senderId);
  const onScreen = previousReply && isTripChoiceQuestion(previousReply) ? within((await getClarificationState(senderId))?.candidateTripIds ?? []) : [];
  const asked = about.status === "verified" ? within([about.trip.id]) : about.status === "ambiguous" ? within(about.candidates.map((trip) => trip.id))
    : [onScreen, within([selection?.tripId]), within((await getAdContext(senderId))?.tripIds ?? []), open].find((found) => found.length) ?? [];
  const time = requestedDepartureScope(rest, now);
  const scope = time ? asked.filter((trip) => upcomingDepartures(trip, now).some((date) => departureMatchesScope(date, time))) : asked;
  if (!scope.length) return null;
  const answer = testListAnswer(text, scope);
  const staffNote = answer.staffNote ? { staffNote: answer.staffNote } : {};
  if ("choose" in answer) return { matchText: markNoTrip(text), scopedClarify: answer.choose, scopedClarifyNote: answer.note, ...staffNote };
  const tripId = answer.ready.tripIds[0];
  if (answer.offered.length > 1) await setClarificationState(senderId, answer.offered);
  else if (selection?.tripId !== tripId) await setTripSelection(senderId, { tripId, date: null, hotel: null, package: null, passengers: [] });
  return { matchText: markNoTrip(text), scopedClarify: null, ready: answer.ready, ...staffNote };
}

/** A number picked under «Аль аяллын шинжилгээний жагсаалт вэ?»: that trip's tests, when it has them (else its card). */
async function testListOfPick(route: FastPathRoute, trips: TravelTrip[]): Promise<FastPathRoute> {
  const trip = route.requestText && asksTestList(route.requestText) ? trips.find((own) => own.id === route.chosenTripId) : undefined;
  const answer = trip ? testListAnswer(route.requestText!, [trip]) : null;
  return answer && "ready" in answer && !answer.staffNote ? { ...route, ready: answer.ready } : route;
}

/** «Энэ шууд нислэгтэй юу» right after a picture the bot has not answered: «энэ» is the picture. */
function asksAboutSentPicture(history: Array<{ role: string; text: string }>, text: string): boolean {
  const unanswered = history.slice(history.findLastIndex((message) => message.role === "assistant") + 1);
  return /(?:^|[\s,.!?])(?:энэ|ene|энийг|eni+g+)(?:[\s,.!?]|$)/iu.test(text)
    && unanswered.some((message) => message.role === "user" && /илгээсэн\]$/iu.test(message.text.trim()));
}

async function routeCoveringPlaces(input: Parameters<typeof routeFastPathTextInner>[0]): Promise<FastPathRoute> {
  // Live 12-16: a screenshot, then «Ene shuud nislegteimu», was answered with every direct flight. The picture's own
  // pipeline names the trip or gets staff; this message is theirs too.
  if (input.history && asksAboutSentPicture(input.history, input.text) && !destinationWords(input.text, input.trips).length
    && !queryNamedPlaces(input.text, input.trips).places.length) {
    return { matchText: markNoTrip(input.text), scopedClarify: null, unsupportedRequest: true };
  }
  const route = await routeFastPathTextInner(input);
  // The free trips asked for (freeTrips.ts) need not hold the country, or the place they are «other than».
  if (!route.scopedClarify?.length || parseNumberedChoice(input.text) || freeTripsAsked(input.text, input.trips, input.now).length > 1 || resolveViaConnection(input.text, route.scopedClarify)?.status === "ambiguous") return route;
  // "A B C аялал" may ask for several trips at once, so a list need not have one trip holding every place;
  // but a place that NONE of the listed trips holds means the list ignores part of the question.
  const missingPerTrip = await Promise.all(route.scopedClarify.map((trip) => placesMissingFromTrip(input.text, trip, input.trips, input.getEndedTrips)));
  // A country the listed trips' own summary names («<city> бол <country>ын …») is not ignored (live 12-08).
  const ignored = (missingPerTrip[0] || []).filter((word) => missingPerTrip.every((missing) => missing.includes(word))
    && !route.scopedClarify!.some((trip) => tripDescribesWord(trip, word)));
  if (!ignored.length) return route;
  await clearClarificationState(input.senderId);
  return { matchText: markNoTrip(input.text), scopedClarify: null, unsupportedRequest: true };
}

const THIS_WORD = /(?:^|\s)(?:энэ|ene)(?=\s)/iu;
const INFO_ASKED = /мэдээл|medeel|medel|дэлгэрэнгүй|delgeren|танилцуулга|taniltsuulga/iu;
const ABOUT_OTHERS = /аялл?ууд|a[iy]a?ll?uud|(?:^|\s)(?:өөр|бусад|бүх|бүгд|ямар|хаашаа|uur|busad|buh|bvh|yamar|haashaa)(?=\s|$)/iu;

/** «Мэдээлэл авъя», «энэ аялалыг сонирхож байна»: words about the trip being talked about, naming none and no other. */
function asksAboutTripInHand(text: string): boolean {
  return isGenericTripRequest(text) && (THIS_WORD.test(text) || INFO_ASKED.test(text)) && !ABOUT_OTHERS.test(text);
}

async function routeFastPathTextInner(input: {
  senderId: string;
  text: string;
  contextualUserText: string;
  trips: TravelTrip[];
  /** Conversation so far; used to tell whether the last reply asked "which trip?". */
  history?: Array<{ role: "user" | "assistant"; text: string }>;
  now?: Date;
  /**
   * Reads which trip(s) the message is about (see tripUnderstanding.ts). Given
   * the trips of the list the bot last offered, in order. Null = could not
   * tell (model down, bad output) and the keyword routing below decides.
   */
  understand?: (pendingTripIds: string[], selection?: TripSelection | null, recentTripIds?: string[]) => Promise<Understanding | null>;
  /** Ended (archived) trips, loaded only when a word of the message names no active trip (placeCoverage.ts). */
  getEndedTrips?: () => Promise<TravelTrip[]>;
}): Promise<FastPathRoute> {
  const { senderId, text, contextualUserText, trips } = input;
  const now = input.now || new Date();
  const numericChoice = parseNumberedChoice(text);
  let requestText = text;
  if (numericChoice && input.history) {
    // Choosing an option completes the pending question; the digit does not
    // replace its requested facts. Use only the question before the latest
    // actual trip menu, never arbitrary older assistant prose.
    const lastReplyIndex = input.history.findLastIndex(message => message.role === "assistant");
    if (lastReplyIndex >= 0 && isTripChoiceQuestion(input.history[lastReplyIndex].text)) {
      const original = input.history.slice(0, lastReplyIndex).findLast(message => message.role === "user");
      const menu = input.history[lastReplyIndex].text;
      const belongsToMenu = !numericChoice.namePrefix || tripsNamedByPrefix(numericChoice.namePrefix, trips)
        .some(trip => looseNorm(menu).includes(looseNorm(trip.route_name)));
      if (belongsToMenu && original && !parseNumberedChoice(original.text)) requestText = original.text;
    }
  }
  // A destination supplied in answer to a calendar-only question completes
  // that request. Keep its date until the customer supplies a new one.
  if (!numericChoice && input.history && !requestedDepartureScope(intentTextOf(text, trips), now)) {
    const current = resolveTripFromUserMessage(text, trips, { allowLooseFallback: false });
    // Not after "that date has no departure; here are the dates": the customer was told the date is
    // off the schedule, so picking a trip drops it (getInheritedDateScope).
    const inherited = current.status !== "not_found" ? getInheritedDateScope({ history: input.history, trips, now }) : null;
    if (inherited) requestText = `${inherited.text}\n${text}`;
  }
  const storedSelection = await getTripSelection(senderId);
  const previousSelection = storedSelection && trips.some((trip) => trip.id === storedSelection.tripId)
    ? storedSelection : null;
  const resolve = (t: string, pool: TravelTrip[]) =>
    resolveTripFromUserMessage(t, pool, { allowLooseFallback: false });
  // Right after several rows were answered at once («1 3»), the answer of the turn is named: the customer has two or
  // three trips on screen, and an unnamed «Аль гарах өдрөөр…» read as being about the first of them (review 12-11).
  let nameFollowUp = false;
  const chose = async (trip: TravelTrip, understanding?: Understanding, pickOnly = false, identified = false): Promise<FastPathRoute> => {
    // Every place the customer names must be in the trip (placeCoverage.ts). A pick by number, or the trip
    // already selected, is the customer's own choice; anything else that leaves a named place out is a
    // trip the bot does not have: staff take it, and no trip is remembered for the next turn.
    // `identified`: the customer shared the trip's own page. Its post text is full of the trip's selling
    // words ("Диснейлэнд", "чөлөөт өдөр"), which read as places the trip lacks: the shared post got silence.
    const offered = (await getClarificationState(senderId))?.candidateTripIds || [];
    // A trip from the list the bot just offered is the customer's own pick too ("лумиагаас" under a list).
    if (!numericChoice && !identified && previousSelection?.tripId !== trip.id && !offered.includes(trip.id)
      && (await placesMissingFromTrip(text, trip, trips, input.getEndedTrips)).length) {
      return { matchText: markNoTrip(text), scopedClarify: null, unsupportedRequest: true };
    }
    await clearClarificationState(senderId);
    if (offered.includes(trip.id)) await rememberOfferedList(senderId, offered);
    // A trip new to the selection starts from what the customer already said about the party and the time.
    const carry = previousSelection?.tripId === trip.id ? null : ledgerCarryFor(await getConstraintLedger(senderId), trip, now);
    const selection = mergeTripSelection(trip.id, buildTripRequest(requestText, trips, understanding, now), previousSelection, carry);
    // The party belongs to the customer, not to one trip: a switch that states no head count keeps the
    // one already given (fares differ per trip, the people do not). Date, hotel and package are the
    // old trip's own and are not carried.
    if (previousSelection && previousSelection.tripId !== trip.id && !selection.passengers.length && previousSelection.passengers.length) {
      selection.passengers = previousSelection.passengers;
    }
    await setTripSelection(senderId, selection, offered);
    // A typed "3" picks the trip exactly as tapping its "3. <name>…" button does. As a
    // bare digit the turn asked for nothing, so no card was built and the free-text
    // model answered instead (or nothing was sent) — live replay 2026-10-30. A pick by
    // quality ("шууд нислэгтэй нь") under a list is the same choice.
    const turn = (numericChoice && !numericChoice.namePrefix) || pickOnly ? trip.route_name : websiteTripLinksInText(text).textWithoutUrls;
    // A trip that enters the conversation this turn is named in the answer: "tailand …" has several
    // trips, a pick by number names none, and a customer back after weeks may not remember. A follow-up
    // on the trip already selected stays compact (2026-10-30).
    return { matchText: joinContextAndTurn(trip.route_name, turn), scopedClarify: null, chosenTripId: trip.id, selection,
      ...(requestText !== text ? { requestText } : {}), ...(previousSelection?.tripId !== trip.id || nameFollowUp ? { newTrip: true } : {}) };
  };
  // An ended trip becomes the subject (endedTrip.ts): nothing is selected (it cannot be booked), and the reply's
  // own open trips become the offered list once the caller has built it.
  const endedRoute = async (trip: TravelTrip, ask = requestText): Promise<FastPathRoute> => {
    await setTripSelection(senderId, null);
    await clearClarificationState(senderId);
    return { matchText: markNoTrip(text), scopedClarify: null, endedTrip: trip, ...(ask !== text ? { requestText: ask } : {}) };
  };
  if ((hasUnsupportedOriginRequest(text) && !asksWhereItStarts(text)) || asksToJoinThere(text) || joinsFromThere(text) || asksForCompanion(text)) {
    return { matchText: markNoTrip(text), scopedClarify: null, unsupportedRequest: true };
  }
  // A shared website page identifies its trip before model interpretation,
  // old conversation context or a pending list can replace that identity.
  if (websiteTripLinksInText(text).slugs.length > 0) {
    const linked = resolve(text, trips);
    // A shared post is our own advertisement of the trip: it asks "tell me about this one". Its selling words
    // ("ЗАХИАЛГА", prices, "11-р сарын 19") are not the customer's questions; read as payment and booking-term
    // questions the data cannot answer, the post got silence (live 2026-11-22).
    const sharedPost = isSharedTripPost(text);
    if (linked.status === "verified") {
      if (!sharedPost) return chose(linked.trip, undefined, false, true);
      requestText = linked.trip.route_name;
      return { ...(await chose(linked.trip, undefined, true, true)), sharedPost: true };
    }
    // The page of a trip whose dates have ended (an old post shared again): that trip, said to have ended.
    const endedLink = input.getEndedTrips ? endedTripFromLink(text, await input.getEndedTrips()) : null;
    if (endedLink) return endedRoute(endedLink, sharedPost ? endedLink.route_name : requestText);
    await setTripSelection(senderId, null);
    await clearClarificationState(senderId);
    if (linked.status === "ambiguous") {
      await setClarificationState(senderId, linked.candidates.map((trip) => trip.id));
      return { matchText: text, scopedClarify: linked.candidates };
    }
    return { matchText: markNoTrip(text), scopedClarify: null };
  }
  // «Өөр чөлөөт аялал байна уу», «<улс> чөлөөт аялал хэд вэ»: the trips sold as free ones (freeTrips.ts).
  const freeTrips = numericChoice ? [] : freeTripsAsked(text, trips, now);
  if (freeTrips.length === 1) return chose(freeTrips[0], undefined, false, true);
  if (freeTrips.length > 1) {
    await setTripSelection(senderId, null);
    await setClarificationState(senderId, freeTrips.map((trip) => trip.id));
    return { matchText: markNoTrip(text), scopedClarify: freeTrips };
  }
  // «Халуун рашаан орсон уу» under one trip asks about THAT trip, also when another trip's name holds the words.
  const tripInPlay = previousSelection ? trips.find((trip) => trip.id === previousSelection.tripId) : undefined;
  if (tripInPlay && asksOnlyIfFeatureIncluded(text) && !isTripChoiceQuestion((input.history && lastAssistantReply(input.history)) || "")) {
    // «orson uu» in Latin letters is the same question.
    if (!/[а-яөүё]/iu.test(text)) requestText = `${text} үнэд багтсан уу`;
    return chose(tripInPlay, undefined, false, true);
  }
  // «Газрааруу нислэгүү», «вагон нь нийтийн үү», «нислэг нь МИАТ уу» of the trip in hand (wayOfTravel.ts).
  if (tripInPlay && !numericChoice && !isTripChoiceQuestion((input.history && lastAssistantReply(input.history)) || "")) {
    if (travelDetailUnknown(text, tripInPlay) || onlyStaffKnow(text, tripInPlay)) return { matchText: markNoTrip(text), scopedClarify: null, unsupportedRequest: true };
    const small = whereItStarts(text, tripInPlay) ?? daysInPlace(text, tripInPlay);
    if (small) return { matchText: text, scopedClarify: null, ready: small };
    if (asksLandOrFlight(text) || (asksIfByFlight(text) && tripTransport(tripInPlay) === "land")) {
      requestText = "Ямар тээврээр, нислэг үү ?";
      return chose(tripInPlay, undefined, false, true);
    }
    if (asksTravelDetail(text)) return chose(tripInPlay, undefined, false, true);
  }
  // «Энэ аялалыг сонирхож байна», «Мэдээлэл», «medeelel avya» while one trip is being talked about is about that trip:
  // it was answered «Аль аялал вэ?» or met silence (chats of 12-22..28).
  if (tripInPlay?.status === "active" && upcomingDepartures(tripInPlay, now).length > 0 && !numericChoice && asksAboutTripInHand(text)
    && (THIS_WORD.test(text) || (!asksForTripInfo(text) && (await getTripSelectionAgeMs(senderId) ?? 0) <= FRESH_START_AFTER_MS))
    && !buildTripRequest(text, trips, undefined, now).topics.length && !isTripChoiceQuestion((input.history && lastAssistantReply(input.history)) || "")) {
    return chose(tripInPlay, undefined, true, true);
  }
  // --- Several rows were just answered at once («1 3», «4, 7»; webhook multi-pick) ---
  // The list and its numbered pictures are still on screen: a bare «3» is row 3 (the pending list below, never the 3rd
  // date of the last answer), «эхнийх нь …» is the first pick, «нөгөөх нь …» the other one. Anything else that names
  // no trip is about the last trip answered, and its answer names it.
  const justPicked = picksOnScreen(await getClarificationState(senderId), input.history ? lastAssistantReply(input.history) : undefined);
  if (justPicked && !parseNumberedChoice(text) && resolve(text, trips).status === "not_found") {
    const pickedTrips = justPicked.map((id) => trips.find((trip) => trip.id === id)).filter((trip): trip is TravelTrip => Boolean(trip));
    const cue = detectContrastCue(text);
    const request = buildTripRequest(text, trips, undefined, now);
    // «нөгөө 2 хүн» is the same two people, not the other trip.
    const meant = cue === "first" ? pickedTrips.slice(0, 1)
      : cue && !request.passengers.length ? pickedTrips.filter((trip) => trip.id !== previousSelection?.tripId) : [];
    nameFollowUp = true;
    if (meant.length === 1) return chose(meant[0], undefined, !request.topics.length);
    if (meant.length > 1) {
      await setClarificationState(senderId, meant.map((trip) => trip.id));
      return { matchText: text, scopedClarify: meant };
    }
  }
  if (tripMenuQuestionIndex(text) !== null) {
    const explicit = resolve(text, trips);
    if (explicit.status === "verified") return chose(explicit.trip);
    const trip = explicit.status === "ambiguous" ? null : tripFromRecentMenu(text, input.history || [], trips);
    return trip ? chose(trip) : { matchText: markNoTrip(text), scopedClarify: null, unsupportedRequest: true };
  }
  const connection = resolveViaConnection(text, trips);
  if (connection) {
    // Both programme legs establish the transfer even when the trip title omits the hub.
    if (connection.status === "verified") return chose(connection.trip, undefined, false, true);
    if (connection.status === "ambiguous") {
      await setClarificationState(senderId, connection.candidates.map(trip => trip.id));
      return { matchText: text, scopedClarify: connection.candidates };
    }
    await clearClarificationState(senderId);
    await setTripSelection(senderId, null);
    return { matchText: markNoTrip(text), scopedClarify: null, unsupportedRequest: true };
  }
  const tappedOwnButton = isOwnButtonLabel(text);
  const choice = parseNumberedChoice(text);

  // --- An ended trip the customer names, or points back at, is the answer's subject (endedTrip.ts). ---
  // Before the offered list, the month and the model: "Шанхай жанжиажэ" names one ended trip whose words two open
  // trips share, and was answered with an earlier list's trip, another trip's "full", or silence (live 2026-11-22).
  if (!choice && !tappedOwnButton && input.getEndedTrips) {
    const lastReply = input.history ? lastAssistantReply(input.history) : undefined;
    const pointsBack = refersToThisTrip(text) && Boolean(lastReply && (lastReply.includes(ENDED_TRIP_MARKER) || lastReply.includes(NEVER_DATED_LINE)));
    if (pointsBack || typedNameWords(text).length >= 2) {
      const ended = await input.getEndedTrips();
      // "Энэ аялал 2 сард байгаа юу?" right after the notice: that ended trip, in the asked time.
      const pointedAt = pointsBack && resolve(text, trips).status !== "verified" ? endedTripOfReply(lastReply, ended) : null;
      if (pointedAt) return endedRoute(pointedAt, text);
      const named = endedTripNamedIn(text, ended, trips);
      // The trip on screen keeps a question about a place its own programme holds ("Диснейлэнд орох уу").
      const selected = previousSelection ? trips.find((trip) => trip.id === previousSelection.tripId) : undefined;
      // An open trip that holds every place typed is the one asked about, not the ended one that shares most of them.
      const openTrip = named ? resolve(text, trips) : null;
      if (named && openTrip?.status === "verified" && upcomingDepartures(openTrip.trip, now).length
        && !(await placesMissingFromTrip(text, openTrip.trip, trips, input.getEndedTrips)).length && placesMissingIn(text, named)) return chose(openTrip.trip);
      if (named && !(selected && !(await placesMissingFromTrip(text, selected, trips, input.getEndedTrips)).length)) return endedRoute(named);
    }
  }

  // --- 1. Pending clarification: scope the answer to what we offered. ---
  // The state is saved whenever a message matches several trips, even when
  // another branch then answered about one trip ("10 сарын 8-нд <хот>" got
  // that day's single trip). A follow-up "Үнэ хэд вэ" re-listed all six. The
  // list only counts if the last reply actually asked which trip; tapped
  // buttons carry the trip's name and are still honoured.
  const previousReply = input.history ? lastAssistantReply(input.history) : undefined;
  const pendingIsStale =
    previousReply !== undefined && !isTripChoiceQuestion(previousReply) && !choice && !tappedOwnButton
    // «… Аль аялал вэ?» under the listed trips' totals: the next traveller («13 настай хүүхэд») still joins that party.
    && !(/аль\s+аялал\s+вэ/iu.test(previousReply) && onlyAboutParty(text));
  const pending = pendingIsStale ? null : await getClarificationState(senderId);
  if (pendingIsStale) await clearClarificationState(senderId);
  const pendingTrips = pending
    ? pending.candidateTripIds
        .map((id) => trips.find((trip) => trip.id === id))
        .filter((trip): trip is TravelTrip => Boolean(trip))
    : [];
  // The same list's trips that did not fit on screen: a typed date or month is checked against them too, never a number.
  const hiddenTrips = pending?.hiddenTripIds?.length
    ? pending.hiddenTripIds
        .map((id) => trips.find((trip) => trip.id === id))
        .filter((trip): trip is TravelTrip => Boolean(trip) && !pendingTrips.includes(trip as TravelTrip))
    : [];
  const listTrips = [...pendingTrips, ...hiddenTrips];
  const openRows = choice && !pendingTrips.length ? await offeredList(senderId) : [];

  // «<place> <sight> үзүүлэх үү»: which of the trips go there, in their programmes' own words (sightQuestion.ts).
  const sight = choice || tappedOwnButton ? null : sightAnswer(text, listTrips, pendingTrips.length ? undefined : tripInPlay, trips, now);
  if (sight === "unknown") return { matchText: markNoTrip(text), scopedClarify: null, unsupportedRequest: true };
  if (sight) {
    if (sight.tripIds.length > 1 || sight.tripIds[0] !== tripInPlay?.id) await setClarificationState(senderId, sight.tripIds);
    return { matchText: text, scopedClarify: null, ready: sight };
  }
  if (!choice && !tappedOwnButton) {
    const otherDays = weekdayWishReply(text, pendingTrips, now);
    if (otherDays) {
      await setClarificationState(senderId, otherDays.tripIds);
      return { matchText: text, scopedClarify: null, ready: otherDays };
    }
    const lastAsked = input.history?.findLast((message) => message.role === "user" && !asksReturnDate(message.text))?.text;
    const listDay = lastAsked ? requestedDepartureScope(intentTextOf(lastAsked, trips), now) : null;
    const programmes = programmesOfList(text, pendingTrips) ?? lengthsOfList(text, pendingTrips)
      ?? returnsOfList(text, pendingTrips, listDay?.kind === "dates" && listDay.dates.length === 1 ? listDay.dates[0] : null, now);
    if (programmes) {
      await setClarificationState(senderId, pendingTrips.map((trip) => trip.id), hiddenTrips.map((trip) => trip.id));
      return { matchText: text, scopedClarify: null, ready: programmes };
    }
    const focus = pendingTrips.length === 1 ? pendingTrips[0] : !pendingTrips.length ? tripInPlay : undefined;
    const before = focus ? departuresBefore(text, focus, now) : null;
    if (before) return { matchText: text, scopedClarify: null, ready: before };
  }
  // «7» right after «6» was answered: row 7 of the same numbered list, whose pictures are still on screen (live 12-17: silence).
  if (choice && !choice.namePrefix && !pendingTrips.length && previousSelection) {
    const row = trips.find((trip) => trip.status === "active" && trip.id === openRows[choice.index]);
    if (row && row.id !== previousSelection.tripId) return chose(row);
  }
  const liked = !choice && !tappedOwnButton && pendingTrips.length ? LIKED_ROW.exec(text) : null;
  const likedTrip = liked ? pendingTrips[Number(liked[1]) - 1] : undefined;
  if (liked && likedTrip && resolve(liked[2], trips).status === "not_found") {
    const rest = liked[2].trim(), transport = rest ? buildTripRequest(rest, trips, undefined, now).transport : null;
    requestText = rest || likedTrip.route_name;
    const picked = await chose(likedTrip, undefined, !rest, true);
    // The liked trip does not travel the way asked: the question is read as one about the trip just picked.
    return transport && evaluateTripRequirement(likedTrip, { kind: "transport", transport }, now) !== "match"
      ? routeFastPathTextInner({ ...input, text: rest, contextualUserText: rest }) : picked;
  }
  const adOpened = await getAdContext(senderId);
  // The title of an ad that names its trip also selects it (adReferral.ts): untouched, the trip is still only the ad's.
  const onlyFromAd = Boolean(previousSelection && adOpened?.tripIds.length === 1 && adOpened.tripIds[0] === previousSelection.tripId
    && !previousSelection.date && !previousSelection.passengers.length);
  if (!choice && !tappedOwnButton && resolve(text, trips).status === "not_found") {
    const echoed = !pendingTrips.length && (!previousSelection || onlyFromAd) ? tripOfEchoedTitle(adOpened, text, trips) : null;
    if (echoed) return chose(echoed, undefined, isGenericTripRequest(text.replace(CITY_COUNT, " ")) || ONLY_TRIP_WORD.test(text.replace(CITY_COUNT, " ")), true);
    const counted = tripsOfCityCount(text, trips);
    const beside = (namedCountry(text, trips, now)?.rest ?? text).replace(CITY_COUNT, " ");
    if (counted.length === 1) return chose(counted[0], undefined, !beside.trim() || isGenericTripRequest(beside) || ONLY_TRIP_WORD.test(beside), true);
    if (counted.length > 1) {
      await setClarificationState(senderId, counted.map((trip) => trip.id));
      return { matchText: text, scopedClarify: counted };
    }
  }
  // «<amount> төгрөгийн аялал»: the fare the ad prints (adEcho.ts).
  const ofFare = !pendingTrips.length && !choice && !tappedOwnButton && resolve(text, trips).status === "not_found" ? tripOfNamedFare(adOpened, text, tripInPlay, trips, now) : null;
  if (ofFare) return chose(ofFare, undefined, true, true);
  const country = !choice && !tappedOwnButton && resolve(text, trips).status === "not_found" ? countryAskReply(text, trips, now) : null;
  if (country) return { matchText: markNoTrip(text), scopedClarify: null, ready: country };
  // A country typed alone means every trip that goes there, not the one with the country in its name.
  const ofCountry = !choice && !tappedOwnButton && !pendingTrips.length ? tripsOfNamedCountry(text, trips, now) : null;
  // Somebody already on a trip of that country goes on about it.
  const there = ofCountry?.trips.some((trip) => trip.id === previousSelection?.tripId) ? null : ofCountry;
  const countryLengths = ofCountry ? lengthsOfList(ofCountry.rest, ofCountry.trips) : null;
  if (countryLengths) {
    await setClarificationState(senderId, countryLengths.tripIds);
    return { matchText: markNoTrip(text), scopedClarify: null, ready: countryLengths };
  }
  if (there && resolve(text, trips).status !== "ambiguous"
    && buildTripRequest(there.rest, trips, undefined, now).topics.every((topic) => LISTED_TOPICS.has(topic))
    && resolve(there.rest, trips).status === "not_found" && !queryNamedPlaces(there.rest, trips).places.length && !unknownPlaceTokens(there.rest, trips).length) {
    await setClarificationState(senderId, there.trips.map((trip) => trip.id));
    // Matched without the country's word: it stands in one trip's name only, and a month beside it picked that trip again.
    return { matchText: markNoTrip(there.rest || "аялал"), scopedClarify: there.trips };
  }
  // What the ad the chat opened from shows answers a message that names no trip (adContext.ts).
  if (!pendingTrips.length && (!previousSelection || onlyFromAd) && !tappedOwnButton && !choice?.namePrefix) {
    const answered = answerFromAd({ context: adOpened, text, trips, previousReply, now,
      lastUserText: input.history?.findLast((message) => message.role === "user")?.text });
    // A trip already selected goes on below; only a lone number, and a list of a time or of short trips, are settled here.
    const settled = !previousSelection || (answered && ("trip" in answered ? isBareNumber(text) : SHORT_TRIPS.test(text) || requestedDepartureScope(text, now) !== null));
    const fromAd = settled ? answered : null;
    if (fromAd && "trip" in fromAd) return chose(fromAd.trip, undefined, fromAd.pick, true);
    if (fromAd) {
      const listed = fromAd.first ? [fromAd.first, ...fromAd.list.filter((trip) => trip.id !== fromAd.first!.id)] : fromAd.list;
      return { matchText: text, scopedClarify: listed, ...(fromAd.first ? { leadTripId: fromAd.first.id } : {}) };
    }
  }

  // The adult fare the customer quotes picks among the trips in scope (the list on screen, or the ad's trips):
  // «Том хүний үнэ <amount>₮ байхад нярайны үнэ ямар байна?» (an ad's stock question, live 12-05, twice) got silence.
  // Never across the whole catalogue: that ad's price had since gone up, and another country's hotel sold the same amount.
  const quotedFare = !choice && !tappedOwnButton && listTrips.length ? quotedAdultFare(text) : null;
  if (quotedFare && resolve(text, trips).status === "not_found") {
    const fits = tripsSellingAdultFare(quotedFare, listTrips, now);
    if (fits.length === 1) return chose(fits[0]);
    if (fits.length > 1 && fits.length < listTrips.length) {
      await setClarificationState(senderId, fits.map((trip) => trip.id));
      return { matchText: text, scopedClarify: fits };
    }
  }

  // The ad the chat opened from names a destination several trips share (adReferral.ts keeps them as a list not yet
  // shown). A first price or "tell me more" question that names no trip asks about the ad's trips: they are listed
  // with their fares. Live 12-03 .. 12-06: Meta's price button «Аяллын үнийг түрээслэх боломжтой юу?» got silence ten
  // times under an island ad, and «Can you tell me more about your ad?» got «Which trip?».
  if (!pendingTrips.length && hiddenTrips.length > 1 && !choice && !tappedOwnButton && !previousSelection
    && !requestedDepartureScope(intentTextOf(text, trips), now) && resolve(text, trips).status === "not_found"
    && (isGenericTripRequest(text) || isAdPricePreset(text) || buildTripRequest(text, trips, undefined, now).topics.includes("price"))) {
    return { matchText: text, scopedClarify: hiddenTrips };
  }

  // «uur songt harii» (show the other options) under a list that said «Өөр N сонголт бий»: the trips it did not show.
  // Live 12-07: silence, and a consultant had to answer.
  if (pendingTrips.length && hiddenTrips.length && !choice && !tappedOwnButton && asksForOtherOptions(text)
    && !requestedDepartureScope(intentTextOf(text, trips), now) && resolve(text, trips).status === "not_found") {
    return { matchText: text, scopedClarify: hiddenTrips, scopedClarifyNote: "Бусад сонголтууд:" };
  }

  const leavingThatDay = async (leave: string): Promise<FastPathRoute | null> => {
    const direct = resolve(text, trips);
    const named = direct.status === "verified" ? [direct.trip] : direct.status === "ambiguous" ? direct.candidates : [];
    for (const pool of named.length ? [named] : [listTrips, await tripsToAskedPlace(senderId, trips), trips]) {
      const found = tripsLeavingOn(pool, leave, now);
      if (found.length === 1) return { matchText: text, scopedClarify: null, returnDate: { reply: `${found[0].trip.route_name.trim()}
${returnDateReply(found[0].trip, leave, now)}`, tripId: found[0].trip.id } };
      const several = returningTripsReply(found, leave, now, "Тэр өдөр гарах аяллууд буцаж ирэх өдөртэйгөө:");
      if (!several) continue;
      await setClarificationState(senderId, found.map((row) => row.trip.id));
      return { matchText: text, scopedClarify: null, ready: { reply: several, tripIds: found.map((row) => row.trip.id), tag: "returning_on" } };
    }
    return null;
  };
  // «12/29-ны аялал хэд хоног вэ» with no trip in hand: that day's trips were listed without their lengths (live 12-28).
  if (!choice && !tappedOwnButton && !previousSelection && pendingTrips.length !== 1) {
    const day = dayOfLengthQuestion(text, now);
    const thatDay = day ? await leavingThatDay(day) : null;
    if (thatDay) return thatDay;
  }

  // «3 нд яваад хэдэнд ирэх үү» under a chosen trip asks when it gets back, not for a departure on that day
  // (live 12-16: «1 сарын 3-нд гарах аялал алга» to a customer who had chosen the 3/3 departure).
  if (!choice && !tappedOwnButton && asksReturnDate(text)) {
    const focus = pendingTrips.length === 1 ? pendingTrips[0] : previousSelection ? trips.find((trip) => trip.id === previousSelection.tripId) : undefined;
    const departure = focus ? departureForReturn(focus, text, previousSelection?.tripId === focus.id ? previousSelection.date : null, now) : null;
    const reply = focus && departure ? returnDateReply(focus, departure, now) : null;
    if (focus && reply) return { matchText: text, scopedClarify: null, returnDate: { reply, tripId: focus.id } };
    // A day of leaving is typed and no one trip in hand leaves then: the trips on screen that do, else those going to
    // the place asked for, else any (live 12-25, 12-26: the day's trips were listed with no day of return).
    const leave = departure ? null : typedLeavingDay(text, now);
    const thatDay = leave ? await leavingThatDay(leave) : null;
    if (thatDay) return thatDay;
    const days = focus && !departure && !leave ? returnDaysReply(focus, now) : null;
    if (focus && days) return { matchText: text, scopedClarify: null, returnDate: { reply: days, tripId: focus.id } };
    // «Hi, ene hezee irhu» with no trip in hand, on screen or typed: which trip is meant is asked (live 12-26: silence).
    if (!focus && !listTrips.length && !leave && !/\d/u.test(text) && text.trim().split(/\s+/u).length <= 6 && resolve(text, trips).status === "not_found" && !unknownPlaceTokens(text, trips).length) {
      return { matchText: markNoTrip(text), scopedClarify: null, ready: { reply: WHICH_TRIP_CLARIFY_REPLY, tripIds: [], tag: "return_date_which_trip" } };
    }
    // The departure is known but the trip does not say how long it lasts: no data, no answer; staff are told.
    if (focus && departure) return { matchText: markNoTrip(text), scopedClarify: null, dateAlternatives: { reply: "REFER", tripIds: [] } };
  }

  // «3.5 irheer» is the day they want to be BACK: the departure that returns then, never a departure on that day
  // (live 12-17: told that no trip leaves that day). None, or no trip in hand: staff are told.
  // «3.5» also reads as row 3 of a list, so a typed choice does not rule this out.
  const back = !tappedOwnButton ? wantedReturnDate(text, now) : null;
  if (back) {
    const focus = pendingTrips.length === 1 ? pendingTrips[0] : previousSelection ? trips.find((trip) => trip.id === previousSelection.tripId) : undefined;
    const departure = focus ? departureReturningOn(focus, back, now) : null;
    const reply = focus && departure ? returnDateReply(focus, departure, now) : null;
    if (focus && reply) return { matchText: text, scopedClarify: null, returnDate: { reply, tripId: focus.id } };
    // No single trip in hand, or it does not get back then: the trips on screen that do, else those of the place asked
    // for, else any open trip (live 12-16: silence).
    const asked = pendingTrips.length ? [] : await tripsToAskedPlace(senderId, trips);
    for (const pool of [listTrips, asked, ...(focus || asked.length ? [] : [trips])]) {
      const found = tripsReturningOn(pool, back, now);
      const several = returningTripsReply(found, back, now);
      if (!several) continue;
      await setClarificationState(senderId, found.map((row) => row.trip.id));
      return { matchText: text, scopedClarify: null, ready: { reply: several, tripIds: found.map((row) => row.trip.id), tag: "returning_on" } };
    }
    return { matchText: markNoTrip(text), scopedClarify: null, dateAlternatives: { reply: "REFER", tripIds: [] } };
  }

  // "Өдөр нь таарахгүй байна" / "өөр өдөр байгаа юу" under a trip or a list: the date on the table is the
  // problem, not the trip or the destination. The nearest OTHER departures of the same kind of trip in the
  // customer's direction (dateRejection.ts), decided before the model: it used to re-send the same dates,
  // the rejected one first (live 2026-11-13), and the model being down made it "the system is down".
  // The rejection may also NAME the date ("2/19 тохирохгүй", "2 сарын 19 таарахгүй") or only its day ("19 нь таарахгүй").
  const askedScope = tappedOwnButton ? null : requestedDepartureScope(intentTextOf(text, trips), now);
  // «Маргааш эсвэл нөгөөдөр гарах ямар аялал байна» beside a trip in hand asks what there is then, not about that trip.
  if (previousSelection && !pendingTrips.length && !choice && !tappedOwnButton && askedScope && WHICH_TRIPS_THEN.test(text) && resolve(text, trips).status === "not_found") {
    return { matchText: markNoTrip(text), scopedClarify: null };
  }

  const typedDates = askedScope?.kind === "dates" && doesNotSuit(text) ? askedScope.dates : [];
  const typedDay = !askedScope && doesNotSuit(text) ? rejectedDayOfMonth(text) : null;
  if (!choice && !tappedOwnButton && ((isDateRejection(text) && !askedScope) || typedDates.length || typedDay)) {
    const focus = pendingTrips.length ? pendingTrips : previousSelection ? trips.filter((trip) => trip.id === previousSelection.tripId) : [];
    if (focus.length) {
      const rejected = rejectedDates({ focus, typedDates, typedDay, selectionDate: pendingTrips.length ? null : previousSelection?.date ?? null, lastReply: previousReply, now });
      // Never offered again: what an earlier "other dates" reply already showed, and the date selected for the trip.
      const exclude = [...datesAlreadyOffered(input.history || [], now), ...(previousSelection?.date ? [previousSelection.date] : [])];
      const built = buildDateRejectionReply({ pool: rejectionPool({ focus, history: input.history || [], catalog: trips }), rejected,
        preference: rejectionPreference(text), now, exclude });
      if (built) {
        // The trip(s) in focus stay in scope beside the ones shown: the next date the customer types may be the focus
        // trip's own other departure, which the reply did not list (it must not be answered "no departure").
        await setClarificationState(senderId, [...new Set([...focus.map((trip) => trip.id), ...built.tripIds])]);
        return { matchText: text, scopedClarify: null, dateAlternatives: built };
      }
      // The customer turned down dates and every other bookable departure of that kind is already on screen
      // (or there is none): the bot has nothing real to offer. Staff, never a repeat of the same dates and
      // never the model's improvisation (no data, no answer). With no known date on the table the message is
      // an ordinary "when does it depart?" and keeps its normal path.
      if (rejected.length) return { matchText: markNoTrip(text), scopedClarify: null, dateAlternatives: { reply: "REFER", tripIds: [] } };
    }
  }

  // "Огноо нь", "хэзээ вэ" right after a "which trip?" list: the customer wants THOSE trips' dates.
  // Nothing names a trip, so it used to fall through to silence while staff were paged.
  if (pendingTrips.length > 1 && DATES_ONLY_RE.test(text.trim())) {
    return { matchText: text, scopedClarify: pendingTrips, scopedClarifyNote: "Эдгээр аяллын гарах өдрүүд:", informationalAlternatives: true };
  }

  // A head count under the list ("2 том хүн 1 нярай") prices the offered trips.
  // Decided before model interpretation: a reading of "the same trips" used to
  // drop the list and answer "Аль аялал вэ?", and asking again re-sent the list
  // without totals (live 2026-10-26).
  // The list on screen may answer a time ("цагаан сараар ямар аялал"): its fares are asked for the
  // departures just listed, so the window of that earlier turn travels with the question.
  const listedFares = async (): Promise<FastPathRoute> => {
    await setClarificationState(senderId, pendingTrips.map((trip) => trip.id));
    // «2 том хүн», then «13 настай хүүхэд», then «6, 11 настай»: one family told bit by bit (partySoFar.ts).
    const party = partySoFar(await getConstraintLedger(senderId), text, trips, now);
    if (party) return { matchText: party, scopedClarify: pendingTrips, requestText: party };
    const inherited = requestedDepartureScope(intentTextOf(text, trips), now) ? null : getInheritedDateScope({ history: input.history, trips, now });
    return inherited
      ? { matchText: joinContextAndTurn(inherited.text, text), scopedClarify: pendingTrips, requestText: `${inherited.text}\n${text}` }
      : { matchText: text, scopedClarify: pendingTrips };
  };
  if (pendingTrips.length > 1 && !choice && !tappedOwnButton
    && (isPassengerCountOnly(text) || (resolve(text, trips).status === "not_found" && onlyAboutParty(text) && partySoFar(await getConstraintLedger(senderId), text, trips, now)))) return listedFares();

  // A fare question right under the list ("хүүхдийн үнэ", "4 болон 7 настай хүүхэд төлбөр хэд вэ", "2 том 2
  // хүүхэдтэй явбал нийт") asks the listed trips' fares for that party. It got "Аль аялал вэ?" (P2-1) or the
  // answer model's menu of the same trips; the list now shows each trip's own fare and still lets them choose.
  if (pendingTrips.length > 1 && !choice && !tappedOwnButton && (isFareOnlyQuestion(text) || asksFareForParty(text, pendingTrips, now))) return listedFares();

  // A date under a trip or a destination list is a follow-up to that scope.
  // Run before model interpretation and whole-catalog matching: a missing
  // date must never replace the destination with an unrelated departure.
  // A dotted date can also resemble a numbered button ("4.11 ..."). Its
  // complete date shape takes precedence over that syntactic interpretation.
  const requestedFollowupDate = !tappedOwnButton ? dateFollowup(text, now) : null;
  const dateScope = pendingTrips.length ? pendingTrips
    : previousSelection ? trips.filter(trip => trip.id === previousSelection.tripId) : [];
  if (requestedFollowupDate && dateScope.length) {
    const departing = (pendingTrips.length ? listTrips : dateScope)
      // A day the website sells beside a written «every Sunday» is a departure too: it was denied and then listed
      // among the departures of the same reply (live 12-26).
      .filter(trip => trip.status === "active" && (tripMatchesRequestedDate(trip, requestedFollowupDate, now) || upcomingDepartures(trip, now).includes(requestedFollowupDate)));
    if (departing.length === 1) return chose(departing[0]);
    if (!departing.length && dateScope.length === 1 && hasClosedListedDeparture(dateScope[0], [requestedFollowupDate])) return chose(dateScope[0]);
    const candidates = departing.length ? departing : dateScope;
    await setClarificationState(senderId, candidates.map(trip => trip.id), departing.length ? [] : hiddenTrips.map(trip => trip.id));
    return { matchText: text, scopedClarify: candidates, unavailableDateWithinScope: departing.length === 0 };
  }

  // Read a calendar constraint before a model or an attribute scorer can
  // replace it with a generic destination menu. Keep the source trips intact;
  // presentation uses the same constraint to select their displayed dates.
  const calendarScope = !tappedOwnButton && !(numericChoice && requestText !== text)
    ? requestedDepartureScope(intentTextOf(requestText, trips), now) : null;
  if (calendarScope) {
    const current = resolve(text, trips);
    const matched = current.status === "verified" ? [current.trip]
      : current.status === "ambiguous" ? current.candidates : [];
    // A country beside a city («<country> <city> … <date>-<date>») matched the country's other trip too; when that one alone
    // left in the window, it was chosen, then held back for not visiting the city, and the customer got silence
    // (live 12-08). The trips that hold every place typed — in their name, or failing that in their own summary
    // («<city> бол <country>ын …») — are the ones asked about.
    const covering = matched.length > 1
      ? (await Promise.all(matched.map(async (trip) => {
        const missing = await placesMissingFromTrip(text, trip, trips);
        return missing.every((word) => tripDescribesWord(trip, word)) ? trip : null;
      }))).filter((trip): trip is TravelTrip => Boolean(trip))
      : matched;
    const named = covering.length ? covering : matched;
    // A date does not erase a new, unresolved destination. A word nothing else explains (not a date, a
    // holiday, a party, a verb or a word of the catalogue) is a NEW place; anything else is a question
    // about the trip(s) already in scope — "тааруулсан", "юмаа", "ионы" no longer make a follow-up a destination.
    const newPlace = !named.length && unknownPlaceTokens(intentTextOf(text, trips), trips).length > 0;
    // A holiday is answered by the holiday listing (catalogListing.ts: the holiday's real days, the window
    // named, the departures nearest to it), with or without a place — unless it only follows up on the
    // trip(s) in scope ("тэгвэл цагаан сараар гарах уу"). Asking what exists, naming several trips' place
    // or a place nothing holds is a new question, not a follow-up.
    // The holiday must be in THIS message: one carried over from an earlier turn (requestText) is a window
    // for the trips this message names, answered below with that window named.
    // "Энэ аялал цагаан сараар байгаа юу?" asks about the trip in scope, not what else exists then.
    if (holidayWindowOf(intentTextOf(text, trips), now)
      && (named.length > 1 || newPlace || (!named.length && dateScope.length > 0 && (asksWhatExists(intentTextOf(text, trips)) || (onlyFromAd && !pendingTrips.length && TRIPS_OF_A_TIME.test(text) && !LIKE_THIS_ONE.test(text))) && !refersToThisTrip(text)))) {
      await clearClarificationState(senderId);
      await setTripSelection(senderId, null);
      return { matchText: markNoTrip(text), scopedClarify: null };
    }
    // Prior selection is evidence only for an actual follow-up, never for a different name that
    // happens to ask about the same month.
    const scope = named.length ? named : !newPlace ? dateScope : [];
    if (!named.length && dateScope.length && newPlace) {
      return { matchText: markNoTrip(text), scopedClarify: null, unsupportedRequest: true };
    }
    if (calendarScope.kind === "unsupported") {
      return { matchText: requestText, scopedClarify: scope.length ? scope : null, unavailableDateWithinScope: true,
        unsupportedRequest: true, ...(requestText !== text ? { requestText } : {}) };
    }
    if (scope.length) {
      // Under a shortened list the trips behind «Өөр N сонголт» leave then too: a range or a month answered with
      // one of the three shown, or «no trip then», while others of that destination departed (12-14).
      const ofKind = filterTripsByTransportIntent(text, !named.length && pendingTrips.length && scope === dateScope ? listTrips : scope);
      const matching = ofKind.filter(trip => upcomingDepartures(trip, now).some(date => departureMatchesScope(date, calendarScope))
        || (calendarScope.kind === "dates" && calendarScope.dates.some(date => tripMatchesRequestedDate(trip, date, now))));
      if (matching.length === 1) return chose(matching[0]);
      // One trip and the asked day is a listed departure staff closed: the trip's answer says so.
      if (!matching.length && scope.length === 1 && calendarScope.kind === "dates" && hasClosedListedDeparture(scope[0], calendarScope.dates)) return chose(scope[0]);
      // One trip, nothing departing in the asked time, and the message asks more than the date
      // (the children's fares, the programme, the hotel): the trip's answer covers every part
      // and offers the nearest departures. "Not then, here are the dates" alone ignored the rest
      // of a family's opening message (Oct 24 shape).
      // "…цагаан сар тааруулсан ийм хөтөлбөртэй аялал": beside a holiday "хөтөлбөр" describes the trip
      // the customer wants, it is not a second question; the window answer covers the ask.
      const beyondText = holidayWindowOf(intentTextOf(requestText, trips), now) ? requestText.replace(/хөтөлбөр\p{L}*/giu, " ") : requestText;
      if (!matching.length && scope.length === 1 && asksBeyondDate(beyondText, trips, now)) return chose(scope[0]);
      const candidates = matching.length ? matching : scope;
      await setClarificationState(senderId, candidates.map(trip => trip.id));
      return { matchText: requestText, scopedClarify: candidates, unavailableDateWithinScope: matching.length === 0,
        // A window carried over from an earlier turn that none of the trips leaves in is not claimed as "no
        // departure then" - except a holiday's, whose reply names the window it assumed (dateNotScheduled.ts).
        ...(requestText !== text ? { requestText, ...(matching.length || holidayWindowOf(intentTextOf(requestText, trips), now) ? {} : { unsupportedRequest: true }) } : {}) };
    }
    if (calendarScope.kind === "dates" && hasDepartureDateAvailabilityIntent(text, now)
      && !filterTripsByTransportIntent(text, trips).some(trip => upcomingDepartures(trip, now)
      .some(date => departureMatchesScope(date, calendarScope)))) {
      return { matchText: markNoTrip(text), scopedClarify: null, unsupportedRequest: true };
    }
  }

  // «Шууд нислэгтэй юу», «7,8 honog»: a kind or a length, naming no place, keeps the destination the conversation is
  // about — the one the customer asked for, else the list on screen — and never lists other countries' trips (live 12-10
  // and 12-15: after a Hainan list, the direct flights of every destination; «7,8 honog» on a 14-day trip was told its
  // length). «Өөр / бүх … шууд нислэгтэй» asks beyond it: the catalogue answers.
  const lengths = LENGTH_ONLY.exec(looseNorm(text));
  const asksKind = queryWantsDirectFlight(text) || queryWantsLandFlightCombo(text) || queryWantsLandOnlyEnhanced(text);
  const placeAsked = () => tripsToAskedPlace(senderId, trips);
  if (!choice && !tappedOwnButton && asksFlightKind(text) && !lengths && OTHER_THAN_THIS_PLACE.test(text)
    && !queryNamedPlaces(text, trips).places.length && !destinationWords(text, trips).length) {
    const there = await placeAsked();
    const elsewhere = there.length ? ofKindElsewhere(text, trips, there) : [];
    if (elsewhere.length) {
      await setClarificationState(senderId, elsewhere.map((trip) => trip.id));
      return { matchText: text, scopedClarify: elsewhere };
    }
  }
  if (!choice && !tappedOwnButton && (asksKind || lengths) && !queryNamedPlaces(text, trips).places.length
    && !destinationWords(text, trips).length && !refersToThisTrip(text) && !BEYOND_THIS_PLACE.test(text)
    // A list on screen that holds trips of the asked kind is narrowed by the code above and below, with its dates.
    && !(asksKind && pendingTrips.length > 1 && filterTripsByTransportIntent(text, pendingTrips).length)) {
    const there = await placeAsked();
    const focused = trips.find((trip) => trip.id === previousSelection?.tripId);
    // The destination still holds: most of the list on screen goes there, or there is no list and no other place's trip.
    const holds = there.length > 0 && (pendingTrips.length
      ? pendingTrips.filter((trip) => there.includes(trip)).length * 2 >= pendingTrips.length
      : !focused || there.includes(focused));
    const scope = holds ? there : pendingTrips.length > 1 ? listTrips : [];
    const [fewest, most] = lengths ? [Number(lengths[1]), Number(lengths[2] || lengths[1])] : [0, 0];
    const fits = (list: TravelTrip[]) => asksKind ? filterTripsByTransportIntent(text, list)
      : list.filter((trip) => { const days = tripDurationDays(trip); return days !== null && days >= fewest && days <= most; });
    const matching = fits(scope);
    if (matching.length) {
      await setClarificationState(senderId, matching.map((trip) => trip.id));
      return { matchText: text, scopedClarify: matching };
    }
    if (holds) {
      // Nothing of that kind or length goes there: said, with what does go there.
      await setClarificationState(senderId, there.map((trip) => trip.id));
      const wanted = lengths ? `${[...new Set([fewest, most])].join("–")} өдрийн` : kindWordOf(text);
      return { matchText: text, scopedClarify: there, informationalAlternatives: true,
        scopedClarifyNote: `Энэ чиглэлд ${wanted} аялал одоогоор алга байна. Одоо байгаа аяллууд:` };
    }
  }

  // "Далайн аялал байна уу" with a trip already selected: asking whether a KIND of trip exists, and
  // the selected trip is not of that kind, is a new catalogue question, not a follow-up on it.
  // gpt-4.1-mini read it as the selected trip and answered with its date menu (live replay
  // 2026-11-02); the catalogue's own kind filter decides now, without a model call.
  if (previousSelection && !pendingTrips.length && !choice && !tappedOwnButton && ASKS_FOR_TRIP_KIND.test(text)
    && resolve(text, trips).status === "not_found") {
    const listing = buildCatalogListingReply(intentTextOf(text, trips), trips, now);
    if (listing?.listed.length && !listing.listed.some((trip) => trip.id === previousSelection.tripId)) {
      return { matchText: markNoTrip(text), scopedClarify: null };
    }
  }

  // "Аяллын мэдээлэл авъя" some time after a trip was tapped, with no word pointing back at it and no question a trip
  // answers: a fresh start, not that trip again (owner's own test, 2026-12-03: a tap 2 h 40 min earlier answered it).
  if (previousSelection && !pendingTrips.length && !choice && !tappedOwnButton && asksForTripInfo(text) && isGenericTripRequest(text)
    && !pointsBackAtTrip(text) && !buildTripRequest(text, trips, undefined, now).topics.length
    && (await getTripSelectionAgeMs(senderId) ?? 0) > FRESH_START_AFTER_MS) {
    await setTripSelection(senderId, null);
    return { matchText: markNoTrip(text), scopedClarify: null };
  }
  // The same words right after the ad's price button: the whole trip, not the price it was just sent (12-22).
  if (tripInPlay && isAdPricePreset(input.history?.findLast((message) => message.role === "user")?.text ?? "") && !pendingTrips.length && !choice && !tappedOwnButton && asksForTripInfo(text) && isGenericTripRequest(text)
    && !buildTripRequest(text, trips, undefined, now).topics.length) return chose(tripInPlay, undefined, true);

  // «<place> аялал мэдээлэл авья» from the ad of one of the place's trips: that whole trip, named, not its fares alone.
  if (onlyFromAd && tripInPlay && !ABOUT_OTHERS.test(text) && !pendingTrips.length && !choice && !tappedOwnButton && asksForTripInfo(text)) {
    const meant = resolve(text, trips);
    if (meant.status === "ambiguous" && meant.candidates.some((trip) => trip.id === tripInPlay.id)) return chose(tripInPlay, undefined, true);
  }

  // A generic follow-up on the selected trip ("хоол багтсан уу", "ene aylal dotor hool orson uu",
  // "huuhded hungulult bga yu"): no trip name, no place word, a topic the data answers. The
  // understanding model reaches the same conclusion (its rule 4) at the price of a model call
  // and a round trip, so it is not asked. A pending "which trip?" list is handled above.
  if (previousSelection && !pendingTrips.length && !choice && !tappedOwnButton
    && (isGenericTripRequest(text) || (confirmsFares(text) && resolve(text, trips).status === "not_found")) && !isKnownGreetingPhrase(text)) {
    const focused = trips.find((trip) => trip.id === previousSelection.tripId);
    if (focused && buildTripRequest(text, trips, undefined, now).topics.length) return chose(focused);
  }

  // «Shuud nisleg munuu» under a list narrows that list, and keeps its day (live 12-29: every direct flight of the season was sent).
  if (pendingTrips.length > 1 && !choice && !tappedOwnButton && asksFlightKind(text) && !BEYOND_THIS_PLACE.test(text)
    && !requestedDepartureScope(intentTextOf(text, trips), now) && !queryNamedPlaces(text, trips).places.length && !destinationWords(text, trips).length) {
    const day = getInheritedDateScope({ history: input.history, trips, now });
    const ofKind = day || isAttributePickOnly(text) ? filterTripsByTransportIntent(text, listTrips) : [];
    if (ofKind.length > 1) {
      await setClarificationState(senderId, ofKind.map((trip) => trip.id));
      return day ? { matchText: joinContextAndTurn(day.text, text), scopedClarify: ofKind, requestText: `${day.text}\n${text}` }
        : { matchText: text, scopedClarify: ofKind };
    }
    // Before the names are read: «нислэгтэй» must not pick the by-land trip that has «нислэг» in its name.
    if (ofKind.length === 1 && isAttributePickOnly(text)) return chose(ofKind[0], undefined, true);
  }

  // A pick by quality under the offered list ("shuud nislegtei ni", "газрын нь") that fits exactly
  // one offered trip is that trip, like a number. Read by the model, list position "1" was once
  // returned as catalogue key "T1" — a different trip — and the customer got a category list
  // instead of the trip (live evaluation 2026-11-02).
  if (pendingTrips.length > 1 && !choice && !tappedOwnButton && isAttributePickOnly(text)) {
    const scoped = resolve(text, pendingTrips);
    if (scoped.status === "verified") return chose(scoped.trip, undefined, true);
    const byAttribute = filterCandidatesByAttribute(text, pendingTrips);
    if (byAttribute.length === 1) return chose(byAttribute[0], undefined, true);
    // "gazraar yavdag ni": the way of travel picks the one offered trip that travels that way.
    const asksKind = queryWantsDirectFlight(text) || queryWantsLandFlightCombo(text) || queryWantsLandOnlyEnhanced(text);
    const byTransport = asksKind ? filterTripsByTransportIntent(text, pendingTrips) : [];
    if (byTransport.length === 1) return chose(byTransport[0], undefined, true);
  }

  // A catalogue hotel the customer names ("Velmor Plaza wifi bga yu") belongs to one trip: that is
  // the trip asked about. The destination word inside the hotel name used to bring the whole
  // destination's list, and the wifi question was never handed to staff (held-out 2026-11-02).
  if (!pendingTrips.length && !choice && !tappedOwnButton) {
    const byHotel = tripByNamedHotel(text, trips, now);
    if (byHotel) return chose(byHotel);
  }

  // «Хайнан, Дананг» after a trip was chosen: places no one trip holds together, and nothing else asked, are that list.
  if (!choice && !tappedOwnButton && !buildTripRequest(text, trips, undefined, now).topics.length && !unknownPlaceTokens(text, trips).length) {
    const places = queryNamedPlaces(text, trips).places;
    const found = places.length > 1 && !trips.some((trip) => tripMentionsAllPlaces(trip, places)) ? resolve(text, trips) : null;
    if (found?.status === "ambiguous") {
      await setClarificationState(senderId, found.candidates.map((trip) => trip.id));
      return { matchText: text, scopedClarify: found.candidates };
    }
  }

  // A place the trips only pass through, or one nothing flies to: said, before the list (placeOffer.ts).
  // «Нислэгтэй бну <place>» names its place, so a trip already in hand (the ad's) does not answer it with its fares.
  if (!choice && !tappedOwnButton) {
    const offer = (pendingTrips.length || previousSelection ? null : passedThroughOnly(text, trips, now)) ?? noFlightThere(text, trips, now);
    if (offer) {
      await setClarificationState(senderId, offer.trips.map((trip) => trip.id));
      return { matchText: text, scopedClarify: offer.trips, scopedClarifyNote: offer.note, informationalAlternatives: true };
    }
  }

  // --- 0. Understanding: one reading of the whole message decides the trip. ---
  // A numbered pick ("2", "2. <name>…") and a tap on one of our own buttons
  // stay deterministic below; everything else — names in any spelling,
  // follow-ups, "тэр", a date or length that narrows a destination — is read
  // once here instead of by keyword scoring.
  if (input.understand && !choice && !tappedOwnButton) {
    const understanding = await input.understand(pendingTrips.map((trip) => trip.id), previousSelection, await getRecentTripIds(senderId));
    if (understanding) {
      if ((understanding.unmet || understanding.unknownRequirement) && understanding.trips.length > 0) {
        await clearClarificationState(senderId);
        return {
          matchText: text,
          scopedClarify: understanding.trips,
          scopedClarifyNote: unmetNote(understanding) || unknownRequirementNote(understanding),
          informationalAlternatives: true,
          understanding,
        };
      }
      if (understanding.certainty === "one") {
        return { ...(await chose(understanding.trips[0], understanding, pendingTrips.length > 1 && isAttributePickOnly(text))), understanding };
      }
      if (understanding.certainty === "several" && understanding.intent !== "catalog") {
        // A question ABOUT the trips we just listed ("4 одтой юу?") is not a
        // new search: asking "which one?" again word for word reads as broken.
        // Leave the list pending and let the answer cover them.
        const offered = new Set(pendingTrips.map((trip) => trip.id));
        const sameAsOffered =
          !understanding.unmet &&
          offered.size === understanding.trips.length &&
          understanding.trips.every((trip) => offered.has(trip.id));
        if (sameAsOffered) return { matchText: text, scopedClarify: null, understanding };
        await setClarificationState(senderId, understanding.trips.map((trip) => trip.id));
        return {
          matchText: text,
          scopedClarify: understanding.trips,
          scopedClarifyNote: unmetNote(understanding) || widenedNote(understanding),
          understanding,
        };
      }
      // No trip meant (or a catalog question): the trip matchers downstream
      // must not pull one in from a weak word ("aylal", "мэнд", "үнэ").
      await clearClarificationState(senderId);
      if (understanding.intent === "catalog" || understanding.unknownDestination) await setTripSelection(senderId, null);
      // A named destination we do not sell — said plainly, but only when the
      // keyword matcher agrees nothing fits, so a typo of a real destination
      // can never be told "we don't have that".
      const notInCatalog =
        understanding.unknownDestination && resolve(text, trips).status === "not_found"
          ? understanding.unknownDestination
          : undefined;
      return { matchText: markNoTrip(text), scopedClarify: null, understanding, notInCatalog };
    }
  }

  if (pendingTrips.length > 0) {
    if (choice) {
      // The NAME in a tapped "2. <trip name>..." outranks its number:
      // the number belongs to whichever list the button came from, which may
      // not be the list we asked last.
      const byIndex = pendingTrips[choice.index];
      const named = choice.namePrefix ? tripsNamedByPrefix(choice.namePrefix, trips) : [];
      const namedPending = named.filter((trip) => pendingTrips.includes(trip));
      if (named.length > 0) {
        if (byIndex && named.includes(byIndex)) return chose(byIndex);
        if (namedPending.length === 1) return chose(namedPending[0]);
        if (named.length === 1) return chose(named[0]);
        const scoped = namedPending.length > 1 ? namedPending : named;
        await setClarificationState(senderId, scoped.map((trip) => trip.id));
        return { matchText: text, scopedClarify: scoped };
      }
      if (byIndex) return chose(byIndex);
    }
    // One of our own buttons ("Хөтөлбөр үзэх") is not an answer to "which
    // trip?". Attribute-matching the label against candidates picked one at
    // random (its words appear in a trip description) and sent that PDF.
    if (tappedOwnButton) {
      // A "list" of one: there is nothing to choose between.
      if (pendingTrips.length === 1) return chose(pendingTrips[0]);
      const contextual = contextualUserText !== text ? resolve(contextualUserText, trips) : null;
      if (contextual?.status === "verified") return chose(contextual.trip);
      await setClarificationState(senderId, pendingTrips.map((trip) => trip.id));
      return { matchText: text, scopedClarify: pendingTrips };
    }
    // "Огноо нь" asks about the options already on screen. Re-render those
    // exact options with their dates instead of clearing the list and going
    // silent because the phrase names no individual trip.
    const pendingDateQuestion = /^(?:огноо(?:\s+нь)?|гарах\s+огноо(?:\s+нь)?|хэзээ(?:\s+гарах)?|ognoo(?:\s+ni)?|garah\s+ognoo(?:\s+ni)?|hezee(?:\s+garah)?)$/iu.test(looseNorm(text));
    if (pendingDateQuestion) {
      await setClarificationState(senderId, pendingTrips.map((trip) => trip.id));
      return {
        matchText: text,
        scopedClarify: pendingTrips,
        scopedClarifyNote: "Эдгээр аяллын гарах өдрүүд:",
      };
    }
    // A head count under the list ("2 том хүн 2 хүүхэд") prices every offered
    // trip, and "мэдээлэл явуулаад өгөөрэй" asks about them — neither is a
    // change of topic. Re-offer the list instead of handing it to the model.
    const asksForCategory =
      queryWantsDirectFlight(text) || queryWantsLandFlightCombo(text) || queryWantsLandOnlyEnhanced(text);
    const refersToOfferedTrip =
      hasReferentialHint(text) ||
      /(?:аялал|aylal|ayalal)\s*(?:нь|ni)\b|(?:aylal|ayalal)n\b/iu.test(looseNorm(text));
    // One trip on offer and "аялал байна уу": that trip, not "Аяллууд: 1. <it> … Аль аяллыг нь сонирхож байна вэ?"
    // (a list of one asks nothing; live 2026-11-22).
    if (pendingTrips.length === 1 && isGenericTripRequest(text) && !asksForCategory) return chose(pendingTrips[0]);
    if (isPassengerCountOnly(text) || (isGenericTripRequest(text) && !asksForCategory)) {
      await setClarificationState(senderId, pendingTrips.map((trip) => trip.id));
      return { matchText: text, scopedClarify: pendingTrips };
    }
    const pickOnly = pendingTrips.length > 1 && isAttributePickOnly(text);
    const scoped = resolve(text, pendingTrips);
    if (scoped.status === "verified") return chose(scoped.trip, undefined, pickOnly);
    // An attribute answer that fits exactly one offered trip ("<хот>-оос",
    // the departure city in one candidate's description) settles it before
    // the whole catalog gets a say — the catalog check below took that city
    // as an unrelated trip with the city in its NAME (2026-09-21).
    const byAttribute = filterCandidatesByAttribute(text, pendingTrips);
    if (byAttribute.length === 1) return chose(byAttribute[0], undefined, pickOnly);
    const catalogDirect = resolve(text, trips);
    if (
      catalogDirect.status === "verified" &&
      !pendingTrips.some((trip) => trip.id === catalogDirect.trip.id)
    ) {
      return chose(catalogDirect.trip);
    }
    // If the current words identify a fresh trip, the branch above wins. With
    // no fresh match, "энэ/аялал нь ...?" is a question about the options on
    // screen, not a request for an unrelated whole-catalog transport list.
    if (asksForCategory && refersToOfferedTrip && filterTripsByTransportIntent(text, pendingTrips).length === 0) {
      const requestedKind = queryWantsDirectFlight(text)
        ? "шууд нислэгтэй"
        : queryWantsLandFlightCombo(text)
          ? "газар + нислэг хосолсон"
          : "газрын";
      await setClarificationState(senderId, pendingTrips.map((trip) => trip.id));
      return {
        matchText: text,
        scopedClarify: pendingTrips,
        scopedClarifyNote: `Эдгээр аялал ${requestedKind} биш. Одоогийн мэдээллээр:`,
        informationalAlternatives: true,
      };
    }
    // A date answer ("8 сарын 24-нд хэд вэ") narrows by DEPARTURE DATE — the
    // name/attribute matchers can't read dates, which used to clear the state
    // and re-clarify from the whole catalog. One departing candidate → that's
    // the trip; several → keep the clarification scoped to exactly those,
    // with the date echoed so the re-ask reads as informed.
    // "…шууд нислэгтэй ямар аялал" under a list: the date narrows, but only
    // to trips of that kind — a combo trip leaving that day was served as the
    // answer to a direct-flight question. No trip of that kind among the
    // offered ones means a fresh catalog question: fall through.
    const ofAskedKind = (list: TravelTrip[]) => (asksForCategory ? filterTripsByTransportIntent(text, list) : list);
    const requestedYmd = parseDepartureDateText(text, now)[0];
    if (requestedYmd) {
      const byDate = ofAskedKind(listTrips.filter((trip) =>
        tripMatchesRequestedDate(trip, requestedYmd, now),
      ));
      if (byDate.length === 1) return chose(byDate[0]);
      if (byDate.length > 1) {
        await setClarificationState(senderId, byDate.map((trip) => trip.id));
        const [, month, day] = requestedYmd.split("-");
        return {
          matchText: text,
          scopedClarify: byDate,
          scopedClarifyNote: `${Number(month)} сарын ${Number(day)}-нд эдгээр аялал гарна:`,
        };
      }
    }
    // A month answer ("1 сард", "10sar", "11 сард бна уу") narrows the same
    // way. When none of the offered trips departs that month, say so and list
    // what they DO have, instead of silently answering about one of them.
    const requestedMonth = requestedYmd ? null : resolveRequestedMonth(text, now);
    if (requestedMonth && (!asksForCategory || ofAskedKind(pendingTrips).length > 0)) {
      const byMonth = ofAskedKind(listTrips.filter((trip) => tripDepartsInMonth(trip, requestedMonth.month, now)));
      if (byMonth.length === 1) return chose(byMonth[0]);
      await setClarificationState(senderId, (byMonth.length > 0 ? byMonth : ofAskedKind(pendingTrips)).map((trip) => trip.id));
      return {
        matchText: text,
        scopedClarify: byMonth.length > 0 ? byMonth : ofAskedKind(pendingTrips),
        scopedClarifyNote: byMonth.length > 0
          ? `${requestedMonth.month} сард эдгээр аялал гарна:`
          : `${requestedMonth.month} сард гарах аялал эдгээрээс алга байна. Эдгээрийн гарах өдрүүд:`,
      };
    }
    if (scoped.status === "ambiguous") {
      // Refine the resolver's candidates with attribute containment: for
      // "5 өдөр нь" the resolver kept {4 өдөр, 5 өдөр} (digit-blind scoring),
      // but only one of them actually contains the customer's "5".
      const refined = filterCandidatesByAttribute(text, scoped.candidates);
      if (refined.length === 1) return chose(refined[0], undefined, pickOnly);
      const candidates = refined.length > 1 ? refined : scoped.candidates;
      await setClarificationState(senderId, candidates.map((trip) => trip.id));
      return { matchText: text, scopedClarify: candidates };
    }
    if (byAttribute.length > 1) {
      await setClarificationState(senderId, byAttribute.map((trip) => trip.id));
      return { matchText: text, scopedClarify: byAttribute };
    }
    // Nothing fits the offered options — the customer moved on.
    await clearClarificationState(senderId);
  }

  // A numbered button title with no (or an expired) pending question: its
  // name alone identifies the trip.
  if (choice?.namePrefix) {
    const named = tripsNamedByPrefix(choice.namePrefix, trips);
    if (named.length === 1) return chose(named[0]);
    if (named.length > 1) {
      await setClarificationState(senderId, named.map((trip) => trip.id));
      return { matchText: text, scopedClarify: named };
    }
  }

  // --- 2. Stateless current-message-first routing, capturing new ambiguity. ---
  const direct = resolve(text, trips);
  // Bug (found 2026-07-22 replaying real traffic): "hi" sent two days after
  // asking about a trip got that trip's stale price/dates re-served. A
  // greeting asks nothing and has no context to resolve — checked here (not
  // just in buildContextualUserText, which now never builds that pollution
  // for a greeting in the first place) so routeFastPathText is never
  // dependent on a caller having sanitized contextualUserText first.
  if (contextualUserText !== text && direct.status === "not_found" && isKnownGreetingPhrase(text)) {
    return { matchText: text, scopedClarify: null };
  }
  // The model could not read the message, so the customer's own words decide. They still do not
  // leave the trip they are on for a place word it contains or a transport word ("<хот>-оос нисэх
  // үү" matched a sibling's TITLE), the same rule the model path applies (tripIdentity.ts).
  const selectedTrip = previousSelection && !tappedOwnButton && !choice
    ? trips.find((trip) => trip.id === previousSelection.tripId) : undefined;
  if (selectedTrip && direct.status !== "not_found") {
    const named = direct.status === "verified" ? [direct.trip] : direct.candidates;
    const followsUp = buildTripRequest(text, trips, undefined, now).topics.length > 0 || pointsBackAtTrip(text);
    if (followsUp && verdictAgainstAnchor(text, named, [selectedTrip], trips).kind === "stay") return chose(selectedTrip);
  }
  // Our own button label never names a trip, however well it scores against
  // one — skip straight to context so the tap applies to the trip the
  // customer was actually looking at.
  if (direct.status === "verified" && !tappedOwnButton) {
    return { ...(await chose(direct.trip)), matchText: text };
  }
  // "Not that one, the other": the trip on screen is NOT the answer (tripContrast.ts).
  if (selectedTrip) {
    const contrast = contrastCandidates({ text, catalog: trips, selectedIds: [selectedTrip.id], stack: await getRecentTripIds(senderId) });
    const meant = (contrast?.tripIds || []).map((id) => trips.find((trip) => trip.id === id)).filter((trip): trip is TravelTrip => Boolean(trip));
    if (meant.length === 1) return chose(meant[0]);
    if (meant.length > 1) {
      await setClarificationState(senderId, meant.map((trip) => trip.id));
      return { matchText: text, scopedClarify: meant };
    }
  }
  const followupRequest = previousSelection ? buildTripRequest(text, trips, undefined, now) : null;
  const passengerWords = text.toLowerCase().replace(/[^\p{L}]+/gu, " ").trim().split(/\s+/);
  const onlyPassengerQuestion = Boolean(followupRequest?.passengers.length) && passengerWords.every((word) =>
    // "одоо 3 том хүн болсон" (now three adults): a change to the party (held-out 2026-11-02).
    /^(?:том|хүн|хүүхэд|хүүхдүүд|охин|охид|хүү|нярай|настай|нас|сартай|ба|болон|нийт|үнэ|хэд|хэдэн|төгрөг|вэ|ве|бид|явбал|байна|бна|бол|нэг|одоо|болсон|болчихсон|болно|нэмэгдсэн|нэмэгдлээ|хасагдсан|tom|hun|huuhed|huuhduud|ohin|okhin|huu|nyarai|nastai|nas|ba|bolon|niit|une|hed|heden|ve|odoo|bolson|bolno|nemegdsen|hasagdsan|adult|adults|child|children|infant|infants|years?|months?|old|total|price|how|much|for|and|with|now)$/iu.test(word));
  if (previousSelection && direct.status === "not_found" && !isKnownGreetingPhrase(text)
    && (tappedOwnButton || Boolean(followupRequest?.hotel) || onlyPassengerQuestion
      || (isLikelyContextDependentText(text) && Boolean(followupRequest?.topics.length)))) {
    const focused = trips.find((trip) => trip.id === previousSelection.tripId);
    if (focused) return chose(focused);
  }
  const contextual = contextualUserText !== text ? resolve(contextualUserText, trips) : null;
  if (tappedOwnButton && contextual?.status === "verified") {
    return chose(contextual.trip);
  }
  // Bug (found 2026-07-17 replaying real traffic): "<city>" alone after a
  // <city> (unrelated) reply returned <city>. isLikelyContextDependentText
  // treats ANY 1-2 word message as a follow-up reference (needed for real
  // pronouns like "тэр хэд вэ?"), but a bare destination name like "<city>"
  // is a complete, self-sufficient query — it happened to resolve AMBIGUOUS
  // (several real <city> trips), not "nothing", so it has its own opinion
  // that must be respected. Only let the contextual winner override when it's
  // actually one of the direct candidates (the same guard pickFastPathMatchText
  // already applies below) — otherwise it's a stale unrelated trip hijacking
  // an unrelated fresh query, exactly the class of bug this file's own
  // docstring warns about.
  // Context may narrow an ambiguous message only when the message ADDS
  // something ("шууд нислэгтэй нь", "газрын", "тэр үнэ"). A place name typed
  // again ("<хот>" right after one of its trips' cards) asks for the
  // destination again — it used to re-serve the card on screen instead of the
  // list of that destination's trips.
  const directRejectsContextual =
    direct.status === "ambiguous" &&
    !(
      contextual?.status === "verified" &&
      direct.candidates.some((trip) => trip.id === contextual.trip.id) &&
      addsNarrowing(text, direct.candidates)
    );
  if (
    contextualUserText !== text &&
    isLikelyContextDependentText(text) &&
    contextual?.status === "verified" &&
    !directRejectsContextual
  ) {
    return chose(contextual.trip);
  }
  const picked = directRejectsContextual
    ? text
    : pickFastPathMatchText(text, contextualUserText, (t) =>
        t === text ? direct : contextual ?? resolve(t, trips),
      );

  if (direct.status === "ambiguous") {
    await setClarificationState(senderId, direct.candidates.map((trip) => trip.id));
  } else if (contextual?.status === "ambiguous") {
    await setClarificationState(senderId, contextual.candidates.map((trip) => trip.id));
  }

  // Context is only for identifying the trip. Do not pass the whole previous
  // answer back into price/date/program builders: it may contain stale
  // qualifiers ("тийзгүй", "7 сар", an old price) that override what the
  // customer asks in the current turn. Once context resolves one trip, reduce
  // it to the canonical trip name plus the current message — and when context
  // resolves NOTHING, it has nothing to offer: the bot's previous reply full
  // of "үнэ"/"гарах" made "амжилт" a price question that matched no trip and
  // silently handed the customer to staff.
  if (picked === contextualUserText && contextual?.status === "verified") {
    return chose(contextual.trip);
  }
  if (picked === contextualUserText && contextual?.status !== "ambiguous") {
    return { matchText: customerTurn(picked), scopedClarify: null };
  }
  return { matchText: picked, scopedClarify: null };
}
