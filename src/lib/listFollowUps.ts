/**
 * Short messages under a list or a chosen trip that met silence or «Аль аялал вэ?» in the chats of 2026-12-16..18:
 * the programme of a whole list, another row after one was picked, and «before that day?».
 */
import { publishedTripWebsiteLink } from "./bookingWebsite";
import { sharedMap } from "./processState";
import { withRedis } from "./redisState";
import { customerDate } from "./customerDate";
import { hasProgramIntent, isGenericTripRequest } from "./travelFastPathsSearch";
import { AMBIGUOUS_REPLY_MARKER } from "./travelFastPathsPricing";
import { isRouteOnly } from "./programmeFacts";
import { parseDepartureDateText } from "./travelDates";
import { dateIsOnSale, upcomingDepartures } from "./tripFareBlock";
import type { TravelTrip } from "./travelTypes";

export type ReadyReply = { reply: string; tripIds: string[]; tag: string };

const MAX_LINKS = 10;
const INFO_ONLY = /^(?:(?:аяллын|аялалын|aylaliin|ayalaliin)\s+)?(?:дэлгэрэнгүй|delgerengu?i|delgerengvi)(?:\s+(?:мэдээлэл|medeelel))?(?:\s+(?:авъ?[яь]а?|авии|avya|avii|awya|өгөөч|uguuch|явуулаач))?[\s.!?]*$/iu;

/** «Аяллын хөтөлбөр» under a list names none of its trips: each trip's own page, and the list stays open for a number. */
export function programmesOfList(text: string, listed: TravelTrip[]): ReadyReply | null {
  if (listed.length < 2 || listed.length > MAX_LINKS || !(((hasProgramIntent(text) || isRouteOnly(text)) && isGenericTripRequest(text)) || INFO_ONLY.test(text.trim()))) return null;
  const rows = listed.map((trip) => ({ trip, link: publishedTripWebsiteLink(trip) }));
  if (rows.some((row) => !row.link)) return null;
  return {
    tag: "list_programmes", tripIds: listed.map((trip) => trip.id),
    reply: ["Аяллын хөтөлбөр, үнэ:", "", ...rows.map(({ trip, link }, index) => `${index + 1}. ${trip.route_name.trim()}\n${link}`), "", `${AMBIGUOUS_REPLY_MARKER} Дугаарыг нь бичээрэй 😊`].join("\n"),
  };
}

const BEFORE = /(?<!\d)(\d{1,2}(?:\s*(?:[./]|-?р?\s*(?:сарын|sariin|saryn))\s*\d{1,2})?)\s*-?\s*(?:ний|ны|nii|ni)?\s*(?:[а-яөү]{0,3}[аэоө][аэоө]?с|[a-z]{0,2}(?:aas|ees|oos|uus|noos|nees|naas|as|es|os))\s+(?:өмнө|өмнөх|урд|omno|omnoh|umnu|umnuh|ömnö|urd)(?!\p{L})/iu;

/**
 * «14 нөөс өмнө байна уу», «1 сарын 14-өөс өмнө»: the departures BEFORE that day, or the first one when there are none
 * (live 12-17: «1 сарын 14: захиалга нээлттэй», the very day the customer had ruled out).
 */
export function departuresBefore(text: string, trip: TravelTrip, now: Date): ReadyReply | null {
  const typed = BEFORE.exec(text.normalize("NFKC"))?.[1];
  if (!typed) return null;
  const all = upcomingDepartures(trip, now).filter((date) => dateIsOnSale(trip, date, now));
  if (!all.length) return null;
  let limit: string | null;
  if (/^\d{1,2}$/.test(typed.trim())) {
    // A bare day is that day of the trip's own departures («14» when it leaves on the 14th).
    const same = all.filter((date) => Number(date.slice(8, 10)) === Number(typed));
    limit = same[0] ?? null;
  } else {
    const dates = parseDepartureDateText(typed.replace(/-?р?\s*(?:sariin|saryn)/iu, " сарын "), now);
    limit = dates.length === 1 ? dates[0] : null;
  }
  if (!limit) return null;
  const earlier = all.filter((date) => date < limit);
  const day = (iso: string) => customerDate(iso, now);
  return { tag: "departures_before", tripIds: [trip.id], reply: earlier.length
    ? `Тийм, ${day(limit)}-нээс өмнө гарна:\n${earlier.slice(-6).map((date) => `• ${day(date)}`).join("\n")}`
    : `${day(limit)}-нээс өмнө гарах өдөр алга. Хамгийн эрт нь: ${all.slice(0, 3).map(day).join(", ")}.` };
}

// ── The list a trip was picked from ─────────────────────────────────────────────────────────────────────────────
const TTL_SEC = 6 * 60 * 60;
type Offered = { ids: string[]; at: number };
const memStore = sharedMap<string, Offered>("offered_list.mem");

/** Kept when a row is picked: its numbered pictures stay on screen, and «7» right after «6» is row 7 of them. */
export async function rememberOfferedList(senderId: string, ids: string[]): Promise<void> {
  if (ids.length < 2) return;
  const value: Offered = { ids: ids.slice(0, 10), at: Date.now() };
  const applied = await withRedis("offered_list.set", async (redis) => { await redis.set(`offered_list:${senderId}`, JSON.stringify(value), "EX", TTL_SEC); return true; });
  if (!applied) memStore.set(senderId, value);
}

export async function offeredList(senderId: string): Promise<string[]> {
  const stored = await withRedis("offered_list.get", async (redis) => {
    const raw = await redis.get(`offered_list:${senderId}`);
    return raw ? JSON.parse(raw) as Offered : null;
  }) ?? memStore.get(senderId) ?? null;
  return stored && Date.now() - stored.at < TTL_SEC * 1000 ? stored.ids : [];
}
