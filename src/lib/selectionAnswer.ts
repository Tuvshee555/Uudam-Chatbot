/**
 * "1" / "2." / "2-р" answering the bot's own bulleted selection question
 * ("Аль буудлын хувилбарыг сонгох вэ? • A • B"). The options are bullets, not numbers, but a
 * customer reads them as a list and answers with the position; the bare number used to
 * reach the "no open list" branch, which hands the customer to staff and pauses the bot.
 * The number becomes the option's own words, so the normal flow reads it like a typed answer.
 */

const SELECTION_QUESTION = /Аль\s+(?:гарах\s+өдрөөр\s+аялах|буудлын\s+хувилбарыг\s+сонгох|багцыг\s+сонгох)\s+вэ\?/u;
const NUMBER_ONLY = /^\s*(\d{1,2})\s*(?:[.)]|-?\s*(?:р|дугаар|дахь))?\s*$/iu;

/** The options a selection question listed, in order, without the "Өөр N сонголт бий" footer. */
export function selectionOptions(reply: string): string[] {
  const question = SELECTION_QUESTION.exec(reply);
  if (!question) return [];
  return reply.slice(question.index + question[0].length)
    .split(/(?:^|\n|\s)•\s+/u).slice(1)
    .map((option) => (option.split("\n")[0] || "").trim())
    // A date's own note ("1 сарын 21 — Том хүн 3,491,000₮, цөөн суудал") is not part of the choice.
    .map((option) => /^\d{1,2}\s*сарын\s*\d{1,2}\s+—\s/u.test(option) ? option.replace(/\s+—\s.*$/u, "") : option)
    .filter((option) => option && !/^Өөр\s+\d+\s+сонголт/iu.test(option));
}

/** Asked when the party so far is only children or infants; the one fact a total still needs. */
export const ADULT_COUNT_QUESTION = "Хэдэн том хүн явах вэ?";

/** "2" answering "Хэдэн том хүн явах вэ?" is two adults, not a menu choice or a bare number. */
export function adultCountAnswer(history: Array<{ role: string; text: string }>, text: string): string | null {
  const picked = NUMBER_ONLY.exec(text);
  if (!picked || Number(picked[1]) < 1) return null;
  const last = history.findLast((message) => message.role === "assistant");
  return last?.text.trim().endsWith(ADULT_COUNT_QUESTION) ? `${Number(picked[1])} том хүн` : null;
}

const PARTY_QUESTION = /(?:Хэдэн\s+хүн\s+явах\s+вэ|хэдүүлээ)/iu;

/**
 * "5" under «Хэдэн хүн явах вэ?» is five people (live 12-16: silence, twice). Not under a list of trips, numbered or
 * bulleted with prices, where the number is a row; a number that picks one of the reply's own bulleted options is read as that option first.
 */
export function partyCountAnswer(history: Array<{ role: string; text: string }>, text: string): string | null {
  const picked = NUMBER_ONLY.exec(text);
  const count = picked ? Number(picked[1]) : 0;
  if (count < 1 || count > 40) return null;
  const last = history.findLast((message) => message.role === "assistant")?.text ?? "";
  const rows = /^\s*\d{1,2}\.\s/mu.test(last) || (last.match(/^\s*•[^\n]*:/gmu)?.length ?? 0) > 1;
  return PARTY_QUESTION.test(last) && !rows ? `${count} хүн` : null;
}

const CHILD_AGE_QUESTION = /хүүхэд(?:\s+тус\s+бүрийн)?\s+насыг\s+хэлнэ/iu;
const AGES_ONLY = /^\s*\d{1,2}\s*(?:tai|тай)?(?:(?:\s*(?:,|and|ба|ba|bolon|болон)\s*|\s+)\d{1,2}\s*(?:tai|тай)?)*\s*[.!]*$/iu;

