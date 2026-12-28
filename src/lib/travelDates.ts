import type { TravelTrip } from "./travelOps";
import { departureAvailability, departureIsClosed } from "./departureAvailability";
import { holidayPromptLine, resolveHoliday } from "./holidayCalendar";

export const MONGOLIA_TIME_ZONE = "Asia/Ulaanbaatar";

/** What the poster editor writes into a freshly added date row. */
export const NEW_DATE_PLACEHOLDER = "Шинэ огноо";

/**
 * An editor placeholder that was never filled in ("Шинэ огноо", "[огноо 1]").
 * It is not a date: the bot listed "гарах: … Шинэ огноо …" to customers.
 */
export function isPlaceholderDepartureText(text: string): boolean {
  const trimmed = text.trim();
  return /^\[[^\]]*\]$/.test(trimmed) || trimmed.toLowerCase() === NEW_DATE_PLACEHOLDER.toLowerCase();
}

type DateParts = {
  year: number;
  month: number;
  day: number;
};

type RequestedDate = {
  ymd: string;
  label: string;
  source: "relative" | "explicit";
};

type RequestedMonth = {
  year: number;
  month: number;
  label: string;
};

type DepartureDateMatch = {
  trip: TravelTrip;
  matchedDateText: string;
};

const MN_DATE_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: MONGOLIA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const RELATIVE_DATE_PATTERNS: Array<{
  offsetDays: number;
  label: string;
  patterns: RegExp[];
}> = [
  {
    offsetDays: 0,
    label: "өнөөдөр",
    patterns: [/\b(today|unuudur|unuudur|onooodor)\b/i, /өнөөдөр/i],
  },
  {
    offsetDays: 1,
    label: "маргааш",
    patterns: [/\b(tomorrow|margaash|margash)\b/i, /маргааш/i],
  },
  {
    offsetDays: 2,
    label: "нөгөөдөр",
    patterns: [/\b(day after tomorrow|nuguudur|nuguudor|nogoodor)\b/i, /н[өо]г[өо]{2}дөр/i],
  },
];

// Calendar weeks have exact boundaries; the broader "month beginning" window
// must not stretch a first-week request through day ten or cut two weeks short.
const MONTH_WEEK_RE = /(?<!\d)(?:(20\d{2})\s*(?:оны|он|onii|oni|on)?\s*)?(\d{1,2})\s*(?:-?\s*[рr])?\s*(?:сарын|сар|sar(?:iin|in|yn|un)?)\s*(?:(эхний|сүүлийн|сүүлчийн|ehnii|suuliin)\s*(?:(\d{1,2})\s+)?|(\d{1,2})\s*(?:дахь|дэх|дугаар|dahi|dah|deh)\s+)(?:7|долоо|doloo)\s*(?:хоног|honog)(?:ийн|т|оос|оор|ийг|iin|t|oos|oor|iig)?(?![\p{L}\d])/iu;

const HOUR_MS = 3_600_000;
let mongoliaDay: { hour: number; parts: DateParts } | null = null;

/**
 * The day in Ulaanbaatar. Asked thousands of times while one trip list is built, and the formatter is slow, so the
 * last answer is kept for its hour (the zone is a whole number of hours from UTC: the day never changes inside one).
 */
function getMongoliaDateParts(now = new Date()): DateParts {
  const hour = Math.floor(now.getTime() / HOUR_MS);
  if (mongoliaDay?.hour !== hour) {
    const lookup = new Map(MN_DATE_FORMAT.formatToParts(now).map((part) => [part.type, part.value]));
    mongoliaDay = { hour, parts: { year: Number(lookup.get("year")), month: Number(lookup.get("month")), day: Number(lookup.get("day")) } };
  }
  return { ...mongoliaDay!.parts };
}

function toYmd(parts: DateParts): string {
  return [
    String(parts.year).padStart(4, "0"),
    String(parts.month).padStart(2, "0"),
    String(parts.day).padStart(2, "0"),
  ].join("-");
}

function addDays(parts: DateParts, days: number): DateParts {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function isValidDateParts(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day
  );
}

// A month/day that's only recently passed (e.g. asked 7 days after the date)
// almost never means "that date next year" — a customer typing "7.2" a week
// after July 2 means the trip that just left, not July 2 of NEXT year. Rolling
// forward a full year there produced replies like "2027-07-02 гарах аялал
// алга байна" for a date that was one week ago. Only roll forward once the
// date is far enough in the past that "next year" is the sane reading.
//
// Scoped to LIVE CUSTOMER QUERIES ONLY (resolveRequestedDate) — NOT the
// write-time trip-date freeze (resolveDepartureDatesAtWrite). A trip saved
// with a departure that's already slightly past (late data entry, first date
// of a recurring series already elapsed) must still roll forward unconditionally,
// or its real next-year departure gets miscomputed and later dropped as "past"
// by filterFutureDepartureDates.
const RECENT_PAST_GRACE_DAYS = 14;

function inferYear(
  month: number,
  day: number,
  now = new Date(),
  applyRecentPastGrace = false,
): number {
  const today = getMongoliaDateParts(now);
  const candidate = { year: today.year, month, day };
  if (!isValidDateParts(candidate.year, candidate.month, candidate.day)) {
    return today.year;
  }
  if (toYmd(candidate) >= toYmd(today)) return today.year;
  if (applyRecentPastGrace) {
    const daysPast = daysBetween(candidate, today);
    if (daysPast <= RECENT_PAST_GRACE_DAYS) return today.year;
  }
  return today.year + 1;
}

function daysBetween(a: DateParts, b: DateParts): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  const aUtc = Date.UTC(a.year, a.month - 1, a.day);
  const bUtc = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round(Math.abs(bUtc - aUtc) / msPerDay);
}

// How to interpret a month/day with no year:
// - "roll-forward" (user queries): "3 сарын 8" asked in July means NEXT March.
// - "current-year" (stored trip dates): "3 сарын 8" on a trip record means
//   THIS March — if it already passed, the departure is stale, not next year's.
type YearInferenceMode = "roll-forward" | "current-year";

/**
 * "11,19": a month and a two-digit day joined by a comma. Amounts, decimals and counts ("2,5 сая", "4,5 хоног",
 * "3,4 хүн") are excluded by the day needing two digits and by the unit lookahead.
 */
export const COMMA_DATE_RE = /(?<![\d.,/-])(\d{1,2}),(\d{2})(?:\s*-?\s*(?:ны|ний|нд|д|nd|nii|ni))?(?![\d.,/-])(?!\s*(?:хүн|hun|нас|nas|сая|saya|кг|kg|хоног|honog|шөнө|өдөр|udur|удаа|мянга|myanga|₮|төг|%|км|km|цаг|tsag|минут|\$|юань|usd|ам|хүүх|huuh|мин(?!\p{L})|min(?!\p{L})|хувь|ширхэг|одтой))/giu;

/**
 * A comma pair is a date unless it is a list of DAYS of a month already named ("2 сарын 3,10" means the 3rd and
 * the 10th, not also March 10) or a count/age written beside a person word ("хүүхэд 5,10"). Found by review of the
 * first version, which read "3,10" after a month word as a second, phantom date.
 */
function commaPairIsDate(text: string, index: number): boolean {
  const before = text.slice(0, index);
  if (/(?:сарын|сарт|сард|сар|sariin|sarin|sar|sard)\s*$/iu.test(before)) return false;
  if (/(?:хүүхэд|huuhed|том|tom|нярай|nyarai)\s*$/iu.test(before)) return false;
  return true;
}

/** The comma-typed month/day pairs of a customer message, for matchers that keep their own date formats. */
export function commaMonthDays(text: string): Array<{ month: number; day: number }> {
  const normalized = text.normalize("NFKC");
  return [...normalized.matchAll(COMMA_DATE_RE)]
    .filter((match) => commaPairIsDate(normalized, match.index ?? 0))
    .map((match) => ({ month: Number(match[1]), day: Number(match[2]) }))
    .filter(({ month, day }) => month >= 1 && month <= 12 && day >= 1 && day <= 31);
}

const MONTH_WORD = "(?:сарын|сарний|сард|сар|sar(?:iin|in|yn|un)?)";
const DAY_NUMBER = "(?:3[01]|[12]\\d|0?[1-9])";
const HYPHENED_MONTH_RE = /(\d)\s*-\s*(?=(?:сар(?:ын|ийн|д|аас)?|sar(?:iin|yn|in|d|aas)?)(?!\p{L}))/giu;
/** "2 ой 9 сар", "1 настай 8 сар", "9 сартай": months of an age. */
const AGE_MONTHS_RE = /(\d{1,2}\s*(?:ой|нас(?:тай)?|nas(?:tai)?))\s*\d{1,2}\s*(?:сар(?:тай)?|sar(?:tai)?)(?!\p{L})/giu;
const MONTHS_OLD_RE = /(?<!\d)\d{1,2}\s*(?:сартай|sartai)(?!\p{L})/giu;
/** "1 сарын эхээр 3 нд": the day says it; the part of the month is only how the customer got there. */
const PART_BEFORE_DAY_RE = new RegExp(`(${MONTH_WORD})\\s+(?:эх(?:ээр|энд|ний)|дундуур|дунд|сүүлээр|сүүлд|ehe+r|ehen\\p{L}*|ehnii|dund\\p{L}*|su+l\\p{L}*)\\s+(?=${DAY_NUMBER}\\s*-?\\s*(?:нд|ны|nd)(?!\\p{L}))`, "giu");
/** "1 сарын 2/3 нд", "1 сарын 2,3,4нд": several days of that one month, not a second month. */
const MONTH_DAY_CHOICES_RE = new RegExp(`(?<!\\d)(\\d{1,2})\\s*(?:-?\\s*р\\s*)?${MONTH_WORD}\\s*(${DAY_NUMBER}(?:\\s*[,/]\\s*${DAY_NUMBER})+)(?![\\d.'])(?!\\s*(?:${MONTH_WORD}|сая|saya|хүн|hun|том|tom|хүүх|huuh|нас|nas))`, "giu");

/** A customer's way of typing a date, rewritten to the shapes the readers below know. */
/** «3 хүүхэд 6-10 том хүн», «6-10 настай»: a range of ages beside a head count, not June 10 (live 12-18). */
const PARTY_AGE_RANGE_RE = /(?<=\d\s*(?:хүүх|huuh|huhe)\p{L}*\s*)\d{1,2}\s*[-–]\s*\d{1,2}(?!\s*(?:-?\s*(?:нд|ны|ний|nd|ni|сар|sar)))|(?<![\d./-])\d{1,2}\s*[-–]\s*\d{1,2}(?=\s*(?:настай|нас(?!\p{L})|nastai|nas(?!\p{L})|том\s*хүн|tom\s*hun))/giu;

function typedDateShapes(text: string): string {
  return text
    // «2 sar.n 3» is «2 сарын 3» (live 12-17: the dates were listed again to a customer who had just named one).
    .replace(/(?<!\d)(\d{1,2})\s*(?:сар|sar)\s*\.\s*(?:iin|yn|n|ын|н)(?!\p{L})\s*(?=\d)/giu, "$1 сарын ")
    // «12-r 28 <place>»: the month with its «-р», the word «сар» left out (live 12-25). «2-р 3 хүн» is a row and a head count.
    .replace(/(?<![\d./-])(1[0-2]|0?[1-9])\s*-\s*(?:р|r)\s+(3[01]|[12]\d|0?[1-9])(?![\d./]|\s*(?:хүн|hun|том|tom|хүүх|huuh|нас|nas|сая|хоног|honog|өдөр|udur))/giu, "$1 сарын $2")
    .replace(PARTY_AGE_RANGE_RE, " ")
    .replace(HYPHENED_MONTH_RE, "$1 ")
    .replace(AGE_MONTHS_RE, "$1")
    .replace(MONTHS_OLD_RE, " ")
    .replace(PART_BEFORE_DAY_RE, "$1 ")
    .replace(MONTH_DAY_CHOICES_RE, (_whole, month: string, days: string) => `${month}/${days.replace(/\s*[,/]\s*/g, ",")}`);
}

