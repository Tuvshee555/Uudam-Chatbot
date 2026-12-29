/**
 * A list of candidate trips ("which of these?") is an answer only to "which trip?". When the customer
 * also asked something none of the candidates can answer, the list is a non-answer presented as one.
 * The single-trip answer plan already hands such a turn to staff (silence plus a lead); this is the
 * same completeness check for the multi-trip path: a typed requested fact the catalogue has no source
 * for (wi-fi, a pool, a room property, any other unsupported question) or an optional-extras
 * question. A question a trip CAN answer after it is chosen (programme, hotel, terms) is not missing:
 * the list is how the customer chooses.
 */
import { intentTextOf } from "./customerTurn";
import type { Understanding } from "./tripUnderstanding";
import { buildTripRequest } from "./tripRequest";
import { isOptionalExtrasQuestion } from "./tripExtrasReply";
import type { TravelTrip } from "./travelTypes";

const ASKED_STARS = /(?<!\d)([3-5])\s*(?:\*|од(?:той|ны)?(?!\p{L})|odtoi|star)/iu;

/**
 * «5 одтой … аялал» over a list: the trips whose own hotel line or hotel profile states those stars. Null when stars are
 * not the one thing the list could not answer, or no listed trip states them (staff's question then).
 */
export function tripsWithAskedStars(text: string, unanswerable: string[], trips: TravelTrip[]): { trips: TravelTrip[]; note: string } | null {
  const stars = unanswerable.length === 1 && unanswerable[0] === "hotel.rating" ? ASKED_STARS.exec(text)?.[1] : undefined;
  if (!stars) return null;
  const said = new RegExp(`(?<!\\d)${stars}\\s*(?:\\*|од(?:той|ны)?(?!\\p{L}))`, "iu");
  const fits = trips.filter((trip) => {
    const profiles = Array.isArray(trip.extra?.hotel_profiles) ? trip.extra.hotel_profiles as Array<{ name?: unknown; stars?: unknown }> : [];
    return said.test(trip.hotel || "") || profiles.some((hotel) => Number(hotel?.stars) === Number(stars) || said.test(String(hotel?.name ?? "")));
  });
  return fits.length ? { trips: fits, note: `${stars} одтой буудалтай аяллууд:` } : null;
}

export function unanswerableForList(input: { text: string; trips: TravelTrip[]; understanding?: Understanding; now?: Date }): string[] {
  const request = buildTripRequest(input.text, input.trips, input.understanding, input.now);
  const facts: string[] = (request.requestedFacts || []).map((fact) => fact.field);
  if (isOptionalExtrasQuestion(intentTextOf(input.text, input.trips))) facts.push("extras.mandatory");
  return [...new Set(facts)];
}