/** «3tai 6tai», «5» under «Хүүхэд тус бүрийн насыг хэлнэ үү» are the children's ages (live 12-15: asked again). */
export function childAgeAnswer(history: Array<{ role: string; text: string }>, text: string): string | null {
  if (!AGES_ONLY.test(text)) return null;
  const ages = (text.match(/\d{1,2}/g) ?? []).map(Number);
  const last = history.findLast((message) => message.role === "assistant")?.text ?? "";
  return CHILD_AGE_QUESTION.test(last) && ages.every((age) => age <= 17) ? `${ages.join(", ")} настай` : null;
}

/** The option the customer's bare number picks from the last reply, or null. */
export function optionChosenByNumber(history: Array<{ role: string; text: string }>, text: string): string | null {
  const picked = NUMBER_ONLY.exec(text);
  if (!picked) return null;
  const last = history.findLast((message) => message.role === "assistant");
  if (!last) return null;
  return selectionOptions(last.text)[Number(picked[1]) - 1] ?? null;
}

const DATE_QUESTION = /Аль\s+гарах\s+өдрөөр\s+аялах\s+вэ\?/u;
/** The other wording of the date question: the departures listed first («Гарах өдрүүд: • 12 сарын 16 …»), then this. */
const DATE_QUESTION_AFTER_LIST = /Аль\s+өдөр\s+нь\s+танд\s+тохирох\s+вэ\?/u;
/** A numbered trip list («1. <trip> … 📅 12/25, 12/27 … Аль аяллыг нь сонирхож байна вэ?»). */
const TRIP_LIST_QUESTION = /Аль\s+аяллыг\s+нь\s+сонирхож\s+байна\s+вэ\?/u;
// A day's case ending («-нд», «nd»), then the words a short answer may end with («bnu», «байгаа юу», «гарна»).
const DAY_SUFFIX = String.raw`\s*-?\s*(?:нд|ны|ний|nd|nii|ni|d)`;
const ANSWER_TAIL = String.raw`\s*(?:өдөр|udur|гарна|garna|bnu|бну|bn|бн|bna|бна|bga|байгаа|baigaa|bgaa)?\s*(?:юу|уу|yu|uu)?\s*[.!?]*\s*$`;
// «16нд», «10nd», «16» (group 2 = the case ending, which makes a small number a day, not a position).
const DAY_ONLY = new RegExp(String.raw`^\s*(\d{1,2})(${DAY_SUFFIX})?${ANSWER_TAIL}`, "iu");
// «12 23», «12.23», «12/23», «12-23», «12 сарын 23», «12 30bnu».
const MONTH_DAY = new RegExp(String.raw`^\s*(\d{1,2})\s*(?:[\s./-]|сарын)\s*(\d{1,2})(?:${DAY_SUFFIX})?${ANSWER_TAIL}`, "iu");

/** A listed trip's open departures (YYYY-MM-DD) by the name on its row. */
export type DeparturesOf = (tripName: string) => string[];
type Offered = { label: string; month: number; day: number };
const dateIn = (text: string) => {
  const written = /(\d{1,2})\s*сарын\s*(\d{1,2})/u.exec(text) ?? /(\d{1,2})[./](\d{1,2})/u.exec(text);
  return written ? { month: Number(written[1]), day: Number(written[2]) } : null;
};

/**
 * The departures the bot's reply offered to pick from, each with the words a pick becomes: the date under either
 * wording of the date question, or «<trip> <date>» for a date under a numbered trip list.
 */