function explicitDateCandidates(
  text: string,
  now = new Date(),
  yearMode: YearInferenceMode = "roll-forward",
  applyRecentPastGrace = false,
): DateParts[] {
  if (yearMode === "roll-forward") text = typedDateShapes(text);
  // In "<month> 2 дахь долоо хоног" the two is a week number, never a day.
  text = text.replace(MONTH_WEEK_RE, " ");
  const candidates: DateParts[] = [];
  const resolveYear = (month: number, day: number) =>
    yearMode === "current-year"
      ? getMongoliaDateParts(now).year
      : inferYear(month, day, now, applyRecentPastGrace);
  const push = (year: number, month: number, day: number) => {
    if (!isValidDateParts(year, month, day)) return;
    const ymd = toYmd({ year, month, day });
    if (!candidates.some((candidate) => toYmd(candidate) === ymd)) {
      candidates.push({ year, month, day });
    }
  };

  for (const match of text.matchAll(/\b(20\d{2})[./-](\d{1,2})[./-](\d{1,2})\b/g)) {
    push(Number(match[1]), Number(match[2]), Number(match[3]));
  }

  for (const match of text.matchAll(
    /(?:(20\d{2})\s*(?:оны|он|onii|oni|on)?\s*)?(\d{1,2})\s*(?:-?\s*[рr])?\s*(?:сарын|сар|sar(?:iin|in|yn|un)?)\s*(\d{1,2})/gi,
  )) {
    const month = Number(match[2]);
    const day = Number(match[3]);
    push(match[1] ? Number(match[1]) : resolveYear(month, day), month, day);
  }

  // The lookbehind/lookahead stop this bare month/day pattern from re-matching
  // the "12-01" inside a full ISO date like "2025-12-01" (already captured, with
  // its real year, by the regex above). Without them the fragment was re-parsed
  // as the CURRENT year, so an explicitly past-year date looked like a future one.
  // …and "11-13хүн", "2-11 нас", "3-4 сая" are counts, ages and money, not
  // November 13th (a group-size answer was read back as a date question).
  for (const match of text.matchAll(/(?<![\d./-])(\d{1,2})[./-](\d{1,2})(?:\s*-?\s*(?:ны|ний|нд|д|nii?|nd|d(?!\p{L}))|(?<=[./]\d\d)\s*(?:өдөр|өдрийн|udur|odor))?(?![\d./-])(?!\s*(?:хүн|hun|нас|nas|сая|saya|кг|kg|хоног|шөнө|өдөр|удаа|мянга|₮|төг))/giu)) {
    const month = Number(match[1]);
    const day = Number(match[2]);
    push(resolveYear(month, day), month, day);
  }

  // Customers also type the month and day with a comma ("11,19 гарах <хот>", live 2026-11-13): the date
  // was not read, so the question lost its date and a different trip was answered. Only in what customers
  // write (stored trip dates keep their own formats), only with a two-digit day right after the comma and
  // no space, so decimals and amounts ("2,5 сая", "4,5 хоног", "1,290,000") are never dates.
  if (yearMode === "roll-forward") {
    // "12 3 хавьцаа", "12 3 havitsa" (live 2026-11-12: "around December 3" typed with spaces was not read,
    // and the list shown held no date near it). A month and a day separated by a space are a date only when
    // an "around" word follows: "2 3 хүн" or "5 6 настай" never are.
    for (const match of text.matchAll(/(?<![\d.,/-])(1[0-2]|0?[1-9])\s+(\d{1,2})(?:\s*-?\s*(?:ны|ний|нд|д))?\s*(?=(?:хавьцаа|хавьд|хавиар|хавь|орчим|тойро|havi|orchim|around))/giu)) {
      // "3 4 орчим хүн" is "about 3-4 people", not "around March 4".
      if (/^\p{L}*\s*(?:хүн|hun|хүний|хүүхэд|huuh|нас|nas)/iu.test(text.slice((match.index ?? 0) + match[0].length))) continue;
      const month = Number(match[1]);
      const day = Number(match[2]);
      push(resolveYear(month, day), month, day);
    }
    for (const match of text.matchAll(COMMA_DATE_RE)) {
      if (!commaPairIsDate(text, match.index ?? 0)) continue;
      const month = Number(match[1]);
      const day = Number(match[2]);
      push(resolveYear(month, day), month, day);
    }
  }

  return candidates;
}

const LATIN_MONTH_WORDS: Array<[RegExp, number]> = [
  [/arvan\s+(?:hoyor|hoyr|hoer|khoyor)/, 12], [/arvan\s+(?:neg|nig)/, 11], [/neg|nig/, 1], [/hoyor|hoyr|hoer|khoyor/, 2],
  [/gurav|guraw|gurwa|gurvan/, 3], [/dorov|duruv|dorvon|durvun/, 4], [/tav|taw/, 5], [/zurgaa|zurgan/, 6],
  [/doloo/, 7], [/naim/, 8], [/yes|yos/, 9], [/arav|araw/, 10],
];

/**
 * "neg sariin eheer", "hoyor sard": a month written as a number word in Latin script reads
 * as its digit ("1 sariin eheer"). The Cyrillic words and digits were understood, the Latin
 * words were not: a customer asking for early January was shown December (live 2026-10-30).
 */
function latinMonthWordsAsDigits(text: string): string {
  return text.replace(/(?<!\p{L})(arvan\s+\p{L}+|\p{L}+)(\s+sar\p{L}*)/giu, (whole, word: string, rest: string) => {
    const hit = LATIN_MONTH_WORDS.find(([pattern]) => new RegExp(`^(?:${pattern.source})$`, "i").test(word.trim()));
    return hit ? `${hit[1]}${rest}` : whole;
  });
}

export function resolveRequestedDate(
  text: string,
  now = new Date(),
): RequestedDate | null {
  text = latinMonthWordsAsDigits(text);
  const today = getMongoliaDateParts(now);

  for (const candidate of RELATIVE_DATE_PATTERNS) {
    if (!candidate.patterns.some((pattern) => pattern.test(text))) continue;
    return {
      ymd: toYmd(addDays(today, candidate.offsetDays)),
      label: candidate.label,
      source: "relative",
    };
  }

  // "roll-forward" + grace: a live customer question about a date that only
  // recently passed means the recent trip, not that date next year (see
  // RECENT_PAST_GRACE_DAYS above). Trip-record parsing below intentionally
  // does NOT pass this — a stored departure date must roll forward
  // unconditionally so its real next-year date is never miscomputed.
  const explicit = explicitDateCandidates(text, now, "roll-forward", true)[0];
  if (!explicit) {
    const day = bareDaysOfMonth(text, now)?.[0];
    return day ? { ymd: day, label: day, source: "explicit" } : null;
  }
  return {
    ymd: toYmd(explicit),
    label: toYmd(explicit),
    source: "explicit",
  };
}

export function resolveRequestedMonth(
  text: string,
  now = new Date(),
): RequestedMonth | null {
  text = typedDateShapes(latinMonthWordsAsDigits(text));
  if (explicitDateCandidates(text, now).length > 0) return null;
  const today = getMongoliaDateParts(now);
  const normalized = text.toLowerCase();

  const buildMonth = (month: number, year: number): RequestedMonth => ({
    year,
    month,
    label: `${month} сар`,
  });

  if (
    /\b(this\s+month|ene\s+sar(?:d)?|odoogiin\s+sar(?:d)?)\b/i.test(normalized) ||
    /\u044d\u043d\u044d\s+\u0441\u0430\u0440(?:\u0434|\u044b\u043d)?/i.test(normalized) ||
    /\u043e\u0434\u043e\u043e\u0433\u0438\u0439\u043d\s+\u0441\u0430\u0440/i.test(normalized)
  ) {
    return buildMonth(today.month, today.year);
  }

  if (
    /\b(next\s+month|ireh\s+sar(?:d)?|daraa\s+sar(?:d)?)\b/i.test(normalized) ||
    /\u0438\u0440\u044d\u0445\s+\u0441\u0430\u0440(?:\u0434|\u044b\u043d)?/i.test(normalized) ||
    /\u0434\u0430\u0440\u0430\u0430\s+\u0441\u0430\u0440(?:\u0434|\u044b\u043d)?/i.test(normalized)
  ) {
    const nextMonth = today.month === 12 ? 1 : today.month + 1;
    const nextYear = today.month === 12 ? today.year + 1 : today.year;
    return buildMonth(nextMonth, nextYear);
  }

  // «Он гараад аялал бна уу?»: after New Year, so January.
  // «оны дараа» is the same (live 12-24: answered with the departures before New Year).
  if (/(?:^|\s)(?:он\s+(?:гараад|гарсны\s+дараа)|on\s+(?:garaad|garsnii\s+daraa))(?![\p{L}])/u.test(normalized) || (today.month >= 10 && AFTER_NEW_YEAR_RE.test(normalized))) {
    return buildMonth(1, today.month === 1 ? today.year : today.year + 1);
  }

  const monthNames: Array<{ month: number; patterns: RegExp[] }> = [
    { month: 1, patterns: [/\bjan(?:uary)?\b/i] },
    { month: 2, patterns: [/\bfeb(?:ruary)?\b/i] },
    { month: 3, patterns: [/\bmar(?:ch)?\b/i] },
    { month: 4, patterns: [/\bapr(?:il)?\b/i] },
    { month: 5, patterns: [/\bmay\b/i] },
    { month: 6, patterns: [/\bjun(?:e)?\b/i] },
    { month: 7, patterns: [/\bjul(?:y)?\b/i] },
    { month: 8, patterns: [/\baug(?:ust)?\b/i] },
    { month: 9, patterns: [/\bsep(?:t(?:ember)?)?\b/i] },
    { month: 10, patterns: [/\boct(?:ober)?\b/i] },
    { month: 11, patterns: [/\bnov(?:ember)?\b/i] },
    { month: 12, patterns: [/\bdec(?:ember)?\b/i] },
  ];
  for (const entry of monthNames) {
    if (!entry.patterns.some((pattern) => pattern.test(normalized))) continue;
    const year = entry.month < today.month ? today.year + 1 : today.year;
    return buildMonth(entry.month, year);
  }

  const wordMonths = ["нэг", "хоёр", "гурав", "дөрөв", "тав", "зургаа", "долоо", "найм", "ес", "арав", "арван нэг", "арван хоёр"];
  const wordMonth = /(?<!\p{L})(арван\s+хоёр|арван\s+нэг|нэг|хоёр|гурав|дөрөв|тав|зургаа|долоо|найм|ес|арав)\s+сар(?:д|ын|ых|ынх)?(?!\p{L}|\s*\d)/iu.exec(text);
  if (wordMonth && !/(?:дараагийн|ирэх|энэ)\s*$/iu.test(text.slice(0, wordMonth.index))) {
    const month = wordMonths.indexOf(wordMonth[1].toLowerCase().replace(/\s+/g, " ")) + 1;
    return buildMonth(month, month < today.month ? today.year + 1 : today.year);
  }

  // "2027 оны 2 сард" (also typed "2027 ионы 2-р сард"): a year the customer states is the year, whatever
  // the month's position against today suggests ("2027 оны 11 сард" asked in November 2026).
  const match = /(?:(20\d{2})\s*(?:\p{L}{0,4})?\s*)?(?:^|[^\d])(\d{1,2})\s*(?:-?\s*[рr])?\s*(?:сар(?:ынх|ын|ых|д)?|sard|sar(?:iin|in|yn|un)?)(?!\p{L}|\s*\d)/iu.exec(text);
  if (!match) return null;
  const month = Number(match[2]);
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  const stated = match[1] ? Number(match[1]) : null;
  const year = stated !== null && stated >= today.year ? stated : month < today.month ? today.year + 1 : today.year;
  return {
    year,
    month,
    label: `${month} сар`,
  };
}

export type RequestedDepartureScope =
  | { kind: "dates"; dates: string[] }
  | { kind: "range"; startYmd: string; endYmd: string }
  | { kind: "month"; year: number; month: number }
  | { kind: "unsupported" };

const BEFORE_NEW_YEAR_RE = /(?<!\d\s*|\p{L})(?:шинэ\s+)?(?:оны?|жилийн|онии)\s+(?:өмнө|урд)\p{L}*|(?<!\d\s*|\p{L})(?:shine\s+)?(?:onii?|jiliin)\s+(?:[uo]mn[uo]|urd)\p{L}*/iu;
const AFTER_NEW_YEAR_RE = /(?<!\d\s*|\p{L})оны\s+дараа(?!\p{L})|(?<!\d\s*|\p{L})onii\s+daraa(?!\p{L})/iu;
/** «30d <place> aylald», «27 ni aylal bnu» (live 12-26, 12-27: silence): a short ending is read as a day only from 13 up, where no row number or head count is meant. */
const SHORT_BARE_DAY_RE = /(?<![\d.,/:-]|\p{L})(1[3-9]|2\d|3[01])\s*-?\s*(?:ni|d|д)(?![\p{L}\d])/iu;

const BARE_DAY_LIST_RE = /(?<![\d./:-])((?:[12]\d|3[01]|0?[1-9])(?:\s*(?:[,，]|-|ба|болон|эсвэл|\s)\s*(?:[12]\d|3[01]|0?[1-9]))*)\s*-?\s*(?:нд|ны|нийх|ний|ндээ|nd|niih|nii|nih)(?![\p{L}\d])/iu;

/**
 * «29 30 ны аялахын хөтөлбөр», «30нд явах аялал»: a day with no month means the next time that day comes round —
 * this month if it is still ahead, otherwise next month. Unread, the bot went silent and staff answered by hand
 * (Magnai, 2026-12-07). A month word anywhere leaves the text to the month-aware readers above.
 */
function bareDaysOfMonth(text: string, now: Date): string[] | null {
  const normalized = text.normalize("NFKC");
  if (/(?<!\p{L})(?:сар|sar)\p{L}*/iu.test(normalized)) return null;
  const match = BARE_DAY_LIST_RE.exec(normalized) ?? SHORT_BARE_DAY_RE.exec(normalized);
  if (!match) return null;
  const today = getMongoliaDateParts(now);
  const resolve = (day: number): string | null => {
    for (let ahead = 0; ahead < 3; ahead += 1) {
      const month = ((today.month - 1 + ahead) % 12) + 1;
      const year = today.year + Math.floor((today.month - 1 + ahead) / 12);
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      if (day > lastDay || (ahead === 0 && day < today.day)) continue;
      return toYmd({ year, month, day });
    }
    return null;
  };
  const days = match[1].split(/\s*(?:[,，]|ба|болон|эсвэл|\s)\s*/u).filter(Boolean);
  const hyphen = /^(\d{1,2})\s*-\s*(\d{1,2})$/u.exec(match[1].trim());
  const numbers = hyphen ? [Number(hyphen[1]), Number(hyphen[2])] : days.flatMap((part) => part.split("-")).map(Number);
  if (hyphen && numbers[1] > numbers[0]) for (let day = numbers[0] + 1; day < numbers[1]; day += 1) numbers.splice(-1, 0, day);
  const dates = [...new Set(numbers.map(resolve).filter((ymd): ymd is string => Boolean(ymd)))].sort();
  return dates.length ? dates : null;
}

