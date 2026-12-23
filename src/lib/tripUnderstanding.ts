/**
 * The model proposes an interpretation of Cyrillic, Latin spelling, typos and
 * follow-ups. Catalog keys prove existence, not customer intent. Independent
 * customer evidence bounds the identity, and the shared request parser checks
 * current constraints before a proposal may become a stored selection.
 */
import { slippedPlaces } from "./placeLikeTokens";
import type { TravelTrip } from "./travelTypes";
import {
  getAliases,
  isCalendarWeekPhrase,
  resolveTripFromUserMessage,
  withFutureDepartureDates,
} from "./travelFastPathsSearch";
import { keywordTokens, normText, phoneticLatinText } from "./travelTextNorm";
import { TRIP_TOPICS, buildTripRequest, parseRequestedPassengers, type RequestedPassenger, type TripSelection, type TripTopic } from "./tripRequest";
import { websiteTripLinksInText } from "./bookingWebsite";
import { holidayPromptLine } from "./holidayCalendar";
import { isKnownGreetingPhrase, isThanksOnly } from "./greetingPhrases";
import { MESSAGE_NEEDS, needCueMatches, type MessageNeed } from "./messageNeed";
import { contrastCandidates, detectContrastCue } from "./tripContrast";
import { respelledPlaces } from "./placeLikeTokens";
import { directionTripsNamedIn, isBareMention, pointsBackAtTrip, verdictAgainstAnchor } from "./tripIdentity";
import { REQUESTED_FACT_FIELDS, parseRequestedFacts, type RequestedFact } from "./requestedFacts";
import {
  evaluateTripRequirement,
  tripTransport,
  type RequirementKind,
  type TripRequirement,
  type TripTransport,
} from "./tripFacts";

export type TripIntent = "trip" | "catalog" | "booking" | "human" | "smalltalk" | "other";
export type Transport = TripTransport;

export type Understanding = {
  intent: TripIntent;
  topics?: TripTopic[];
  hotel?: string | null;
  package?: string | null;
  passengers?: RequestedPassenger[];
  /** The destination / trip words the customer used, if any. */
  place: string | null;
  /** Trips the message is about, after the code checks below. */
  trips: TravelTrip[];
  certainty: "one" | "several" | "none";
  date: string | null;
  range: [string, string] | null;
  month: number | null;
  days: [number, number] | null;
  transport: Transport | null;
  /** A requirement the customer stated that none of the trips meets. */
  unmet: RequirementKind | null;
  /** A requirement whose value is absent from every remaining trip. */
  unknownRequirement: RequirementKind | null;
  /** A specific destination the customer asked for that no trip goes to. */
  unknownDestination: string | null;
  /** Independently derived identity scope, before any selected ID is persisted. */
  evidence?: CustomerTripEvidence;
  requestedFacts?: RequestedFact[];
  /**
   * A non-trip need the model read (thanks, a group, barter, a ticket-only wish, a booking already made,
   * a complaint), kept only when its quoted evidence is in the customer's own words and carries a cue of
   * that class (messageNeed.ts). Absent when the model proposed none or the check failed.
   */
  need?: ModelNeed;
  /**
   * The trip(s) that were in focus when they failed the stated requirement, after which the customer's
   * direction was searched instead (directionForUnmetRequirement): the trips above are the direction's.
   */
  widenedFrom?: string[];
};

export type ModelNeed = { need: MessageNeed; evidence: string };

export type CustomerTripEvidence = {
  source: "current" | "pending" | "selection" | "history" | "none";
  tripIds: string[];
};

export type UnderstandingHistory = Array<{ role: "user" | "assistant"; text: string }>;

/** The model call, injected so routing stays testable without the network. */
export type AskJson = (systemText: string, userText: string) => Promise<string | null>;

const HISTORY_TURNS = 6;
const HISTORY_CHARS = 350;
// The model reads the next few departures only to recognise a trip; code then checks every
// stated date against the full schedule (rule 3 of SYSTEM_RULES says so). Eight dates per trip
// were a quarter of the catalogue's tokens on every call (2026-11-02).
const DATES_SHOWN = 4;
const MAX_RANGE_DAYS = 62;
const INTENTS: TripIntent[] = ["trip", "catalog", "booking", "human", "smalltalk", "other"];
const TRANSPORTS: Transport[] = ["direct_flight", "land", "land_flight", "cruise"];

function mongoliaToday(now: Date): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

