/**
 * The facts of one trip for the call card, read from the catalogue by the resolver the bot answers with
 * (tripOffers.resolveTripOffer): the day's status and seats, the fare per passenger and the party's total, and what the
 * resolver still needs to know (hotel, package, a child's age). A fact the catalogue lacks is reported as missing, not
 * filled in.
 */
import { customerDate } from "../customerDate";
import { dateSeatNote } from "../departureAvailability";
import { dealDateNote, dealHasSale, dealOn } from "../departureDeals";
import { INFANT_FARE_ASK } from "../infantFareAsk";
import { isGenericConfirmationText } from "../travelTextNorm";
import type { RequestedPassenger } from "../tripRequest";
import type { TravelTrip } from "../travelTypes";
import { dateIsOnSale, upcomingDepartures } from "../tripFareBlock";
import { tripTransport, type TripTransport } from "../tripFacts";
import { lowestAdultFareFrom, resolveTripOffer, type OfferFare, type ResolvedTripOffer, type TripOfferResult } from "../tripOffers";
import type { CallNeed, CallState, DateOption, DateStatus, FareRow } from "./types";

export const NO_FARE_DATA = "Энэ өдрийн үнэ системд алга — зөвлөхөөс лавла.";
export const DATA_CONFLICT = "Энэ өдрийн үнэ/суудлын мэдээлэл зөрчилтэй байна — зөвлөхөөс лавла.";

export function money(amount: number, currency = "MNT"): string {
  const code = (currency || "MNT").toUpperCase();
  return `${Math.round(amount).toLocaleString("en-US")}${code === "MNT" ? "₮" : ` ${code}`}`;
}

export function fareText(fare: OfferFare | undefined, currency: string): string | null {
  if (!fare) return null;
  if (fare.kind === "exact") return money(fare.amount, currency);
  if (fare.kind === "free") return "Үнэгүй";
  if (fare.kind === "range") return `${money(fare.min, currency)} – ${money(fare.max, currency)}`;
  return null;
}

const TRANSPORT_WORDS: Record<TripTransport, string> = { direct_flight: "шууд нислэгтэй", land: "газраар", land_flight: "газар + нислэг хосолсон", cruise: "усан онгоцоор" };
const KIND_WORDS = { adult: "Том хүн", child: "Хүүхэд", infant: "Нярай" } as const;

export function partyText(passengers: RequestedPassenger[]): string {
  return passengers.map((p) => {
    const age = p.age !== undefined ? ` ${p.age}${p.ageUnit === "month" ? " сартай" : " настай"}` : "";
    return `${p.count} ${KIND_WORDS[p.kind].toLowerCase()}${age}`;
  }).join(", ");
}

export const partySize = (passengers: RequestedPassenger[]) => passengers.reduce((sum, p) => sum + p.count, 0);

const clean = (value: unknown): string => (typeof value === "string" && value.trim() && !isGenericConfirmationText(value) ? value.trim() : "");

/** What the catalogue states about the trip itself: how long, how it travels, where it sleeps, the meals. */
export function tripInfoLines(trip: TravelTrip): string[] {
  const transport = tripTransport(trip);
  const lines = [clean(trip.duration_text), transport ? TRANSPORT_WORDS[transport] : "", clean(trip.hotel) ? `Буудал: ${clean(trip.hotel)}` : "",
    trip.has_food === true ? "Хоол багтсан" : trip.has_food === false ? "Хоол багтаагүй" : ""];
  return lines.filter(Boolean);
}

/** One departure day as the card lists it: its fare, seat note and sale. */
export function dateOption(trip: TravelTrip, date: string, state: Pick<CallState, "hotel" | "package">, now: Date, asked: { start: string; end: string } | null = null): DateOption {
  const offer = resolveTripOffer(trip, { date, hotel: state.hotel, package: state.package, passengers: [] }, now);
  let fare: string | null = null;
  let fareAmount: number | null = null;
  let fareFrom = false;
  if (offer.status === "ready") {
    const adult = offer.offer.prices.adult;
    fare = fareText(adult, offer.offer.currency);
    fareAmount = adult?.kind === "exact" ? adult.amount : null;
  } else if (offer.status === "needs_selection") {
    const lowest = lowestAdultFareFrom(trip, [date], now);
    if (lowest) { fare = money(lowest.amount, lowest.currency); fareAmount = lowest.amount; fareFrom = true; }
  }
  const dayMs = 86_400_000;
  const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / dayMs);
  const offset = !asked ? null : date < asked.start ? days(asked.start, date) : date > asked.end ? days(asked.end, date) : 0;
  const offsetText = offset === null || offset === 0 ? "" : `${Math.abs(offset)} хоногийн ${offset < 0 ? "өмнө" : "дараа"}`;
  return {
    date, label: customerDate(date, now), fare, fareAmount, fareFrom, offset, offsetText,
    seatNote: dateSeatNote(trip, date),
    saleNote: dealHasSale(dealOn(trip, date)) ? dealDateNote(trip, date) : "",
  };
}