/** A comma-separated day list keeps its shared month; it is not a continuous range. */
function sharedMonthDayList(text: string, now: Date): string[] | null {
  // Every such list in the message: «12 sar 5,6,7 udruud 1sar8,9» names five days of two months (live 12-17: silence).
  const matches = [...typedDateShapes(text.normalize("NFKC")).matchAll(/(?<![\d./-])(\d{1,2})[./](\d{1,2}(?:\s*[,，]\s*\d{1,2})+)(?!\d)/gu)];
  if (!matches.length) return null;
  const dates = matches.flatMap((match) => match[2].split(/\s*[,，]\s*/).map((day) => resolveRequestedDate(`${Number(match[1])} сарын ${Number(day)}`, now)?.ymd || null));
  return dates.every((date): date is string => date !== null) ? [...new Set(dates)] : [];
}

/** The same customer calendar constraint is shared by routing and list presentation. */
/** How far "from <date> on" looks ahead: an open start still needs an end to list departures. */
const FROM_DATE_ONWARD_DAYS = 120;

/**
 * "11.1-с эхлэх", "11/14-с хойш", "11 сарын 1-ээс хойш": departures from that day on.
 * Unread, the school-break constraint got the trip card again (2026-10-15) or silence
 * (2026-10-26), and "сарын 1-ээс хойш" was taken as that single day.
 */
function fromDateOnward(text: string, now: Date): RequestedDepartureScope | null {
  const normalized = text.normalize("NFKC");
  // "1-р сарын 5- наас хойш" (live 2026-11-17) has "-р" after the month and a space after the hyphen; "12-20ноос"
  // writes the month and day with a hyphen; "1/10 naas" (live 2026-11-17) has no "хойш" at all. Each was read as
  // that single day and answered "no trip on 1/5".
  const match = /(?<![\d.])(\d{1,2})\s*(?:[./]\s*(\d{1,2})|-(\d{1,2})(?=\s*-?\s*(?:ноос|нөөс|наас|нээс|аас|ээс|оос|өөс|naas|nees|noos|aas|ees|oos)(?!\p{L}))|(?:-?\s*р)?\s*сарын\s*(\d{1,2}))\s*-?\s*(?:ны|ний|ны\s*өдр)?\s*-?\s*(?:аас|ээс|оос|өөс|наас|нээс|ноос|нөөс|с|aas|ees|oos|naas|nees|noos|s)(?!\p{L})(\s+(?:хойш\p{L}*|эхл\p{L}*|эхэл\p{L}*|hoish\p{L}*|hoysh\p{L}*|ehl\p{L}*|ehel\p{L}*))?/iu.exec(normalized);
  if (!match) {
    // «12sariin 26 hoish» / «12 сарын 26 хойш» (live 2026-12-08): the day and «after», with no «-аас» between them, was read
    // as the single day 26 and answered «no trip on 12/26».
    const plain = /(?<![\d.])(\d{1,2})\s*-?\s*(?:р\s*)?(?:сарын|sariin|sarin|sar(?:yn)?)\s*(\d{1,2})\s*(?:-?\s*(?:ны|ний))?\s+(?:хойш\p{L}*|hoish\p{L}*|hoysh\p{L}*)/iu.exec(normalized);
    const from = plain ? parseDepartureDateText(`${Number(plain[1])} сарын ${Number(plain[2])}`, now)[0] : null;
    if (!from) return null;
    const [fromYear, fromMonth, fromDay] = from.split("-").map(Number);
    return { kind: "range", startYmd: from, endYmd: new Date(Date.UTC(fromYear, fromMonth - 1, fromDay + FROM_DATE_ONWARD_DAYS)).toISOString().slice(0, 10) };
  }
  // Without "хойш"/"эхлэх" the suffix alone is "from" only when no end follows: "11/28-аас 12/15 хүртэл" is a
  // range and "12/15-аас өмнө" is before.
  if (!match[5] && /^\s*(?:\d|хүртэл|hurtel|hvrtel|дотор|dotor|хооронд|hoorond|өмнө|omno|umnu)/iu.test(normalized.slice(match.index + match[0].length))) return null;
  const start = parseDepartureDateText(`${Number(match[1])} сарын ${Number(match[2] || match[3] || match[4])}`, now)[0];
  if (!start) return null;
  const [year, month, day] = start.split("-").map(Number);
  const end = new Date(Date.UTC(year, month - 1, day + FROM_DATE_ONWARD_DAYS)).toISOString().slice(0, 10);
  return { kind: "range", startYmd: start, endYmd: end };
}

// "…явж", "…гараад", "…эхлээд": the end of the leaving clause. "…буцдаг", "…ирэх": the coming-back one.
// Latin drops the vowel: «12.10,11 yvaad 16 nd ireh» (live 12-07) was not split, and «16 nd» was lost.
const LEAVE_VERB_RE = /(?<![\p{L}])(?:яв(?:ж|аад|ах|на|ъя)|гар(?:аад|ч|ах|на)|эхл(?:ээд|эх)|ya?[vw]a?(?:j|aad|ah|na)|gar(?:aad|ch|ah|na)|ehl(?:eed|eh))(?![\p{L}])/giu;
// "ирэх" before a time word is "next" ("ирэх сард", "ирэх 1 сард"), not "coming back".
const RETURN_VERB_RE = /(?<![\p{L}])(?:буц\p{L}*|ир(?:эх|нэ|дэг|ж|ээд|сэн)\p{L}*|buts\p{L}*|ir(?:eh|ne|deg|j|eed|he|hed)\p{L}*)(?![\p{L}])(?!\s+(?:\d|сар|жил|он|долоо|хоног|sar|jil|on|doloo))/iu;

/**
 * "12/30-нд явж 1 сарын эхээр буцдаг аялал": two times, the day of leaving and the days of coming
 * back. The departure is the first; the second only says when the trip must be back. Read as one
 * scope, "1 сарын эхээр" won and the customer got January departures (OP-10 shape). Null when the
 * message does not hold both a leaving clause and a dated return clause after it.
 */
export function splitReturnClause(text: string): { departureText: string; returnText: string } | null {
  const back = RETURN_VERB_RE.exec(text);
  if (!back) return null;
  const before = text.slice(0, back.index);
  const leave = [...before.matchAll(LEAVE_VERB_RE)].at(-1);
  if (!leave) return null;
  const cut = leave.index! + leave[0].length;
  const returnText = before.slice(cut);
  if (!/\d/.test(returnText) || !/\d/.test(before.slice(0, cut))) return null;
  return { departureText: `${before.slice(0, cut)} ${text.slice(back.index + back[0].length)}`.trim(), returnText: returnText.trim() };
}

/**
 * When the trip must be back by, read from the return clause ("1 сарын эхээр буцдаг"), or null. Given the day of
 * leaving, a bare day («25 нд ирэх») is the first such day on or after it, not after today.
 */
export function requestedReturnScope(text: string, now = new Date(), leaveYmd?: string): RequestedDepartureScope | null {
  const split = splitReturnClause(text);
  if (!split) return null;
  const at = leaveYmd && leaveYmd > toYmd(getMongoliaDateParts(now)) ? new Date(`${leaveYmd}T04:00:00Z`) : now;
  return requestedDepartureScope(split.returnText, at);
}

/** The days a trip lasts: the stored length first (same rule as tripDurationDays), then its duration text. */
function tripLengthDays(trip: TravelTrip): number | null {
  const structured = (trip.extra as Record<string, unknown> | null | undefined)?.duration_days;
  if (typeof structured === "number" && Number.isInteger(structured) && structured > 0) return structured;
  const text = trip.duration_text || "";
  const days = /(\d{1,2})\s*өдөр/iu.exec(text);
  if (days) return Number(days[1]);
  const nights = /(\d{1,2})\s*шөнө/iu.exec(text);
  return nights ? Number(nights[1]) + 1 : null;
}

