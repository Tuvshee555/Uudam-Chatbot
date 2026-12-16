/**
 * What the trip's PDF prints (sheetHtml.ts lays it out).
 *
 * Prices, dates and seats come from the trip the poster is attached to, through the same mapping
 * that feeds the website, so the PDF, the website and the bot say the same figures. The poster's
 * own price table is a second copy that drifts, and is printed only for a poster with no trip.
 */
import type { PosterTrip } from "@/components/admin/poster/PosterTab";
import {
  strings, websiteBookingTerms, websiteDayMeals, websiteDepartureSchedule, websiteExtraDetails,
  websiteTransportTags,
} from "../connectedTripMapping";
import { departureAvailability, departureIsClosed, departureIsLow, shownSeatsLeft } from "../departureAvailability";
import { dealChangeText, dealHasSale, departureDeals } from "../departureDeals";
import { statedDayMeals } from "../tripExtraSchema";
import type { TravelTrip } from "../travelTypes";
import { websiteTripPayload } from "../websiteTripPayload";
import { posterTableFromTrip } from "./priceTableFromTrip";
import { posterDateText } from "./priceTableWrite";
import { programDayCount } from "./printText";

export type SheetTable = { columns: string[]; rows: Array<{ dates: string; cells: string[] }> };
export type SheetDay = { number: number; title: string; extra: string; text: string };
export type Sheet = {
  title: string;
  facts: string[];
  intro: string;
  photos: string[];
  table: SheetTable | null;
  tableNotes: string[];
  days: SheetDay[];
  includes: string[];
  excludes: string[];
  notes: Array<[string, string]>;
};

type Row = Record<string, unknown>;
const record = (value: unknown): Row => (value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {});
const records = (value: unknown): Row[] => (Array.isArray(value) ? value.map(record) : []);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Line breaks become spaces, so a day's text fills the page width. */
const paragraph = (value: unknown): string => text(value).replace(/\s*\r?\n\s*/g, " ");
/** Staff-side remarks a file intake left inside a customer field: "(… файлд бичигдээгүй)". */
const withoutFileRemarks = (value: string): string => value.replace(/\s*\([^()]*файл[^()]*\)/giu, "").trim();
const noLeadingZero = (value: string): string => value.replace(/(сарын |, )0(\d)/g, "$1$2");
const AMOUNT = /\d{1,3}(?:[,. ']\d{3})+|\d{5,}/g;

/** The intro under the title, without pasted web addresses and never a price list the table repeats. */
function introText(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    const value = paragraph(candidate).replace(/(?:https?:\/\/|www\.)\S+/giu, "").trim();
    if (value && (value.match(AMOUNT) ?? []).length < 3) return value;
  }
  return "";
}

const SHORT_REMARK = 110;
/** The same words, whatever the punctuation: one text holds the start of the other. */
function sameText(a: string, b: string): boolean {
  const bare = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const [left, right] = [bare(a), bare(b)];
  return Boolean(left && right && (left.includes(right.slice(0, 60)) || right.includes(left.slice(0, 60))));
}

/** Today in Ulaanbaatar (UTC+8). */
const ubToday = (now: Date): string => new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);

/** «Суудал дүүрсэн: …», «4 суудал үлдсэн: …»: each seat state once, with its dates. */
function seatLines(trip: TravelTrip, today: string): string[] {
  const byLabel = new Map<string, string[]>();
  const add = (label: string, date: string) => byLabel.set(label, [...(byLabel.get(label) ?? []), date]);
  for (const row of departureAvailability(trip)) {
    if (row.date < today) continue;
    if (row.status === "SOLD_OUT" || row.seatsLeft === 0) add("Суудал дүүрсэн", row.date);
    else if (!departureIsClosed(row)) {
      const seats = shownSeatsLeft(row.seatsLeft);
      if (seats !== null) add(`${seats} суудал үлдсэн`, row.date);
      else if (departureIsLow(row)) add("Цөөн суудал үлдсэн", row.date);
    }
  }
  return [...byLabel].map(([label, days]) => `${label}: ${noLeadingZero(posterDateText(days, true))}`);
}

