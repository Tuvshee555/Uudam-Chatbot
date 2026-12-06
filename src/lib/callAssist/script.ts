/**
 * What the caller says: short spoken Mongolian lines written from the card's facts, never from memory. Staff answer in
 * one short line (median 34 characters), so each line says one thing. A line that would need a fact the catalogue does
 * not hold is replaced by "check with a consultant", the same rule as the bot (no data, no answer).
 */
import { customerDate } from "../customerDate";
import { isGenericConfirmationText } from "../travelTextNorm";
import type { TravelTrip } from "../travelTypes";
import type { Alternatives } from "./alternatives";
import type { DayFacts } from "./facts";
import { partyText } from "./facts";
import type { CallNeed, CallState, DateOption, ObjectionScript, SayLine, TripOption } from "./types";

const GROUP_LINE = (size: number) => `${size} хүнтэй групп — нийт үнийг зөвлөх тооцож хэлнэ.`;
const CHECK = "зөвлөхөөс лавлаад хэлье.";

export function optionText(option: DateOption): string {
  const notes = [option.offsetText, option.seatNote, option.saleNote].filter(Boolean).join(", ");
  return `${option.label}${notes ? ` (${notes})` : ""}${option.fare ? ` — ${option.fare}${option.fareFrom ? "-аас" : ""}` : ""}`;
}

export const tripOptionText = (option: TripOption): string => `${option.name}: ${option.dates.map(optionText).join("; ")}`;

const sentence = (value: string) => (/[.!?]$/.test(value) ? value : `${value}.`);

type SayInput = {
  trip: TravelTrip | null;
  state: CallState;
  day: DayFacts | null;
  options: Alternatives;
  /** No day asked: the trip's next bookable days, or the days inside the asked span. */
  upcoming: DateOption[];
  windowLabel: string | null;
  info: string[];
  needs: CallNeed[];
  noData: string | null;
  now: Date;
};

function offerLines(options: Alternatives, lead: string): SayLine[] {
  const lines: SayLine[] = [];
  // One short line each: the full lists are on the card beside the script.
  if (options.sameTrip.length) lines.push({ kind: "offer", text: `${lead}: ${options.sameTrip.slice(0, 2).map(optionText).join("; ")}.` });
  if (options.sameDirection.length) lines.push({ kind: "offer", text: `Ижил чиглэлд: ${tripOptionText({ ...options.sameDirection[0], dates: options.sameDirection[0].dates.slice(0, 1) })}.` });
  if (options.around.length) lines.push({ kind: "offer", text: `Тэр үеэр өөр аялал: ${options.around.slice(0, 2).map((option) => tripOptionText({ ...option, dates: option.dates.slice(0, 1) })).join(" · ")}.` });
  return lines;
}

