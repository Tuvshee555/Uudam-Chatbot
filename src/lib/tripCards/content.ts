/**
 * Trip -> the text of its phone images ("trip cards"): one cover, the prices and dates, the programme day by day.
 *
 * Owner, 2026-12-02: the website link alone does not reach older customers, who do not open it; they get the link
 * AND pictures they can read and save. Messenger recompresses every picture, and the one tall poster came out
 * unreadable, so these are several 4:5 pictures with very large text instead.
 *
 * Pure, and no second price table: the price and date lines are the ones the bot's own trip card prints
 * (buildFareSection), word for word. Nothing is summarised by a model: a long day keeps its first sentences.
 */
import { createHash } from "node:crypto";
import { brandText, getBrand } from "../brand";
import { readableTripName } from "../tripNameText";
import { adultFaresOf, buildFarePriceLines, buildFareSection, shortDate } from "../tripFareBlock";
import type { TravelTrip } from "../travelTypes";

/** Bump when the design changes, so every stored picture is drawn again. */
export const TRIP_CARD_DESIGN = "v3";

export type PriceRow = { label: string; value: string };
export type PriceGroup = { heading: string; rows: PriceRow[]; notes: string[] };
export type TripCardDay = { day: number; title: string; text: string; photo: string | null };
export type TripCardContent = {
  tripId: string;
  title: string;
  duration: string;
  headline: { label: string; price: string } | null;
  /** The nearest on-sale departures, or the schedule staff wrote as text. */
  dates: string;
  prices: PriceGroup[];
  days: TripCardDay[];
  hero: string | null;
  /** The trip's own website photos after the cover one: the last picture shows the place (owner, 2026-12-11). */
  gallery: string[];
  phones: string[];
  site: string;
};

const MAX_ROWS_PER_GROUP = 6;
const COVER_DATES = 6;
const GALLERY_PHOTOS = 4;
const HOTEL_OR_PACKAGE = /^(?:Буудал|Багц): /u;

// The renderer's fonts hold no emoji: one would print as an empty box.
const clean = (value: unknown): string => typeof value === "string"
  ? brandText(value).replace(/\p{Extended_Pictographic}|\u{FE0F}|\u{200D}/gu, "").replace(/\s+/g, " ").trim() : "";
const httpsUrl = (value: unknown): string | null => typeof value === "string" && value.startsWith("https://") ? value : null;

