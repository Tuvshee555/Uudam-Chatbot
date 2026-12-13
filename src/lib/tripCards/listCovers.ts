/**
 * A trip list as pictures (owner, 2026-12-11: "customers look at the pictures, not the text"; 2026-12-13: the text list
 * beside the pictures is "extra"). A list of 2–10 trips goes out as one short line and ONE message: every trip's page with
 * its number on it (listPages.ts). When a page is not ready, or Meta refuses the album, the message is swipeable cards:
 * each has the trip's own photo, «3. <trip>», its price, length and dates as Messenger's text, and a button that picks it.
 *
 * The numbered list text is still built, checked against the trips' data and STORED as the bot's message, because every
 * next answer («2», «4, 7», «28нд») is read against its rows; the cards are made from the checked rows, so no price is
 * on a card that the checker removed from the text. The text itself is sent only when no picture can go
 * (Instagram, pictures off, a consultant's chat, fewer than two photos, Meta refusing them).
 */
import { getBrand } from "../brand";
import { displayedClarificationTrips } from "../clarificationOptions";
import { isMetaOutboundDisabled } from "../metaOutboundKillSwitch";
import { AMBIGUOUS_REPLY_MARKER, compactChoiceFooter, isPassengerCountOnly, PICTURE_LIST_MAX } from "../travelFastPathsPricing";
import { normText } from "../travelTextNorm";
import type { TravelTrip } from "../travelTypes";
import { upcomingDepartures } from "../tripFareBlock";
import { publishedTripWebsiteLink } from "../bookingWebsite";
import type { CarouselCard } from "../messenger";
import { cardFactsOf } from "./content";
import { listPhotoOf, photoVersion } from "./listPhoto";
import { tripCardsEnabled } from "./send";

export { PICTURE_LIST_MAX };

/** One listed trip's card: `number` is its row in the list text; `link` its website page. */
export type ListCover = { tripId: string; name: string; number: number; url: string; link: string | null; duration: string; dates: string };

/** The one button on a list card. A tap arrives as a postback whose payload is the row («3. <trip>»), like a tapped number. */
export const LIST_CARD_BUTTON = "Дэлгэрэнгүй";
const PICK_PAYLOAD = /^\d{1,2}\.\s\S/u;
/** What a tapped card button says: the row it picks, never the button's own word. */
export function listCardPick(postback: { title?: unknown; payload?: unknown } | null | undefined): string | null {
  const payload = typeof postback?.payload === "string" ? postback.payload.trim() : "";
  return postback?.title === LIST_CARD_BUTTON && PICK_PAYLOAD.test(payload) ? payload : null;
}

/** Meta's limit for a card's title and for the line under it. */
const CARD_TEXT_MAX = 80;
const short = (value: string) => value.length <= CARD_TEXT_MAX ? value : `${value.slice(0, CARD_TEXT_MAX - 1).trimEnd()}…`;

const ROW = /^\d{1,2}\.\s/u;
const DAY = /(?<!\d)\d{1,2}\/\d{1,2}(?!\d)/u;

/**
 * «3,290,000₮ · 9 өдөр 8 шөнө · 12/14, 12/16 …»: the row's own price first, then the length, then as many dates as fit,
 * then a note («Суудал дүүрсэн» stands before all of it). The row's own dates win over the trip's: they are the ones asked about.
 */
function cardLine(details: string[], cover: ListCover): string {
  const isPrice = (part: string) => /[₮\d]{4}|₮/u.test(part) && !DAY.test(part);
  const soldOut = details.filter((part) => part === "Суудал дүүрсэн");
  const prices = details.filter(isPrice).map((part, _, all) => all.length === 1 ? part.replace(/^том хүн(?: \([^)]*\))? /iu, "") : part);
  const dated = details.filter((part) => DAY.test(part) && !isPrice(part));
  const lasts = details.filter((part) => !DAY.test(part) && !isPrice(part) && /өдөр|шөнө|хоног/iu.test(part) && /\d/u.test(part));
  const notes = details.filter((part) => ![...soldOut, ...dated, ...lasts].includes(part) && !isPrice(part));
  const join = (...parts: string[]) => parts.filter(Boolean).join(" · ");
  let line = join(...soldOut, ...prices, lasts[0] ?? cover.duration);
  const dates = (soldOut.length ? "" : dated[0] ?? cover.dates).replace(/\s*…$/u, "").split(", ").filter(Boolean);
  const more = !dated.length && cover.dates.endsWith("…");
  for (let count = dates.length; count > 0; count--) {
    const next = join(line, dates.slice(0, count).join(", ") + (count < dates.length || more ? " …" : ""));
    if (next.length <= CARD_TEXT_MAX) { line = next; break; }
  }
  for (const note of notes) if (join(line, note).length <= CARD_TEXT_MAX) line = join(line, note);
  return short(line);
}

