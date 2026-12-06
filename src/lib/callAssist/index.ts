/**
 * Call helper entry point: one typed line (or a tapped choice) and the call so far in, the card out.
 *
 *   line ─► shorthand ─► request (date, party, hotel…) ─► which trip? ─► facts of that trip on that day
 *        ─► alternatives (same trip, same direction, other trips around the day) ─► spoken lines
 *
 * Pure apart from `loadEnded` (the archived-trip lookup). The caller passes the customer-visible catalogue (hidden trips
 * out, customer wording applied), exactly the list the bot answers from.
 */
import { publishedTripWebsiteLink } from "../bookingWebsite";
import { customerDate } from "../customerDate";
import { askedTimeOf, buildEndedTripReply, sameDirectionTrips } from "../endedTrip";
import type { TravelTrip } from "../travelTypes";
import { lowestAdultFareFrom } from "../tripOffers";
import { buildTripRequest } from "../tripRequest";
import { buildAlternatives, callWindow, NO_ALTERNATIVES, offerTrip, type Alternatives } from "./alternatives";
import { bookableDays, dateOption, dayFacts, money, partyText, tripInfoLines, type DayFacts } from "./facts";
import { applyCallLine, callNameWords, normalizeShorthand, sanitizeCallState } from "./parse";
import { resolveCallTrip, type CallTripResolution } from "./resolve";
import { buildNote, buildObjections, buildSay, optionText, pickSay, tripOptionText } from "./script";
import { type CallAssistResult, type CallLineInput, type CallNeed, type CallState, type DateOption, type FareRow, type SayLine, type TripOption } from "./types";

export type { CallAssistResult, CallLineInput, CallState } from "./types";
export { EMPTY_CALL_STATE } from "./types";

export type CallAssistInput = CallLineInput & {
  /** The customer-visible catalogue. */
  trips: TravelTrip[];
  /** Archived trips whose dates ended; read only when the line names a trip the open catalogue lacks. */
  loadEnded?: () => Promise<TravelTrip[]>;
  now?: Date;
};

const PARTY_QUESTION = "Хэдүүлээ явах вэ? Хүүхэд байвал насыг нь хэлээрэй.";
const UPCOMING_SHOWN = 5;
const CALENDAR_SHOWN = 10;

function chipsOf(state: CallState, trip: TravelTrip | null, now: Date): CallAssistResult["chips"] {
  const window = callWindow(state, now);
  return {
    trip: trip?.route_name ?? null,
    date: state.date ? customerDate(state.date, now) : window ? window.label.replace(/-нд$/, "") : null,
    party: state.groupSize ? `${state.groupSize} хүн (групп)` : state.passengers.length ? partyText(state.passengers) : null,
    hotel: state.hotel, package: state.package,
  };
}

function shell(state: CallState, trip: TravelTrip | null, now: Date, patch: Partial<CallAssistResult>): CallAssistResult {
  return {
    state, status: "need_trip", headline: "", tripName: trip?.route_name ?? null, tripUrl: trip ? publishedTripWebsiteLink(trip) : null, chips: chipsOf(state, trip, now), date: null, info: [], fares: [], total: null, needs: [],
    say: [], days: [], calendar: [], options: NO_ALTERNATIVES, pick: [], pickTitle: "", noData: null, objections: buildObjections({ trip, day: null, options: NO_ALTERNATIVES, upcoming: [], info: [], selectedFare: null }), note: "",
    ...patch,
  };
}

