import { AMBIGUOUS_REPLY_MARKER } from "./travelFastPathsPricing";
import type { TravelTrip } from "./travelTypes";

/** Visible menu rows, in their displayed order; hidden options cannot become
 * buttons or shift what the customer's numeric choice means. */
export function displayedClarificationTrips(reply: string, candidates: TravelTrip[]): TravelTrip[] {
  // A row is "• <name>" or a numbered card "2. <name>", alone or followed by " —" / ":", or a one-line row under
  // numbered pictures "2. <name> · 12/30 · 4,790,000₮" (travelFastPathsPricing formatCompactTripRow).
  const lines = reply.split("\n").map(line => line.trim().replace(/^\d{1,2}\.\s+/u, "• "));
  const position = (trip: TravelTrip) => lines.findIndex(line => line === `• ${trip.route_name}`
    || line.startsWith(`• ${trip.route_name} —`) || line.startsWith(`• ${trip.route_name}:`) || line.startsWith(`• ${trip.route_name} ·`));
  return candidates.filter(trip => position(trip) >= 0).sort((left, right) => position(left) - position(right));
}

/**
 * A date answer that names several trips under bullets («• <trip> (том хүн …)», «• 3 сарын 20 — <trip>») with numbered
 * rows, where no trip cards go out (Instagram, trips without photos). «Аль нь таалагдаж байна вэ?» was asked and the «2»
 * typed back met silence, because nothing remembered the list. Null for anything but 2–10 different trips.
 */
export function numberedTripRows(reply: string, trips: TravelTrip[]): { reply: string; displayed: TravelTrip[] } | null {
  const displayed: TravelTrip[] = [];
  const lines: string[] = [];
  for (const line of reply.split("\n")) {
    const row = /^\s*•\s+(.+)$/u.exec(line)?.[1];
    if (row === undefined) { lines.push(line); continue; }
    const named = row.replace(/^\d{1,2} сарын \d{1,2} — /u, "");
    const trip = trips.filter((entry) => named.startsWith(entry.route_name.trim())).sort((a, b) => b.route_name.length - a.route_name.length)[0];
    if (!trip || displayed.includes(trip)) return null;
    displayed.push(trip);
    lines.push(`${displayed.length}. ${row}`);
  }
  if (displayed.length < 2 || displayed.length > 10) return null;
  // The question that marks a list still being chosen from (fastPathRouting isTripChoiceQuestion), before the phone ask.
  const parts = lines.join("\n").split(/\n{2,}/u).filter((part) => part.trim() && !part.includes(AMBIGUOUS_REPLY_MARKER) && part.trim() !== "Аль чиглэл сонирхож байна вэ?");
  const phoneAsk = /утасны дугаар/iu.test(parts.at(-1) ?? "") ? parts.pop() : undefined;
  return { reply: [...parts, `${AMBIGUOUS_REPLY_MARKER} Дугаарыг нь бичээрэй 😊`, ...(phoneAsk ? [phoneAsk] : [])].join("\n\n"), displayed };
}