/**
 * The checked list text as what the customer sees: the cards, and the short line before them (the list's own heading or
 * note, and how many more trips there are). Null when a row of the text has no card or a card lost its row: the list
 * then goes out as text, whole.
 */
export function listAsCards(reply: string, covers: ListCover[]): { intro: string; cards: CarouselCard[] } | null {
  const lines = reply.split("\n").map((line) => line.trim());
  const starts = lines.flatMap((line, at) => ROW.test(line) ? [at] : []);
  if (starts.length < 2 || starts.length !== covers.length) return null;
  // A row is one line («2. <trip> · 1,000₮») or a name with its facts on the lines under it, up to a blank line.
  const endOf = (start: number) => { let end = start + 1; while (end < lines.length && lines[end] && !ROW.test(lines[end])) end += 1; return end; };
  const cards = covers.flatMap((cover): CarouselCard[] => {
    const head = `${cover.number}. ${cover.name}`;
    const start = starts.find((at) => lines[at] === head || lines[at].startsWith(`${head} · `));
    if (start === undefined) return [];
    const facts = [...lines[start].slice(head.length).split(" · "), ...lines.slice(start + 1, endOf(start)).flatMap((line) => line.split(" · "))]
      .map((part) => part.replace(/^[^\p{L}\p{N}]+/u, "").replace(/(\d{1,2}) сарын (\d{1,2})/gu, "$1/$2").trim()).filter(Boolean);
    return [{ imageUrl: cover.url, title: short(head), subtitle: cardLine(facts, cover) || undefined,
      link: cover.link ?? undefined, button: { title: LIST_CARD_BUTTON, payload: head } }];
  });
  if (cards.length !== starts.length) return null;
  const before = lines.slice(0, starts[0]).filter((line) => line && line !== PLAIN_HEADING);
  const after = lines.slice(endOf(starts[starts.length - 1])).filter((line) => line && !line.includes(AMBIGUOUS_REPLY_MARKER));
  const said = [...(before.length ? before : [`${starts.length} аялал байна.`]), ...after].map((line) => line.replace(/:$/u, ""));
  return { intro: `${said.join("\n")}${before.length || after.length ? "\n" : " "}${HOW_TO_PICK}`, cards };
}
/** The pictures carry their number and everything else; this says what to do with it (never «дугаараа», see below). */
const HOW_TO_PICK = "Сонирхсоныхоо дугаарыг бичээрэй 👇";
/** The heading of a list that has nothing else to say (travelFastPathsPricing buildAmbiguousTripReply). */
const PLAIN_HEADING = "Аяллууд:";

/** A one-line row of the short list (travelFastPathsPricing formatCompactTripRow). */
const COMPACT_ROW = /^\d{1,2}\.\s.+ · /mu;

/** The last line of {@link SHORT_LIST_REASK}: the short list is still the question on screen. */
const REASK_LINE = "Дээрх жагсаалтаас аяллын дугаарыг бичээрэй 😊";
/**
 * Under the short list, a message that only gives the party or a phone number («2 том хүн 1 хүүхэд», «2 хүн
 * 99112233») gets this, not the same rows again (review 12-11: about 1,000 characters repeating what was on screen).
 * The list stays open with its numbers. Never «дугаараа» (that word reads as the phone ask).
 */
export const SHORT_LIST_REASK = `Ойлголоо 👍\n${AMBIGUOUS_REPLY_MARKER}\n${REASK_LINE}`;

/** The bot's last message was the short numbered list (or the re-ask under it): its numbers are on screen. */
export function shortListOnScreen(previousReply: string | undefined): boolean {
  return COMPACT_ROW.test(previousReply || "") || (previousReply || "").includes(REASK_LINE);
}

/**
 * A listed trip's departures by the name on its row: a short row carries no dates (its picture does), and «28нд»
 * under the list still means the one trip leaving that day (selectionAnswer.ts). Two trips of one name give none.
 */