/** The first whole sentences that fit; one over-long sentence is cut at a word, with "…". */
export function dayExcerpt(value: string, limit: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= limit) return text;
  let kept = "";
  for (const sentence of text.split(/(?<=[.!?])\s+/u)) {
    const next = kept ? `${kept} ${sentence}` : sentence;
    if (next.length > limit) break;
    kept = next;
  }
  if (kept.length >= limit * 0.4) return kept;
  const cut = text.slice(0, limit - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).replace(/[\s,;:–-]+$/u, "")}…`;
}

/** The bot's own fare lines as headed groups. "• Том хүн: 1,000,000₮" is a row, any other line a heading or a note. */
export function priceGroupsOf(lines: string[]): PriceGroup[] {
  const groups: PriceGroup[] = [];
  const open = (heading: string): PriceGroup => {
    const group: PriceGroup = { heading, rows: [], notes: [] };
    groups.push(group);
    return group;
  };
  const join = (...parts: string[]) => parts.filter(Boolean).join(" · ");
  // The dates (or title) that the hotels and packages under them belong to.
  let dates = "";
  for (const raw of lines) {
    const line = clean(raw);
    if (!line) continue;
    const last = groups.at(-1);
    const bare = last && !last.rows.length && !last.notes.length ? last : null;
    if (line.startsWith("• ")) {
      const at = line.lastIndexOf(": ");
      let group = last ?? open("");
      if (at < 0) { group.notes.push(line.slice(2)); continue; }
      // A long list goes on under the same heading, so no price is ever read under another date.
      if (group.rows.length >= MAX_ROWS_PER_GROUP) group = open(group.heading);
      group.rows.push({ label: line.slice(2, at), value: line.slice(at + 2) });
    } else if (HOTEL_OR_PACKAGE.test(line)) {
      // Every fare block names its own hotel and package; the second one of the same dates repeats the dates.
      if (bare) bare.heading = join(bare.heading, line);
      else open(join(dates, line));
    } else if (line.endsWith(":")) {
      const heading = line.slice(0, -1);
      dates = bare ? join(bare.heading, heading) : heading;
      if (bare) bare.heading = dates;
      else open(dates);
    } else (last ?? open("")).notes.push(line);
  }
  return groups.filter((group) => group.rows.length || group.notes.length)
    .map((group) => ({ ...group, heading: group.heading.replace(/^Үнэ · /u, "") }));
}

export function buildTripCardContent(trip: TravelTrip, options: { phones?: string[]; now?: Date } = {}): TripCardContent {
  const now = options.now ?? new Date();
  const block = buildFarePriceLines(trip, now);
  const sells = block.kind !== "no_fare" && block.kind !== "sold_out";
  const amounts = [...new Set(adultFaresOf(trip, now).map((fare) => fare.amount))];
  const currency = !trip.currency || trip.currency === "MNT" ? "₮" : ` ${trip.currency}`;
  const rawDays = Array.isArray(trip.extra?.itinerary_days) ? trip.extra.itinerary_days as unknown[] : [];
  const limit = rawDays.length > 8 ? 150 : 190;
  const days = rawDays.flatMap((item, index): TripCardDay[] => {
    const row = item && typeof item === "object" ? item as Record<string, unknown> : { description: item };
    const title = readableTripName(clean(row.title) || clean(row.route)).replace(/([–—-]\s+)(\p{Ll})/gu, (_, dash: string, first: string) => dash + first.toUpperCase());
    const text = dayExcerpt(clean(row.description) || clean(row.summary), limit);
    const day = typeof row.day === "number" ? row.day : typeof row.day_number === "number" ? row.day_number : index + 1;
    return title || text ? [{ day, title, text, photo: httpsUrl(row.photo) }] : [];
  });
  const photos = [...new Set((trip.photo_urls || []).flatMap((url) => httpsUrl(url) ? [url] : []))];
  const dayPhotos = new Set(days.flatMap((day) => day.photo ? [day.photo] : []));
  // Photos the programme does not show come first; a trip whose photos are all day photos shows those (a day photo on
  // a programme card is a thin strip, and only where there is room).
  const rest = photos.slice(1);
  const gallery = [...rest.filter((url) => !dayPhotos.has(url)), ...rest.filter((url) => dayPhotos.has(url)),
    ...[...dayPhotos].filter((url) => url !== photos[0])].filter((url, i, all) => all.indexOf(url) === i).slice(0, GALLERY_PHOTOS);
  return {
    tripId: trip.id,
    title: readableTripName(clean(trip.route_name)),
    duration: clean(trip.duration_text),
    headline: sells && amounts.length
      ? { label: "Том хүн", price: `${Math.min(...amounts).toLocaleString("en-US")}${currency}${amounts.length > 1 ? "-өөс" : ""}` } : null,
    dates: block.onSale.length
      ? block.onSale.slice(0, COVER_DATES).map((date) => shortDate(date, now)).join(", ") + (block.onSale.length > COVER_DATES ? " …" : "")
      : clean(block.schedule),
    prices: sells ? priceGroupsOf(buildFareSection(trip, now)) : [],
    days,
    hero: photos[0] ?? null,
    // One photo alone is not a gallery: the cover shows it already.
    gallery: gallery.length >= 2 ? gallery : [],
    phones: options.phones ?? [],
    site: getBrand().websiteHost,
  };
}

/** Same content, same brand, same design: the same pictures. */
export function tripCardHash(content: TripCardContent): string {
  return createHash("sha256").update(`${TRIP_CARD_DESIGN}:${getBrand().key}:${JSON.stringify(content)}`).digest("hex").slice(0, 20);
}
