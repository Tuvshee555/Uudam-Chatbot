/**
 * What a trip's own data says about its programme: the route asked as «Маршрут?», and whether it is a free trip
 * («чөлөөт аялал»). Both met silence or a bare link in the Instagram chats of 2026-12-31 and 2027-01-01.
 */
import { readableTripName } from "./tripNameText";
import type { TravelTrip } from "./travelTypes";

const ROUTE_WORD = /(?<!\p{L})(?:маршрут|mars?h?rut)\p{L}*/iu;
const ROUTE_FILLER = "нь|ni|n|ямар|yamar|ymar|ymr|юу|yu|вэ|бэ|ве|ve|we|be|байна|bna|bn|baina|байгаа|bga|бий|уу|uu|bnuu+|bnu|мэдээлэл|medeelel|явуул\\p{L}*|y[av]*uul\\p{L}*|өгөөч|өгөөрэй|ug(?:uu|oo)ch|үзье|uzi?e|uzii|харъя|харах|hara?y|harii|авъя|avya|avii";
const ROUTE_ONLY = new RegExp(`^(?:(?:аял(?:а)?лын|a[iy]a?la?li+n)\\s+)?(?:маршрут|mars?h?rut)\\p{L}*(?:\\s+(?:${ROUTE_FILLER}))*[\\s?.!]*$`, "iu");
const FREE_WORD = /(?<!\p{L})(?:чөлөөт|ch[uo]l[uo]+t)(?!\p{L})(?!\s*(?:өд|цаг|[ou]d[ou]?r|tsag))/iu;
const FREE_NAME = /чөлөөт|хөтөлбөргүй/iu;

/** The customer asks which way the trip goes. */
export const asksForRoute = (text: string): boolean => ROUTE_WORD.test(text);
/** Nothing but the route is asked: «Маршрут?», «marshrut ni ymr we». */
export const isRouteOnly = (text: string): boolean => ROUTE_ONLY.test(text.trim());

const dayTitles = (trip: TravelTrip): Array<{ day: number; title: string }> => {
  const days = Array.isArray(trip.extra.itinerary_days) ? trip.extra.itinerary_days as Array<Record<string, unknown>> : [];
  return days.flatMap((day, index) => {
    const title = [day?.route, day?.title].find((value): value is string => typeof value === "string" && Boolean(value.trim()));
    return title ? [{ day: typeof day.day === "number" ? day.day : index + 1, title: title.trim() }] : [];
  });
};

/** The trip's route in one line, or its days by title when no route is written; [] when the data holds neither. */
export function routeLines(trip: TravelTrip): string[] {
  const route = typeof trip.extra.route === "string" ? trip.extra.route.trim() : "";
  if (route.split(/\s+[–—-]\s+/u).filter(Boolean).length >= 3) return [`Маршрут: ${route}`];
  const days = dayTitles(trip);
  return days.length >= 2 && days.length <= 15 && days.every(({ title }) => title.length <= 120)
    ? days.map(({ day, title }) => `${day}-р өдөр: ${readableTripName(title)}`) : [];
}

/**
 * «Чөлөөт аялал» asked about a trip that sells no free package: the line that answers it. "" when the trip itself is sold as a
 * free one (its name says so), null when the data does not settle it (a consultant answers).
 */
export function freeTripAnswer(trip: TravelTrip, freeOnSale: boolean): string | null {
  if (FREE_NAME.test(trip.route_name)) return "";
  // Its free package is sold out or over: that is said, and its programme's fares follow (live: a family of six met silence).
  if (sellsFree(trip)) return freeOnSale ? null : "Чөлөөт хувилбарт захиалах боломжтой өдөр одоогоор алга. Хөтөлбөртэй хувилбар:";
  const days = dayTitles(trip);
  const length = Number(trip.extra.duration_days) || Number(/(\d+)\s*өд/iu.exec(trip.duration_text || "")?.[1]) || 0;
  // «УБ – X», «X», «X – УБ» of an eight-day trip is no programme.
  if (days.length * 2 <= length) return null;
  const free = days.filter(({ title }) => FREE_NAME.test(title));
  if (days.length < 3 || free.length * 2 > days.length) return null;
  return `Энэ аялал хөтөлбөртэй.${free.length ? ` Чөлөөт өдөр: ${free.map(({ day }) => day).join(", ")}-р өдөр.` : ""}`;
}

/** The message without «чөлөөт», or null when it says nothing of the kind: the word is no place. */
export const withoutFreeWord = (text: string): string | null => FREE_WORD.test(text) ? text.replace(new RegExp(FREE_WORD.source, "giu"), " ").replace(/\s+/gu, " ").trim() : null;
export const isFreeName = (name: string): boolean => FREE_NAME.test(name);
/** Sold as a free trip: by its name, or by one of its packages (also one whose dates are full now). */
export function sellsFree(trip: TravelTrip): boolean {
  const packages = [...[trip.extra.package_options, trip.extra.price_groups].flatMap((list) => Array.isArray(list) ? list as Array<Record<string, unknown>> : [])]
    .flatMap((item) => [item?.id, item?.label, item?.package_id]);
  return [trip.route_name, ...packages].some((name) => typeof name === "string" && isFreeName(name));
}
