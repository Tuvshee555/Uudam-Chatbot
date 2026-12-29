/**
 * «<place> <sight> үзүүлэх үү» asks which trips go to that sight (live 2026-12-29). The sight's name was also another trip's,
 * a sold-out one, so the customer was told that trip is full, while open trips on the list spend a whole day there. Answered
 * with the trips' own programme lines, word for word: they also say when the ticket is the traveller's own cost.
 */
import { namedCountry } from "./countryAsk";
import type { ReadyReply } from "./listFollowUps";
import { goesTo, isOpen } from "./placeOffer";
import { isVerbOrFunctionWord } from "./placeLikeTokens";
import { AMBIGUOUS_REPLY_MARKER } from "./travelFastPathsPricing";
import { queryNamedPlaces } from "./travelFastPathsSearch";
import { GENERIC_REQUEST_WORDS, GENERIC_ROUTE_WORDS, phoneticLatinText } from "./travelTextNorm";
import type { TravelTrip } from "./travelTypes";

const VISIT = /^(?:үзүүл|үзэх|үзнэ|үздэг|орох|орно|ордог|очих|очно|очдог|uzuul|vzvvl|uzeh|uzne|uzdeg|oroh|orno|ordog|ochih|ochno|ochdog)/iu;
const ASKS = /[?？]|(?<!\p{L})(?:уу|үү|юу|юү|uu|vv|yu)\s*[.!]*\s*$|(?:uu|vv|уу|үү)\s*[.!]*\s*$/iu;
const TICKET = /(?<!\p{L})(?:тасалбар|билет|tasalbar|bilet)\p{L}*/iu;
const OTHER_MONEY = /(?<!\p{L})(?:үнэ|хэд|une|hed)/iu;
/** Said about any trip, so never the sight itself: borders, papers, rides, meals. */
const NOT_A_SIGHT = /^(?:hutulbur|hotolbor|buudal|avtobus|onoc|onoco|nisleg|visa|vizg|vizt|pasport|gazar|hiler|hilin|ooro|dotor|hudaldan|delguur|undes|hamt|udur|udr|sard|sarin)/u;
const COST = /тасалбар|билет|төлбөр|багт|зардал|хариуцна/iu;
const MAX_ROWS = 5, MAX_WORDS = 7;

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const sounds = (text: string) => phoneticLatinText(text).split(" ").filter(Boolean);
const names = (text: string, sight: string) => sounds(text).some((word) => word === sight || word.startsWith(sight) || (word.length >= 6 && sight.startsWith(word)));

/** The programme's own sentences about the sight: «4-р өдөр: …». */
function programmeLines(trip: TravelTrip, sight: string): string[] {
  const days = Array.isArray(trip.extra?.itinerary_days) ? trip.extra.itinerary_days as Array<{ day?: unknown; title?: unknown; description?: unknown }> : [];
  return days.flatMap((day, index) => {
    const sentences = String(day?.description ?? "").split(/\n+|(?<=[.!?])\s+/u).map((line) => line.trim());
    const first = sentences.findIndex((line) => names(line, sight));
    // The first sentence, whichever says who pays, and the ticket when the very next sentence tells it.
    const kept = first < 0 ? [] : sentences.filter((line, at) => at === first || (COST.test(line) && names(line, sight)) || (at === first + 1 && TICKET.test(line)));
    const said = kept.length ? kept.join(" ") : names(String(day?.title ?? ""), sight) ? String(day?.title).trim() : "";
    return said ? [`${Number(day?.day) || index + 1}-р өдөр: ${said}`] : [];
  });
}
/** What the fare holds or leaves out, in the trip's own words. */
function fareLines(trip: TravelTrip, sight: string): string[] {
  const about = (list: unknown) => Array.isArray(list) ? list.map(String).filter((item) => names(item, sight)) : [];
  return [...about(trip.extra?.included_items).map((item) => `Үнэд багтсан: ${item}`), ...about(trip.extra?.excluded_items).map((item) => `Үнэд багтаагүй: ${item}`)];
}

