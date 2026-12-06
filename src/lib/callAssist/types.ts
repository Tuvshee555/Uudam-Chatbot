/**
 * Call helper: what a caller types while a customer is on the phone ("12/30 <place>", "2 том 1 хүүхэд"), and what
 * comes back on the screen. Everything on the card is read from the trip catalogue by the same code the Messenger
 * bot uses (tripOffers, dateAlternatives, endedTrip); nothing here is a guess. When the catalogue does not hold the
 * answer the card says so (`noData`) instead of filling the gap.
 */
import type { RequestedPassenger } from "../tripRequest";

/** One phone call so far: the trip in focus, the departure day or window, the party, and any hotel / package chosen. */
export type CallState = {
  tripId: string | null;
  /** Trips the caller still has to choose between ("which one?"). */
  candidateIds: string[];
  /** The one departure day asked for, YYYY-MM-DD. */
  date: string | null;
  /** A month or span asked for when no single day was ("3 сард"). */
  window: { month: number | null; year: number | null; range: [string, string] | null } | null;
  passengers: RequestedPassenger[];
  hotel: string | null;
  package: string | null;
  /** "50 хүн": ten or more is a group staff quote; no total is worked out. */
  groupSize: number | null;
};

export const EMPTY_CALL_STATE: CallState = { tripId: null, candidateIds: [], date: null, window: null, passengers: [], hotel: null, package: null, groupSize: null };

export type DateStatus = "open" | "low" | "full" | "paused" | "cancelled" | "past" | "not_scheduled" | "not_enough_seats" | "unavailable";

export type FareRow = { who: string; amount: string; /** The regular fare when the amount is a date sale. */ regular?: string; note?: string };

export type DateOption = {
  date: string;
  /** "12 сарын 30" */
  label: string;
  /** "3,590,000₮", or null when the day has no single adult fare. */
  fare: string | null;
  /** The same fare as a number, for comparing days and trips. */
  fareAmount: number | null;
  /** The fare is the lowest of several (hotel / package rows): shown with "-аас". */
  fareFrom: boolean;
  seatNote: string;
  saleNote: string;
  /** Signed days from the asked day, null when no day was asked. */
  offset: number | null;
  offsetText: string;
};

export type TripOption = { tripId: string; name: string; why: string; dates: DateOption[]; /** The trip's page on the website, when it is published there. */ url: string | null };

export type SayLine = { text: string; kind: "answer" | "detail" | "offer" | "ask" | "close" };

export type CallNeed = { field: "date" | "hotel" | "package" | "passengers" | "trip"; question: string; options: string[] };

export type ObjectionScript = { id: "price" | "think" | "visa" | "payment"; label: string; lines: string[] };

export type CallStatus = "trip" | "ended_trip" | "pick_trip" | "no_trip" | "need_trip";

export type CallAssistResult = {
  state: CallState;
  status: CallStatus;
  /** One line above the card: the trip's name, or what is missing. */
  headline: string;
  tripName: string | null;
  /** The focused trip's page on the website, when it is published there. */
  tripUrl: string | null;
  chips: { trip: string | null; date: string | null; party: string | null; hotel: string | null; package: string | null };
  date: { label: string; status: DateStatus; statusText: string; seatNote: string } | null;
  /** Duration, flight kind, hotel, meals: the facts the catalogue holds about the trip. */
  info: string[];
  fares: FareRow[];
  /** The party's total ("Нийт: 7,180,000₮"), only when every fare in it is known and the party is under ten. */
  total: string | null;
  needs: CallNeed[];
  say: SayLine[];
  /** No day asked: the trip's next bookable days (or the days inside the asked span), to read out and tap. */
  days: DateOption[];
  /** The trip's next bookable days (up to ten), whatever day was asked: the strip the caller reads and taps. */
  calendar: DateOption[];
  options: { sameTrip: DateOption[]; sameDirection: TripOption[]; around: TripOption[] };
  /** Trips to choose between: several that fit, or close spellings of what was typed. */
  pick: TripOption[];
  pickTitle: string;
  /** Set when the catalogue cannot answer: shown in red, never replaced by a guess. */
  noData: string | null;
  objections: ObjectionScript[];
  /** A short block to paste into a CRM or notes. */
  note: string;
};

export type CallLineInput = {
  /** What the caller typed; empty when only the state changed (a chip was removed, a trip was picked). */
  text?: string;
  state?: Partial<CallState> | null;
  /** The caller tapped one of the trips offered ("which one?" or "did you mean"). */
  pickTripId?: string;
};
