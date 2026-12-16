/**
 * «Буудлыг эдгээр хоёр буудлаар соль» — one change of every place a saved trip names its hotels: the hotel line,
 * the hotel list, the program days, the price rows and the notes. Hotels the admin names this way share one price:
 * price rows that differed only by the old hotel become one row, and no new hotel is made a price choice.
 * When the old hotels had different fares, the admin says whose fare stays (keep_fares_of); it is never guessed.
 */
import { namesAHotel, squashHotelName } from "../tripHotelNames";
import type { TravelTrip, TripMutationFields } from "../travelTypes";

type Row = Record<string, unknown>;
const record = (value: unknown): Row => (value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {});
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.map(record) : []);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export type HotelPlan =
  | { ok: true; fields: TripMutationFields; summary: string; notes: string[] }
  | { ok: false; reason: string }
  | { ok: false; already: string };

const DATE_LABEL = /^\d{4}-\d{2}-\d{2}$/;
/** The price rows one date choice holds: same dates, same package and same row name (the hotel aside). */
const scopeOf = (row: Row) => JSON.stringify([
  [...new Set((Array.isArray(row.dates) ? row.dates : []).map(text))].sort(),
  text(row.package_id),
  DATE_LABEL.test(text(row.label)) ? "" : text(row.label),
]);
/** The amounts of a row only; «Хүүхэд оргүй» and «Хүүхэд (оргүй)» are the same fare. */
const faresOf = (row: Row) => JSON.stringify([
  row.adult_price ?? null, row.child_price ?? null, row.infant_price ?? null, row.single_price ?? null,
  rows(row.passenger_prices).map((fare) => Number(fare.price) || 0).sort((a, b) => a - b),
]);
const sameHotel = (a: string, b: string) => {
  const [x, y] = [squashHotelName(a), squashHotelName(b)];
  return Boolean(x && y) && (x.includes(y) || y.includes(x));
};
const amount = (value: unknown) => (typeof value === "number" ? `${value.toLocaleString("en-US")}₮` : "үнэгүй/тодорхойгүй");

/** The rows of one list with one fare row per date choice and no hotel on it. A string is the reason it cannot be done. */
function onePriceRows(list: Row[], keep: string): Row[] | string {
  const scopes = new Map<string, Row[]>();
  for (const row of list) scopes.set(scopeOf(row), [...(scopes.get(scopeOf(row)) || []), row]);
  const out: Row[] = [];
  for (const group of scopes.values()) {
    let kept = group[0];
    if (new Set(group.map(faresOf)).size > 1) {
      const named = keep ? group.filter((row) => sameHotel(text(row.hotel), keep)) : [];
      if (named.length !== 1) {
        return `хуучин буудлууд өөр үнэтэй байна (${group.map((row) => `${text(row.hotel) || "буудалгүй мөр"}: том хүн ${amount(row.adult_price)}`).join("; ")}). Шинэ буудлууд нэг үнэтэй тул аль буудлын үнэ үлдэхийг (keep_fares_of) админаас асуу`;
      }
      kept = named[0];
    }
    out.push({ ...kept, hotel: "", ...(DATE_LABEL.test(text(kept.label)) ? { label: "" } : {}) });
  }
  return out;
}

export function planSetHotels(trip: TravelTrip, raw: Row): HotelPlan {
  const names = [...new Set((Array.isArray(raw.hotels) ? raw.hotels : []).map(text).filter(Boolean))].slice(0, 6);
  if (!names.length) return { ok: false, reason: "шинэ буудлын нэр алга (hotels)" };
  const unnamed = names.filter((name) => !namesAHotel(name));
  if (unnamed.length) return { ok: false, reason: `«${unnamed[0]}» буудлын нэр биш байна` };

  const extra = record(trip.extra);
  const line = names.join(raw.stay_in_both === true ? " + " : " эсвэл ");
  const profiles = rows(extra.hotel_profiles);
  const old = [...new Set([
    ...profiles.map((profile) => text(profile.name)),
    ...rows(extra.price_groups).map((row) => text(row.hotel)),
    ...rows(extra.departure_date_groups).map((row) => text(row.hotel)),
    ...rows(extra.itinerary_days).map((day) => text(day.hotel)),
    text(trip.hotel),
  ])].filter((name) => name && !names.some((next) => squashHotelName(next) === squashHotelName(name)));
  const namesOld = (value: string) => old.some((name) => squashHotelName(value).includes(squashHotelName(name)));

  const changed: Row = {};
  const keep = text(raw.keep_fares_of);
  for (const key of ["price_groups", "departure_date_groups"]) {
    const list = rows(extra[key]);
    if (!list.some((row) => text(row.hotel))) continue;
    const next = onePriceRows(list, keep);
    if (typeof next === "string") return { ok: false, reason: next };
    changed[key] = next;
  }
  // The other per-hotel lists (infant fare, single-room supplement): one entry per amount, no hotel on it.
  for (const key of ["infant_prices", "single_room_supplements"]) {
    const list = rows(extra[key]);
    if (!list.some((row) => text(row.hotel))) continue;
    const kept = keep && list.some((row) => sameHotel(text(row.hotel), keep)) ? list.filter((row) => sameHotel(text(row.hotel), keep) || !text(row.hotel)) : list;
    changed[key] = [...new Map(kept.map((row) => { const next = { ...row, hotel: "" }; return [JSON.stringify(next), next] as const; })).values()];
  }
  const days = rows(extra.itinerary_days);
  if (days.some((day) => text(day.hotel) && namesOld(text(day.hotel)))) {
    changed.itinerary_days = days.map((day) => (text(day.hotel) && namesOld(text(day.hotel)) ? { ...day, hotel: line } : day));
  }
  changed.hotel_profiles = names.map((name) => profiles.find((profile) => squashHotelName(text(profile.name)) === squashHotelName(name))
    ?? { name, url: "", description: "", media: [] });

  // A note's sentence about an old hotel (its price) would go on being told to customers.
  const written = String(trip.notes || "");
  const notesKept = written.split("\n").map((row) => row.split(/(?<=\.)\s+/u).filter((sentence) => !namesOld(sentence)).join(" "))
    .join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const fields: TripMutationFields = { extra: changed };
  if (line !== text(trip.hotel)) fields.hotel = line;
  if (notesKept !== written.trim()) fields.notes = notesKept;

  if (!fields.hotel && !fields.notes && JSON.stringify(changed.hotel_profiles) === JSON.stringify(extra.hotel_profiles)
    && !["price_groups", "departure_date_groups", "infant_prices", "single_room_supplements", "itinerary_days"].some((key) => key in changed)) {
    return { ok: false, already: "буудал аль хэдийн ийм байна" };
  }
  const notes = [
    ...(changed.price_groups || changed.departure_date_groups ? ["Үнийн мөрөөс буудлын сонголт арилж, нэг огноонд нэг үнэ үлдэнэ."] : []),
    ...(fields.notes !== undefined ? ["Тэмдэглэлээс хуучин буудлын өгүүлбэрийг хасна."] : []),
    ...(profiles.some((profile) => Array.isArray(profile.media) && profile.media.length && !names.some((name) => squashHotelName(name) === squashHotelName(text(profile.name)))) ? ["Хуучин буудлын зургууд хасагдана."] : []),
  ];
  return { ok: true, fields, summary: `Буудал: ${line}`, notes };
}