function shiftYmd(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The day a trip leaving on `departureYmd` comes back (its last day), or null when its length is unknown. */
export function tripReturnYmd(trip: TravelTrip, departureYmd: string): string | null {
  const days = tripLengthDays(trip);
  return days ? shiftYmd(departureYmd, days - 1) : null;
}

const RETURN_DAY_PHRASE_RE = /(\d{1,2}\s*сарын\s*\d{1,2})\s*-?\s*(?:нд|д)?\s+(?:буцаж\s+)?ирнэ/gu;

/**
 * «… 2 сарын 10 гараад 2 сарын 15-нд ирнэ»: a trip's computed day of coming back is not a departure. The line
 * without it, or null when that day is not a real departure on the same line plus the length of one of `trips`.
 * `leavesOn` knows weekly trips too («Ням гараг бүр»): judged by typed dates alone their true day of return was refused
 * and the customer got silence (live 12-26).
 */
export function withoutVerifiedReturnDays(line: string, trips: TravelTrip[], now: Date, leavesOn: (trip: TravelTrip, ymd: string) => boolean): string | null {
  const phrases = [...line.matchAll(RETURN_DAY_PHRASE_RE)];
  if (!phrases.length) return line;
  const rest = line.replace(RETURN_DAY_PHRASE_RE, " ");
  const deps = parseDepartureDateText(rest, now);
  for (const phrase of phrases) {
    const ret = parseDepartureDateText(phrase[1], now)[0];
    if (!ret) return null;
    const verified = trips.some((trip) => deps.some((dep) => tripReturnYmd(trip, dep) === ret && leavesOn(trip, dep)));
    if (!verified) return null;
  }
  return rest;
}

export function requestedDepartureScope(text: string, now = new Date()): RequestedDepartureScope | null {
  const split = splitReturnClause(text);
  const leaving = split ? requestedDepartureScope(split.departureText, now) : null;
  if (leaving && leaving.kind !== "unsupported") return leaving;
  const onward = fromDateOnward(text, now);
  if (onward) return onward;
  const listedDays = sharedMonthDayList(text, now);
  if (listedDays) return listedDays.length ? { kind: "dates", dates: listedDays } : { kind: "unsupported" };
  const range = resolveRequestedRange(text, now);
  if (range === "unsupported") return { kind: "unsupported" };
  if (range) return { kind: "range", startYmd: range.startYmd, endYmd: range.endYmd };
  const bareDays = explicitDateCandidates(text, now, "roll-forward", true).length ? null : bareDaysOfMonth(text, now);
  if (bareDays && bareDays.length > 1) return { kind: "dates", dates: bareDays };
  const date = resolveRequestedDate(text, now);
  if (date) {
    const around = date.source === "explicit" ? aroundDateWindow(text, date.ymd, now) : null;
    return around ? { kind: "range", startYmd: around[0], endYmd: around[1] } : { kind: "dates", dates: [date.ymd] };
  }
  const months = listedMonthsRange(text, now);
  if (months) return { kind: "range", startYmd: months.startYmd, endYmd: months.endYmd };
  const month = resolveRequestedMonth(text, now);
  return month ? { kind: "month", year: month.year, month: month.month } : null;
}

const MONTH_LIST_SEPARATOR = /\s*(?:,|болон|ба|эсвэл)\s*/iu;
const MONTH_LIST_RE = /(?<![\d./])((?:1[0-2]|0?[1-9])(?:\s*(?:,|болон|ба|эсвэл)\s*(?:1[0-2]|0?[1-9]))+)\s*(?:-?\s*(?:р|дугаар|dugaar|r))?\s*(?:сар|sar)/iu;

/**
 * "1,2,3-р сарын аялал" / "12, 1-р сард" — several months named at once: from the first to the last of them.
 * Only the last was read ("3-р сар"), and a customer asking for January to March got the March dates alone
 * (2026-11-23).
 */
export function listedMonthsRange(text: string, now: Date): RequestedRange | null {
  const match = MONTH_LIST_RE.exec(text);
  if (!match) return null;
  const resolved = match[1].split(MONTH_LIST_SEPARATOR).map((value) => resolveRequestedMonth(`${Number(value)} сар`, now))
    .filter((month): month is RequestedMonth => Boolean(month));
  if (resolved.length < 2) return null;
  const keys = resolved.map((month) => month.year * 12 + month.month - 1).sort((a, b) => a - b);
  const first = keys[0], last = keys[keys.length - 1];
  const pad = (value: number) => String(value).padStart(2, "0");
  const lastDay = new Date(Date.UTC(Math.floor(last / 12), (last % 12) + 1, 0)).getUTCDate();
  const startYmd = `${Math.floor(first / 12)}-${pad((first % 12) + 1)}-01`;
  const endYmd = `${Math.floor(last / 12)}-${pad((last % 12) + 1)}-${pad(lastDay)}`;
  return { startYmd, endYmd, label: rangeLabel(startYmd, endYmd), phrase: `${resolved.map((month) => month.month).join(", ")} сард` };
}

const AROUND_DATE_RE = /\d(?:\s*-?\s*(?:ны|ний|нд|ын|ийн|н|д))?\s*(?:хавьцаа|хавьд|хавиар|хавь|орчим\p{L}*|орчмоор|үеэр|тойро?н?|around|orchim\p{L}*|havi(?:tsaa|tsa|d|ar)?)(?!\p{L})/iu;
const AROUND_DATE_DAYS = 7;

/**
 * "2 сарын 5 хавьцаа" (around Feb 5) is a flexible date, not that one day: a departure a
 * few days off is what the customer is after (Oct 24 shape). A week either side, never
 * before today.
 */
function aroundDateWindow(text: string, ymd: string, now: Date): [string, string] | null {
  if (!AROUND_DATE_RE.test(text)) return null;
  const shift = (days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const today = toYmd(getMongoliaDateParts(now));
  const start = shift(-AROUND_DATE_DAYS);
  return [start < today ? today : start, shift(AROUND_DATE_DAYS)];
}

export function departureMatchesScope(ymd: string, scope: RequestedDepartureScope | null): boolean {
  if (!scope) return true;
  if (scope.kind === "unsupported") return false;
  if (scope.kind === "dates") return scope.dates.includes(ymd);
  if (scope.kind === "range") return ymd >= scope.startYmd && ymd <= scope.endYmd;
  return ymd.startsWith(`${scope.year}-${String(scope.month).padStart(2, "0")}-`);
}

export function parseDepartureDateText(text: string, now = new Date()): string[] {
  return explicitDateCandidates(text, now).map(toYmd);
}

/**
 * Parses a STORED trip departure-date string. Bare month/day means the
 * CURRENT year — a June date read in July is a PAST departure, never next
 * year's. (parseDepartureDateText rolls forward, which is right for user
 * queries but made stale trips look like next-season departures.)
 */
export function parseTripDepartureDateText(text: string, now = new Date()): string[] {
  return explicitDateCandidates(text, now, "current-year").map(toYmd);
}

/**
 * A yearless price-row date ("7 сарын 20") read as its NEAREST occurrence: July read
 * in October is the July that passed, January read in October is the coming one.
 * Rolling every passed day a year ahead sold a left-over summer row as next summer.
 */
export function nearestOccurrenceOfYearless(text: string, now = new Date()): string[] {
  // A date that states its year keeps it.
  if (/(?:^|[^\d])20\d{2}(?:[^\d]|$)/.test(text)) return parseTripDepartureDateText(text, now);
  const today = getMongoliaDateParts(now);
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  return parseTripDepartureDateText(text, now).map((ymd) => {
    const [, month, day] = ymd.split("-").map(Number);
    const options = [today.year - 1, today.year, today.year + 1].filter((year) => isValidDateParts(year, month, day));
    const best = options.sort((a, b) => Math.abs(Date.UTC(a, month - 1, day) - todayUtc) - Math.abs(Date.UTC(b, month - 1, day) - todayUtc))[0] ?? today.year;
    return toYmd({ year: best, month, day });
  });
}

/**
 * A stored map from each departure-date display string to the ISO date it was
 * resolved to AT WRITE TIME (or null for recurring/flexible text with no
 * calendar date). Kept in `extra.departure_dates_resolved`.
 */
export type ResolvedDepartureDate = { text: string; ymd: string | null };

/**
 * Resolves each departure-date string to a STABLE ISO date at WRITE time.
 *
 * Bare month/day rolls forward from the write moment — which is the correct
 * disambiguation: "1 сарын 15" saved in July means next January, and once
 * frozen it will not drift or be re-guessed on later reads. A genuinely stale
 * trip was saved when its date was near-future, so its frozen ISO is now
 * correctly in the past. Recurring/flexible text resolves to ymd=null.
 */
export function resolveDepartureDatesAtWrite(
  dates: string[],
  now = new Date(),
): ResolvedDepartureDate[] {
  return (dates || []).map((text) => {
    const parsed = explicitDateCandidates(String(text || ""), now, "roll-forward").map(toYmd);
    return { text: String(text || ""), ymd: parsed.length > 0 ? parsed[0] : null };
  });
}

/**
 * A departure that already LEFT but was saved afterwards, so write-time
 * roll-forward froze it a year ahead: a date saved five days after it passed
 * became that date NEXT year and kept being quoted as the first departure
 * (seen 2026-09-21). Only when the trip's current season is still running
 * (another date later this year): a genuine next-year series is untouched.
 */
const STALE_ROLL_FORWARD_DAYS = 120;

function isStaleRollForward(ymd: string, resolved: ResolvedDepartureDate[], now: Date): boolean {
  const today = getMongoliaDateParts(now);
  const [year, month, day] = ymd.split("-").map(Number);
  if (year !== today.year + 1 || !isValidDateParts(today.year, month, day)) return false;
  const thisYear = { year: today.year, month, day };
  const todayYmd = toYmd(today);
  if (toYmd(thisYear) >= todayYmd || daysBetween(thisYear, today) > STALE_ROLL_FORWARD_DAYS) return false;
  return resolved.some(
    (entry) => typeof entry?.ymd === "string" && entry.ymd.startsWith(`${today.year}-`) && entry.ymd >= todayYmd,
  );
}

/** Builds a text→ymd lookup from a stored resolved list (ignores blank text). */
function resolvedLookup(
  resolved?: ResolvedDepartureDate[] | null,
  now = new Date(),
): Map<string, string | null> | null {
  if (!Array.isArray(resolved) || resolved.length === 0) return null;
  const map = new Map<string, string | null>();
  for (const entry of resolved) {
    if (entry && typeof entry.text === "string") {
      const ymd = typeof entry.ymd === "string" ? entry.ymd : null;
      // A stale roll-forward is last year's (past) departure, not next year's.
      map.set(entry.text, ymd && isStaleRollForward(ymd, resolved, now) ? `${Number(ymd.slice(0, 4)) - 1}${ymd.slice(4)}` : ymd);
    }
  }
  return map;
}

/**
 * Keeps only departure-date strings that are not verifiably in the past.
 * Per string: no parseable date (recurring/flexible text like "Пүрэв гараг
 * бүр", "аяллын групп бүрдсэн огноогоор") → keep; any parsed date today or
 * later → keep; every parsed date in the past → drop. Keep-if-unsure by
 * design: hiding a real future date is worse than showing a stale one.
 *
 * When a write-time `resolved` map is supplied it is preferred over re-parsing:
 * a frozen ISO never drifts, so a genuine next-season date stays visible. Any
 * date not covered by the map falls back to text parsing, so existing trips
 * with no resolved map behave exactly as before (no regression).
 */
export function filterFutureDepartureDates(
  dates: string[],
  now = new Date(),
  resolved?: ResolvedDepartureDate[] | null,
): string[] {
  const todayYmd = toYmd(getMongoliaDateParts(now));
  const lookup = resolvedLookup(resolved, now);
  // The same departure is often spelled differently in a price group than in
  // the trip's date list ("1 сарын 4" vs "1 сарын 04"). Match those by month
  // and day, so the year the trip froze at write time still applies: a
  // January departure saved in September is NEXT January, and the price
  // groups for it vanished from answers as "already departed".
  const lookupByMonthDay = new Map<string, string>();
  for (const ymd of lookup ? lookup.values() : []) {
    if (typeof ymd === "string" && !lookupByMonthDay.has(ymd.slice(5))) lookupByMonthDay.set(ymd.slice(5), ymd);
  }
  return (dates || []).filter((dateText) => {
    const key = String(dateText || "");
    if (lookup && lookup.has(key)) {
      const ymd = lookup.get(key) ?? null;
      return ymd === null ? true : ymd >= todayYmd;
    }
    const parsed = parseTripDepartureDateText(key, now);
    if (parsed.length === 0) return true;
    return parsed.some((ymd) => (lookupByMonthDay.get(ymd.slice(5)) ?? ymd) >= todayYmd);
  });
}

/**
 * Customer-facing order: recurring/flexible text first ("Ням гараг бүр"), then
 * calendar dates earliest first. The catalog stores dates in entry order and
 * one trip was quoted with its November and December dates first and the
 * soonest (October) departure last and cut off. Never used when writing dates back.
 */
export function sortDepartureDatesForDisplay(
  dates: string[],
  now = new Date(),
  resolved?: ResolvedDepartureDate[] | null,
): string[] {
  const lookup = resolvedLookup(resolved, now);
  const keyOf = (text: string) => {
    const ymd = lookup?.get(text) ?? parseTripDepartureDateText(text, now)[0] ?? null;
    return ymd || "";
  };
  return (dates || [])
    .map((text, index) => ({ text, index, key: keyOf(String(text || "")) }))
    .sort((a, b) => (a.key === b.key ? a.index - b.index : a.key.localeCompare(b.key)))
    .map((entry) => entry.text);
}

export type DepartureDatePruneResult = {
  dates: string[];
  resolved: ResolvedDepartureDate[] | null;
  removedCount: number;
  shouldArchive: boolean;
};

export function prunePastDepartureDates(
  dates: string[],
  now = new Date(),
  resolved?: ResolvedDepartureDate[] | null,
): DepartureDatePruneResult {
  const original = (dates || []).map((date) => String(date || "")).filter(Boolean);
  const futureDates = filterFutureDepartureDates(original, now, resolved);
  const futureSet = new Set(futureDates);
  const nextResolved = Array.isArray(resolved)
    ? resolved.filter((entry) => entry && futureSet.has(entry.text))
    : null;

  return {
    dates: futureDates,
    resolved: nextResolved,
    removedCount: Math.max(0, original.length - futureDates.length),
    shouldArchive: original.length > 0 && futureDates.length === 0,
  };
}

function isDepartureAvailabilityQuestion(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  const explicitlyAsksAvailability =
    /байгаа\s*(?:юу|бол)|байна\s*(?:уу|үү)|(?:bgaa|baigaa|baina)\s*(?:yu|uu|bol)|боломж(?:той)?\s*(?:уу|үү)|available/i.test(normalized);
  // A pure "date + how much?" question belongs to the detailed price path.
  // When the customer explicitly asks BOTH availability and price, however,
  // availability must win first; otherwise an ambiguous destination list eats
  // the exact date (seen live with "11.25-ны ... байгаа юу? Байгаа бол хэд вэ?").
  if (
    /үнэ|үнийн|хэд\s*вэ|хэдээр|(?<!хө)төлбөр|төгрөг|₮|\bmnt\b|\bcny\b|\busd\b/i.test(normalized) &&
    !explicitlyAsksAvailability
  ) {
    return false;
  }

  const hasTravelSignal =
    /аялал|aylal|tour|trip|гар|garah|гарах|явах|yavah|yavaad|yvah|ywah|явж|явъя|явна|ирэх|ireh|departure|өдөр|ognoo|date/.test(
      normalized,
    );
  const hasQuestionSignal =
    /байна|baina|\?|уу|uu|юу|бий|байгаа|бга|бну|bga|bnu|боломж|bolomj|available|гарах|garah|явах|yavah|болж|болох|болно|bolj|boloh|bolno/.test(
      normalized,
    );

  return hasTravelSignal && hasQuestionSignal;
}

// Words that can surround a bare date/month answer without changing it:
// "9-19 nd", "10sar", "11 сард бна уу", "10/10-нд".
const BARE_DATE_FILLER = new Set([
  "nd", "нд", "д", "т", "нь", "ны", "ний", "nii", "ni", "ын", "ийн", "уу", "үү", "юу", "вэ", "бэ", "бна",
  "bna", "bnu", "bnuu", "байна", "байгаа", "bga", "бий", "yu", "uu", "ok", "ок", "эхээр", "сүүлээр",
  "дундуур", "ehend", "suuleer", "эхэнд", "сүүлд", "хооронд", "hoorond", "sard", "сард",
  // «3.31 нд бга гэсэн биздээ»: the customer says the date exists (live 2026-12-16).
  "бгаа", "bgaa", "гэсэн", "биздээ", "бизээ", "bizdee", "шүү", "дээ",
]);

function isBareDateOrMonthMessage(text: string): boolean {
  const rest = text
    .toLowerCase()
    .replace(/\d{1,4}\s*[./-]\s*\d{1,2}(?:\s*[./-]\s*\d{1,4})?/g, " ")
    .replace(/\d{1,2}\s*(?:-?\s*[рr])?\s*(?:сарын|сард|сар|sard|sar(?:iin|in|yn|un)?)/g, " ")
    .replace(/\d+/g, " ")
    .replace(/[^\p{L}\s]/gu, " ")
    .split(/\s+/)
    .filter((word) => word && !BARE_DATE_FILLER.has(word));
  return rest.length === 0;
}

/** Words around a day that only ask whether something leaves then: seats, tickets, "from", "is there" in any spelling. */
const DAY_ASK_WORD = /^(?:суудал\p{L}*|suudal\p{L}*|тасалбар\p{L}*|tasalbar\p{L}*|аял\p{L}*|a[iy]a?l\p{L}*|сул|sul|д|d|b|a|аас|ээс|оос|өөс|наас|нээс|ноос|нөөс|эхл\p{L}*|ehl\p{L}*|өдрүүд\p{L}*|өдөр\p{L}*|udruud\p{L}*|udur|наар|орчим|хавьд|хавьцаа|бай?нн?у+|bai?nn?u+|бн[ау]+|bn[au]+|бга+|bga+|байгаа|baigaa|бий|bii|bhgui|бхгүй|байхгүй|байгаа[юу]+|bgayu|u|y|мэдээлэл|medeelel|авъ?[яь]а?|авий|авии|avii|avya|awii|сонгох|сонгоё|сонголоо|songoh|yal+a?l\p{L}*)$/u;
/** What is asked about the trips of that day: their programme, timetable or fare, and the verbs of showing it. */
const DAY_LIST_WORD = /^(?:хөтөлб\p{L}*|h[uo]t[uo]lb\p{L}*|хуваар\p{L}*|huvaar\p{L}*|ямар|yamar|ve|be|гарах|garah|хар[ъь]?[яй]\p{L}*|харуул\p{L}*|har[iy]\p{L}*|haruul\p{L}*|үз\p{L}*|uz\p{L}*|явуул\p{L}*|yavuul\p{L}*|илгээ\p{L}*|ilgee\p{L}*|өгөөч|ugooch)$/u;
/** The fare, asked beside «аялал» only: a bare «10sar хэд вэ» is the price of the trip in hand, not a search for a day. */
const DAY_PRICE_WORD = /^(?:үнэ\p{L}*|үнийн|une\p{L}*|vne\p{L}*|хэд|hed)$/u;
const TRIP_WORD = /^(?:аял|a[iy]a?l|yal+a?l)/u;
/** «2 сарын эхээр сонирхож байна»: the wish itself (live 12-27: silence). */
const DAY_WISH_WORD = /^(?:сонирхо\p{L}*|sonirho\p{L}*|сонирхдог)$/u;
/** «12/23d suudal bga u», «12.25-наас эхлэх үү», «12 sar 28,29,30 udruud 1sar1,2»: a day and nothing else but the question (silent, live 12-16..18). */
function asksOnlyAboutDays(text: string): boolean {
  const words = text.normalize("NFKC").toLowerCase()
    .replace(/\d{1,2}\s*-?\s*(?:р\s*)?(?:сарын|сард|сар|sard|sar(?:iin|in|yn|un)?)(?!\p{L})/gu, " ").replace(/\d+/g, " ").replace(/[^\p{L}\s]+/gu, " ").split(/\s+/).filter(Boolean);
  const ofTrips = words.some((word) => TRIP_WORD.test(word));
  return words.length > 0 && words.every((word) => BARE_DATE_FILLER.has(word) || DAY_ASK_WORD.test(word) || DAY_LIST_WORD.test(word) || DAY_WISH_WORD.test(word)
    || (ofTrips && DAY_PRICE_WORD.test(word)));
}

/** Going, and who goes: what stands around a day in «1 sariin 3nd yavbal tom hun hed ve». */
const DAY_PARTY_WORD = /^(?:явбал|явахад|явах|явна|явъя|ya?[vw]a?(?:bal|had|ad|h|na|ya)|гарахад|garahad|нэг|neg|хоёр|hoyor|том|tom|хүн\p{L}*|h[uv]n\p{L}*|хүүхэд\p{L}*|huuhed\p{L}*|хүүхд\p{L}*|нярай|нас\p{L}*|nas\p{L}*|we|вэ|бэ|нийт|niit)$/u;

/** A named day and the fare, with no trip or place: the trips leaving that day, each with its fare, are the answer. */
export function asksFareOnDay(text: string, now = new Date()): boolean {
  if (requestedDepartureScope(text, now)?.kind !== "dates") return false;
  const words = text.normalize("NFKC").toLowerCase()
    .replace(/\d{1,2}\s*-?\s*(?:р\s*)?(?:сарын|сард|сар|sard|sar(?:iin|in|yn|un)?)(?!\p{L})/gu, " ").replace(/\d+/g, " ").replace(/[^\p{L}\s]+/gu, " ").split(/\s+/).filter(Boolean);
  return words.some((word) => DAY_PRICE_WORD.test(word))
    && words.every((word) => BARE_DATE_FILLER.has(word) || DAY_ASK_WORD.test(word) || DAY_LIST_WORD.test(word) || DAY_PRICE_WORD.test(word) || DAY_PARTY_WORD.test(word));
}

export function hasDepartureDateAvailabilityIntent(text: string, now = new Date()): boolean {
  const requestedDate = resolveRequestedDate(text, now);
  const requestedMonth = resolveRequestedMonth(text, now);
  const requestedRange = resolveRequestedRange(text, now);
  if (!requestedDate && !requestedMonth && !requestedRange) return Boolean(fromDateOnward(text, now)) && asksOnlyAboutDays(text);
  if (isDepartureAvailabilityQuestion(text)) return true;
  // Unsupported week constraints still belong to the date path, which hands
  // them to staff silently. A price-only question keeps its existing owner.
  if (requestedRange === "unsupported") return !/үнэ|үнийн|хэд\s*вэ|хэдээр|(?<!хө)төлбөр|төгрөг|₮|\bmnt\b|\bcny\b|\busd\b|price|cost/i.test(text);
  // A date or month on its own, typically answering "which departure?" after a
  // trip card ("10sar", "9-19 nd"). It used to reach no fast path and the trip
  // card came back as "✈️ … Энэ аялал шууд нислэгтэй" with no dates at all.
  if (isBareDateOrMonthMessage(text) || asksOnlyAboutDays(text)) return true;
  // «12.10,11 yvaad 16 nd ireh» (live 12-07): a day of leaving and a day of coming back ask for a trip without the word.
  if ((requestedDate || requestedRange) && requestedReturnScope(text, now)) return true;
  if (requestedRange && MONTH_WEEK_RE.test(text)) {
    // A follow-up such as "<month>'s first two weeks, interested" is the
    // customer's departure preference even without the word "trip".
    const rest = text.replace(MONTH_WEEK_RE, " ").replace(/(?:сонирхож|sonirhoj)\s*(?:байна|бна|baina|bna)?/gi, " ");
    if (isBareDateOrMonthMessage(rest)) return true;
  }
  const normalized = text.toLowerCase();
  if (/үнэ|үнийн|хэд\s*вэ|хэдээр|(?<!хө)төлбөр|төгрөг|₮|\bmnt\b|\bcny\b|\busd\b|price|cost/i.test(normalized)) {
    return false;
  }
  const hasTravelOrPriceSignal =
    /\b(?:trip|trips|tour|tours|aylal|travel)\b|\u0430\u044f\u043b\u0430\u043b|\u0430\u044f\u043b\u043b\u0443\u0443\u0434|\u0430\u044f\u043b\u043b\u044b\u043d|\u0430\u044f\u043b\u0430\u0445/i.test(
      normalized,
    )
    // "Sonirhoj bn 12/25nd ywah": interest in going on a day, without the word "trip" (live 12-16: silence).
    || (requestedDate !== null && /(?:сонирхож|sonirhoj|явъя|явна|явмаар|yavna|yawna|yvna|yavah|yawah|yvah|ywah)/u.test(normalized));
  if (requestedDate || requestedRange) return hasTravelOrPriceSignal;
  if (!requestedMonth) return false;

  return hasTravelOrPriceSignal;
}

function formatMoney(value: number | null, currency: string): string {
  if (typeof value !== "number") return "";
  const unit = currency === "MNT" || !currency ? "₮" : currency;
  return `${value.toLocaleString("mn-MN")}${unit}`;
}

function formatCustomerDate(ymd: string): string {
  const [, month, day] = ymd.split("-").map(Number);
  return `${month} сарын ${day}`;
}

/** Adult fare for one departure date; supplied by the pricing layer. */
export type AdultFareOnDate = ((trip: TravelTrip, ymd: string) => number | null) & {
  /** The lowest real adult fare on these departures when none has a single fare (several hotels/packages): said as "from". */
  from?: (trip: TravelTrip, ymds: string[]) => number | null;
};
const baseAdultFare: AdultFareOnDate = (trip) => trip.adult_price;

/** One price, or "min – max" when the listed departures are priced differently. */
function formatFareForDates(trip: TravelTrip, ymds: string[], fareOn: AdultFareOnDate): string {
  const fares = ymds.map((ymd) => fareOn(trip, ymd)).filter((fare): fare is number => typeof fare === "number");
  // No single fare for these dates (several hotels or packages): their lowest real fare as "from", never a price they
  // don't sell at (2026-12-05: the January Hainan list showed one trip with no price at all).
  if (fares.length === 0) {
    const from = fareOn.from?.(trip, ymds);
    return typeof from === "number" && from > 0 ? `${formatMoney(from, trip.currency)}-аас` : "";
  }
  const low = Math.min(...fares);
  const high = Math.max(...fares);
  return low === high
    ? formatMoney(low, trip.currency)
    : `${formatMoney(low, trip.currency)} – ${formatMoney(high, trip.currency)}`;
}

function formatTripSummary(match: DepartureDateMatch, ymd: string, fareOn: AdultFareOnDate): string {
  const { trip } = match;
  const details: string[] = [];
  const adultPrice = formatFareForDates(trip, [ymd], fareOn);
  if (adultPrice) details.push(`том хүн ${adultPrice}`);
  if (typeof trip.seats_left === "number") details.push(`${trip.seats_left} суудал`);

  const suffix = details.length ? ` (${details.join(", ")})` : "";
  return `${trip.route_name}${suffix}`;
}

/**
 * The ISO date(s) a stored trip date text resolves to. Prefers the trip's
 * write-time resolved map (frozen, no drift); falls back to current-year text
 * parsing when the map has no entry (existing trips behave exactly as before).
 */
function tripDateYmds(trip: TravelTrip, dateText: string, now: Date): string[] {
  const resolved = ((trip.extra || {}) as Record<string, unknown>)
    .departure_dates_resolved as ResolvedDepartureDate[] | undefined;
  const lookup = resolvedLookup(resolved, now);
  if (lookup && lookup.has(dateText)) {
    const ymd = lookup.get(dateText);
    return ymd ? [ymd] : [];
  }
  return parseTripDepartureDateText(dateText, now);
}

/**
 * Does the trip still depart in this calendar month (today or later)? Weekly
 * and flexible schedules ("Ням гараг бүр", "групп бүрдсэн огноогоор") run in
 * every month.
 */
export function tripDepartsInMonth(trip: TravelTrip, month: number, now = new Date()): boolean {
  const todayYmd = toYmd(getMongoliaDateParts(now));
  for (const dateText of trip.departure_dates || []) {
    const ymds = tripDateYmds(trip, dateText, now);
    if (ymds.some((ymd) => ymd >= todayYmd && Number(ymd.slice(5, 7)) === month)) return true;
    if (ymds.length === 0 && dateText.trim() && !/\d/.test(dateText)) return true;
  }
  return false;
}

const MN_WEEKDAY_PATTERNS: Array<{ day: number; pattern: RegExp }> = [
  { day: 0, pattern: /ням/i },
  { day: 1, pattern: /даваа/i },
  { day: 2, pattern: /мягмар/i },
  { day: 3, pattern: /лхагва/i },
  { day: 4, pattern: /пүрэв/i },
  { day: 5, pattern: /баасан/i },
  { day: 6, pattern: /бямба/i },
];

/** The open departures the website holds for a weekly schedule ("Ням гараг бүр"); null when it holds none of its dates. */
function weeklyWebsiteDates(trip: TravelTrip, dateText: string, now: Date): string[] | null {
  const weekdays = /\d/.test(dateText) ? [] : MN_WEEKDAY_PATTERNS.filter((weekday) => weekday.pattern.test(dateText)).map((weekday) => weekday.day);
  const today = toYmd(getMongoliaDateParts(now));
  const rows = departureAvailability(trip).filter((row) => row.date >= today && weekdays.includes(new Date(`${row.date}T00:00:00Z`).getUTCDay()));
  return rows.length ? rows.filter((row) => !departureIsClosed(row)).map((row) => row.date).sort() : null;
}

/**
 * A stored date text as the days it can be listed under. A weekly schedule has no calendar date of its own, so the trip was
 * missing from every list of a day, a range or a month, and a customer who named its place and day was answered about the
 * only trip with that day written out: one merely passing through the place (live 12-20). The website's dates say when it runs.
 */
function listedYmds(trip: TravelTrip, dateText: string, now: Date): string[] {
  const ymds = tripDateYmds(trip, dateText, now);
  return ymds.length ? ymds : weeklyWebsiteDates(trip, dateText, now) ?? [];
}

/** Does a weekly schedule run on this month and day, the next time it comes? False for a trip without one. */
export function weeklyScheduleRunsOn(trip: TravelTrip, date: { month: number; day: number }, now = new Date()): boolean {
  const today = toYmd(getMongoliaDateParts(now));
  const asked = `${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
  const year = Number(today.slice(0, 4));
  const ymd = `${`${year}-${asked}` >= today ? year : year + 1}-${asked}`;
  const weekday = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  return (trip.departure_dates || []).some((text) => !/\d/.test(text) && MN_WEEKDAY_PATTERNS.some((day) => day.day === weekday && day.pattern.test(text))
    && (weeklyWebsiteDates(trip, text, now)?.includes(ymd) ?? true));
}

/**
 * Does this trip depart on the requested date? Understands all three shapes a
 * stored departure can take:
 *   - explicit dates ("8 сарын 24") — month+day equality, year-agnostic so a
 *     roll-forward-parsed customer query still matches a current-year record;
 *   - weekly recurrences ("Даваа гариг болгон") — weekday equality;
 *   - fully flexible text ("аяллын групп бүрдсэн огноогоор") — matches any
 *     date, since the group departs whenever it fills.
 * Used to narrow a pending clarification when the customer answers with a
 * date instead of a trip name.
 */
export function tripMatchesRequestedDate(
  trip: TravelTrip,
  requestedYmd: string,
  now = new Date(),
): boolean {
  const requested = new Date(`${requestedYmd}T00:00:00`);
  if (Number.isNaN(requested.getTime())) return false;
  for (const dateText of trip.departure_dates || []) {
    const ymds = tripDateYmds(trip, dateText, now);
    if (ymds.includes(requestedYmd)) return true;
    if (ymds.length === 0 && !/\d/.test(dateText)) {
      // Every weekday named counts: "Пүрэв, Ням гариг" is Thursdays AND
      // Sundays (only the first one found used to be checked).
      const weekdays = MN_WEEKDAY_PATTERNS.filter((w) => w.pattern.test(dateText));
      if (weekdays.length === 0) return true; // flexible schedule — any date works
      if (weekdays.some((w) => requested.getDay() === w.day)) return true;
    }
  }
  return false;
}

/**
 * "<name> аялал", without doubling the word when the route name already ends
 * in it — most route names in the catalog already end in "аялал".
 */
function tripPhrase(trip: TravelTrip): string {
  const name = (trip.route_name || "").trim();
  return /аялал\S*$/i.test(name) ? name : `${name} аялал`;
}

/**
 * Departure text that carries no concrete calendar date — "Баасан гариг
 * болгон", "Өдөр бүр", "аяллын групп бүрдсэн огноогоор". These never produce a
 * ymd, so a trip that only has them looks like it has no departures at all.
 */
function recurringScheduleTexts(trip: TravelTrip, now: Date): string[] {
  return (trip.departure_dates || []).filter(
    (dateText) => tripDateYmds(trip, dateText, now).length === 0 && dateText.trim().length > 0,
  );
}

function findDepartureMatches(
  trips: TravelTrip[],
  requestedYmd: string,
  now = new Date(),
): DepartureDateMatch[] {
  const matches: DepartureDateMatch[] = [];
  for (const trip of trips) {
    if (trip.status !== "active") continue;
    for (const dateText of trip.departure_dates || []) {
      // Trip-date semantics: a stored "3 сарын 8" is THIS March. With
      // roll-forward parsing a stale spring trip matched next year's date.
      const parsedDates = listedYmds(trip, dateText, now);
      if (!parsedDates.includes(requestedYmd)) continue;
      matches.push({ trip, matchedDateText: dateText });
      break;
    }
  }
  return matches;
}

function findUpcomingDepartures(
  trips: TravelTrip[],
  afterYmd: string,
  now = new Date(),
): Array<{ ymd: string; trip: TravelTrip }> {
  const upcoming: Array<{ ymd: string; trip: TravelTrip }> = [];
  const seen = new Set<string>();

  for (const trip of trips) {
    if (trip.status !== "active") continue;
    for (const dateText of trip.departure_dates || []) {
      for (const ymd of listedYmds(trip, dateText, now)) {
        if (ymd < afterYmd) continue;
        const key = `${ymd}:${trip.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        upcoming.push({ ymd, trip });
      }
    }
  }

  return upcoming.sort((a, b) => a.ymd.localeCompare(b.ymd)).slice(0, 5);
}