function catalogLine(key: string, trip: TravelTrip, now: Date): string {
  const aliases = getAliases(trip).filter((alias) => alias.trim() && alias.trim() !== trip.route_name.trim());
  const dates = withFutureDepartureDates(trip, now).departure_dates.slice(0, DATES_SHOWN).join(", ");
  return [
    key,
    trip.route_name + (aliases.length ? ` (бас: ${aliases.slice(0, 6).join(", ")})` : ""),
    Array.isArray(trip.extra?.destinations) ? `чиглэл: ${trip.extra.destinations.filter((city) => typeof city === "string").join(", ")}` : "",
    trip.duration_text || "",
    // Unknown is left out rather than shown as "?": when only some trips
    // recorded a transport, the model passed over the "?" ones.
    tripTransport(trip) ? `тээвэр: ${tripTransport(trip)}` : "",
    `гарах: ${dates || "—"}`,
    trip.status === "sold_out" ? "суудал дууссан" : "",
  ]
    .filter(Boolean)
    .join(" | ");
}

const NEED_ENUM = MESSAGE_NEEDS.map((need) => `"${need}"`).join("|");

const SYSTEM_RULES = `You read customer messages for a Mongolian travel agency's chat and decide which catalog trip(s) a message is about. Customers write Mongolian in Cyrillic or Latin letters (e.g. "aylal" = аялал, "une" = үнэ, "hutulbur" = хөтөлбөр, "avi" = авъя), with typos, missing spaces and slang. Reply with ONLY this JSON object:
{"place": string|null, "intent": "trip"|"catalog"|"booking"|"human"|"smalltalk"|"other", "need": ${NEED_ENUM}|null, "need_evidence": "exact span from the new customer message"|null, "topics": ["price"], "requestedFacts": [{"field":"hotel.connectivity","evidence":"exact span from the new customer message"}], "hotel": string|null, "package": string|null, "passengers": [{"kind":"adult"|"child"|"infant","count":2,"age":number|null,"ageUnit":"year"|"month"}], "trips": ["T1"], "certainty": "one"|"several"|"none", "date": "YYYY-MM-DD"|null, "from": "YYYY-MM-DD"|null, "to": "YYYY-MM-DD"|null, "month": 1-12|null, "days": [min,max]|null, "transport": "direct_flight"|"land"|"land_flight"|"cruise"|null, "unknown_destination": string|null}

topics: ALL questions asked in this turn, chosen from price, availability, dates, hotel, duration, transport, program, includes, booking_terms, weather, photos, comparison, budget, discount. Preserve multiple topics: asking dates AND prices needs both answers. hotel/package: only a hotel name or program/package explicitly requested in this turn, otherwise null. passengers: only counts/ages explicitly stated in this turn; keep each child's age and unit, never invent it. 6 months old means age 6, ageUnit month, not six years old. A hotel star number is not a passenger age. The Selected offer below is persistent context for follow-ups, not new customer requirements.

need: set ONLY when the whole message is about something other than a catalog trip, else null. social = thanks, praise, feedback, an acknowledgement or a goodbye with no question; business_group = an organisation, team, company or a group of 10+ asks for travel, a bespoke route or an itemised quote; commercial_policy = barter, a contract, an invoice, instalments or any other commercial term; transport_only = a ticket, transfer or pick-up wanted without a trip; existing_booking = status, change or cancellation of a booking the customer already made; complaint = dissatisfaction with a service already received; policy = a visa, passport, insurance or travel-document rule. A trip question that merely contains such a word stays null. need_evidence: the exact words of the NEW customer message that show the need (null when need is null).

requestedFacts: preserve specific subquestions that a broad topic cannot answer. Allowed fields: ${REQUESTED_FACT_FIELDS.join(", ")}. Hotel connectivity, facilities, room properties, location/distance and rating are separate facts: naming a hotel or quoting its fare does not answer those questions. Other factual questions outside the listed topics belong to other.unsupported. For EACH such requirement copy its evidence exactly from the NEW customer message; never copy from history or catalog. A property word inside the trip/hotel's proper name alone is not a question about that property. Keep these alongside all ordinary topics in compound requests; do not omit a subquestion because it is unsupported.

place: the destination / trip words the CUSTOMER used in this message (any spelling), or null if they named none.

trips — catalog keys ONLY, never invent one:
1. Match the customer's place words against the trip names and aliases by meaning, across Cyrillic/Latin spellings and typos.
2. If one trip's name matches the customer's words clearly better than every other (they named a combination of places only that trip has, or typed most of its name), that trip alone, certainty "one".
3. If their place word is shared by several trips (a city or landmark several names contain), return ALL of those trips, certainty "several". Code checks their dates, length and transport against the full catalog. Do not discard a trip because its departure is not in the short next-departures list.
4. No place in the message: a follow-up ("үнэ хэд вэ", "хүүхэд хэд вэ", "1.5 настай", "цаг агаар", "тэр", "нь", a date, ages, a head count, a hotel question, a transport wish such as "нэг талдаа нисэх", "авъя"/"avi"/"захиалъя") is about the trip in focus — the one the bot's last reply was about, or ALL trips of the bot's last list — and any requirement it states applies to those trips. A bare number or "2." after the bot listed trips picks that item.
4b. Two destinations joined by "болон", "ба", "bolon", "," or "+" that NO single trip covers together → the trips of BOTH destinations, certainty "several".
5. A question about a KIND of trip with no place ("сурагчдын амралтаар", "далайн эрэг", "хүүхэдтэй") → the trips whose names show that kind, certainty "several", intent "catalog".
6. Generic words never identify a trip: аялал, үнэ, мэдээлэл, хөтөлбөр, зураг, захиалга, greetings. A common word that happens to sit inside a trip name is not a match unless the customer means that trip.
7. The destination is not in the catalog, or nothing is meant: trips [] and certainty "none".

unknown_destination: when the customer asks for a specific city or country that NO catalog trip visits, that place name as they wrote it; otherwise null.

intent:
- "trip": about a trip or destination (price, dates, seats, program, photos, hotel, weather, children, what is included, head count), or continuing about the trip in focus. Use this whenever "place" is not null.
- "catalog": what trips exist in general / in a month / of a kind, with NO place named and no trip in focus.
- "booking": wants to book/register, no trip named or in focus. "human": asks for a person. "smalltalk": greeting, thanks, emoji, ok. "other": anything else.

Requirements — fill ONLY when the customer states them in this message; never infer:
- date: one departure date they ask about, YYYY-MM-DD. A date without a year is the next one on or after today.
- from/to: a span of departure dates they ask about ("10/31-11/4", "10 сарын 20-оос 31") — both ends, YYYY-MM-DD.
- month: a month they ask about (1-12) when no exact date or span.
- days: trip length ONLY when they use хоног / өдөр / шөнө / day with a number ("5-6 хоног" → [5,6]). "од", "одтой", "odtoi" means hotel STARS, never days.
- "эхний 7 хоног" / "сүүлийн 7 хоног" / "ирэх долоо хоног" is a calendar WEEK, never a trip length: put it in from/to ("11 сарын эхний 7 хоног" → from the 1st to the 7th of that month) and leave days null.
- transport: "шууд нислэг" = direct_flight, "газрын"/"газраар"/"автобус"/"галт тэрэг" = land, a mix such as "газраар явж нислэгээр ирэх" or "хосолсон" = land_flight, "усан онгоц"/"круз" = cruise.`;