function offeredDates(reply: string, departures: DeparturesOf = () => []): { dates: Offered[]; positions: number } {
  if (DATE_QUESTION.test(reply)) {
    const options = selectionOptions(reply);
    return { dates: options.flatMap((label) => { const date = dateIn(label); return date ? [{ label, ...date }] : []; }), positions: options.length };
  }
  if (DATE_QUESTION_AFTER_LIST.test(reply)) {
    const dates = reply.split("\n").map((line) => /^\s*•\s*(.+?)\s*$/u.exec(line)?.[1] || "")
      .flatMap((label) => { const date = dateIn(label); return label && date ? [{ label, ...date }] : []; });
    return { dates, positions: dates.length };
  }
  if (TRIP_LIST_QUESTION.test(reply)) {
    const dates: Offered[] = [];
    let trip = "";
    let trips = 0;
    for (const line of reply.split("\n")) {
      const named = /^\s*\d{1,2}\.\s+(.+?)\s*$/u.exec(line);
      if (named) {
        // A one-line row under numbered pictures: «2. <trip> · 12/30, 1/9 · 4,790,000₮» (formatCompactTripRow).
        const [name, ...details] = named[1].split(/\s+·\s+/u);
        trip = name;
        trips += 1;
        const before = dates.length;
        for (const part of details) {
          if (!/^\d{1,2}\/\d{1,2}(?:,\s*\d{1,2}\/\d{1,2})*$/u.test(part)) continue;
          for (const match of part.matchAll(/(\d{1,2})\/(\d{1,2})/gu)) {
            dates.push({ label: `${trip} ${Number(match[1])} сарын ${Number(match[2])}`, month: Number(match[1]), day: Number(match[2]) });
          }
        }
        // A row without dates: its numbered picture shows them, so the trip's own departures are what was offered.
        if (details.length && dates.length === before) {
          for (const ymd of departures(trip)) {
            const month = Number(ymd.slice(5, 7)), day = Number(ymd.slice(8, 10));
            dates.push({ label: `${trip} ${month} сарын ${day}`, month, day });
          }
        }
        continue;
      }
      const listed = /^\s*📅\s*(.+)$/u.exec(line);
      if (!listed || !trip) continue;
      for (const match of listed[1].matchAll(/(\d{1,2})\/(\d{1,2})/gu)) {
        dates.push({ label: `${trip} ${Number(match[1])} сарын ${Number(match[2])}`, month: Number(match[1]), day: Number(match[2]) });
      }
    }
    return { dates, positions: trips };
  }
  return { dates: [], positions: 0 };
}

/** Could this message name a day («28нд», «12/30»)? Then the listed trips' departures are worth loading. */
export const mayNameADay = (text: string): boolean => MONTH_DAY.test(text) || Boolean(DAY_ONLY.exec(text)?.[2] || Number(DAY_ONLY.exec(text)?.[1] ?? 0) > 10);

/**
 * "16нд" answering "Аль гарах өдрөөр аялах вэ? • 11 сарын 18 • 12 сарын 2 • 12 сарын 16": the listed departure on
 * that day. It used to get the same date question again (live 2026-11-12), because a day without a month is
 * no date. A bare number is a position (optionChosenByNumber) unless no option has that position.
 *
 * 2026-12-05 (every chat of 11-25 … 12-05): the date list also comes as «Гарах өдрүүд: • 12 сарын 16 … Аль өдөр нь
 * танд тохирох вэ?», and customers answer «12 23», «12 30bnu», «10nd»; under a numbered trip list a day («28нд»)
 * names the one trip leaving then. Each got the same list again, up to five times in one chat.
 */
export function dayOfOfferedDate(history: Array<{ role: string; text: string }>, text: string, departures?: DeparturesOf): string | null {
  const both = MONTH_DAY.exec(text);
  const picked = both ? null : DAY_ONLY.exec(text);
  if (!both && !picked) return null;
  // The list may sit a reply or two back: «12 23» was answered for 12/23, then «12 30bnu» changes the date (live
  // 11-25: the 12/23 prices came back three times). Only the last reply's list takes a bare number.
  const replies = history.filter((message) => message.role === "assistant").slice(-3).reverse();
  for (const [index, reply] of replies.entries()) {
    const { dates, positions } = offeredDates(reply.text, departures);
    if (!dates.length) continue;
    if (both) {
      const month = Number(both[1]), day = Number(both[2]);
      const exact = dates.filter((date) => date.month === month && date.day === day);
      return exact.length === 1 ? exact[0].label : null;
    }
    const day = Number(picked![1]);
    // A bare number within the list is its position (optionChosenByNumber); «-нд» makes it a day. An older list
    // takes only a day with its case ending.
    if (!picked![2] && (index > 0 || day <= positions)) return null;
    const onDay = dates.filter((date) => date.day === day);
    return onDay.length === 1 ? onDay[0].label : null;
  }
  return null;
}