export function buildSay(input: SayInput): SayLine[] {
  const { trip, state, day, options, upcoming, windowLabel, info, needs, noData, now } = input;
  if (!trip) return [];
  const name = trip.route_name;
  const lines: SayLine[] = [];
  const when = state.date ? `${customerDate(state.date, now)}-нд` : null;
  if (day && when) {
    const left = day.seatsLeft;
    const answers: Record<string, string> = {
      open: `${name} ${when} гарна — захиалга нээлттэй.`,
      low: `${name} ${when} гарна — захиалга нээлттэй.`,
      full: `${name} ${when} суудал дүүрсэн байна.`,
      paused: `${name} ${when} захиалга түр хаагдсан байна.`,
      cancelled: `${name} ${when} гарахгүй байна.`,
      past: `${when} өнгөрсөн өдөр байна.`,
      not_scheduled: `${name} ${when} гарахаар товлогдоогүй байна.`,
      not_enough_seats: left !== null ? `${when} ${left} суудал л үлдсэн, таны ${state.passengers.reduce((sum, p) => sum + p.count, 0)} хүнд хүрэхгүй байна.` : `${when} таны хүнд суудал хүрэхгүй байна.`,
      unavailable: `${name} ${when} захиалах боломжгүй байна.`,
    };
    lines.push({ kind: "answer", text: answers[day.status] });
    const bookable = day.status === "open" || day.status === "low";
    if (bookable && (day.status === "low" || day.seatNote)) lines.push({ kind: "detail", text: sentence(day.seatNote ? day.seatNote.charAt(0).toUpperCase() + day.seatNote.slice(1) : "Цөөн суудал үлдсэн") });
    if (bookable && noData) lines.push({ kind: "detail", text: noData });
    if (bookable && day.fares.length) lines.push({ kind: "detail", text: sentence(day.fares.map((row) => `${row.who}: ${row.amount}${row.regular ? ` (хэвийн ${row.regular})` : ""}`).join("; ")) });
    if (bookable && day.total && !state.groupSize) lines.push({ kind: "answer", text: `Нийт ${day.total}.` });
    if (bookable && state.groupSize) lines.push({ kind: "detail", text: GROUP_LINE(state.groupSize) });
    if (bookable && info.length) lines.push({ kind: "detail", text: sentence(info.join(", ")) });
    lines.push(...offerLines(options, bookable ? "Өөр өдөр хэрэгтэй бол" : "Хамгийн ойр өдрүүд"));
  } else if (windowLabel) {
    if (upcoming.length) lines.push({ kind: "answer", text: `${name} ${windowLabel} гарах өдрүүд: ${upcoming.map(optionText).join("; ")}.` });
    else lines.push({ kind: "answer", text: `${name} ${windowLabel} гарахгүй байна.` });
    if (state.groupSize) lines.push({ kind: "detail", text: GROUP_LINE(state.groupSize) });
    if (info.length) lines.push({ kind: "detail", text: sentence(info.join(", ")) });
    if (!upcoming.length) lines.push(...offerLines(options, "Хамгийн ойр өдрүүд"));
  } else {
    lines.push({ kind: "answer", text: upcoming.length ? `${name} — ойрын гарах өдрүүд: ${upcoming.map(optionText).join("; ")}.` : `${name} — ойрын нээлттэй өдөр харагдахгүй байна.` });
    if (state.groupSize) lines.push({ kind: "detail", text: GROUP_LINE(state.groupSize) });
    if (info.length) lines.push({ kind: "detail", text: sentence(info.join(", ")) });
    if (!upcoming.length) lines.push(...offerLines(options, "Ойр өдрүүд"));
  }
  const blocked = day && !["open", "low"].includes(day.status);
  if (blocked) lines.push({ kind: "ask", text: "Эдгээрээс аль нь танд тохирох вэ?" });
  for (const need of needs) lines.push({ kind: "ask", text: need.options.length && need.field !== "passengers" ? `${need.question} (${need.options.join(" / ")})` : need.question });
  if (day && !blocked && !needs.length && !noData) lines.push({ kind: "close", text: "Захиалахдаа бэлэн бол нэр, утасны дугаараа хэлээрэй." });
  return lines;
}

/** The "which one?" line when several trips fit. */
export function pickSay(options: TripOption[]): SayLine[] {
  if (!options.length) return [];
  return [
    { kind: "answer", text: `Хэд хэдэн аялал таарч байна: ${options.map((option, index) => `${index + 1}) ${option.name}`).join("  ")}.` },
    { kind: "ask", text: "Алийг нь хэлж байна вэ?" },
  ];
}