function saleLines(trip: TravelTrip, today: string): string[] {
  return departureDeals(trip).filter((deal) => deal.date >= today && dealHasSale(deal)).map((deal) => {
    const fares = [
      deal.sale_adult_price !== null ? `том хүн ${dealChangeText(deal.regular_adult_price, deal.sale_adult_price)}` : "",
      deal.sale_child_price !== null ? `хүүхэд ${dealChangeText(deal.regular_child_price, deal.sale_child_price)}` : "",
    ].filter(Boolean).join(", ");
    return `Хямдрал ${noLeadingZero(posterDateText([deal.date], true))}: ${fares}`;
  });
}

/**
 * Some dates name a child or infant fare without its ages ("Хүүхэд") and others with them
 * ("Хүүхэд 2-11 нас"). Where the trip states one age band only, both are it, in one column.
 */
function oneNamePerBand(groups: Row[]): Row[] {
  const passengers = groups.flatMap((group) => records(group.passenger_prices));
  const banded = new Map(["Хүүхэд", "Нярай"].map((kind) => {
    const labels = new Set(passengers.map((price) => text(price.label)).filter((label) => label.startsWith(`${kind} `) && /\d/.test(label)));
    return [kind, labels.size === 1 ? [...labels][0]! : ""];
  }));
  return groups.map((group) => {
    const own = records(group.passenger_prices);
    const taken = new Set(own.map((price) => text(price.label)));
    return {
      ...group,
      passenger_prices: own.map((price) => {
        const full = banded.get(text(price.label));
        return full && !taken.has(full) ? { ...price, label: full, age_range: full.slice(full.indexOf(" ") + 1) } : price;
      }),
    };
  });
}

/** A column no row fills says nothing. */
function withoutEmptyColumns(table: SheetTable): SheetTable {
  const keep = table.columns.map((_, index) => table.rows.some((row) => row.cells[index] && row.cells[index] !== "-"));
  return {
    columns: table.columns.filter((_, index) => keep[index]),
    rows: table.rows.map((row) => ({ ...row, cells: row.cells.filter((_, index) => keep[index]) })),
  };
}

/** The bookable dates with their fares, priced date by date as the website prices them. */
function tripTable(trip: TravelTrip, now: Date): { table: SheetTable | null; allClosed: boolean } {
  const today = ubToday(now);
  const availability = new Map(departureAvailability(trip).map((row) => [row.date, row]));
  const schedule = websiteDepartureSchedule(trip, now).filter((departure) => departure.start.slice(0, 10) >= today);
  const payload = websiteTripPayload(trip, schedule, now);
  const closed = new Set(payload.departures.filter((departure) => {
    const own = availability.get(departure.start.slice(0, 10));
    return own ? departureIsClosed(own) : ["SOLD_OUT", "CANCELLED"].includes(departure.status);
  }).map((departure) => departure.start.slice(0, 10)));
  if (schedule.length && closed.size === schedule.length) return { table: null, allClosed: true };
  const open = payload.priceGroups.filter((group) => !closed.has(group.dates[0]!));
  const priced = schedule.length && open.length ? { ...trip, extra: { ...trip.extra, price_groups: oneNamePerBand(open) } } : trip;
  const result = posterTableFromTrip(priced, now);
  if (!result.table) return { table: null, allClosed: false };
  const table = result.table as unknown as SheetTable;
  return {
    table: withoutEmptyColumns({ columns: table.columns, rows: table.rows.map((row) => ({ ...row, dates: noLeadingZero(row.dates) })) }),
    allClosed: false,
  };
}

function posterTable(poster: PosterTrip): SheetTable | null {
  const table = record((poster as unknown as Row).price_table);
  const columns = strings(table.columns);
  const rows = records(table.rows).map((row) => ({ dates: text(row.dates), cells: strings(row.cells) }));
  return columns.length && rows.length ? { columns, rows } : null;
}