export function buildUnderstandingPrompt(input: {
  text: string;
  history: UnderstandingHistory;
  trips: TravelTrip[];
  pendingTripIds?: string[];
  selection?: TripSelection | null;
  now?: Date;
}): { system: string; user: string; keys: Map<string, TravelTrip> } {
  const now = input.now ?? new Date();
  const catalog = input.trips.filter((trip) => trip.status === "active" || trip.status === "sold_out");
  const keys = new Map<string, TravelTrip>();
  const lines = catalog.map((trip, index) => {
    const key = `T${index + 1}`;
    keys.set(key, trip);
    return catalogLine(key, trip, now);
  });
  const keyOf = new Map([...keys].map(([key, trip]) => [trip.id, key]));
  // Callers differ on whether history already holds the current message.
  const last = input.history[input.history.length - 1];
  const prior =
    last?.role === "user" && last.text.trim() === input.text.trim() ? input.history.slice(0, -1) : input.history;
  const recent = prior.slice(-HISTORY_TURNS).map((message) => {
    const body = message.text.replace(/\s+/g, " ").trim().slice(0, HISTORY_CHARS);
    return `${message.role === "user" ? "Customer" : "Bot"}: ${body}`;
  });
  const pending = (input.pendingTripIds || []).map((id) => keyOf.get(id)).filter(Boolean);
  // Only when the customer names a holiday, so the prompt stays identical (cached) otherwise.
  const holiday = holidayPromptLine(input.text, now);
  const user = [
    `Today: ${mongoliaToday(now)}`,
    ...(holiday ? [holiday] : []),
    "",
    "Catalog (key | name | length | next departures):",
    ...lines,
    "",
    "Conversation so far:",
    ...(recent.length ? recent : ["(none)"]),
    ...(pending.length ? ["", `Bot's last numbered trip list, in order: ${pending.map((key, i) => `${i + 1}=${key}`).join(", ")}`] : []),
    ...(input.selection && keyOf.has(input.selection.tripId) ? ["", `Selected offer: ${JSON.stringify({ ...input.selection, tripId: keyOf.get(input.selection.tripId) })}`] : []),
    "",
    `Customer's new message: ${input.text.trim()}`,
  ].join("\n");
  return { system: SYSTEM_RULES, user, keys };
}