/** Lines of the trip's own notes that talk about a subject, quoted as the catalogue has them. */
function noteSentences(trip: TravelTrip, pattern: RegExp): string[] {
  const text = [trip.notes, trip.source_description].filter((value) => value && !isGenericConfirmationText(value)).join("\n");
  return text.split(/(?<=[.!?])\s+|\n+/).map((part) => part.trim()).filter((part) => part.length > 3 && pattern.test(part)).slice(0, 3);
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
const term = (trip: TravelTrip, key: string, label: string): string[] => {
  const value = record(trip.extra?.booking_terms)[key];
  return typeof value === "string" && value.trim() ? [`${label}: ${value.trim()}`] : [];
};

const cheaperThan = (limit: number | null, options: Alternatives): DateOption[] => {
  if (limit === null) return [];
  const all = [...options.sameTrip, ...options.sameDirection.flatMap((o) => o.dates.map((d) => ({ ...d, label: `${o.name}, ${d.label}` }))), ...options.around.flatMap((o) => o.dates.map((d) => ({ ...d, label: `${o.name}, ${d.label}` })))];
  return all.filter((option) => option.fareAmount !== null && option.fareAmount < limit).sort((a, b) => a.fareAmount! - b.fareAmount!).slice(0, 2);
};

/** Short, grounded answers for what customers push back with. None of them promises a discount or confirms a payment. */
export function buildObjections(input: { trip: TravelTrip | null; day: DayFacts | null; options: Alternatives; upcoming: DateOption[]; info: string[]; selectedFare: number | null }): ObjectionScript[] {
  const { trip, day, options, upcoming, info, selectedFare } = input;
  const cheaper = cheaperThan(selectedFare, options);
  const sale = [...options.sameTrip, ...upcoming].filter((option) => option.saleNote).slice(0, 2);
  const included = info.filter((line) => /нислэг|газраар|Буудал|Хоол багтсан/u.test(line));
  const price: string[] = ["Ойлголоо."];
  if (included.length) price.push(sentence(`Энэ аялалд: ${included.join("; ")}`));
  if (sale.length) price.push(`Хямдралтай өдөр: ${sale.map(optionText).join("; ")}.`);
  if (cheaper.length) price.push(`Илүү хямд сонголт: ${cheaper.map(optionText).join("; ")}.`);
  price.push("Төсөв хэд вэ? Түүнд тааруулж сонгоё.");
  const think: string[] = ["Зүгээр ээ, бодоорой."];
  if (day && (day.status === "open" || day.status === "low")) think.push("Суудлын тоо өөрчлөгдөж байдаг тул шийдсэн даруйдаа холбогдоорой.");
  const none = (what: string) => `Энэ аяллын ${what} мэдээлэл системд алга — ${CHECK}`;
  const visa = trip ? [...term(trip, "visa", "Виз"), ...term(trip, "documents", "Бичиг баримт"), ...noteSentences(trip, /виз|visa|паспорт|passport|бичиг\s*баримт/iu)] : [];
  const payment = trip ? [...term(trip, "deposit", "Урьдчилгаа"), ...term(trip, "payment", "Төлбөрийн нөхцөл"), ...term(trip, "cancellation", "Цуцлалт, буцаалт"), ...noteSentences(trip, /урьдчилгаа|төлбөр|deposit|payment|цуцл|буцаалт|cancel/iu)] : [];
  return [
    { id: "price", label: "Үнэтэй байна", lines: price },
    { id: "think", label: "Бодоод үзье", lines: think },
    { id: "visa", label: "Виз / паспорт", lines: trip ? (visa.length ? visa : [none("виз, бичиг баримтын")]) : ["Аль аялал гэдгийг эхлээд сонгоно уу."] },
    { id: "payment", label: "Урьдчилгаа / төлбөр", lines: [...(trip ? (payment.length ? payment : [none("урьдчилгаа, төлбөрийн")]) : ["Аль аялал гэдгийг эхлээд сонгоно уу."]), "Төлбөр шилжүүлсэн бол зөвлөх шалгаж баталгаажуулна."] },
  ];
}

/** A short block for a CRM or notes: what was asked and quoted. */
export function buildNote(input: { tripName: string | null; state: CallState; chips: { date: string | null }; dayStatus: string | null; fares: string[]; total: string | null }): string {
  const { tripName, state, chips, dayStatus, fares, total } = input;
  return [
    tripName ? `Аялал: ${tripName}` : "Аялал: —",
    `Огноо: ${chips.date ?? "—"}${dayStatus ? ` (${dayStatus})` : ""}`,
    `Хүн: ${state.groupSize ? `${state.groupSize} (групп)` : state.passengers.length ? partyText(state.passengers) : "—"}`,
    ...(state.hotel ? [`Буудал: ${state.hotel}`] : []),
    ...(state.package ? [`Багц: ${state.package}`] : []),
    ...(fares.length ? [`Үнэ: ${fares.join("; ")}`] : []),
    ...(total ? [`Нийт: ${total}`] : []),
  ].join("\n");
}
