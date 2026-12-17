/**
 * A trip card sent after the customer already said WHEN they want to go lists only the departures of that window.
 *
 * Live chat 12-16 (second brand): «1 сарын сүүлээр 2 сарын эхээр 2 хүн» was typed first; once the trip was picked the
 * card listed every departure, the one leaving that day first. The window sits in the selection (dateScope); the card
 * text is built without it. When no departure falls in the window the card is left whole (the date answer says so).
 */
import { upcomingDepartures, shortDate } from "./tripFareBlock";
import type { TripDateScope } from "./tripRequest";
import type { TravelTrip } from "./travelTypes";

const HEADER = "📅 Гарах өдрүүд:\n";

export function narrowCardDatesToScope(reply: string, trip: TravelTrip, dateScope: TripDateScope | undefined, now: Date): string {
  if (!dateScope || !(dateScope.month || dateScope.year || dateScope.range || dateScope.dates)) return reply;
  const start = reply.indexOf(HEADER);
  if (start < 0) return reply;
  const lineStart = start + HEADER.length;
  const lineEnd = reply.indexOf("\n", lineStart) < 0 ? reply.length : reply.indexOf("\n", lineStart);
  const tokens = reply.slice(lineStart, lineEnd).split(", ");
  const inScope = upcomingDepartures(trip, now).filter((date) => (!dateScope.month || Number(date.slice(5, 7)) === dateScope.month)
    && (!dateScope.year || Number(date.slice(0, 4)) === dateScope.year)
    && (!dateScope.range || (date >= dateScope.range[0] && date <= dateScope.range[1]))
    && (!dateScope.dates || dateScope.dates.includes(date)));
  if (!inScope.length) return reply;
  const wanted = new Set(inScope.map((date) => shortDate(date, now)));
  const kept = tokens.filter((token) => wanted.has(token.split(" ")[0]));
  if (!kept.length || kept.length === tokens.length) return reply;
  return `${reply.slice(0, lineStart)}${kept.join(", ")}\nӨөр өдрүүд ч бий.${reply.slice(lineEnd)}`;
}