function parseDays(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const nums = value.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n < 60);
  if (nums.length === 0) return null;
  return [Math.min(...nums), Math.max(...nums)];
}

const isYmd = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  for (let d = start; d <= end && out.length <= MAX_RANGE_DAYS; d = new Date(d.getTime() + 86_400_000)) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/** A word matches itself, and a stem matches its suffixed form ("<хот>" ~ "<хот>ын"). */
function wordMatches(word: string, token: string): boolean {
  if (word === token) return true;
  return Math.min(word.length, token.length) >= 4 && (word.startsWith(token) || token.startsWith(word));
}

/**
 * The model sometimes lists several trips when the customer's words name one:
 * "<A>-<B>" when only one trip visits both. Keep the single trip whose name
 * (or alias) contains every place word the customer used — only when they used
 * two or more, so one shared city never narrows to an arbitrary trip.
 */
function mentionsEveryPlaceWord(trip: TravelTrip, tokens: string[], includeDestinations = false): boolean {
  const destinations = includeDestinations && Array.isArray(trip.extra?.destinations)
    ? trip.extra.destinations.filter((city): city is string => typeof city === "string")
    : [];
  const text = [trip.route_name, ...getAliases(trip), ...destinations].join(" ");
  const words = normText(text).split(/\s+/);
  const phonetic = phoneticLatinText(text).split(/\s+/);
  return tokens.every(
    (token) =>
      words.some((word) => wordMatches(word, token)) ||
      phonetic.some((word) => wordMatches(word, phoneticLatinText(token))),
  );
}

/** Narrowing goes by the trip's own name and aliases: a city a trip merely visits must not tie it with the trip named after that city. */
function narrowByPlaceWords(place: string, trips: TravelTrip[]): TravelTrip[] {
  const tokens = keywordTokens(place).filter((token) => token.length >= 3);
  if (tokens.length < 2) return trips;
  const covering = trips.filter((trip) => mentionsEveryPlaceWord(trip, tokens));
  return covering.length === 1 ? covering : trips;
}

/**
 * "<place> in <month/dates>": every trip at that place, so the date check
 * below decides. The model kept only some of a city's trips (by name or
 * because others had less recorded detail) and the rest could never return.
 */
function withEveryTripAtPlace(place: string, picked: TravelTrip[], catalog: TravelTrip[]): TravelTrip[] {
  const tokens = keywordTokens(place).filter((token) => token.length >= 3);
  if (!tokens.length || !picked.length) return picked;
  const atPlace = catalog.filter((trip) => mentionsEveryPlaceWord(trip, tokens, true));
  if (atPlace.length <= picked.length || !picked.every((trip) => atPlace.includes(trip))) return picked;
  return atPlace;
}

/**
 * Turns the model's JSON into an Understanding, keeping only real catalog
 * trips and re-checking every stated requirement against the trip data.
 */
