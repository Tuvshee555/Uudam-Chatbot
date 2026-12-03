import { parsePhones } from "../catalogue/contact";
import type { ContactSettings } from "../contactReplies";

/**
 * The poster as the PDF prints it. The PDF has one font (Noto Sans): an emoji, an arrow or a Chinese
 * character in it prints as an empty box. The editor and the website show the same text unchanged.
 */

/** The poster's own icons, as words; every other emoji is dropped. */
const WORDS: Record<string, string> = { "📞": "Утас:", "📍": "Хаяг:", "✉": "И-мэйл:", "🛏": "Буудал:" };
const ICON = /[📞📍✉🛏]/gu;
// © ® ™ count as pictographs too, and the font has them.
const EMOJI = /(?![©®™])\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[\u{FE0F}\u{200D}\u{20E3}]/gu;

export function printableText(text: string): string {
  const out = text
    .replace(ICON, (icon) => WORDS[icon] ?? "")
    .replace(/(?:⭐\u{FE0F}?)+/gu, (stars) => {
      const count = stars.replace(/\u{FE0F}/gu, "").length;
      return count > 1 ? `${count}*` : "*";
    })
    .replace(/[ \t]*[→➜➔⇒][ \t]*/gu, " – ")
    .replace(/[\u{FF01}-\u{FF5E}]/gu, (wide) => String.fromCodePoint(wide.codePointAt(0)! - 0xfee0))
    .replace(/【/gu, "«").replace(/】/gu, "»")
    // A hyphen at a line's end, as a copied PDF leaves it.
    .replace(/\u{FFFE}/gu, "-")
    .replace(/[ \t]*\([\p{Script=Han}\s]*\p{Script=Han}[\p{Script=Han}\s]*\)/gu, "")
    .replace(/\p{Script=Han}+/gu, "")
    .replace(EMOJI, "");
  return out === text ? text : out.replace(/[ \t]{2,}/g, " ");
}

/** printableText for the text between the tags; addresses and styles inside them stay as they are. */
export function printableMarkup(markup: string): string {
  return markup.replace(/>([^<]+)(?=<)/g, (_, text: string) => `>${printableText(text)}`);
}

type Contacts = { phones?: string[]; address?: string; email?: string };

/** A poster saved without a phone or an address prints the company's own, from the admin's contact settings. */
export function withCompanyContacts<T extends { contacts?: unknown }>(trip: T, company: ContactSettings): T {
  const own = (trip.contacts || {}) as Contacts;
  return {
    ...trip,
    contacts: {
      ...own,
      phones: own.phones?.length ? own.phones : parsePhones(company.phones),
      address: own.address?.trim() || company.address,
    },
  };
}

type PosterDay = { day?: unknown; route?: unknown; summary?: unknown; hotel?: unknown; flight?: unknown; activities?: unknown; meals?: unknown };

/**
 * How many of the poster's days the program prints. Extra photos are saved as days after the trip's last one,
 * with nothing but a photo: they belong to the gallery, not to the program as empty numbered days. An unwritten
 * day inside the trip's length still prints.
 */
export function programDayCount(trip: { days?: readonly unknown[] | null; duration_days?: unknown }): number {
  const days = (trip.days ?? []) as readonly PosterDay[];
  const length = Number(trip.duration_days) || Infinity;
  const text = (value: unknown) => typeof value === "string" && value.trim() !== "";
  const written = (d: PosterDay) => [d.route, d.summary, d.hotel, d.flight].some(text)
    || (Array.isArray(d.activities) && d.activities.some(text))
    || Object.values((d.meals as Record<string, unknown> | null) ?? {}).some((meal) => typeof meal === "boolean");
  return days.reduce<number>((count, d, i) => (written(d) || (Number(d.day) || i + 1) <= length ? i + 1 : count), 0);
}
