/**
 * Short questions about the trip being talked about that were answered with its fares again, or met silence (chats of
 * 2026-12-29 .. 2027-01-02): where it starts, how many days it spends in one place, and what only a consultant can settle
 * (money off for a child without a bed the fares do not name, how tiring it is, joining the group in another country).
 * Everything is read from the trip's own data; what the data does not hold goes to staff. Rules only, no model.
 */
import { publishedTripWebsiteLink } from "./bookingWebsite";
import type { ReadyReply } from "./listFollowUps";
import { isVerbOrFunctionWord } from "./placeLikeTokens";
import { isHomeCityWord, phoneticLatinText } from "./travelTextNorm";
import { readableTripName } from "./tripNameText";
import type { TravelTrip } from "./travelTypes";

const START = /(?<!\p{L})(?:хаанаас|[hx]aanaas|[hx]anaas)\s+(?:\p{L}+\s+){0,2}?(?:эх[эи]?л|гар|хөдл|хөдөл|яв|нис|eh[ei]?l|ex[ei]?l|gar|h[uo]d[uo]?l|ya?[vw]|nis)\p{L}*/iu;
const FROM_HOME = /^\s*(?:энэ\s+|ene\s+)?(?:уб|ub|улаанбаатар|ulaanbaatar)\s*-?\s*(?:аас|с|aas|s)?\s*(?:гар\p{L}*|эхэл\p{L}*|яв\p{L}*|gar\p{L}*|ehel\p{L}*|ya?[vw]\p{L}*)?\s*(?:уу|юу|uu|yu)\s*[?.!]*\s*$/iu;
export const asksWhereItStarts = (text: string): boolean => START.test(text) || FROM_HOME.test(text);

type Day = { day?: unknown; title?: unknown };
const daysOf = (trip: TravelTrip): Array<{ number: number; title: string }> => {
  const days = (trip.extra as { itinerary_days?: Day[] } | null | undefined)?.itinerary_days;
  return (Array.isArray(days) ? days : []).map((day, index) => ({ number: Number(day?.day) || index + 1, title: readableTripName(String(day?.title ?? "").trim()) })).filter((day) => day.title);
};

/** «Улаанбаатараас эхэлнэ» when the first day of the programme (or the route) says so; null when nothing does. */
export function whereItStarts(text: string, trip: TravelTrip): ReadyReply | null {
  if (!asksWhereItStarts(text)) return null;
  const first = daysOf(trip)[0]?.title || String((trip.extra as { route?: unknown } | null | undefined)?.route ?? "");
  const start = /^\s*(?:өдөр\s*\d+\s*[:.-]\s*)?(\p{L}+)/iu.exec(first)?.[1];
  if (!start || !(isHomeCityWord(start.toLowerCase()) || /^(?:уб|ub)$/iu.test(start))) return null;
  const firstDay = daysOf(trip)[0] ? `\n1-р өдөр: ${first}` : "";
  return { tag: "trip_start", tripIds: [trip.id], reply: `Улаанбаатараас эхэлнэ.${firstDay}` };
}

const HOW_LONG_THERE = /(?<!\p{L})(\p{L}{3,}(?:д|т|d|t))\s+(?:хэд(?:эн)?|[hx]ed(?:en)?)\s*(?:өд(?:өр|р)|хоно|шөн|udu?r|odo?r|[hx]on[ouo]?|sh[uo]n)\p{L}*/iu;

const NOT_THERE = /^(?:аял|a[iy]a?l|нийт|niit|тэнд|tend|тийшээ|энд|гадаад|gadaad|хүүхд|huuhd|өдөрт|хот(?:од)?$|hotod)/iu;

/** «<Place>д хэдэн өдөр болох вэ»: the days of the programme that name the place, not the whole trip's length. */
export function daysInPlace(text: string, trip: TravelTrip): ReadyReply | null {
  const typed = HOW_LONG_THERE.exec(text)?.[1]?.toLowerCase();
  if (!typed || isVerbOrFunctionWord(typed) || isVerbOrFunctionWord(typed.slice(0, -1)) || NOT_THERE.test(typed)) return null;
  // «<place>д» → «<place>», «…онд» → «…он»; the programme writes the bare name.
  const sound = phoneticLatinText(typed.replace(/[аэоө]?[дт]$|[aeou]?[dt]$/iu, "")).replace(/\s+/g, "");
  if (sound.length < 3) return null;
  const names = (title: string) => phoneticLatinText(title).replace(/\s+/g, "").includes(sound);
  const all = daysOf(trip);
  const days = all.filter((day) => names(day.title));
  if (!days.length) return null;
  // Arriving there, then «Чөлөөт өдөр»: the days spent there are not all named, so the trip's length answers instead.
  if (all.some((day, index) => names(day.title.split(/\s*[–—-]\s*/u).at(-1)!) && all[index + 1] && !names(all[index + 1].title) && !/[–—-]/u.test(all[index + 1].title))) return null;
  const link = publishedTripWebsiteLink(trip);
  return { tag: "days_in_place", tripIds: [trip.id],
    reply: `Хөтөлбөрийн ${days.map((day) => `${day.number}-р`).join(", ")} өдөр:\n${days.map((day) => `• ${day.number}-р өдөр: ${day.title}`).join("\n")}${link ? `\n\nХөтөлбөр: ${link}` : ""}` };
}

const NO_BED = /(?<!\p{L})(?:оргүй|ор\s*(?:авахгүй|хэрэггүй)|orgui|orgvi|or\s*(?:avahgui|avahgvi))(?!\p{L})/iu;
const TAKEN_OFF = /(?<!\p{L})(?:хасагд|хасуул|hasagd|hasuul|xasagd)\p{L}*/iu;
/** «1 хүн хасагдсан, 2 том хүн явна»: a smaller party, not money off. */
const FEWER_PEOPLE = /(?<!\p{L})(?:хүн|hun)\s+(?:хасагд|hasagd|xasagd)/iu;
const TIRING = /(?<!\p{L})(?:зүд[эр]?р|ядрах|ядраа|ядарч|z[uv][dt]r|yadrah|yadraa|yadarch)\p{L}*/iu;
const IN_PLACE_JOIN = /(?<!\p{L})\p{L}{3,}(?:д|т)\s+(?:байгаа|амьдар\p{L}*|сурдаг|ажилладаг)(?!\p{L})[^.?!\n]{0,25}(?:хамрагд|нэгд|ороо?д|орж)|(?<!\p{L})\p{L}{4,}(?:ээсээ|аасаа|оосоо|өөсөө)\s+[^.?!\n]{0,25}(?:хамрагд|нэгд)/iu;

/** The group joined from the place itself: a consultant's to arrange. */
export const joinsFromThere = (text: string): boolean => IN_PLACE_JOIN.test(text);

/** What the trip's data does not settle: a child's price without a bed when no fare names one, money off, how tiring it is. */
export function onlyStaffKnow(text: string, trip: TravelTrip): boolean {
  if ((TAKEN_OFF.test(text) && !FEWER_PEOPLE.test(text)) || TIRING.test(text)) return true;
  if (!NO_BED.test(text)) return false;
  return !/ор(?:гүй|\s*(?:авахгүй|эзл\p{L}*гүй))/iu.test(`${trip.notes ?? ""} ${JSON.stringify(trip.extra ?? {})}`);
}