const listOf = (rows: Array<{ trip: TravelTrip; lines: string[] }>): string =>
  [...rows.flatMap((row, index) => [`${index + 1}. ${row.trip.route_name.trim()}`, ...row.lines, ""]), `${AMBIGUOUS_REPLY_MARKER} Дугаарыг нь бичээрэй 😊`].join("\n");

/** The one or two words before «үзүүлэх / орох», or before the ticket: the only place the sight's name can stand. */
function askedWords(text: string): string[] {
  const words = text.match(/\p{L}+/gu) ?? [];
  if (words.length > MAX_WORDS) return [];
  const at = words.findIndex((word) => VISIT.test(word) || TICKET.test(word));
  return at < 1 ? [] : words.slice(Math.max(0, at - 2), at).reverse();
}

/**
 * Null: not such a question. "unknown": the trip in hand goes there, but its data does not say who pays for the ticket.
 * `listed` are the trips on offer, `inHand` the trip being talked about.
 */
export function sightAnswer(text: string, listed: TravelTrip[], inHand: TravelTrip | undefined, trips: TravelTrip[], now: Date): ReadyReply | "unknown" | null {
  if (!ASKS.test(text) || OTHER_MONEY.test(text) || namedCountry(text, trips, now)) return null;
  const open = trips.filter((trip) => isOpen(trip, now));
  for (const typed of askedWords(text)) {
    const sight = phoneticLatinText(typed).replace(/(?:in|ig|d|t)$/u, "");
    if (sight.length < 5 || NOT_A_SIGHT.test(sight) || isVerbOrFunctionWord(typed.toLowerCase())
      || GENERIC_REQUEST_WORDS.has(typed.toLowerCase()) || GENERIC_ROUTE_WORDS.has(typed.toLowerCase())) continue;
    // A place an open trip is named after is a destination, and has its own answer.
    if (open.some((trip) => goesTo(trip, typed) || names(trip.route_name, sight))) continue;
    const rows = open.map((trip) => ({ trip, lines: programmeLines(trip, sight) })).filter((row) => row.lines.length);
    // A word most programmes hold («музей», «зах») is no one sight.
    if (!rows.length || (open.length > 8 && rows.length > open.length / 2)) continue;
    const mine = rows.find((row) => row.trip.id === inHand?.id);
    if (TICKET.test(text)) {
      const asked = (mine ? [mine] : rows.filter((row) => listed.some((trip) => trip.id === row.trip.id)))
        .map((row) => ({ ...row, lines: [...fareLines(row.trip, sight), ...row.lines] }));
      if (!asked.length) continue;
      const told = asked.filter((row) => COST.test(row.lines.join(" ")));
      if (!told.length) return "unknown";
      return { tag: "sight_in_programme", tripIds: told.map((row) => row.trip.id),
        reply: mine ? told[0].lines.join("\n") : listOf(told) };
    }
    if (mine) return { tag: "sight_in_programme", tripIds: [mine.trip.id], reply: ["Тийм, хөтөлбөрт нь байгаа.", ...mine.lines].join("\n") };
    const { places } = queryNamedPlaces(text.replace(typed, " "), open);
    const there = rows.filter((row) => places.every((place) => goesTo(row.trip, place)));
    const onList = there.filter((row) => listed.some((trip) => trip.id === row.trip.id));
    // «Музей үзэх үү» of the trips on screen is not answered with other trips; a sight a full trip is named after is.
    const namesFullTrip = trips.some((trip) => (trip.status === "sold_out" || trip.status === "paused") && names(trip.route_name, sight));
    const found = onList.length || ((listed.length || inHand) && !namesFullTrip) ? onList : there;
    if (!found.length) continue;
    const shown = found.slice(0, MAX_ROWS);
    return { tag: "sight_in_programme", tripIds: shown.map((row) => row.trip.id),
      reply: [`Хөтөлбөрт нь ${capital(typed)} байгаа аялал:`, "", listOf(shown)].join("\n") };
  }
  return null;
}
