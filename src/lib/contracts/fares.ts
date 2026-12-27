/**
 * A trip's fares on one day, sorted into the contract's four lines (том хүн, том хүүхэд, жижиг хүүхэд, нярай). Read by
 * the same resolver the bot quotes from; a fare it does not know stays empty for staff to type, never guessed. A full
 * or closed day still shows its fares: the contract is often written for the last seats.
 */
import { ageRulesFromExtra } from "../ageRules";
import { ageBand, resolveTripOffer, resolveTripOfferFareCard, type NormalizedPassengerFare, type OfferAgeBand } from "../tripOffers";
import { upcomingDepartures } from "../tripFareBlock";
import { customerDate } from "../customerDate";
import type { TravelTrip } from "../travelTypes";

export type TierKey = "adult" | "child" | "smallChild" | "infant";
export type TierFare = { amount: number; label: string; band: OfferAgeBand | null };
export type ContractFares = {
  status: "ready" | "needs_choice" | "none";
  tiers: Partial<Record<TierKey, TierFare>>;
  /** Children's fares beyond the two lines the contract has (a third age band, "оргүй"): shown so staff can pick. */
  others: TierFare[];
  hotels: string[];
  packages: string[];
  /** "Суудал дүүрсэн" when the day is no longer on sale. */
  closed: string;
  /** Who pays on each line by the trip's own words: the fare's ages, otherwise the trip's age rules. */
  bands: Record<TierKey, OfferAgeBand | null>;
  /** The children's fares go by height («1,2 м-1,4 м»), which no birth date can settle. */
  byHeight: boolean;
};

export type ContractTripDate = { date: string; label: string; closed: string };
export type ContractTripOption = { id: string; name: string; duration: string; dates: ContractTripDate[] };

const CLOSED: Record<string, string> = { sold_out: "Суудал дүүрсэн", paused: "Захиалга түр хаагдсан", cancelled: "Цуцлагдсан", departed: "Өнгөрсөн өдөр" };

function closedText(trip: TravelTrip, date: string, now: Date): string {
  const offer = resolveTripOffer(trip, { date }, now);
  return offer.status === "unavailable" ? CLOSED[offer.reason] ?? "" : "";
}

/** The trips with a coming departure, by name: what the picker lists and what the chat reader may choose from. */
export function contractTripOptions(trips: TravelTrip[], now = new Date()): ContractTripOption[] {
  return trips
    .map((trip) => ({
      id: trip.id, name: trip.route_name.trim(), duration: (trip.duration_text || "").trim(),
      dates: upcomingDepartures(trip, now).map((date) => ({ date, label: customerDate(date, now), closed: closedText(trip, date, now) })),
    }))
    .filter((option) => option.name && option.dates.length)
    .sort((a, b) => a.name.localeCompare(b.name, "mn"));
}

/** How long each of the company's trips is, also one without a dated departure («Ням гараг бүр»): what a return day is offered from. */
export type TripLength = { name: string; duration: string; dates: string[] };
export const tripLengths = (trips: TravelTrip[], now = new Date()): TripLength[] =>
  trips.map((trip) => ({ name: trip.route_name.trim(), duration: (trip.duration_text || "").trim(), dates: upcomingDepartures(trip, now) })).filter((trip) => trip.name && trip.duration);

/** One day of a trip's own programme, as short as it can be to see where that day is spent. */
export type ProgramDay = { title: string; hotel: string; text: string };
export type TripProgram = TripLength & { days: ProgramDay[] };
const textOf = (value: unknown, most: number): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, most) : "");
/** The same trips with their days: which day the border is crossed is read from them (register/arrivalPack.ts). */
export const tripPrograms = (trips: TravelTrip[], now = new Date()): TripProgram[] =>
  trips.map((trip) => ({
    name: trip.route_name.trim(), duration: (trip.duration_text || "").trim(), dates: upcomingDepartures(trip, now),
    days: (Array.isArray(trip.extra?.itinerary_days) ? (trip.extra.itinerary_days as Array<Record<string, unknown> | null>) : []).map((day) => ({ title: textOf(day?.title, 160), hotel: textOf(day?.hotel, 100), text: textOf(day?.description, 500) })),
  })).filter((trip) => trip.name && trip.days.length > 1);

const amountOf = (fare: NormalizedPassengerFare): number | null =>
  fare.fare.kind === "exact" ? fare.fare.amount : fare.fare.kind === "free" ? 0 : null;

/** How old the band's youngest child is, for putting the older band first. */
const youngest = (band: OfferAgeBand | null): number => (!band ? -1 : band.unit === "month" ? band.min : (3000 - band.max) * 12);

const BY_HEIGHT = /өнд[өү]р|\d\s*м(?!\p{L})|\d\s*см/iu;

/** The ages saved on the trip itself. A line they do not mention, or mention in other words, is null. */
function ruleBands(trip: TravelTrip): ContractFares["bands"] {
  const rules = ageRulesFromExtra(trip.extra);
  return { adult: ageBand(rules.adult), child: ageBand(rules.child), smallChild: null, infant: ageBand(rules.infant) };
}