export function interpretUnderstanding(raw: string, keys: Map<string, TravelTrip>, now = new Date(), customerText = ""): Understanding | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|```\s*$/g, ""));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const place = typeof parsed.place === "string" && parsed.place.trim() ? parsed.place.trim() : null;
  let intent = INTENTS.includes(parsed.intent as TripIntent) ? (parsed.intent as TripIntent) : "other";
  // A named place is never a general catalog question, whatever the label.
  if (place && intent === "catalog") intent = "trip";
  const picked = (Array.isArray(parsed.trips) ? parsed.trips : [])
    .map((key) => keys.get(String(key).trim()))
    .filter((trip): trip is TravelTrip => Boolean(trip));
  const trips = [...new Map(picked.map((trip) => [trip.id, trip])).values()];
  let date = isYmd(parsed.date) ? parsed.date : null;
  let range: [string, string] | null =
    !date && isYmd(parsed.from) && isYmd(parsed.to) && parsed.from <= parsed.to ? [parsed.from, parsed.to] : null;
  const monthNum = Number(parsed.month);
  let month = Number.isInteger(monthNum) && monthNum >= 1 && monthNum <= 12 && !date && !range ? monthNum : null;
  // The model also reads "эхний 7 хоног" (the first WEEK) as a 7-day trip; never a length.
  let days = isCalendarWeekPhrase(customerText) ? null : parseDays(parsed.days);
  let transport = TRANSPORTS.includes(parsed.transport as Transport) ? (parsed.transport as Transport) : null;
  let topics = Array.isArray(parsed.topics) ? parsed.topics.filter((topic): topic is TripTopic => TRIP_TOPICS.includes(topic as TripTopic)) : [];
  let hotel = typeof parsed.hotel === "string" ? parsed.hotel.trim().slice(0, 160) || null : null;
  let packageName = typeof parsed.package === "string" ? parsed.package.trim().slice(0, 160) || null : null;
  let passengers = parseRequestedPassengers(parsed.passengers);
  let requestedFacts = parseRequestedFacts(parsed.requestedFacts, customerText);
  let unsupportedDateWindow = false;
  if (customerText.trim()) {
    const request = buildTripRequest(customerText, [...keys.values()], { topics, hotel, package: packageName, passengers, date, range, month, days, transport, requestedFacts }, now);
    ({ date, month, days, hotel, passengers, topics } = request);
    range = request.range || null;
    transport = request.transport || null;
    packageName = request.package;
    unsupportedDateWindow = Boolean(request.unsupportedDateWindow);
    requestedFacts = request.requestedFacts || [];
  }
  const unknownRaw = typeof parsed.unknown_destination === "string" ? parsed.unknown_destination.trim() : "";
  const unknownDestination = unknownRaw && trips.length === 0 ? unknownRaw.replace(/[«»"]/g, "").slice(0, 40) : null;

  // The model narrows by the customer's requirements; code confirms each one
  // against the data. A requirement nothing meets keeps the destination's
  // trips and is reported, so the reply says so instead of passing a near
  // miss off as an answer.
  let unmet: Understanding["unmet"] = null;
  let unknownRequirement: Understanding["unknownRequirement"] = null;
  // A trip the customer named in full stays theirs; only a place is widened.
  const namedInFull = trips.some((trip) => normText(trip.route_name).length >= 8 && normText(customerText).includes(normText(trip.route_name)));
  let fitting = unsupportedDateWindow ? [] : place && intent === "trip" && (date || range || month || transport || days) && !namedInFull
    ? withEveryTripAtPlace(place, trips, [...keys.values()])
    : trips;
  const checks: TripRequirement[] = [];
  if (transport) checks.push({ kind: "transport", transport });
  if (date) checks.push({ kind: "date", date });
  if (range) {
    const span = daysBetween(range[0], range[1]);
    checks.push({ kind: "range", dates: span });
  }
  if (month) checks.push({ kind: "month", month });
  if (days) checks.push({ kind: "days", days });
  for (const requirement of checks) {
    const evaluated = fitting.map((trip) => ({ trip, state: evaluateTripRequirement(trip, requirement, now) }));
    const matches = evaluated.filter((row) => row.state === "match").map((row) => row.trip);
    const unknown = evaluated.filter((row) => row.state === "unknown").map((row) => row.trip);
    if (matches.length > 0) {
      fitting = matches;
      continue;
    }
    if (unknown.length > 0) {
      fitting = unknown;
      unknownRequirement ||= requirement.kind;
      continue;
    }
    if (fitting.length > 0) {
      unmet = requirement.kind;
      break;
    }
  }
  if (!unmet && !unknownRequirement && place && fitting.length > 1) fitting = narrowByPlaceWords(place, fitting);
  // A sold-out trip is not a real alternative to a bookable one leaving the
  // same way — asking "which of these?" between them is a needless question.
  if (fitting.length > 1) {
    const bookable = fitting.filter((trip) => trip.status !== "sold_out");
    if (bookable.length > 0) fitting = bookable;
  }

  const certainty: Understanding["certainty"] =
    fitting.length === 0 ? "none" : fitting.length === 1 ? "one" : "several";
  return { intent, topics, hotel, package: packageName, passengers, place, trips: fitting, certainty, date, range, month, days, transport, unmet, unknownRequirement, unknownDestination, requestedFacts };
}

const TRANSPORT_LABEL: Record<Transport, string> = {
  direct_flight: "Шууд нислэгтэй",
  land: "Газрын",
  land_flight: "Газар + нислэг хосолсон",
  cruise: "Усан онгоцны",
};

const mdLabel = (ymd: string) => `${Number(ymd.slice(5, 7))} сарын ${Number(ymd.slice(8, 10))}`;

/**
 * Mongolian note shown above the trip list when a stated requirement has no
 * match. Worded to avoid the no-data silence patterns in reply.ts ("… гарах
 * аялал алга байна"), which would otherwise swallow the whole answer.
 */
export function unmetNote(understanding: Understanding): string | undefined {
  switch (understanding.unmet) {
    case "days": {
      const [a, b] = understanding.days!;
      return `${a === b ? a : `${a}-${b}`} өдрийн аялал одоогоор алга байна. Энэ чиглэлийн аяллууд:`;
    }
    case "date":
      return `${mdLabel(understanding.date!)}-нд гарах хуваарь байхгүй. Энэ чиглэлийн гарах өдрүүд:`;
    case "range":
      return `${mdLabel(understanding.range![0])} – ${mdLabel(understanding.range![1])}-ны хооронд гарах хуваарь байхгүй. Энэ чиглэлийн гарах өдрүүд:`;
    case "month":
      return `${understanding.month} сард гарах хуваарь байхгүй. Энэ чиглэлийн гарах өдрүүд:`;
    case "transport":
      return `${TRANSPORT_LABEL[understanding.transport!]} аялал энэ чиглэлд одоогоор байхгүй. Энэ чиглэлийн аяллууд:`;
    default:
      return undefined;
  }
}

export function unknownRequirementNote(understanding: Understanding): string | undefined {
  switch (understanding.unknownRequirement) {
    case "days":
      return "Аяллын хоногийн мэдээлэл баталгаатай бүртгэгдээгүй байна. Боломжит аялал:";
    case "date":
    case "range":
    case "month":
      return "Гарах өдрийн мэдээлэл баталгаатай бүртгэгдээгүй байна. Боломжит аялал:";
    case "transport":
      return "Тээврийн төрөл баталгаатай бүртгэгдээгүй байна. Аяллын зөвлөхөөс тодруулж өгөх боломжит аялал:";
    default:
      return undefined;
  }
}

/** Honest answer for a destination no trip goes to. */
export function notInCatalogReply(place: string): string {
  return `Уучлаарай, «${place}» чиглэлийн аялал одоогоор манайд байхгүй байна.`;
}

export async function understandTripMessage(typed: {
  text: string;
  history: UnderstandingHistory;
  trips: TravelTrip[];
  pendingTripIds?: string[];
  selection?: TripSelection | null;
  /** The trips the customer was on before the selected one, most recent first (tripSelectionState.ts). */
  recentTripIds?: string[];
  ask: AskJson;
  now?: Date;
}): Promise<Understanding | null> {
  // The place the routing reads in a slip (fastPathRouting.ts) is the evidence here too, or the reading would be thrown away.
  const respelled = slippedPlaces(typed.text, typed.trips);
  const input = respelled ? { ...typed, text: respelled, history: typed.history.map((message, index, all) =>
    index === all.length - 1 && message.role === "user" && message.text.trim() === typed.text.trim() ? { ...message, text: respelled } : message) } : typed;
  const { system, user, keys } = buildUnderstandingPrompt(input);
  if (keys.size === 0) return null;
  const raw = await input.ask(system, user).catch(() => null);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|```\s*$/g, ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    let evidence = customerTripEvidence(input, parsed.place);
    // A message that asks nothing about a trip (no topic, no pointing word) and that the model read as
    // not being about one has nothing a trip could answer. The model's reading wins over weak evidence
    // of any source, not only over inherited context: the customer's own words ("<хот> ... баярлалаа")
    // must not turn a thank-you or a policy question into a trip list. A bare destination typed alone
    // is still a destination question.
    const hasTopic = () => buildTripRequest(input.text, [...keys.values()], undefined, input.now).topics.length > 0;
    if (evidence.source !== "current" && parsed.intent !== "trip" && parsed.intent !== "booking" && !hasTopic()) {
      evidence = { source: "none", tripIds: [] };
    } else if (evidence.source === "current" && (parsed.intent === "smalltalk" || parsed.intent === "other")
      && !hasTopic() && !pointsBackAtTrip(input.text) && !isBareMention(input.text, [...keys.values()])) {
      evidence = { source: "none", tripIds: [] };
    }
    const allowed = new Set(evidence.tripIds);
    const groundedKeys = [...keys].filter(([, trip]) => allowed.has(trip.id)).map(([key]) => key);
    // A catalog key proves existence, not intent. Start from the independently
    // supported scope, then let the shared request checks narrow it. Otherwise
    // a model omission or arbitrary subset silently drops real alternatives.
    const place = evidence.source === "current" && customerMentions(input.text, parsed.place) ? parsed.place : null;
    const unknown = !groundedKeys.length && customerMentions(input.text, parsed.unknown_destination)
      ? parsed.unknown_destination : null;
    let interpreted = interpretUnderstanding(JSON.stringify({
      ...parsed, place, trips: groundedKeys,
      intent: evidence.source === "current" ? "trip" : parsed.intent,
      unknown_destination: unknown,
    }), keys, input.now, input.text);
    // A requirement the trip(s) in focus do not meet is asked about the customer's DIRECTION, not about
    // that one trip: check it on the direction's trips before anything says "none in this direction".
    if (interpreted?.unmet) {
      const direction = directionForUnmetRequirement(input, interpreted.trips, [...keys.values()]);
      if (direction) {
        const directionKeys = [...keys].filter(([, trip]) => direction.some((other) => other.id === trip.id)).map(([key]) => key);
        const again = interpretUnderstanding(JSON.stringify({ ...parsed, place, trips: directionKeys, intent: "trip", unknown_destination: null }),
          keys, input.now, input.text);
        if (again && again.trips.length) interpreted = { ...again, widenedFrom: interpreted.trips.map((trip) => trip.id) };
      }
    }
    const need = parseModelNeed(parsed.need, parsed.need_evidence, input.text);
    return interpreted ? { ...interpreted, evidence, ...(need ? { need } : {}) } : null;
  } catch { return null; }
}