export function departuresByTripName(trips: TravelTrip[], now = new Date()): (name: string) => string[] {
  return (name) => {
    const named = trips.filter((trip) => trip.status === "active" && normText(trip.route_name) === normText(name));
    return named.length === 1 ? upcomingDepartures(named[0], now) : [];
  };
}

/** Only the party, a phone number, or both: nothing that asks about another trip or list. */
function partyOrPhoneOnly(text: string): boolean {
  const rest = text.replace(/(?<!\d)[689]\d{3}[\s-]?\d{4}(?!\d)/gu, " ").replace(/\s+/gu, " ").trim();
  return rest !== text.trim() ? !rest.replace(/[^\p{L}\p{N}]+/gu, "") || isPassengerCountOnly(rest) : isPassengerCountOnly(rest);
}

/**
 * «list» comes first on purpose: send.ts sentBefore() counts any attachment holding `/api/trip-cards?id=<trip>&` as
 * that trip's pictures, and a list cover must never stop the trip's own link and pictures after the customer picks it.
 */
export function tripListCoverUrl(tripId: string, version: string, number: number): string {
  return `${getBrand().botUrl}/api/trip-cards?list=${number}&id=${encodeURIComponent(tripId)}&v=${version}`;
}

/** TRIP_LIST_PICTURES=off stops the list pictures alone (the trip's own pictures stay on). */
export function tripListPicturesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return tripCardsEnabled(env) && !isMetaOutboundDisabled() && (env.TRIP_LIST_PICTURES || "").trim().toLowerCase() !== "off";
}

/** `kept`: the short list already on screen stays the open question (its rows and numbers unchanged). */
export type TripListLayout = { body: string; displayed: TravelTrip[]; covers: ListCover[] | null; kept?: boolean };

/**
 * Which list text goes out, with its pictures. `build` makes the list text in either layout; `trips` are the
 * candidates its rows are read back against. `displayed` is the ONE ordered array the caller keeps as the list
 * (clarification state, buttons) and the pictures are numbered by.
 */
export async function chooseTripListLayout(input: {
  trips: TravelTrip[];
  build: (layout: "cards" | "compact") => string;
  platform: string;
  token?: string | null;
  /** A consultant owns the conversation: no pictures. */
  staffOwned: boolean;
  /** The list already on screen and the bot's last message: the same list asked again gets no second set of pictures. */
  pendingIds?: string[];
  previousReply?: string;
  /** The customer's message: the party alone under the short list gets {@link SHORT_LIST_REASK}. */
  customerText?: string;
  now?: Date;
}): Promise<TripListLayout> {
  const cards = (): TripListLayout => {
    const body = input.build("cards");
    return { body, displayed: displayedClarificationTrips(body, input.trips), covers: null };
  };
  const compact = (): { body: string; displayed: TravelTrip[] } | null => {
    const body = input.build("compact");
    if (body === "REFER" || !body.includes(AMBIGUOUS_REPLY_MARKER)) return null;
    const displayed = displayedClarificationTrips(body, input.trips);
    // Two trips with one name, or a row the list could not read back: the pictures could be numbered wrong.
    return displayed.length < 2 || displayed.length !== (body.match(/^\d{1,2}\.\s/gmu) || []).length ? null : { body, displayed };
  };
  const samePending = (ids: string[]) => Boolean(input.pendingIds && input.pendingIds.length === ids.length && input.pendingIds.every((id, i) => id === ids[i]));
  // The same list again under the short one («2 том хүн 1 хүүхэд», «2 хүн 99112233»): its numbered pictures are on
  // screen, so its rows keep their numbers, whoever owns the chat now. A phone number used to switch it to the long
  // three-row list: the stored list shrank to three, and «6» from a picture still on screen got the list again (12-11).
  // The party alone gets one short line; asked again in words, the cards come again (the rows are never on screen).
  const mayShow = mayShowCards(input);
  if (input.platform === "facebook" && shortListOnScreen(input.previousReply)) {
    const open = compact();
    if (open && samePending(open.displayed.map((trip) => trip.id))) {
      const reask = Boolean(input.customerText && partyOrPhoneOnly(input.customerText));
      return { body: reask ? SHORT_LIST_REASK : open.body, displayed: open.displayed, covers: reask || !mayShow ? null : coversOf(open.displayed, input.now), kept: true };
    }
  }
  if (!mayShow) return cards();
  const open = compact();
  if (!open) return cards();
  const { body, displayed } = open;
  const ids = displayed.map((trip) => trip.id);
  // The party alone, right under a list whose rows are text: that list's own layout stays. Anything else is a question
  // that gets its cards: the open list is remembered for six hours, and a customer asking again in that time got bare
  // text (2026-12-12).
  if (samePending(ids) && (input.previousReply ?? "").includes(AMBIGUOUS_REPLY_MARKER) && partyOrPhoneOnly(input.customerText ?? "")) return cards();
  const covers = coversOf(displayed, input.now);
  return covers ? { body, displayed, covers } : cards();
}