/** The trip's next bookable days (a closed day is never listed). */
export function bookableDays(trip: TravelTrip, now: Date, within: { start: string; end: string } | null = null): string[] {
  return upcomingDepartures(trip, now).filter((date) => (!within || (date >= within.start && date <= within.end)) && dateIsOnSale(trip, date, now));
}

const STATUS_TEXT: Record<DateStatus, string> = {
  open: "Захиалга нээлттэй", low: "Цөөн суудал үлдсэн", full: "Суудал дүүрсэн", paused: "Захиалга түр хаагдсан", cancelled: "Энэ өдөр цуцлагдсан",
  past: "Өнгөрсөн өдөр", not_scheduled: "Энэ өдөр гарахаар товлогдоогүй", not_enough_seats: "Суудал хүрэхгүй", unavailable: "Энэ өдөр захиалах боломжгүй",
};
const CLOSED_REASON: Record<string, DateStatus> = { sold_out: "full", paused: "paused", cancelled: "cancelled", departed: "past", departure_not_offered: "not_scheduled", insufficient_seats: "not_enough_seats" };

export type DayFacts = {
  status: DateStatus;
  statusText: string;
  seatNote: string;
  seatsLeft: number | null;
  fares: FareRow[];
  total: string | null;
  needs: CallNeed[];
  noData: string | null;
  /** The resolver's answer for the day: lets the script say what the day costs per kind. */
  offer: ResolvedTripOffer | null;
};

const AGE_BAND_NEED = "Хүүхдийн насыг хэлээрэй (насаар үнэ өөр).";
const INFANT_FARE_NEED = "Нярайн үнэ системд алга — зөвлөхөөс лавлаарай.";

const plain = ({ who, amount, regular, note }: FareRow & { count: number }): FareRow => ({ who, amount, ...(regular ? { regular } : {}), ...(note ? { note } : {}) });

function fareRows(trip: TravelTrip, date: string, offer: ResolvedTripOffer): { rows: FareRow[]; total: string | null } {
  const deal = dealHasSale(dealOn(trip, date)) ? dealOn(trip, date) : null;
  const regular = (kind: "adult" | "child") => {
    const value = kind === "adult" ? deal?.regular_adult_price : deal?.regular_child_price;
    return typeof value === "number" ? money(value, offer.currency) : undefined;
  };
  const rows = new Map<string, FareRow & { count: number }>();
  if (offer.passengerPrices.length) {
    for (const p of offer.passengerPrices) {
      const scope = [p.ageRange, p.condition].filter(Boolean).join(", ");
      const amount = p.kind === "infant" && p.fare.kind === "unknown" ? INFANT_FARE_ASK : fareText(p.fare, offer.currency) ?? "";
      const key = `${p.kind}|${scope}|${amount}`;
      const row = rows.get(key);
      const reg = p.kind === "infant" ? undefined : regular(p.kind);
      if (row) row.count += p.count;
      else rows.set(key, { who: `${KIND_WORDS[p.kind]}${scope ? ` (${scope})` : ""}`, amount, ...(reg && reg !== amount ? { regular: reg } : {}), count: p.count });
    }
    const list = [...rows.values()].map((row) => ({ ...plain(row), who: `${row.who} × ${row.count}` }));
    return { rows: list, total: offer.total && offer.total.kind === "exact" ? money(offer.total.amount, offer.currency) : null };
  }
  const seen = new Set<string>();
  for (const f of offer.fares) {
    const amount = fareText(f.fare, offer.currency);
    const scope = [f.ageRange, f.condition].filter(Boolean).join(", ");
    // The same fare listed bare and again with its age band reads as two prices: keep the one with the band.
    const bareTwin = !scope && offer.fares.some((other) => other !== f && other.kind === f.kind && (other.ageRange || other.condition) && fareText(other.fare, offer.currency) === amount);
    const key = `${f.kind}|${scope}|${amount}`;
    if (bareTwin || seen.has(key)) continue;
    seen.add(key);
    if (amount) {
      const reg = f.kind === "infant" ? undefined : regular(f.kind);
      rows.set(key, { who: `${KIND_WORDS[f.kind]}${scope ? ` (${scope})` : ""}`, amount, ...(reg && reg !== amount ? { regular: reg } : {}), count: 1 });
    } else if (f.kind === "infant") rows.set(key, { who: KIND_WORDS.infant, amount: INFANT_FARE_ASK, count: 1 });
  }
  if (!offer.fares.some((f) => f.kind === "infant")) rows.set("infant|ask", { who: KIND_WORDS.infant, amount: INFANT_FARE_ASK, count: 1 });
  return { rows: [...rows.values()].map(plain), total: null };
}