/**
 * The direction a failed requirement is re-checked on: the trips the customer's own place words name
 * (directionTripsNamedIn) in this message, else in their latest earlier message that named a direction
 * holding the trip(s) in focus. Null when no such direction is wider than the focus: a trip the
 * customer only tapped or named by a word no other trip holds has no wider direction to search.
 */
function directionForUnmetRequirement(input: { text: string; history: UnderstandingHistory }, focus: TravelTrip[], catalog: TravelTrip[]): TravelTrip[] | null {
  const prior = input.history.at(-1)?.role === "user" && input.history.at(-1)?.text.trim() === input.text.trim()
    ? input.history.slice(0, -1) : input.history;
  const texts = [input.text, ...prior.slice(-HISTORY_TURNS).filter((message) => message.role === "user").map((message) => message.text).reverse()];
  const focusIds = new Set(focus.map((trip) => trip.id));
  for (const text of texts) {
    const direction = directionTripsNamedIn(text, catalog);
    if (!direction) continue;
    if (focusIds.size && !direction.some((trip) => focusIds.has(trip.id))) continue;
    return direction.length > focus.length ? direction : null;
  }
  return null;
}

/**
 * Heading above trips found by checking the customer's direction after the trip in focus failed the
 * requirement ("is there a ground trip?" under a flight trip): says plainly that such trips exist.
 */