/** A picture for every listed trip, in the rows' order; null when fewer than two of them have a photo to show. */
export function coversOf(displayed: TravelTrip[], now = new Date()): ListCover[] | null {
  const taken = new Set<string>();
  let photos = 0;
  const covers = displayed.map((trip, index): ListCover => {
    const link = publishedTripWebsiteLink(trip) || null;
    const photo = link ? listPhotoOf(trip, taken) : null;
    if (photo) { photos += 1; taken.add(photo); }
    // Without a photo the address still gives a picture: the brand's logo (listPhoto.ts).
    return { tripId: trip.id, name: trip.route_name, number: index + 1, url: tripListCoverUrl(trip.id, photoVersion(photo ?? "none"), index + 1), link, ...cardFactsOf(trip, now) };
  });
  return photos < 2 ? null : covers;
}

/** May this conversation get trip cards at all (Facebook, pictures on, no consultant in it)? */
export const mayShowCards = (input: { platform: string; token?: string | null; staffOwned: boolean }): boolean =>
  input.platform === "facebook" && Boolean(input.token) && !input.staffOwned && tripListPicturesEnabled();

/**
 * An answer that lists trips as blocks («3 сард гарах аяллууд байна: • <trip> / 📅 … / 💰 …») as a numbered list with its
 * cards: a screenful of text otherwise (2026-12-13). Its rows get numbers, so «2» or a tapped card picks one. Null for
 * anything but 2–10 different trips, each one block.
 */
export function blocksAsCardList(reply: string, trips: TravelTrip[], now = new Date()): { reply: string; displayed: TravelTrip[]; covers: ListCover[] } | null {
  const displayed: TravelTrip[] = [];
  const lines: string[] = [];
  for (const line of reply.split("\n")) {
    const bullet = /^(?:•|\d{1,2}\.)\s+(.+)$/u.exec(line.trim())?.[1];
    if (bullet === undefined) { lines.push(line); continue; }
    // «<trip>», «<trip> (том хүн 1,000,000₮, 4 суудал)» or «3 сарын 20 — <trip>».
    const trip = trips.filter((entry) => bullet.includes(entry.route_name)).sort((a, b) => b.route_name.length - a.route_name.length)[0];
    if (!trip || displayed.includes(trip)) return null;
    const [before, after] = [bullet.slice(0, bullet.indexOf(trip.route_name)), bullet.slice(bullet.indexOf(trip.route_name) + trip.route_name.length)];
    const day = /^(\d{1,2} сарын \d{1,2}) — $/u.exec(before)?.[1], inner = /^ \((.+)\)$/u.exec(after)?.[1];
    if ((before && !day) || (after && !inner)) return null;
    displayed.push(trip);
    const asked = inner ? /(\d{1,2} сарын \d{1,2})-нд гарах/u.exec(reply)?.[1] : undefined;
    lines.push([`${displayed.length}. ${trip.route_name}`, ...(inner ? inner.split(/,\s/u) : []), day ?? asked].filter(Boolean).join(" · "));
  }
  if (displayed.length < 2 || displayed.length > PICTURE_LIST_MAX) return null;
  const covers = coversOf(displayed, now);
  if (!covers) return null;
  const body = lines.filter((line) => line.trim() !== "Аль чиглэл сонирхож байна вэ?" && !line.includes(AMBIGUOUS_REPLY_MARKER)).join("\n").replace(/\n{3,}/gu, "\n\n").trim();
  return { reply: [body, "", ...compactChoiceFooter(displayed.length)].join("\n"), displayed, covers };
}