function tripResult(trip: TravelTrip, state: CallState, catalogue: TravelTrip[], now: Date): CallAssistResult {
  const window = callWindow(state, now);
  const info = tripInfoLines(trip);
  const day: DayFacts | null = state.date ? dayFacts(trip, state, state.date, now) : null;
  const upcoming: DateOption[] = state.date ? [] : bookableDays(trip, now, window).slice(0, UPCOMING_SHOWN).map((date) => dateOption(trip, date, state, now, window));
  const options: Alternatives = buildAlternatives({ trip, state, catalogue, now });
  const blocked = Boolean(day && day.status !== "open" && day.status !== "low");
  const needs: CallNeed[] = [];
  if (!state.date) needs.push({ field: "date", question: "Аль өдөр явах вэ?", options: upcoming.map((option) => option.label) });
  if (day && !blocked) needs.push(...day.needs);
  const askedParty = needs.some((need) => need.field === "passengers");
  if (!blocked && !state.passengers.length && !state.groupSize && !askedParty) needs.push({ field: "passengers", question: PARTY_QUESTION, options: [] });
  const noData = day?.noData ?? null;
  let fares: FareRow[] = day?.fares ?? [];
  if (!day) {
    const lowest = lowestAdultFareFrom(trip, null, now);
    if (lowest) fares = [{ who: "Том хүн", amount: `${money(lowest.amount, lowest.currency)}-аас`, note: "ойрын өдрүүдийн хамгийн бага" }];
  }
  const adult = day?.offer?.prices.adult;
  const selectedFare = adult?.kind === "exact" ? adult.amount : upcoming[0]?.fareAmount ?? null;
  const chips = chipsOf(state, trip, now);
  const say: SayLine[] = buildSay({ trip, state, day, options, upcoming, windowLabel: window && !state.date ? window.label : null, info, needs, noData, now });
  return shell(state, trip, now, {
    status: "trip", headline: trip.route_name,
    date: day && state.date ? { label: customerDate(state.date, now), status: day.status, statusText: day.statusText, seatNote: day.seatNote } : null,
    info, fares, total: state.groupSize ? null : day?.total ?? null, needs, say, options, noData, days: upcoming,
    calendar: bookableDays(trip, now).slice(0, CALENDAR_SHOWN).map((date) => dateOption(trip, date, state, now, window)),
    objections: buildObjections({ trip, day, options, upcoming, info, selectedFare }),
    note: buildNote({ tripName: trip.route_name, state, chips, dayStatus: day?.statusText ?? null, fares: fares.map((row) => `${row.who} ${row.amount}`), total: day?.total ?? null }),
  });
}

