/**
 * A customer who tapped «Хүнтэй холбогдох» and, before anybody replied, still asks about a trip. The bot stayed silent for
 * the whole pause: two people wrote «<place> аялал», «hutulbur awaya», their family, and waited three and six hours for a
 * first word (live 2026-12-25, 12-26). A question the trips can answer is answered while they wait; staff already hold the
 * lead, and their first reply still takes the chat over. A complaint, a bare «hello?» or «за» stays theirs.
 */
import { NEED_TAG } from "./needDispatch";
import { customerPhoneIn } from "./webhookMedia";
import { requestedDepartureScope } from "./travelDates";
import { isGenericTripRequest, resolveTripFromUserMessage } from "./travelFastPathsSearch";
import { listTrips } from "./travelOps";
import { latestCustomerLead } from "./travelLeadsDb";
import { buildTripRequest } from "./tripRequest";
import type { TravelTrip } from "./travelTypes";

/** «хүн бна уу» asks for the person, not for a trip. */
const TRIP_WORD = /аял|a[yj]a?l/iu;

/** Rules only, no model: the message names a trip or place, a day, a party, or something a trip's data answers. */
export function asksAboutATrip(text: string, trips: TravelTrip[], now = new Date()): boolean {
  if (!/\p{L}{3}|\d/u.test(text)) return false;
  const request = buildTripRequest(text, trips, undefined, now);
  return request.passengers.length > 0 || request.topics.length > 0 || requestedDepartureScope(text, now) !== null
    || (TRIP_WORD.test(text) && isGenericTripRequest(text)) || resolveTripFromUserMessage(text, trips, { allowLooseFallback: false }).status !== "not_found";
}

export async function waitingCustomerAsks({ senderId, text }: { senderId: string; text: string }): Promise<boolean> {
  try {
    // The number a consultant is to ring, typed right after asking for one, was met with silence (four chats, 12-22..28).
    if (customerPhoneIn(text)) return true;
    const lead = await latestCustomerLead(senderId);
    if (lead?.context.includes(NEED_TAG("complaint"))) return false;
    return asksAboutATrip(text, (await listTrips({ limit: 5000 })).filter((trip) => trip.status === "active"));
  } catch {
    return false; // unread: the chat stays with staff, as before
  }
}