export function contractFares(trip: TravelTrip, selection: { date: string; hotel?: string | null; package?: string | null }, now = new Date()): ContractFares {
  const result = resolveTripOfferFareCard(trip, { date: selection.date, hotel: selection.hotel || null, package: selection.package || null, passengers: [] }, now);
  const empty: ContractFares = { status: "none", tiers: {}, others: [], hotels: [], packages: [], closed: closedText(trip, selection.date, now), bands: ruleBands(trip), byHeight: BY_HEIGHT.test(ageRulesFromExtra(trip.extra).child) };
  if (result.status === "needs_selection") {
    const hotels = result.fields.includes("hotel") ? result.options : [];
    const packages = !hotels.length && result.fields.includes("package") ? result.options : [];
    return { ...empty, status: hotels.length || packages.length ? "needs_choice" : "none", hotels, packages };
  }
  if (result.status !== "ready") return empty;

  const rows = (kind: "adult" | "child" | "infant"): TierFare[] => {
    const seen = new Set<string>();
    return result.offer.fares.flatMap((fare) => {
      const amount = fare.kind === kind ? amountOf(fare) : null;
      const label = [fare.ageRange, fare.condition].filter(Boolean).join(", ");
      const key = `${label}|${amount}`;
      if (amount === null || seen.has(key)) return [];
      seen.add(key);
      return [{ amount, label, band: fare.ageBand }];
    });
  };
  const single = (kind: "adult" | "child" | "infant"): TierFare | undefined => {
    const fare = result.offer.prices[kind];
    return fare?.kind === "exact" || fare?.kind === "free" ? { amount: fare.amount, label: "", band: null } : undefined;
  };

  // A fare listed bare beside the same fare with its age band is one fare.
  const children = rows("child").filter((row, _i, all) => row.label || !all.some((other) => other.label && other.amount === row.amount))
    .sort((a, b) => youngest(b.band) - youngest(a.band) || b.amount - a.amount);
  const [child = single("child"), smallChild, ...others] = children;
  const adult = single("adult") ?? rows("adult")[0];
  const infant = single("infant") ?? rows("infant")[0];
  const tiers: ContractFares["tiers"] = { ...(adult && { adult }), ...(child && { child }), ...(smallChild && { smallChild }), ...(infant && { infant }) };
  const bands: ContractFares["bands"] = {
    adult: rows("adult")[0]?.band ?? empty.bands.adult,
    // The rule speaks of children as a whole: with two lines it does not say which of them.
    child: child?.band ?? (smallChild ? null : empty.bands.child),
    smallChild: smallChild?.band ?? null,
    infant: rows("infant")[0]?.band ?? empty.bands.infant,
  };
  const byHeight = empty.byHeight || children.some((row) => !row.band && BY_HEIGHT.test(row.label));
  return { ...empty, status: Object.keys(tiers).length ? "ready" : "none", tiers, others, bands, byHeight };
}

/** Whole months between two ISO dates. */
export function ageInMonths(birthDate: string, on: string): number | null {
  const [birth, day] = [birthDate, on].map((value) => value.match(/^(\d{4})-(\d{2})-(\d{2})$/)?.slice(1).map(Number));
  if (!birth || !day) return null;
  const months = (day[0] - birth[0]) * 12 + day[1] - birth[1] - (day[2] < birth[2] ? 1 : 0);
  return months < 0 || months > 130 * 12 ? null : months;
}

const inBand = (band: OfferAgeBand | null, months: number, birthYear: number | null): boolean =>
  Boolean(band) && (band!.unit === "month" ? months >= band!.min && (band!.maxExclusive === null || months < band!.maxExclusive)
    : birthYear !== null && birthYear >= band!.min && birthYear <= band!.max);

/**
 * Which of the four lines a person of this age pays on: by the trip's own ages, otherwise the usual ones (under 2 an
 * infant, under 12 a child). `sure` is false when the trip's words do not settle it: no ages given, a gap between two
 * lines, or an age both lines claim.
 */
export function tierForAge(months: number, birthYear: number | null, fares: Pick<ContractFares, "bands"> | null): { tier: TierKey; sure: boolean } {
  const bands = fares?.bands;
  const claimed = (["infant", "smallChild", "child", "adult"] as const).filter((tier) => inBand(bands?.[tier] ?? null, months, birthYear));
  if (claimed.length === 1) return { tier: claimed[0], sure: true };
  // «0-2 нас» beside «2-11 нас»: an infant is under two.
  if (claimed.length && months < 24 && claimed.includes("infant")) return { tier: "infant", sure: true };
  const children = claimed.filter((tier) => tier === "child" || tier === "smallChild");
  // The same ages with and without a bed: a child for certain, the bed is for staff to say.
  if (children.length) return { tier: children.includes("child") ? "child" : "smallChild", sure: children.length === claimed.length };
  if (months < 24) return { tier: "infant", sure: true };
  if (months >= 18 * 12) return { tier: "adult", sure: true };
  return months < 12 * 12 ? { tier: "child", sure: false } : { tier: "adult", sure: Boolean(bands?.child || bands?.smallChild) };
}