export function widenedNote(understanding: Understanding): string | undefined {
  if (!understanding.widenedFrom?.length) return undefined;
  if (understanding.transport) return `Энэ чиглэлд ${TRANSPORT_LABEL[understanding.transport].toLowerCase()} аялал бий:`;
  if (understanding.date) return `${mdLabel(understanding.date)}-нд энэ чиглэлд гарах аялал бий:`;
  if (understanding.range) return `${mdLabel(understanding.range[0])} – ${mdLabel(understanding.range[1])}-ны хооронд энэ чиглэлд гарах аялал бий:`;
  if (understanding.month) return `${understanding.month} сард энэ чиглэлд гарах аялал бий:`;
  if (understanding.days) return `${understanding.days[0] === understanding.days[1] ? understanding.days[0] : understanding.days.join("-")} өдрийн аялал энэ чиглэлд бий:`;
  return undefined;
}

/**
 * The model proposes, the code checks: a need is kept only when it is one of the known classes, the
 * evidence it quotes is really in the customer's message, and that evidence carries a cue of the class.
 */
export function parseModelNeed(rawNeed: unknown, rawEvidence: unknown, customerText: string): ModelNeed | null {
  if (typeof rawNeed !== "string" || !(MESSAGE_NEEDS as readonly string[]).includes(rawNeed)) return null;
  if (!customerMentions(customerText, rawEvidence)) return null;
  const need = rawNeed as MessageNeed;
  return needCueMatches(need, rawEvidence, customerText) ? { need, evidence: rawEvidence.trim().slice(0, 200) } : null;
}

function customerMentions(text: string, value: unknown): value is string {
  if (typeof value !== "string" || value.trim().length < 3) return false;
  const normalized = normText(value), phonetic = phoneticLatinText(value);
  return normalized.length >= 3 && normText(text).includes(normalized)
    || phonetic.length >= 3 && phoneticLatinText(text).includes(phonetic);
}

/**
 * A model may interpret an evidenced scope; it cannot create that scope itself.
 *
 * The trip the customer is already on (the selection, or the list the bot just offered) is the
 * ANCHOR and the default. The customer's own words move away from it only when they name something
 * the anchor lacks (tripIdentity.ts); a place word the anchor itself contains, or a transport or kind
 * word ("нисэх", "нислэгтэй"), never does. "Not that one, the other one" (tripContrast.ts) means the
 * anchor is not the answer.
 */