function programDays(poster: PosterTrip, trip: TravelTrip | null): SheetDay[] {
  const own = records(trip?.extra?.itinerary_days);
  const data = poster as unknown as { days?: unknown[] };
  const days = own.length ? own : records(data.days).slice(0, programDayCount(data));
  return days.map((day, index) => {
    const meals = websiteDayMeals(statedDayMeals(day.meals, text(day.meal_note))).map((meal) => meal.toLowerCase());
    const hotel = withoutFileRemarks(text(day.hotel));
    return {
      number: Number(day.day) || index + 1,
      title: paragraph(day.title) || paragraph(day.route),
      extra: [meals.length ? `Хоол: ${meals.join(", ")}` : "", hotel ? `Буудал: ${hotel}` : ""].filter(Boolean).join(" · "),
      text: paragraph(day.description) || paragraph(day.summary),
    };
  }).filter((day) => day.title || day.text);
}

export function buildSheet(poster: PosterTrip, trip: TravelTrip | null, now = new Date()): Sheet {
  const data = poster as unknown as Row;
  const extra = record(trip?.extra);
  const today = ubToday(now);
  const priced = trip ? tripTable(trip, now) : { table: null, allClosed: false };
  const table = priced.allClosed ? null : priced.table ?? posterTable(poster);

  const fees = trip ? websiteExtraDetails(extra, {
    adult: trip.adult_price, child: trip.child_price, infant: trip.infant_price ?? null, currency: trip.currency,
  }) : null;
  const hasSingle = Boolean(table?.columns.some((column) => /^ганц/iu.test(column)));
  const tableNotes = [
    ...(priced.allClosed ? ["Одоогоор захиалах боломжтой өдөр алга. Дараагийн гаралтыг ажилтнаас лавлана уу."] : []),
    ...(trip ? [...saleLines(trip, today), ...seatLines(trip, today)] : []),
    ...(table && trip && !table.columns.some((column) => /нярай/iu.test(column)) ? ["Нярай хүүхдийн үнийг ажилтнаас лавлана уу."] : []),
    ...(fees?.roomPrices ?? []).filter((line) => !(hasSingle && /^ганц/iu.test(line))),
    ...(fees?.extraFees ?? []).filter(Boolean),
    ...strings(extra.foreign_currency_fees),
  ];

  const included = strings(extra.included_items);
  const excluded = strings(extra.excluded_items);
  const terms = websiteBookingTerms(extra.booking_terms);
  const important = strings(extra.important_notes).map(paragraph).filter(Boolean);
  const transport = websiteTransportTags(extra.transport_type).join(", ");
  const intro = introText(extra.website_summary);
  // The trip's own note: beside the duration when it is short, under «Анхаарах зүйл» when long,
  // and nowhere when it says what another part already says.
  const own = paragraph(trip?.notes) || paragraph(data.price_desc);
  const remark = [intro, ...important].some((other) => sameText(own, other)) ? "" : own;
  const facts = [
    text(trip?.duration_text) || (data.duration_days ? `${data.duration_days} өдөр` : ""),
    transport,
    withoutFileRemarks(text(trip?.hotel)) ? `Буудал: ${withoutFileRemarks(text(trip?.hotel))}` : "",
    remark.length <= SHORT_REMARK ? remark : "",
  ].filter(Boolean);
  const notes: Array<[string, string]> = [
    ...(remark.length > SHORT_REMARK ? [["", remark] as [string, string]] : []),
    ...important.map((note): [string, string] => ["", note]),
    ...(terms.requirements ? [["Бичиг баримт", paragraph(terms.requirements)] as [string, string]] : []),
    ...(terms.cancellationPolicy ? [["Цуцлалт, буцаалт", paragraph(terms.cancellationPolicy)] as [string, string]] : []),
  ];
  const posterDays = records(data.days);
  const photos = trip?.photo_urls?.length ? trip.photo_urls
    : [text(data.hero_image), ...posterDays.map((day) => text(day.photo))].filter(Boolean);

  return {
    title: text(trip?.route_name) || text(data.title),
    facts,
    intro,
    photos: [...new Set(photos)].slice(0, 3),
    table,
    tableNotes,
    days: programDays(poster, trip),
    includes: included.length ? included : strings(data.includes),
    excludes: excluded.length ? excluded : strings(data.excludes),
    notes,
  };
}
