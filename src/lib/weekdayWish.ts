/**
 * «Лхагва гаригийн өдөр тохирохгүй байна, долоо хоногийн сүүлээр гарах өдөр байна уу» under a list: the weekday is the
 * problem. The same trips were listed again, the one leaving on that weekday among them (live 12-23). The listed trips'
 * other departures are offered: the weekend ones when a weekend is asked for, else every weekday but the refused one.
 */
import type { ReadyReply } from "./listFollowUps";
import type { TravelTrip } from "./travelTypes";
import { dateIsOnSale, upcomingDepartures } from "./tripFareBlock";

/** Sunday first, as Date.getUTCDay counts. */
const WEEKDAYS: Array<[RegExp, string]> = [
  [/ням|nyam|niam/iu, "Ням"], [/даваа|davaa/iu, "Даваа"], [/мягмар|myagmar|miagmar/iu, "Мягмар"], [/[лl][хh]а[гg][вv]|lhag[vw]/iu, "Лхагва"],
  [/пүрэв|purev|pvrev/iu, "Пүрэв"], [/баасан|baasan/iu, "Баасан"], [/бямба|byamba|biamba/iu, "Бямба"],
];
const WEEKDAY_SAID = /(\p{L}+)\s*(?:гариг|гараг|garig|garag|өдөр|udur|odor)\p{L}*/giu;
const NOT_SUITED = /тохирохгүй|таарахгүй|болохгүй|амжихгүй|чадахгүй|завгүй|tohirohgui|taarahgui|bolohgui|amjihgui|chadahgui|zavgui/iu;
const WEEKEND = /долоо\s*хоногийн\s*(?:сүүл|төгсгөл)|амралтын\s*өдр|хагас\s*бүтэн|doloo\s*honogiin\s*suul|amraltiin\s*udr/iu;
/** Leaving on a Friday, Saturday or Sunday is leaving at the end of the week. */
const WEEKEND_DAYS = [5, 6, 0];
const MAX_DATES = 3;

const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export function weekdayWishReply(text: string, listed: TravelTrip[], now: Date): ReadyReply | null {
  if (!listed.length || !NOT_SUITED.test(text)) return null;
  const refused = [...text.matchAll(WEEKDAY_SAID)].flatMap(([, word]) => WEEKDAYS.flatMap(([name], day) => (name.test(word) ? [day] : [])));
  if (!refused.length) return null;
  const weekend = WEEKEND.test(text);
  const rowsOn = (fits: (day: number) => boolean) => listed.map((trip) => ({ trip, dates: upcomingDepartures(trip, now)
    .filter((date) => dateIsOnSale(trip, date, now) && !refused.includes(weekdayOf(date)) && fits(weekdayOf(date))).slice(0, MAX_DATES) })).filter((row) => row.dates.length);
  const wanted = weekend ? rowsOn((day) => WEEKEND_DAYS.includes(day)) : [];
  const rows = wanted.length ? wanted : rowsOn(() => true);
  if (!rows.length) return null;
  const heading = wanted.length ? "Ойлголоо 😊 Долоо хоногийн сүүлээр гарах нь:"
    : weekend ? "Долоо хоногийн сүүлээр гарах өдөр одоогоор алга. Өөр гарагт гарах нь:" : "Ойлголоо 😊 Өөр гарагт гарах нь:";
  const day = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} ${WEEKDAYS[weekdayOf(date)][1]}`;
  return { tag: "weekday_wish", tripIds: rows.map((row) => row.trip.id),
    reply: [heading, "", ...rows.map((row, index) => `${index + 1}. ${row.trip.route_name.trim()}\n📅 ${row.dates.map(day).join(", ")}`), "", "Аль аяллыг нь сонирхож байна вэ? Дугаарыг нь бичээрэй 😊"].join("\n") };
}