function findMonthDepartures(
  trips: TravelTrip[],
  requested: RequestedMonth,
  now = new Date(),
): Array<{ ymd: string; trip: TravelTrip }> {
  const monthPrefix = `${requested.year}-${String(requested.month).padStart(2, "0")}-`;
  const todayYmd = toYmd(getMongoliaDateParts(now));
  const matches: Array<{ ymd: string; trip: TravelTrip }> = [];
  const seen = new Set<string>();

  for (const trip of trips) {
    if (trip.status !== "active") continue;
    for (const dateText of trip.departure_dates || []) {
      for (const ymd of listedYmds(trip, dateText, now)) {
        if (!ymd.startsWith(monthPrefix) || ymd < todayYmd) continue;
        const key = `${ymd}:${trip.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        matches.push({ ymd, trip });
      }
    }
  }

  return matches.sort((a, b) => a.ymd.localeCompare(b.ymd));
}

// "10 сарын 20-27 хооронд": a day range inside one month. Only the first day
// used to be looked at, so a customer asking about Oct 20-27 was answered for
// Oct 20 alone.
const DATE_RANGE_RE = /(\d{1,2})\s*(?:-?р\s*)?сар(?:ын)?\s*(\d{1,2})\s*[-–—]\s*(\d{1,2})(?!\d)/i;

// "1/4-5нд": a compact same-month range common in Messenger. Keep this
// separate from ordinary M/D parsing so "11-13 хүн" remains a head count.
const COMPACT_DATE_RANGE_RE = /(?<![\d./-])(\d{1,2})[./](\d{1,2})\s*[-–—]\s*(\d{1,2})(?:\s*-?\s*(?:ны|ний|нд|д))?(?![\d./])/i;

// "9.30-10.20", "10/28 - 11/3": a window across months. The single-date
// parser can't read these at all (its lookarounds reject a date glued to a
// dash), so "9.30-10.20ний хооронд … аялал байгаа юу" got no date answer.
const CROSS_MONTH_RANGE_RE = /(?<![\d./-])(\d{1,2})[./](\d{1,2})\s*[-–—]\s*(\d{1,2})[./](\d{1,2})(?![\d./])/;

// "11/1-ээс 11/6", "11/1-ээс 6 хүртэл": "from <date> to <date>". The first date is
// glued to the "-ээс" ending, which the single-date parser rejects on purpose, so
// only the second date was seen and "trips from the 1st to the 6th" was answered
// with the one trip leaving on the 6th (2026-10-16).
const FROM_TO_RANGE_RE = /(?<![\d./-])(\d{1,2})[./](\d{1,2})\s*-?\s*(?:ээс|аас|оос|өөс|ees|aas|oos)\s+(?:(\d{1,2})[./])?(\d{1,2})(?![\d./])/i;

// "9 сарын сүүлээр 10 сарын эхээр": parts of a month, in customer words.
const MONTH_PART_RE =
  /(\d{1,2})\s*(?:-?\s*[рr])?\s*(?:сарын|сар|sari{1,2}n|sar)\s*(эх\S*|ehe\S*|ehn\S*|дунд\S*|dund\S*|сүүл\S*|su{1,2}l\S*)/gi;
const MAX_WINDOW_DAYS = 62;

/** `phrase` names a holiday window in customer words ("Цагаан сарын үеэр (…)"); used instead of "<label>-ны хооронд". */
type RequestedRange = { startYmd: string; endYmd: string; label: string; phrase?: string };

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function rangeLabel(startYmd: string, endYmd: string): string {
  const [, sm, sd] = startYmd.split("-").map(Number);
  const [, em, ed] = endYmd.split("-").map(Number);
  return sm === em ? `${sm} сарын ${sd}–${ed}` : `${sm} сарын ${sd} – ${em} сарын ${ed}`;
}

function buildRange(startYmd: string, endYmd: string): RequestedRange | null {
  if (endYmd <= startYmd) return null;
  const days = (Date.parse(`${endYmd}T00:00:00Z`) - Date.parse(`${startYmd}T00:00:00Z`)) / 86_400_000;
  if (days > MAX_WINDOW_DAYS) return null;
  return { startYmd, endYmd, label: rangeLabel(startYmd, endYmd) };
}

export function resolveRequestedRange(text: string, now: Date): RequestedRange | "unsupported" | null {
  // «12-25-1-3» is 25 December to 3 January, typed with one mark for everything (12-14: silence).
  const normalized = typedDateShapes(latinMonthWordsAsDigits(text.normalize("NFKC")))
    .replace(/(?<![\d./-])(1[0-2]|0?[1-9])-(3[01]|[12]\d|0?[1-9])-(1[0-2]|0?[1-9])-(3[01]|[12]\d|0?[1-9])(?![\d./-])/g, "$1.$2-$3.$4");
  // The calendar bounds of "at the end of the year" are not established by
  // the customer's words. Never silently replace that preference with any
  // upcoming date, or invent a month on the customer's behalf.
  if (/(?:оны|жилийн|onii|jiliin)\s*(?:сүүл\p{L}*|suul\p{L}*)|(?:end\s+of\s+(?:the\s+)?year|year[ -]?end)/iu.test(normalized)) return "unsupported";
  if (sharedMonthDayList(normalized, now)) return null;
  // «Оны өмнө аялал бнуу», «onii umnuh aylal» (live 12-25, twice): from today to the last day of the year. Only near
  // its end; «5 оны өмнө» is five years ago.
  const today = getMongoliaDateParts(now);
  if (today.month >= 10 && BEFORE_NEW_YEAR_RE.test(normalized)) return buildRange(toYmd(today), `${today.year}-12-31`);
  const weekPattern = new RegExp(MONTH_WEEK_RE.source, `${MONTH_WEEK_RE.flags}g`);
  const weeks = Array.from(normalized.matchAll(weekPattern));
  const week = weeks[0];
  if (week) {
    const rest = normalized.replace(weekPattern, " ");
    // Never select just the first window, or broaden an excluded week to the
    // generic month-beginning window below. Compound constraints need staff.
    const negated = /(?:^|[^\p{L}])(?:биш(?:ээ)?|бус(?:ад)?|үгүй|оронд|bish|bishee|bus|ugui|not|except|instead)(?!\p{L})|явахгүй|явж\s*чадахгүй|амжихгүй|тохирохгүй|боломжгүй|yavahgui|bolomjgui|эс\s+тооцвол/iu.test(normalized);
    const anotherDate = /\d{1,2}\s*(?:-?\s*[рr])?\s*(?:сарын|сард|сар|sard|sar(?:iin|in|yn|un)?)|\d{1,2}\s*[./-]\s*\d{1,2}|\d{1,2}\s*-?\s*(?:наас|нээс|ны|ний|нд)|(?:эхний|сүүлийн|сүүлчийн|дараагийн|ирэх|энэ|ehnii|suuliin|daraagiin|ireh|ene|\d\s*(?:дахь|дэх|дугаар))\s+(?:\d{1,2}\s+)?(?:7|долоо|doloo)\s*(?:хоног|honog)/iu.test(rest);
    if (weeks.length > 1 || negated || anotherDate) return "unsupported";
    const today = getMongoliaDateParts(now);
    const month = Number(week[2]);
    const year = week[1] ? Number(week[1]) : month < today.month ? today.year + 1 : today.year;
    if (!isValidDateParts(year, month, 1)) return "unsupported";
    const monthEnd = lastDayOfMonth(year, month);
    const count = Number(week[4] || 1);
    const ordinal = Number(week[5] || 0);
    if (count < 1 || count > 4 || (week[5] && (ordinal < 1 || ordinal > 4))) return "unsupported";
    const fromEnd = /^(?:сүүл|suul)/i.test(week[3] || "");
    const startDay = ordinal ? (ordinal - 1) * 7 + 1 : fromEnd ? Math.max(1, monthEnd - count * 7 + 1) : 1;
    const endDay = ordinal ? Math.min(ordinal * 7, monthEnd) : fromEnd ? monthEnd : Math.min(count * 7, monthEnd);
    return buildRange(toYmd({ year, month, day: startDay }), toYmd({ year, month, day: endDay }));
  }
  const sameMonth = DATE_RANGE_RE.exec(normalized);
  if (sameMonth) {
    const month = Number(sameMonth[1]);
    const startDay = Number(sameMonth[2]);
    const endDay = Number(sameMonth[3]);
    if (month < 1 || month > 12 || startDay < 1 || endDay <= startDay || endDay > 31) return null;
    const start = resolveRequestedDate(`${month} сарын ${startDay}`, now);
    if (!start) return null;
    const [year, monthPart] = start.ymd.split("-");
    return buildRange(start.ymd, `${year}-${monthPart}-${String(endDay).padStart(2, "0")}`);
  }
  const compactSameMonth = COMPACT_DATE_RANGE_RE.exec(normalized);
  if (compactSameMonth) {
    const month = Number(compactSameMonth[1]);
    const startDay = Number(compactSameMonth[2]);
    const endDay = Number(compactSameMonth[3]);
    if (month < 1 || month > 12 || startDay < 1 || endDay <= startDay || endDay > 31) return null;
    const start = resolveRequestedDate(`${month} сарын ${startDay}`, now);
    if (!start) return null;
    const [year, monthPart] = start.ymd.split("-");
    return buildRange(start.ymd, `${year}-${monthPart}-${String(endDay).padStart(2, "0")}`);
  }
  const fromTo = FROM_TO_RANGE_RE.exec(normalized);
  if (fromTo) {
    const start = resolveRequestedDate(`${fromTo[1]} сарын ${fromTo[2]}`, now);
    const end = resolveRequestedDate(`${fromTo[3] || fromTo[1]} сарын ${fromTo[4]}`, now);
    if (start && end) {
      const range = buildRange(start.ymd, end.ymd);
      if (range) return range;
    }
  }
  const crossMonth = CROSS_MONTH_RANGE_RE.exec(normalized);
  if (crossMonth) {
    const start = resolveRequestedDate(`${crossMonth[1]} сарын ${crossMonth[2]}`, now);
    const end = resolveRequestedDate(`${crossMonth[3]} сарын ${crossMonth[4]}`, now);
    if (start && end) return buildRange(start.ymd, end.ymd);
  }
  // Two separate dates ("10/28 11/3", "10 сарын 28-аас 11 сарын 3 хүртэл").
  const dates = explicitDateCandidates(normalized, now, "roll-forward", true).map(toYmd).sort();
  if (dates.length >= 2) return buildRange(dates[0], dates[dates.length - 1]);
  const parts = Array.from(normalized.matchAll(MONTH_PART_RE));
  if (parts.length > 0) {
    const today = getMongoliaDateParts(now);
    const bounds = parts.flatMap((part) => {
      const month = Number(part[1]);
      if (month < 1 || month > 12) return [];
      const year = month < today.month ? today.year + 1 : today.year;
      const word = part[2].toLowerCase();
      const [from, to] = /^(эх|ehe|ehn)/.test(word)
        ? [1, 10]
        : /^(дунд|dund)/.test(word)
          ? [10, 20]
          : [20, lastDayOfMonth(year, month)];
      const ymd = (day: number) => toYmd({ year, month, day });
      return [ymd(from), ymd(to)];
    }).sort();
    if (bounds.length > 0) return buildRange(bounds[0], bounds[bounds.length - 1]);
  }
  // "Цагаан сарын үеэр", "наадмаар", "шинэ жилийн дараа": the holiday's real dates, as a window
  // (holidayCalendar.ts). A month the customer typed ("2 сард") is that month, never a holiday.
  if (dates.length === 0 && !/\d{1,2}\s*(?:-?\s*[рr])?\s*(?:сарын|сард|сар|sard|sar(?:iin|in|yn|un)?)(?!\p{L})/iu.test(normalized)) {
    const holiday = resolveHoliday(normalized, now);
    // Dates not published for that year: never a guess.
    if (holiday?.status === "unknown") return "unsupported";
    if (holiday?.status === "resolved") {
      const [startYmd, endYmd] = holiday.window;
      return { startYmd, endYmd, label: rangeLabel(startYmd, endYmd), phrase: holiday.phrase };
    }
  }
  return null;
}

/**
 * True when the message gives a span of departure dates ("11/1-ээс 11/6", "10 сарын 20-27",
 * "11 сарын эхээр"). Used to let "send the programmes of trips from <date> to <date>" — no
 * trip named — be answered with the trips leaving in that window instead of silence.
 */
export function requestsDateWindow(text: string, now = new Date()): boolean {
  return resolveRequestedRange(text, now) !== null;
}

/** Week-specific constraints are handled by the date path, never a whole-month list. */
export function hasCalendarWeekWindow(text: string): boolean {
  return MONTH_WEEK_RE.test(text.normalize("NFKC"));
}

/** A partial interpretation of these constraints would answer a different question. */
export function hasUnsupportedCalendarWeekWindow(text: string, now = new Date()): boolean {
  return resolveRequestedRange(text, now) === "unsupported";
}

function findRangeDepartures(
  trips: TravelTrip[],
  startYmd: string,
  endYmd: string,
  now: Date,
): Array<{ ymd: string; trip: TravelTrip }> {
  const todayYmd = toYmd(getMongoliaDateParts(now));
  const matches: Array<{ ymd: string; trip: TravelTrip }> = [];
  const seen = new Set<string>();
  for (const trip of trips) {
    if (trip.status !== "active") continue;
    for (const dateText of trip.departure_dates || []) {
      for (const ymd of listedYmds(trip, dateText, now)) {
        if (ymd < startYmd || ymd > endYmd || ymd < todayYmd) continue;
        const key = `${ymd}:${trip.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        matches.push({ ymd, trip });
      }
    }
  }
  return matches.sort((a, b) => a.ymd.localeCompare(b.ymd));
}

function formatMonthDepartureOptions(
  matches: Array<{ ymd: string; trip: TravelTrip }>,
  fareOn: AdultFareOnDate,
): string {
  const byTrip = new Map<string, { trip: TravelTrip; dates: string[]; ymds: string[] }>();
  for (const match of matches) {
    const existing = byTrip.get(match.trip.id) || { trip: match.trip, dates: [], ymds: [] };
    existing.dates.push(formatCustomerDate(match.ymd));
    existing.ymds.push(match.ymd);
    byTrip.set(match.trip.id, existing);
  }

  return Array.from(byTrip.values())
    .slice(0, 5)
    .map(({ trip, dates, ymds }) => {
      const price = formatFareForDates(trip, ymds.slice(0, 5), fareOn);
      const lines = [
        `• ${trip.route_name}`,
        `  📅 ${dates.slice(0, 5).join(", ")}`,
      ];
      if (price) lines.push(`  💰 Том хүн ${price}`);
      return lines.join("\n");
    })
    .join("\n\n");
}

export function buildTemporalPromptContext(userText: string, now = new Date()): string {
  const today = getMongoliaDateParts(now);
  const tomorrow = addDays(today, 1);
  const dayAfterTomorrow = addDays(today, 2);
  const requested = resolveRequestedDate(userText, now);

  const lines = [
    `Current date in ${MONGOLIA_TIME_ZONE}: ${toYmd(today)}.`,
    `"маргааш" / "margaash" / "tomorrow" means ${toYmd(tomorrow)}.`,
    `"нөгөөдөр" / "nuguudur" means ${toYmd(dayAfterTomorrow)}.`,
  ];
  if (requested) {
    lines.push(`The user's requested date resolves to ${requested.ymd}.`);
  }
  // A holiday named ("цагаан сарын үеэр"): its real dates, so the model never guesses them.
  const holiday = holidayPromptLine(userText, now);
  if (holiday) lines.push(holiday);
  return lines.join(" ");
}

/** How many days off the asked plan (leaving earlier or later, coming back later) a near alternative may be. */
const LEAVE_RETURN_NEAR_DAYS = 3;
const LEAVE_RETURN_MAX_ROWS = 3;

function dayDiff(fromYmd: string, toYmdValue: string): number {
  return Math.round((Date.parse(`${toYmdValue}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / 86_400_000);
}

function everyDay(startYmd: string, endYmd: string): string[] {
  const days: string[] = [];
  for (let ymd = startYmd; ymd <= endYmd; ymd = shiftYmd(ymd, 1)) days.push(ymd);
  return days;
}

/** The days the trip must come back in: «25 нд ирэх» is back BY the 25th, «1 сарын эхээр буцдаг» a window. */
function returnWindow(scope: RequestedDepartureScope | null): { start: string | null; end: string } | null {
  if (!scope || scope.kind === "unsupported") return null;
  if (scope.kind === "dates") return scope.dates.length ? { start: null, end: [...scope.dates].sort().at(-1)! } : null;
  if (scope.kind === "range") return { start: scope.startYmd, end: scope.endYmd };
  const month = String(scope.month).padStart(2, "0");
  return { start: `${scope.year}-${month}-01`, end: `${scope.year}-${month}-${String(lastDayOfMonth(scope.year, scope.month)).padStart(2, "0")}` };
}

type LeaveReturnRow = { trip: TravelTrip; dep: string; ret: string };

/** travelFastPathsPricing AMBIGUOUS_REPLY_MARKER (not imported: that module imports this one). */
const TRIP_CHOICE_QUESTION = "Аль аяллыг нь сонирхож байна вэ?";

/** `number`: the row's place in a list the customer picks from by number; else a «•» row. */
function leaveReturnRow(row: LeaveReturnRow, fareOn: AdultFareOnDate, number?: number): string {
  const price = formatFareForDates(row.trip, [row.dep], fareOn);
  const lines = [`${number ? `${number}.` : "•"} ${row.trip.route_name}`, `  📅 ${formatCustomerDate(row.dep)} гараад ${formatCustomerDate(row.ret)}-нд ирнэ`];
  if (price) lines.push(`  💰 Том хүн ${price}`);
  return lines.join("\n");
}

/**
 * «12/20 гараад 25 нд ирэх аялал байна уу» (live 12-07): leave on that day AND be back by the other. The trips that fit,
 * each with its day of coming back; when none does, the closest real ones (a few days off) said as such; else REFER.
 * Null hands the question back to the plain departure answer (a named trip with only a weekly or flexible schedule).
 */
function leaveReturnReply(input: {
  leaveYmds: string[]; back: { start: string | null; end: string }; trips: TravelTrip[]; focusTrip: TravelTrip | null; fareOn: AdultFareOnDate; now: Date;
}): string | null {
  const { leaveYmds, back, fareOn, now } = input;
  const todayYmd = toYmd(getMongoliaDateParts(now));
  const rows: LeaveReturnRow[] = [];
  for (const trip of input.trips) {
    if (trip.status !== "active") continue;
    const deps = new Set((trip.departure_dates || []).flatMap((dateText) => tripDateYmds(trip, dateText, now)));
    for (const dep of [...deps].sort()) {
      if (dep < todayYmd) continue;
      const ret = tripReturnYmd(trip, dep);
      // The day of coming back is said only when the trip's length is known.
      if (ret && ret >= dep) rows.push({ trip, dep, ret });
    }
  }
  if (input.focusTrip && !rows.length) return null;
  const focus = Boolean(input.focusTrip);
  const perTrip = (list: LeaveReturnRow[], better: (a: LeaveReturnRow, b: LeaveReturnRow) => boolean) => {
    // One row per trip; about one named trip, one per departure of it.
    const byTrip = new Map<string, LeaveReturnRow>();
    for (const row of list) {
      const key = focus ? row.dep : row.trip.id;
      const kept = byTrip.get(key);
      if (!kept || better(row, kept)) byTrip.set(key, row);
    }
    return [...byTrip.values()];
  };

  const fits = perTrip(rows.filter((row) => leaveYmds.includes(row.dep) && row.ret <= back.end && (!back.start || row.ret >= back.start)),
    (a, b) => a.ret > b.ret || (a.ret === b.ret && a.dep < b.dep))
    .sort((a, b) => a.dep.localeCompare(b.dep) || b.ret.localeCompare(a.ret));
  // Several trips are a list the customer picks from by number (review 12-11: «1» under «•» rows got silence).
  const rowsOf = (list: LeaveReturnRow[]) => {
    const numbered = !focus && list.length > 1;
    return { text: list.map((row, index) => leaveReturnRow(row, fareOn, numbered ? index + 1 : undefined)).join("\n\n"),
      ask: numbered ? `\n\n${TRIP_CHOICE_QUESTION} Дугаарыг нь бичээрэй 😊` : "" };
  };
  if (fits.length) {
    const more = fits.length > LEAVE_RETURN_MAX_ROWS ? `\n\nӨөр ${fits.length - LEAVE_RETURN_MAX_ROWS} сонголт бий.` : "";
    const shown = rowsOf(fits.slice(0, LEAVE_RETURN_MAX_ROWS));
    return `${focus ? "Тийм ээ, тохирно 😊" : "Тийм ээ, тохирох аялал байна 😊"}\n\n${shown.text}${more}${shown.ask}`;
  }

  const depDistance = (dep: string) => Math.min(...leaveYmds.map((leave) => Math.abs(dayDiff(leave, dep))));
  const offBy = (row: LeaveReturnRow) => depDistance(row.dep) + Math.max(0, dayDiff(back.end, row.ret))
    + (back.start ? Math.max(0, dayDiff(row.ret, back.start)) : 0);
  const near = perTrip(rows.filter((row) => offBy(row) <= LEAVE_RETURN_NEAR_DAYS), (a, b) => offBy(a) < offBy(b))
    .sort((a, b) => offBy(a) - offBy(b) || depDistance(a.dep) - depDistance(b.dep) || a.dep.localeCompare(b.dep))
    .slice(0, LEAVE_RETURN_MAX_ROWS);
  if (!near.length) return "REFER";
  const shown = rowsOf(near);
  const head = focus ? "Яг таарах гаралт байхгүй байна. Ойролцоо гаралтууд:" : "Яг таарах аялал байхгүй байна. Ойролцоо хувилбарууд:";
  // No «a consultant will help» line: the phone line under every answer already says a consultant will call.
  return `${head}\n\n${shown.text}${shown.ask}`;
}

export function buildDepartureDateAvailabilityReply(input: {
  userText: string;
  trips: TravelTrip[];
  now?: Date;
  /**
   * The trip the customer actually named, when the message resolves to exactly
   * one. Without it this builder answers catalog-wide, so "<аялал> 8 сарын
   * 20-нд явах уу?" replied "Тийм ээ, 8 сарын 20-нд гарах аялал байна" and
   * listed four OTHER tours — a yes to a question about a trip that does not
   * run that day. When set, the answer is about this trip and nothing else.
   */
  focusTrip?: TravelTrip | null;
  /** Per-departure adult fare (price groups); defaults to the trip's base fare. */
  adultFareOn?: AdultFareOnDate;
}): string | null {
  const now = input.now || new Date();
  const fareOn = input.adultFareOn || baseAdultFare;
  // "12/30-нд явж 1 сарын эхээр буцдаг": the day of leaving answers it, not the days of coming back.
  const userText = splitReturnClause(input.userText)?.departureText ?? input.userText;
  const requested = resolveRequestedDate(userText, now);
  // «… yvaad 16 nd ireh»: the day of coming back is what makes it a trip ask (the leaving clause alone names no trip).
  if (!asksFareOnDay(input.userText, now) && !hasDepartureDateAvailabilityIntent(userText, now) && !hasDepartureDateAvailabilityIntent(input.userText, now)) return null;
  const focusTrip = input.focusTrip && input.focusTrip.status === "active" ? input.focusTrip : null;
  const scopedTrips = focusTrip ? [focusTrip] : input.trips;

  const todayYmd = toYmd(getMongoliaDateParts(now));
  // "<when> гарахгүй" must always say WHEN it does leave — the bare "not in
  // October, ask an advisor" left customers with no dates at all.
  const nearestAfterMiss = (label: string, fromYmd: string): string | null => {
    const upcoming = findUpcomingDepartures(scopedTrips, fromYmd < todayYmd ? todayYmd : fromYmd, now);
    const fallback = upcoming.length > 0 ? upcoming : findUpcomingDepartures(scopedTrips, todayYmd, now);
    if (focusTrip) {
      if (fallback.length > 0) {
        const options = fallback.map(({ ymd }) => `• ${formatCustomerDate(ymd)}`).join("\n");
        return `${tripPhrase(focusTrip)} ${label} гарахгүй байна. Гарах өдрүүд нь:\n\n${options}`;
      }
      const recurring = recurringScheduleTexts(focusTrip, now);
      if (recurring.length > 0) {
        return `${tripPhrase(focusTrip)} тогтмол хуваарьтай гардаг: ${recurring.join(", ")}. Тохирох огноог аяллын зөвлөх баталгаажуулж өгнө 🙌`;
      }
      return `${tripPhrase(focusTrip)} ${label} гарахаар төлөвлөгдөөгүй байна. Аяллын зөвлөх тодруулж өгөх боломжтой 🙌`;
    }
    if (fallback.length === 0) return null;
    const options = fallback
      .map(({ ymd, trip }) => `• ${formatCustomerDate(ymd)} — ${trip.route_name}`)
      .join("\n");
    // Worded so the no-data guard ("гарах аялал алга байна") does not mistake
    // this complete answer for a dead end: "4 сард ямар аялал гардаг вэ" used
    // to go silent and pause the bot. Nothing after the requested month at all
    // means that season's schedule is simply not out yet — say that.
    if (upcoming.length === 0) {
      return `${label} гарах аяллын хуваарь одоогоор гараагүй байна 🙏 Хамгийн ойрхон гарах аяллууд:\n\n${options}`;
    }
    return `${label} гарах аялал одоогоор байхгүй байна. Дараа нь гарах аяллууд:\n\n${options}`;
  };

  // «2 сарын 8 наас хойш» is every departure from that day, not the days around it (live 12-15: silence).
  const onward = fromDateOnward(userText, now);
  const range = onward?.kind === "range"
    ? { startYmd: onward.startYmd, endYmd: onward.endYmd, label: "", phrase: `${formatCustomerDate(onward.startYmd)}-аас хойш` }
    : resolveRequestedRange(userText, now) ?? listedMonthsRange(userText, now);
  if (range === "unsupported") return "REFER";
  const bareDays = explicitDateCandidates(userText, now, "roll-forward", true).length ? null : bareDaysOfMonth(userText, now);
  const listedDays = sharedMonthDayList(userText, now) ?? (bareDays && bareDays.length > 1 ? bareDays : null);
  // «12.10,11 yvaad 16 nd ireh», «12/20 гараад 25 нд ирэх»: leave on one of these days and be back by the other. Every
  // trip leaving those days was listed and the day of coming back ignored (live 12-07: a 9-day trip for "back on the 25th").
  const leaveYmds = listedDays?.length ? listedDays
    : range && dayDiff(range.startYmd, range.endYmd) <= 6 ? everyDay(range.startYmd, range.endYmd)
      : !range && requested ? [requested.ymd] : null;
  if (leaveYmds?.length && splitReturnClause(input.userText)) {
    const firstLeave = [...leaveYmds].sort()[0];
    const back = returnWindow(requestedReturnScope(input.userText, now, firstLeave));
    if (back && back.end >= firstLeave) {
      const answer = leaveReturnReply({ leaveYmds, back, trips: scopedTrips, focusTrip, fareOn, now });
      if (answer) return answer;
    }
  }
  if (listedDays) {
    if (!listedDays.length) return "REFER";
    const matches = listedDays.flatMap(ymd => findDepartureMatches(scopedTrips, ymd, now).map(match => ({ ymd, trip: match.trip })));
    if (!matches.length) return "REFER";
    return `Эдгээр өдрүүдэд гарах аяллууд:\n\n${formatMonthDepartureOptions(matches, fareOn)}`;
  }
  if (range) {
    const rangeMatches = findRangeDepartures(scopedTrips, range.startYmd, range.endYmd, now);
    const when = range.phrase ?? `${range.label}-ны хооронд`;
    if (rangeMatches.length > 0) {
      const intro = focusTrip
        ? `Тийм ээ, ${tripPhrase(focusTrip)} ${when} гарна 😊`
        : `Тийм ээ, ${when} гарах аяллууд байна 😊`;
      return `${intro}\n\n${formatMonthDepartureOptions(rangeMatches, fareOn)}`;
    }
    return nearestAfterMiss(when, range.startYmd) ?? "REFER";
  }

  if (!requested) {
    const requestedMonth = resolveRequestedMonth(userText, now);
    if (!requestedMonth) return null;
    const monthMatches = findMonthDepartures(scopedTrips, requestedMonth, now);
    if (monthMatches.length === 0) {
      const monthStart = `${requestedMonth.year}-${String(requestedMonth.month).padStart(2, "0")}-01`;
      return nearestAfterMiss(`${requestedMonth.month} сард`, monthStart) ?? "REFER";
    }
    const options = formatMonthDepartureOptions(monthMatches, fareOn);
    if (focusTrip) {
      return `Тийм ээ, ${tripPhrase(focusTrip)} ${requestedMonth.month} сард гарна 😊\n\n${options}`;
    }
    const extra =
      new Set(monthMatches.map((match) => match.trip.id)).size > 5
        ? "\n\nБусад хувилбар ч байгаа тул чиглэлээ хэлбэл нарийвчлаад өгье."
        : "";
    return `Тийм ээ, ${requestedMonth.month} сард гарах аяллууд байна 😊\n\n${options}${extra}\n\nАль чиглэл сонирхож байна вэ?`;
  }

  // A day of coming back is answered above (leaveReturnReply), with each trip's own day of return.
  const matches = findDepartureMatches(scopedTrips, requested.ymd, now);
  const dateLabel = requested.source === "relative"
    ? `${requested.label} буюу ${formatCustomerDate(requested.ymd)}`
    : formatCustomerDate(requested.ymd);

  // A named trip gets the recurrence-aware answer: findDepartureMatches only
  // understands explicit dates, so a tour running "Өдөр бүр" or "Баасан гариг
  // болгон" looked like it had no departure at all and was wrongly denied.
  // Catalog-wide listings deliberately stay on explicit dates — otherwise every
  // daily and flexible-group tour joins every date list.
  if (focusTrip && matches.length === 0 && tripMatchesRequestedDate(focusTrip, requested.ymd, now)) {
    const recurring = recurringScheduleTexts(focusTrip, now);
    const schedule = recurring.length > 0 ? ` (${recurring.join(", ")})` : "";
    return `Тийм ээ, ${tripPhrase(focusTrip)} ${dateLabel}-нд гарна 😊${schedule}`;
  }

  if (matches.length > 0) {
    const shown = matches.slice(0, 4).map((match) => `• ${formatTripSummary(match, requested.ymd, fareOn)}`).join("\n");
    const extra =
      matches.length > 4 ? `\n\nНийт ${matches.length} аялал таарч байна.` : "";
    if (focusTrip) {
      return `Тийм ээ, ${tripPhrase(focusTrip)} ${dateLabel}-нд гарна 😊\n\n${shown}`;
    }
    return `Тийм ээ, ${dateLabel}-нд гарах аялал байна 😊\n\n${shown}${extra}`;
  }

  // No departure on the requested date. Say so about the trip that was asked
  // about before offering anything else — an unqualified list of other tours
  // reads as a "yes".
  const scopedUpcoming = findUpcomingDepartures(scopedTrips, requested.ymd, now);
  if (focusTrip) {
    if (scopedUpcoming.length > 0) {
      const options = scopedUpcoming
        .map(({ ymd }) => `• ${formatCustomerDate(ymd)}`)
        .join("\n");
      return `${tripPhrase(focusTrip)} ${dateLabel}-нд гарахгүй байна. Хамгийн ойрын гаралтууд:\n\n${options}`;
    }
    // A weekday/daily schedule produces no ymd, so "no upcoming departures"
    // would be wrong here — quote the schedule the operator actually published.
    const recurring = recurringScheduleTexts(focusTrip, now);
    if (recurring.length > 0) {
      return `${tripPhrase(focusTrip)} ${dateLabel}-нд гардаггүй. Тогтмол хуваарь нь: ${recurring.join(", ")}. Тохирох огноог аяллын зөвлөх баталгаажуулж өгнө 🙌`;
    }
    return `${tripPhrase(focusTrip)} ${dateLabel}-нд гарахгүй байна. Дараагийн гаралтын огноог аяллын зөвлөх тодруулж өгнө 🙌`;
  }

  if (scopedUpcoming.length > 0) {
    const options = scopedUpcoming
      .map(({ ymd, trip }) => `• ${formatCustomerDate(ymd)} — ${trip.route_name}`)
      .join("\n");
    return `${dateLabel}-нд ойрхон гарах хувилбарууд:\n\n${options}`;
  }

  return "REFER";
}

/**
 * Generate all date key variants for a single date string.
 *
 * Handles:
 *   "6 сарын 27"         → 5 variants (MN padded/unpadded, slash, ISO with year inference)
 *   "7 сарын 9-14"       → range → each day as ISO + range key
 *   "2026-06-27"         → all Mongolian + slash variants
 *   "6/27"               → all Mongolian + ISO variants
 *
 * Returns deduplicated string array. Pass now to control year inference.
 */
export function generateDateKeys(dateText: string, now = new Date()): string[] {
  const keys = new Set<string>();
  const add = (k: string) => { if (k) keys.add(k.trim()); };

  // ── helper: emit all variants for a single month+day ──────────────────────
  function emitMonthDay(month: number, day: number, year?: number) {
    const m = String(month);
    const mPad = m.padStart(2, "0");
    const d = String(day);
    const dPad = d.padStart(2, "0");

    add(`${m} сарын ${d}`);
    add(`${mPad} сарын ${d}`);
    add(`${m} сарын ${dPad}`);
    add(`${mPad} сарын ${dPad}`);
    add(`${m}/${d}`);
    add(`${mPad}/${d}`);
    add(`${m}/${dPad}`);
    add(`${mPad}/${dPad}`);

    // ISO: use provided year, or infer
    const yr = year ?? inferYear(month, day, now);
    if (yr) add(`${yr}-${mPad}-${dPad}`);
    // Also add next-year ISO so queries near year-end still match
    if (!year) {
      const nextYr = yr + 1;
      add(`${nextYr}-${mPad}-${dPad}`);
    }
  }

  // ── try ISO: 2026-06-27 ───────────────────────────────────────────────────
  const isoM = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(dateText.trim());
  if (isoM) {
    const [, yr, mo, dy] = isoM.map(Number);
    emitMonthDay(mo, dy, yr);
    return Array.from(keys);
  }

  // ── try slash: 6/27 ──────────────────────────────────────────────────────
  const slashM = /^(\d{1,2})\/(\d{1,2})$/.exec(dateText.trim());
  if (slashM) {
    const [, mo, dy] = slashM.map(Number);
    emitMonthDay(mo, dy);
    return Array.from(keys);
  }

  // ── try Mongolian range: "7 сарын 9-14" ──────────────────────────────────
  const rangeM = /^(\d{1,2})\s*сарын\s*(\d{1,2})\s*[-–—]\s*(\d{1,2})$/.exec(dateText.trim());
  if (rangeM) {
    const [, moStr, startStr, endStr] = rangeM;
    const month = parseInt(moStr, 10);
    const start = parseInt(startStr, 10);
    const end = parseInt(endStr, 10);
    const yr = inferYear(month, start, now);
    const mPad = String(month).padStart(2, "0");
    // Range key
    add(`${month} сарын ${start}-${end}`);
    add(`${yr}-${mPad}-${String(start).padStart(2, "0")}_to_${yr}-${mPad}-${String(end).padStart(2, "0")}`);
    // Each individual day
    for (let dy = start; dy <= end; dy++) {
      if (isValidDateParts(yr, month, dy)) emitMonthDay(month, dy, yr);
    }
    return Array.from(keys);
  }

  // ── try Mongolian multi-day same month: "6 сарын 19, 26" ─────────────────
  const multiM = /^(\d{1,2})\s*сарын\s*(\d{1,2})((?:\s*[,،]\s*\d{1,2})+)$/.exec(dateText.trim());
  if (multiM) {
    const month = parseInt(multiM[1], 10);
    const days = [parseInt(multiM[2], 10)];
    for (const part of multiM[3].split(/[,،]/)) {
      const d = parseInt(part.trim(), 10);
      if (!isNaN(d)) days.push(d);
    }
    for (const dy of days) emitMonthDay(month, dy);
    return Array.from(keys);
  }

  // ── try plain Mongolian: "6 сарын 27" ────────────────────────────────────
  const mnM = /^(\d{1,2})\s*сарын\s*(\d{1,2})$/.exec(dateText.trim());
  if (mnM) {
    const [, mo, dy] = mnM.map(Number);
    emitMonthDay(mo, dy);
    return Array.from(keys);
  }

  // ── fallback: return the original as-is ──────────────────────────────────
  add(dateText);
  return Array.from(keys);
}