export function customerTripEvidence(input: {
  text: string; history: UnderstandingHistory; trips: TravelTrip[];
  pendingTripIds?: string[]; selection?: TripSelection | null; recentTripIds?: string[];
}, proposedPlace?: unknown): CustomerTripEvidence {
  const catalog = input.trips.filter(trip => trip.status === "active" || trip.status === "sold_out");
  const byId = new Map(catalog.map(trip => [trip.id, trip]));
  // A fully booked trip the customer names is still THAT trip: identity includes it, availability is
  // the answer's concern (case 13: the sibling's card was presented as the answer).
  const resolve = (text: string) => {
    const said = normText(text);
    const named = catalog.filter(trip => normText(trip.route_name).length >= 8 && said.includes(normText(trip.route_name)));
    const distinct = named.filter(trip => !named.some(other => normText(other.route_name).length > normText(trip.route_name).length
      && normText(other.route_name).includes(normText(trip.route_name))));
    if (distinct.length) return distinct.map(trip => trip.id);
    const result = resolveTripFromUserMessage(text, catalog, { allowLooseFallback: false, includeSoldOut: true });
    return result.status === "verified" ? [result.trip.id]
      : result.status === "ambiguous" ? result.candidates.map(trip => trip.id) : [];
  };
  const tripsOf = (ids: string[]) => ids.map(id => byId.get(id)).filter((trip): trip is TravelTrip => Boolean(trip));
  const pending = tripsOf(input.pendingTripIds || []);
  const selected = input.selection ? tripsOf([input.selection.tripId]) : [];
  const anchor = pending.length ? pending : selected;
  const anchorSource: "pending" | "selection" = pending.length ? "pending" : "selection";

  /**
   * What the message's own words say, judged against the anchor: "none" = they resolve to no trip,
   * "stay" = they resolve to trips but nothing in them leaves the anchor.
   */
  const fromWords = (said: string, ids: string[]): CustomerTripEvidence | "none" | "stay" => {
    if (!ids.length) return "none";
    if (!anchor.length) return { source: "current", tripIds: ids };
    const verdict = verdictAgainstAnchor(said, tripsOf(ids), anchor, catalog);
    return verdict.kind === "stay" ? "stay" : { source: "current", tripIds: verdict.trips.map(trip => trip.id) };
  };
  let words = fromWords(input.text, resolve(input.text));
  // The place is there but misspelled: read as the catalogue's own word before anything inherits an earlier trip.
  const respelled = typeof words === "string" ? respelledPlaces(input.text, catalog) : null;
  const reread = respelled ? fromWords(respelled, resolve(respelled)) : "none";
  if (reread !== "none") words = reread;
  const wordsEvidence = typeof words === "string" ? null : words;
  const switched = wordsEvidence !== null && anchor.length > 0
    && !wordsEvidence.tripIds.some(id => anchor.some(trip => trip.id === id));
  // "Not the previous one, the other one with the sea": the anchor is NOT the answer. A message that
  // names a different trip by something it has (above) is a switch already; otherwise the contrast
  // cue resolves among the other trips, the ones the customer was shown first.
  if (!switched && (selected.length || (input.recentTripIds || []).length)) {
    const contrast = contrastCandidates({ text: input.text, catalog, selectedIds: selected.map(trip => trip.id), stack: input.recentTripIds || [] });
    if (contrast) return { source: "current", tripIds: contrast.tripIds };
    // "Not this one" with no other trip to point at: the trip on screen is exactly what was refused,
    // so it is not the answer either. No trip is evidenced and nothing is quoted from it.
    if (selected.length && detectContrastCue(input.text) === "not_this") return { source: "none", tripIds: [] };
  }
  if (wordsEvidence) return wordsEvidence;
  if (websiteTripLinksInText(input.text).slugs.length || isKnownGreetingPhrase(input.text) || isThanksOnly(input.text)) {
    return { source: "none", tripIds: [] };
  }
  // A destination span present in the actual turn may be isolated from its
  // question words for the existing spelling-tolerant resolver. An unknown
  // fresh destination must not inherit the previous trip.
  if (customerMentions(input.text, proposedPlace)) {
    const place = fromWords(input.text, resolve(proposedPlace));
    if (typeof place !== "string") return place;
    if (place === "none") return { source: "current", tripIds: [] };
  }
  if (anchor.length) return { source: anchorSource, tripIds: anchor.map(trip => trip.id) };
  // Earlier messages name a trip only for a follow-up: a question about a trip, or a word pointing
  // back at one ("тэр", "үнэ"). A message with neither ("barter awdag u") asks nothing a trip answers,
  // and re-reading the old request turned it into the old trip list.
  const followsUp = buildTripRequest(input.text, catalog, undefined).topics.length > 0 || pointsBackAtTrip(input.text);
  const prior = input.history.at(-1)?.role === "user" && input.history.at(-1)?.text.trim() === input.text.trim()
    ? input.history.slice(0, -1) : input.history;
  for (const message of followsUp ? prior.slice(-HISTORY_TURNS).reverse() : []) {
    if (message.role !== "user") continue;
    const ids = resolve(message.text);
    if (ids.length) return { source: "history", tripIds: ids };
  }
  return { source: "none", tripIds: [] };
}

/** True when trip understanding should run (it can be switched off without a deploy). */
export function tripUnderstandingEnabled(): boolean {
  return (process.env.TRIP_UNDERSTANDING || "on").toLowerCase() !== "off";
}