export async function runCallAssist(input: CallAssistInput): Promise<CallAssistResult> {
  const now = input.now ?? new Date();
  const trips = input.trips;
  const previous = sanitizeCallState(input.state);
  const text = input.pickTripId ? "" : normalizeShorthand(input.text ?? "").trim();
  const request = buildTripRequest(text, text ? trips : [], undefined, now);
  const byId = (id: string | null) => (id ? trips.find((trip) => trip.id === id) ?? null : null);

  let resolution: CallTripResolution = { kind: "keep" };
  let words: string[] = [];
  if (input.pickTripId) {
    const picked = byId(input.pickTripId);
    if (picked) resolution = { kind: "trip", trip: picked };
  } else if (text) {
    words = callNameWords(text, request);
    resolution = await resolveCallTrip({ text, words, trips, state: previous, loadEnded: input.loadEnded ?? (async () => []) });
  }

  const focus = resolution.kind === "keep" ? (byId(previous.tripId) ? previous.tripId : null)
    : resolution.kind === "trip" ? resolution.trip.id : null;
  const candidateIds = resolution.kind === "pick" ? resolution.candidates.map((trip) => trip.id)
    : resolution.kind === "keep" && !focus ? previous.candidateIds.filter((id) => byId(id)) : [];
  const state: CallState = text ? applyCallLine(previous, request, { tripId: focus, candidateIds }) : { ...previous, tripId: focus, candidateIds };
  const trip = byId(state.tripId);

  if (resolution.kind === "ended") {
    const ended = buildEndedTripReply({ trip: resolution.trip, catalogue: trips, askText: text, now });
    const rows = sameDirectionTrips(resolution.trip, trips, askedTimeOf(text, now), now);
    const sameDirection: TripOption[] = rows.map((row) => offerTrip(row.trip, row.inWindow ? "Ижил чиглэл, тэр үеэр гарна" : "Ижил чиглэл", state, now));
    const say = ended.reply.split("\n").map((line) => line.trim()).filter(Boolean).map((line, index): SayLine => ({ kind: index === 0 ? "answer" : "offer", text: line }));
    return shell(state, null, now, { status: "ended_trip", headline: resolution.trip.route_name, tripName: resolution.trip.route_name, say, options: { ...NO_ALTERNATIVES, sameDirection }, note: `Аялал: ${resolution.trip.route_name} (дууссан)` });
  }

  if (resolution.kind === "pick") {
    const pick = resolution.candidates.map((candidate) => offerTrip(candidate, "Таарч байна", state, now));
    return shell(state, null, now, { status: "pick_trip", headline: "Аль аялал вэ?", pick, pickTitle: "Аль нь вэ? Дугаар бичих эсвэл дарна", say: pickSay(pick) });
  }

  if (resolution.kind === "none") {
    const around = buildAlternatives({ trip: null, state, catalogue: trips, now }).around;
    const suggestions = resolution.suggestions.map((candidate) => offerTrip(candidate, "Ойролцоо нэр", state, now));
    const back = previous.tripId && previous.tripId !== state.tripId ? byId(previous.tripId) : null;
    const pick = [...suggestions, ...(back && !suggestions.some((option) => option.tripId === back.id) ? [offerTrip(back, "Өмнөх аялал", state, now)] : [])];
    const typed = resolution.words.join(" ");
    // A close spelling is asked about, never assumed; a name with nothing close is "not in the catalogue".
    const close = suggestions.slice(0, 2).map((option) => `«${option.name}»`).join(" эсвэл ");
    const noData = suggestions.length
      ? `«${typed}» нэртэй аялал яг ийм нэрээр олдсонгүй. Ойролцоо нэрийг доор харууллаа, өөр аялал таамаглаагүй.`
      : `«${typed}» нэртэй аялал каталогт олдсонгүй. Өөр аялал таамаглаагүй.`;
    const say: SayLine[] = suggestions.length
      ? [{ kind: "ask", text: `${close} гэж байна уу?` }]
      : [
          { kind: "answer", text: "Одоогоор энэ чиглэлээр нээлттэй аялал харагдахгүй байна." },
          { kind: "detail", text: "Түр хүлээгээрэй, тодруулаад хэлье." },
          ...(around.length ? [{ kind: "offer" as const, text: `Тэр үеэр гарах аяллууд: ${around.slice(0, 3).map(tripOptionText).join(" · ")}.` }] : []),
        ];
    return shell(state, null, now, { status: "no_trip", headline: `«${typed}» олдсонгүй`, noData, say, options: { ...NO_ALTERNATIVES, around }, pick, pickTitle: "Үүнийг хэлж байна уу?" });
  }

  if (!trip) {
    const window = callWindow(state, now);
    const around = window ? buildAlternatives({ trip: null, state, catalogue: trips, now }).around : [];
    const empty = !window && !state.passengers.length && !state.groupSize;
    const say: SayLine[] = empty ? [] : [
      { kind: "ask", text: "Аль чиглэлд явах вэ?" },
      ...(around.length ? [{ kind: "offer" as const, text: `${window!.label} гарах аяллууд: ${around.slice(0, 4).map(tripOptionText).join(" · ")}.` }] : []),
    ];
    return shell(state, null, now, { status: "need_trip", headline: empty ? "Дуудлага эхлүүлэх: «12/30 <чиглэл>»" : "Аль чиглэл вэ?", say, options: { ...NO_ALTERNATIVES, around } });
  }

  return tripResult(trip, state, trips, now);
}

/** The card as plain text: the only facts the optional AI coach may use. */
export function callFactsText(result: CallAssistResult): string {
  const lines = [
    `Аялал: ${result.tripName ?? "сонгогдоогүй"}`,
    `Огноо: ${result.chips.date ?? "асуугаагүй"}${result.date ? ` — ${result.date.statusText}${result.date.seatNote ? `, ${result.date.seatNote}` : ""}` : ""}`,
    `Хүн: ${result.chips.party ?? "тодорхойгүй"}`,
    ...result.info.map((line) => `Мэдээлэл: ${line}`),
    ...result.fares.map((row) => `Үнэ — ${row.who}: ${row.amount}${row.regular ? ` (хэвийн ${row.regular})` : ""}`),
    ...(result.total ? [`Нийт: ${result.total}`] : []),
    ...(result.noData ? [`Өгөгдөл алга: ${result.noData}`] : []),
    ...result.needs.map((need) => `Тодруулах: ${need.question}`),
    ...result.options.sameTrip.map((option) => `Ойр өдөр: ${optionText(option)}`),
    ...result.options.sameDirection.map((option) => `Ижил чиглэл: ${tripOptionText(option)}`),
    ...result.options.around.map((option) => `Тэр үеийн өөр аялал: ${tripOptionText(option)}`),
    ...result.objections.filter((o) => o.id === "visa" || o.id === "payment").map((o) => `${o.label}: ${o.lines.join(" ")}`),
  ];
  return lines.join("\n");
}