/** The status, seats, fares and open questions of the trip on ONE departure day for the party so far. */
export function dayFacts(trip: TravelTrip, state: CallState, date: string, now: Date): DayFacts {
  const party = state.groupSize ? [] : state.passengers;
  const selection = { date, hotel: state.hotel, package: state.package, passengers: party };
  const needs: CallNeed[] = [];
  let result: TripOfferResult = resolveTripOffer(trip, selection, now);
  // A party the resolver cannot price yet (a child with no age, an infant with no fare): the fare card is shown without it
  // and the missing detail becomes a question; the total waits for the answer.
  const partyUnpriced = party.length > 0 && (result.status === "missing" || (result.status === "needs_selection" && result.fields.includes("passengers")));
  if (partyUnpriced) {
    // A child with no age needs the age; an infant with no fare in the data needs the consultant, not a question for the customer.
    const askAge = result.status === "needs_selection" || party.some((p) => p.kind === "child" && p.age === undefined);
    needs.push({ field: "passengers", question: askAge ? AGE_BAND_NEED : INFANT_FARE_NEED, options: result.status === "needs_selection" ? result.options : [] });
    result = resolveTripOffer(trip, { ...selection, passengers: [] }, now);
  }
  const empty = { fares: [] as FareRow[], total: null as string | null, offer: null as ResolvedTripOffer | null };
  const seatNote = dateSeatNote(trip, date);
  const closed = (status: DateStatus, seatsLeft: number | null = null): DayFacts => ({ status, statusText: STATUS_TEXT[status], seatNote, seatsLeft, needs, noData: null, ...empty });
  if (result.status === "unavailable") {
    const status = CLOSED_REASON[result.reason] ?? "unavailable";
    const left = result.availability?.seatsLeft ?? null;
    return { ...closed(status, left), statusText: status === "not_enough_seats" && left !== null ? `Зөвхөн ${left} суудал үлдсэн` : STATUS_TEXT[status] };
  }
  if (result.status === "conflict") return { ...closed("unavailable"), statusText: "Мэдээлэл зөрчилтэй", noData: DATA_CONFLICT };
  if (result.status === "missing") return { ...closed("open"), statusText: STATUS_TEXT.open, noData: NO_FARE_DATA };
  if (result.status === "needs_selection") {
    for (const field of result.fields) {
      if (field === "hotel") needs.push({ field, question: "Аль буудалд байрлах вэ?", options: result.options });
      else if (field === "package") needs.push({ field, question: "Аль багцыг сонгох вэ?", options: result.options });
      else if (field === "passengers" && !needs.some((n) => n.field === "passengers")) needs.push({ field, question: AGE_BAND_NEED, options: result.options });
    }
    const lowest = lowestAdultFareFrom(trip, [date], now);
    return { status: "open", statusText: STATUS_TEXT.open, seatNote, seatsLeft: null, needs, noData: null, offer: null, total: null,
      fares: lowest ? [{ who: KIND_WORDS.adult, amount: `${money(lowest.amount, lowest.currency)}-аас`, note: "буудал/багцаас хамаарна" }] : [] };
  }
  const offer = result.offer;
  const status: DateStatus = offer.availability.low ? "low" : "open";
  const { rows, total } = fareRows(trip, date, offer);
  return { status, statusText: STATUS_TEXT[status], seatNote, seatsLeft: offer.availability.seatsLeft, fares: rows, total, needs, noData: rows.length ? null : NO_FARE_DATA, offer };
}
