/**
 * «3 нд яваад хэдэнд ирэх үү» / «2.12 нд ирэх үү» under a trip the customer already chose: when the group gets back.
 * Live 2026-12-16 (second brand's bot): the customer had the trip and its 2/3 departure, asked this, and got «no trip
 * leaves on 1/3» with other trips' dates: the bare «3» was read as a new date search. Staff answer it in a word
 * («27», «16ны нислэгээр буцна»): the return date is the departure plus the trip's length, which is its own data.
 */
import { customerDate } from "./customerDate";
import { parseDepartureDateText, splitReturnClause } from "./travelDates";
import type { TravelTrip } from "./travelTypes";
import { dateIsOnSale, upcomingDepartures } from "./tripFareBlock";

const ARRIVE = String.raw`(?:ир(?:эх|нэ)|ir(?:eh|ne)|буц(?:ах|на|аж\s+ир\p{L}*)|buts(?:ah|na))`;
/** «хэдэнд ирэх», «хэзээ буцах», «буцаж ирэх өдөр», or a date followed by «ирэх үү». */
const RETURN_QUESTION = new RegExp(
  `(?:хэдэнд|хэзээ|хэдний\\s*өдөр|хэд\\s*дэх\\s*өдөр|hedend|hezee)\\s*(?:(?:буцаад|эргээд|монголд\\p{L}*|монгол\\s*руу|уб|улаанбаатарт?|butsaad|ergeed|mongold|mongol\\s*ruu|ub)\\s+){0,2}${ARRIVE}(?!\\p{L})`
  + `|буцаж\\s*ир(?:эх|нэ)|butsaj\\s*ir(?:eh|ne)|буцах\\s*өдөр|butsah\\s*udur`
  + `|\\d{1,2}\\s*(?:[./-]\\s*\\d{1,2}\\s*)?(?:-?\\s*(?:нд|ны|ний))\\s*ир(?:эх|нэ)\\s*(?:үү|уу|вэ)`, "iu");
/** The date typed is the one the trip leaves on («3 нд яваад»); without it the date typed is when it ends. */
const LEAVING = /(?:яваад|явбал|явсан|явна|явж|гарвал|гарсан|гараад|гарна|хөдөлбөл|yvaad|yavaad|yvbal)(?!\p{L})/iu;
const DAY = /(?:^|[^\d./-])(\d{1,2})\s*(?:-?\s*(?:нд|ны|ний|нь))(?!\p{L})/iu;

export const asksReturnDate = (text: string): boolean => RETURN_QUESTION.test(text);

/** «3.5 irheer», «3 сарын 5-нд ирэхээр»: the day the customer wants to be back, with no leaving day typed. */
const BACK_BY = /(?<![\d./])(\d{1,2}(?:\s*(?:[./]|сарын|sariin)\s*\d{1,2})?)\s*-?\s*(?:нд|ны|ний|nd|ni)?\s*(?:ир(?:эхээр|эхэд)|буцахаар|ir(?:heer|hed|eheer|ehed)|butsahaar)(?!\p{L})/iu;

export function wantedReturnDate(text: string, now: Date): string | null {
  if (splitReturnClause(text)) return null; // the leaving day is typed too: a departure search
  const typed = BACK_BY.exec(text)?.[1];
  if (!typed) return null;
  const dates = parseDepartureDateText(/^\d{1,2}$/.test(typed) ? `${typed}-нд` : typed.replace(/sariin/i, "сарын"), now);
  return dates.length === 1 ? dates[0] : null;
}

/** The on-sale departure of the trip that gets back on that day, or null. */
export function departureReturningOn(trip: TravelTrip, back: string, now: Date): string | null {
  const days = tripDays(trip);
  if (!days) return null;
  return upcomingDepartures(trip, now).find((date) => dateIsOnSale(trip, date, now) && lastDay(date, days) === back) ?? null;
}

/** Whole days of «9 өдөр 8 шөнө», «14 хоног», «9 өдөр»; null when the trip does not say. */
export function tripDays(trip: TravelTrip): number | null {
  const text = String(trip.duration_text || "");
  const days = /(\d{1,2})\s*(?:өдөр|хоног)/iu.exec(text)?.[1];
  const nights = /(\d{1,2})\s*шөнө/iu.exec(text)?.[1];
  const value = days ? Number(days) : nights ? Number(nights) + 1 : 0;
  return value >= 1 && value <= 60 ? value : null;
}

/** The ISO date `days` after `iso`, the trip's first day counting as day one. */
function lastDay(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days - 1)).toISOString().slice(0, 10);
}

/**
 * The departure the question is about: the one typed with a leaving word («3 нд яваад»: a bare day is matched to the trip's
 * own departures, the chosen one first), else the date chosen for the trip. Null when it cannot be told.
 */
export function departureForReturn(trip: TravelTrip, text: string, selectedDate: string | null, now: Date): string | null {
  const departures = upcomingDepartures(trip, now);
  if (LEAVING.test(text)) {
    const typed = parseDepartureDateText(text, now).filter((date) => departures.includes(date));
    if (typed.length === 1) return typed[0];
    const day = Number(DAY.exec(text)?.[1]);
    if (day) {
      const same = departures.filter((date) => Number(date.slice(8, 10)) === day);
      if (selectedDate && same.includes(selectedDate)) return selectedDate;
      if (same.length === 1) return same[0];
      return null;
    }
  }
  return selectedDate && departures.includes(selectedDate) ? selectedDate : null;
}

/** «3 сарын 3-нд гарвал 3 сарын 11-нд ирнэ (9 өдөр 8 шөнө).» Null without the trip's length. */
export function returnDateReply(trip: TravelTrip, departure: string, now: Date): string | null {
  const days = tripDays(trip);
  if (!days) return null;
  return `${customerDate(departure, now)}-нд гарвал ${customerDate(lastDay(departure, days), now)}-нд ирнэ (${String(trip.duration_text).replace(/\s+/g, " ").trim()}).`;
}

/** Trips (soonest first) that get back on that day, with the day each leaves: «1.3 irheer» asked about several trips. */
export function tripsReturningOn(trips: TravelTrip[], back: string, now: Date): Array<{ trip: TravelTrip; departure: string }> {
  return trips.filter((trip) => trip.status === "active").flatMap((trip) => {
    const departure = departureReturningOn(trip, back, now);
    return departure ? [{ trip, departure }] : [];
  }).sort((a, b) => a.departure.localeCompare(b.departure));
}

/** «Тэр өдөр буцаж ирэх аяллууд:» with each one's own day of leaving, or null when nothing gets back then. */
export function returningTripsReply(found: Array<{ trip: TravelTrip; departure: string }>, back: string, now: Date): string | null {
  if (!found.length) return null;
  return ["Тэр өдөр буцаж ирэх аяллууд:", "", ...found.slice(0, 8).map(({ trip, departure }, index) => `${index + 1}. ${trip.route_name.trim()}\n${returnDateReply(trip, departure, now)}`),
    "", "Аль аяллыг нь сонирхож байна вэ? Дугаарыг нь бичээрэй 😊"].join("\n");
}
