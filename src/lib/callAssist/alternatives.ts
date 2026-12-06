/**
 * What else to offer the customer on the phone: the same trip's other days, trips going the same way, and other
 * trips leaving around the asked day. Every row is a real, bookable departure (a closed day is never offered): the
 * same lists the bot builds for "that date is gone" (dateAlternatives.ts, endedTrip.sameDirectionTrips).
 */
import { publishedTripWebsiteLink } from "../bookingWebsite";
import { customerDate } from "../customerDate";
import { nearestDepartureAlternatives, similarTripsAround, type AskedWindow } from "../dateAlternatives";
import { sameDirectionTrips } from "../endedTrip";
import type { TravelTrip } from "../travelTypes";
import { bookableDays, dateOption } from "./facts";
import type { CallState, DateOption, TripOption } from "./types";

export type Alternatives = { sameTrip: DateOption[]; sameDirection: TripOption[]; around: TripOption[] };
export const NO_ALTERNATIVES: Alternatives = { sameTrip: [], sameDirection: [], around: [] };

const MAX_SAME_TRIP = 4;
const MAX_TRIPS = 3;
const NEAR_DAYS = 3;
const NO_CHOICE = { hotel: null, package: null } as const;

const ymd = (year: number, month: number, day: number) => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** The asked day, span or month as one window; null when the caller named no time. */
export function callWindow(state: CallState, now: Date): AskedWindow | null {
  if (state.date) return { start: state.date, end: state.date, label: `${customerDate(state.date, now)}-нд` };
  const window = state.window;
  if (!window) return null;
  if (window.range) return { start: window.range[0], end: window.range[1], label: `${customerDate(window.range[0], now)} – ${customerDate(window.range[1], now)}-ны хооронд` };
  if (!window.month) return null;
  const year = window.year ?? new Date(now.getTime() + 8 * 3_600_000).getUTCFullYear();
  return { start: ymd(year, window.month, 1), end: ymd(year, window.month, new Date(Date.UTC(year, window.month, 0)).getUTCDate()), label: `${window.month} сард` };
}

function tripOption(trip: TravelTrip, dates: string[], why: string, window: AskedWindow | null, now: Date): TripOption {
  return { tripId: trip.id, name: trip.route_name, why, url: publishedTripWebsiteLink(trip), dates: dates.map((date) => dateOption(trip, date, NO_CHOICE, now, window)) };
}

/** A trip offered as a choice: its bookable days nearest the asked time (or the next ones), at most two. */
export function offerTrip(trip: TravelTrip, why: string, state: CallState, now: Date, dates = 2): TripOption {
  const window = callWindow(state, now);
  const days = bookableDays(trip, now);
  const distance = (date: string) => (!window ? 0 : date < window.start ? (Date.parse(window.start) - Date.parse(date)) : date > window.end ? (Date.parse(date) - Date.parse(window.end)) : 0);
  const nearest = window ? [...days].sort((a, b) => distance(a) - distance(b) || a.localeCompare(b)).slice(0, dates).sort() : days.slice(0, dates);
  return tripOption(trip, nearest, why, window, now);
}

/** Departures near a single asked day (or inside the asked span) of the whole catalogue, one row per trip, the asked day first. */
export function departuresAround(catalogue: TravelTrip[], window: AskedWindow, exclude: Set<string>, now: Date, max: number): TripOption[] {
  const rows = nearestDepartureAlternatives(catalogue.filter((trip) => !exclude.has(trip.id)), window, now, { max: 60, perTrip: 1 })
    .filter((row) => Math.abs(row.offsetDays) <= NEAR_DAYS)
    .slice(0, max);
  return rows.map((row) => tripOption(row.trip, [row.date], row.offsetDays === 0 ? "Тэр өдөр гарна" : `${Math.abs(row.offsetDays)} хоногийн ${row.offsetDays < 0 ? "өмнө" : "дараа"}`, window, now));
}

export function buildAlternatives(input: { trip: TravelTrip | null; state: CallState; catalogue: TravelTrip[]; now: Date }): Alternatives {
  const { trip, state, catalogue, now } = input;
  const window = callWindow(state, now);
  if (!trip) return { ...NO_ALTERNATIVES, around: window ? departuresAround(catalogue, window, new Set(), now, 6) : [] };
  const sameTrip = (window ? nearestDepartureAlternatives([trip], window, now, { max: 12, perTrip: 12 }) : [])
    // The asked day itself is the answer, not an alternative to it.
    .filter((row) => row.date !== state.date && (state.date || row.offsetDays !== 0))
    .slice(0, MAX_SAME_TRIP)
    .map((row) => dateOption(trip, row.date, state, now, window));
  const direction = sameDirectionTrips(trip, catalogue, window, now).slice(0, MAX_TRIPS);
  const sameDirection = direction.map((row) => tripOption(row.trip, row.dates, row.inWindow ? "Ижил чиглэл, тэр үеэр гарна" : "Ижил чиглэл", window, now));
  // Other trips around a single asked day, beyond the ones already shown.
  const shown = new Set([trip.id, ...direction.map((row) => row.trip.id)]);
  const around = state.date && window
    ? similarTripsAround([trip, ...direction.map((row) => row.trip)], catalogue.filter((other) => !shown.has(other.id)), window, now)
      .map((row) => tripOption(row.trip, [row.date], row.offsetDays === 0 ? "Тэр өдөр гарна" : `${Math.abs(row.offsetDays)} хоногийн ${row.offsetDays < 0 ? "өмнө" : "дараа"}`, window, now))
    : [];
  return { sameTrip, sameDirection, around };
}
