/**
 * Language-level text normalization for trip matching: lowercasing, Latin/
 * Cyrillic spelling bridges, generic (non-destination) words and tokenizers.
 * No catalog data lives here — place names come from the DB only.
 * Split out of travelFastPathsSearch.ts to keep that file under the size cap;
 * it re-exports the public names, so existing imports are unchanged.
 */

export const GENERIC_ROUTE_WORDS = new Set([
  // «12.30-ны орой» is a time of day beside a date, not the «…оройн зоогтой» trip (live 2026-12-06). Exact word only:
  // «оройн зоогтой аялал» still matches by «зоогтой». «Оройн мэнд», «өглөө, оройн хоолтой» are a greeting and a meal,
  // and «Маршрут» asks for the programme, not for the trip with that word in its name (12-20 .. 12-22).
  "орой",
  "oroi",
  "оройн",
  "oroin",
  "маршрут",
  "marshrut",
  "аялал",
  "аяллын",
  "хот",
  "хотын",
  "шууд",
  "нислэг",
  "нислэгтэй",
  "газар",
  "газрын",
  "хосолсон",
  "аялалтай",
  "өдөр",
  "шөнө",
  "өдрийн",
  "шөнийн",
  "буюу",
  "тусгай",
  "хямдрал",
  "үнэтэй",
  "үнэтэйхэн",
  "expensive",
  "final",
  "uudam",
  "travel",
  "agency",
  "зураг",
  "зургийг",
  "зурагаа",
  "зургууд",
  "photo",
  "photos",
  "image",
  "images",
  "picture",
  "program",
  "pdf",
  "хөтөлбөр",
  "хөтөлбөртэй",
  "хөтөлбөрийн",
  // "Possibility" and "more" are never a destination, but a trip title can hold them ("<хот> хөтөлбөртэй илүү
  // боломжын үнэтэй аялал"): "11 нд боломжгүй байна аа" ("the 11th is not possible") then matched that one title and
  // was answered about that trip (found by the decision gate on 2026-11-13).
  "боломж",
  "боломжтой",
  "боломжгүй",
  "боломжийн",
  "боломжын",
  "bolomj",
  "bolomjtoi",
  "bolomjgui",
  "bolomjiin",
  "bolomjin",
  "илүү",
  "ilvv",
  "ilvu",
  // The greeting "Өглөөний / Өдрийн / Оройн мэнд" and "бүтэн" ("full", "whole") are never a destination, but they sit
  // in checkup-trip titles ("эрүүл мэндийн", "бүтэн биеийн"): a good-morning message and "send the full programme"
  // were each answered with one checkup trip. Those trips keep their own words (эрүүл, биеийн, шинжилгээ).
  "мэнд",
  "mend",
  "бүтэн",
  "butun",
  "buten",
  // Request verbs from the "Хөтөлбөр үзэх" / "Зураг үзэх" buttons and everyday
  // phrasing. They are never part of a destination. Without this,
  // "Хөтөлбөр үзэх" matched the trip "<хот> -намрын тахилга үзэх аялал" on the
  // single word "үзэх" and two real customers were sent the <city> PDF while
  // they were looking at <city>.
  "үзэх",
  "үзүүлээч",
  "үзье",
  "үзмээр",
  "харах",
  "харуулаач",
  "харья",
  "харъя",
  // Greeting words typed in front of a question ("hi <city> aylaliin medeelel
  // aviya"): never a destination, but they used to count as unmatched query
  // words and drag every candidate's score negative.
  // A thank-you is never a place. The spelling-tolerant matcher read the
  // Latin "bayrla" (thanks) as a trip whose name contains a similar word and
  // answered "за bayrla" with that trip's sold-out notice.
  "баярлалаа",
  "баярлаа",
  "bayrla",
  "bayrlaa",
  "bayrlalaa",
  "bayarlalaa",
  "bairlalaa",
  "hi",
  "hii",
  "hello",
  "hey",
  "сайн",
  "сайнуу",
  // Everyday words that are never a destination but sit one letter (or a shared
  // prefix) away from words inside trip names: "харин" ("however") ~ "сарын"
  // ("month's", in "11-р сарын аяллын хөтөлбөр"), "байгаа" ("is there") ~
  // "байгалийн" ("natural"). Each of these produced a wrong trip list for a real
  // customer's chit-chat.
  "сарын",
  "сар",
  "харин",
  "байгаа",
  "байна",
  "байдаг",
  "байх",
  "гарч",
  "юу",
  "уу",
  "вэ",
  "бэ",
  "тэ",
  "бас",
  "болон",
  "гэхдээ",
  // "усан" (water) sits in both "усан парк" (water park, an amenity question
  // about whatever trip is on screen) and "усан онгоц" (ship/cruise, a trip
  // NAME). On its own it is never distinctive: a live customer asked "халуун
  // рашаан усан парк нтр нь ажиллах уу" (does the hot-spring water park work)
  // as a follow-up about the trip just discussed, and the single shared word
  // "усан" matched the unrelated Dream Cruise trip instead (2026-10-02).
  "усан",
  // "халуун" (hot/warm) is in trip names only as "халуун рашаан", and "рашаан" still finds
  // those. On its own it is a wish for warm weather: "Haluun gazar baih" picked the one
  // hot-spring trip by name once it went live (2026-10-31).
  "халуун",
  // "онгоц" is a plane as often as a ship: "10/29 очоод 11/06 ирэхээр онгоцны билетээ
  // өөрсдөө бичүүлсэн" (we booked our own plane tickets) matched the cruise trip, whose
  // name says "Усан онгоцны". A cruise is asked for as "усан онгоц" / "круз", read by the
  // catalogue listing; the cruise trip is still found by its own place names.
  "онгоц",
  "онгоцны",
  "онгоцоор",
  "онгоцтой",
  // The home city, abbreviated. Every trip leaves from and returns to it, so it tells no
  // trip apart (the full word and its case endings are caught by isHomeCityWord below).
  "уб",
  "ub",
  // "The two / three / four of us" ("2 уулаа", "хоёулаа", "гурвуулаа"): a head count, never a
  // place. Typed in Latin, "uulaa" is one letter from the phonetic form of a red-named stop
  // in a trip title and picked that trip once nothing else competed (gate replay, 2026-11-04).
  "уулаа",
  "uulaa",
  "хоёулаа",
  "хоюулаа",
  "hoyuulaa",
  "hoyulaa",
  "гурвуулаа",
  "guruvuulaa",
  "guravuulaa",
  "дөрвүүлээ",
  "durvuulee",
  "тавуулаа",
  "tavuulaa",
]);

/**
 * The home city in any case ending or spelling: "Улаанбаатар", "Улаанбаатараас",
 * "Ulaanbaatart". It appears in flight-trip titles ("<улс> – Улаанбаатар - <хот> нислэг")
 * and in every itinerary's first and last day, so it never identifies a trip. A live
 * customer asking for a one-way pick-up "…-аас Улаанбаатар орох…" (2026-11-04) was given
 * the one flight trip whose title names the home city, with its Ulaanbaatar days as the
 * answer.
 */
export function isHomeCityWord(word: string): boolean {
  return /^(?:улаанбаатар|ulaanbaatar|ulanbaatar|ulaanbatar|ulanbatar)/.test(word);
}

/**
 * Words that make up a price / programme / information request without naming
 * a destination ("Үнэ", "Хэд хоногийн аялал хэдэн төг вээ", "Аялалын үнэ
 * сонирхож байна"). Used only by isGenericTripRequest below.
 */
export const GENERIC_REQUEST_WORDS = new Set([
  "үнэ",
  "үнийн",
  "үнийг",
  "үнэтэй",
  "хэд",
  "хэдэн",
  "хоног",
  "хоногийн",
  "төг",
  "төгрөг",
  "вээ",
  "вэ",
  "бэ",
  "уу",
  "юу",
  "ямар",
  "байна",
  "байгаа",
  "байдаг",
  "сонирхож",
  "сонирхоно",
  "мэдээлэл",
  "мэдээ",
  "авъя",
  "авья",
  "авмаар",
  "авах",
  "өгөөч",
  "хэлээч",
  "хэлээрэй",
  "хуваарь",
  "гарах",
  "гарна",
  "огноо",
  "хэзээ",
  "нийт",
  "төлбөр",
  "талаар",
  "тухай",
  "аялалууд",
  "аялалын",
  "аялалыг",
  "аялалд",
  "та",
  "би",
  "надад",
  "манай",
  "танай",
  // Questions about a trip the customer has not named yet ("Хүүхдийн үнэ хэд вэ", "Хоол багтсан уу"):
  // the answer is the question "which trip?", not a hand-off.
  "хүүхдийн", "нярайн", "болох", "урьдчилгаа", "нислэгийн", "цаг", "газар", "хаана", "зардал", "нэмэлт",
  // "Гадаад аялал сонирхож байна" (interested in a trip abroad) names no trip: every trip is abroad.
  "гадаад", "гадаадад", "gadaad",
  // Follow-up words about the trip on screen: "энэ аялал дотор хоол орсон уу", "хүүхдэд хөнгөлөлт".
  "дотор", "dotor", "орсон", "orson", "хүүхдэд", "хүүхэдтэй", "хүүхдүүд", "тусдаа", "багтдаг", "багтах", "энэ", "тэр", "ene", "ter", "өглөөний", "цай",
  "ганцаараа", "ганц", "нэг", "хүнээр", "явж", "даатгал", "хоол", "хоолны", "буудал", "буудлын", "одтой",
  "багтсан", "багтаа", "явахад", "аялах", "асуулт", "асуух", "үнийнмэдээлэл", "abiya", "aviya", "away", "medeell", "uniin", "ayliin", "aylliin", "uzej", "uzeh", "boloh", "asuult", "asuuh", "виз", "паспорт", "төлөх", "яаж", "данс", "хөнгөлөлт", "хямдрал", "групп", "бүлэг", "уулзах",
  // A first message in English ("Can you tell me more about your ad?") names no trip either.
  "can", "could", "you", "tell", "me", "more", "about", "your", "this", "the", "ad", "ads", "advertisement",
  "post", "info", "information", "details", "detail", "price", "prices", "pricing", "cost", "how", "much",
  "trip", "trips", "tour", "tours", "travel", "hi", "hello", "hey", "please", "want", "know", "what",
  "is", "are", "do", "have", "available", "interested", "program", "programme", "itinerary", "package",
  "packages", "offer", "offers", "send", "give", "i", "a", "an", "to", "for", "of", "and", "it", "on",
]);

export const STRUCTURED_QUERY_SIGNALS = [
  "үнэ",
  "хэд вэ",
  "хэдээр",
  "төлбөр",
  "нийт",
  "хэд болох",
  "хэдэн өдөр",
  "хэд хоног",
  "хэзээ",
  "огноо",
  "гарах",
  "хуваарь",
  "шууд нислэг",
  "нислэгтэй юу",
  "байна уу",
  "адилхан",
  "ижил",
  "болно уу",
];

export const PROGRAM_QUERY_SIGNALS = [
  "хөтөлбөр",
  "program",
  "pdf",
  "зураг",
  "өдөр өдөр",
  "day by day",
  "itinerary",
];

// Only language/script normalizations here — no trip-specific city names.
// City aliases and romanized destination names belong in each trip's
// extra.aliases array in the database, editable via the admin panel.
// Misspelled place names are handled by snapMisspelledWords(), which compares
// against the live catalog's own words — never a city list in code.
const ALIAS_REPLACEMENTS: Array<[RegExp, string]> = [
  // A slip for «хөтөлбөр»: unread, it was taken for an unknown place and nothing was said (live 12-17).
  [/х(?:а|ө)(?:т|д)өлб(?:ө|о)р/gi, "хөтөлбөр"],
  [/\b(?:ch|c)[uo]l[uo]{1,2}t(?:ei|oi|tei)?\b/gi, "чөлөөт"],
  [/\bnaadam\b/gi, "наадам"],
  [/наадмын/gi, "наадам"],
  [/\bnisleggvi\b/gi, "нислэггүй"],
  [/\bnisleggui\b/gi, "нислэггүй"],
  [/\bniseleggvi\b/gi, "нислэггүй"],
  [/\bnislegtei\b/gi, "нислэгтэй"],
  [/\bnislegt[eэ]i\b/gi, "нислэгтэй"],
  [/\bnisleg\b/gi, "нислэг"],
  [/\bno flight\b/gi, "нислэггүй"],
  [/\bland tour\b/gi, "газрын аялал"],
  [/\bgazar\b/gi, "газар"],
  [/\bgazr\b/gi, "газар"],
  [/\bgazrin\b/gi, "газрын"],
  [/\bgazriin\b/gi, "газрын"],
  [/\bgazariin\b/gi, "газрын"],
  [/\bgazryn\b/gi, "газрын"],
  [/\bhosolson\b/gi, "хосолсон"],
  [/\bhoslson\b/gi, "хосолсон"],
  [/\baylal\b/gi, "аялал"],
  [/\bayalal\b/gi, "аялал"],
  [/\bzurag\b/gi, "зураг"],
  [/\buzi[eй]?\b/gi, "үзье"],
  // Everyday Latin-typed / mistyped forms of the price and information words.
  // Real customers wrote "Vne", "Үний", "Aylaluud", "Medeelel avay" as their
  // whole message and each one was handed off to staff as "no data".
  [/\b(?:vne|une|unee|unei|unii|uniin)\b/gi, "үнэ"],
  [/(?<![\p{L}\p{N}])үний(?![\p{L}\p{N}])/giu, "үнэ"],
  [/\baylaluud\b/gi, "аялалууд"],
  [/\baylaliin\b|\baylalin\b|\bayliin\b/gi, "аяллын"],
  [/\bmedeelel\b/gi, "мэдээлэл"],
  [/\b(?:avay|avya|awy|awya|aviy|aviya|avii|avia)\b/gi, "авъя"],
  [/\bwith ticket\b/gi, "тийзтэй"],
  [/\bwithout ticket\b/gi, "тийзгүй"],
  [/\bticketless\b/gi, "тийзгүй"],
  [/\bticket included\b/gi, "тийзтэй"],
  // Question and request words typed in Latin letters. Each one below is a word an intent
  // pattern reads in Cyrillic, so the Latin spelling used to fall through to the model or to
  // silence ("ymar aylal bga we", "gazraar yavdag aylal", "kaldor viz heregtei yu",
  // "uridchilgaa hedn huvi", "ticket une tusdaa yu", "huuhded hungulult bga yu" — dev
  // evaluation 2026-11-02). Only generic words: never a place or a trip name.
  [/\b(?:ymar|yamar|yamr|ymr)\b/gi, "ямар"],
  [/\bgazraar\b/gi, "газраар"],
  [/\bgadaad\b/gi, "гадаад"],
  [/\b(?:hyamdhan|hymdhan)\b/gi, "хямдхан"],
  [/\b(?:hyamd|hymd)\b/gi, "хямд"],
  [/\b(?:hamgiin|hamgin)\b/gi, "хамгийн"],
  [/\b(?:viz|visa)\b/gi, "виз"],
  [/\b(?:uridchilgaa|urdchilgaa|uridchilga|urichilgaa)\b/gi, "урьдчилгаа"],
  [/\b(?:hungulult|hungulolt|hongolol|hongololt|hungulul)\b/gi, "хөнгөлөлт"],
  [/\b(?:tusdaa|tusda)\b/gi, "тусдаа"],
  [/\b(?:bagtsan|bagtsn)\b/gi, "багтсан"],
  [/\b(?:bagtdag|bagtdg)\b/gi, "багтдаг"],
  [/\b(?:bagtah|bagtana)\b/gi, "багтах"],
  [/\b(?:heregtei|hergtei|heregtai|hergtai)\b/gi, "хэрэгтэй"],
  [/\b(?:huuhded|huuhdd)\b/gi, "хүүхдэд"],
  [/\b(?:huuhdiin|huuhdin)\b/gi, "хүүхдийн"],
];

export function normText(text: string) {
  let normalized = text.toLowerCase();
  for (const [pattern, replacement] of ALIAS_REPLACEMENTS) {
    normalized = normalized.replace(pattern, replacement);
  }
  return normalized
    .replace(/[+_/\\|()[\],.:;!?-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * True when a free-text admin/AI-extraction field is actually an internal QA
 * placeholder ("шинэ мэдээлэл уншигдсан, баталгаажуулах шаардлагатай") rather
 * than real customer-facing content. Any reply builder rendering duration_text,
 * notes, or source_description verbatim must filter through this first —
 * otherwise an unverified admin sentinel gets read straight to a customer.
 * Kept in this dependency-free module (no DB/env imports) so every fast-path
 * file and the AI reply path can use the exact same check without pulling in
 * the database layer.
 */
export function isGenericConfirmationText(value: string | null | undefined): boolean {
  const normalized = (value || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!normalized) return true;
  return (
    normalized.includes("файлнаас шинэ аяллын мэдээлэл уншигдсан") ||
    normalized.includes("шинэ аяллын мэдээлэл уншигдсан") ||
    normalized.includes("баталгаажуулалт шаардлагатай") ||
    normalized.includes("баталгаажуулах шаардлагатай") ||
    (normalized.includes("new trip") && normalized.includes("confirmation")) ||
    (normalized.includes("file") && normalized.includes("confirmation")) ||
    (normalized.includes("file") && normalized.includes("review"))
  );
}

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "yo",
  ж: "j",
  з: "z",
  и: "i",
  й: "i",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  ө: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ү: "u",
  ф: "f",
  х: "h",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "sh",
  ъ: "",
  ы: "i",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

export function phoneticLatinText(text: string) {
  return normText(text)
    .split("")
    .map((char) => CYRILLIC_TO_LATIN[char] ?? char)
    .join("")
    // Pinyin-style spellings of Chinese places meet their Mongolian Cyrillic
    // forms: "zh" is "ж", "ng" before a consonant is "н" ("-ngh-" / "-ngj-"),
    // and "jie" is "жэ". Romanisation rules only — no place is named here.
    .replace(/zh/g, "j")
    .replace(/ng(?=[bcdfghjklmnpqrstvwxz])/g, "n")
    .replace(/([jqx])ie/g, "$1e")
    .replace(/ts/g, "c")
    .replace(/ch/g, "c")
    .replace(/sh/g, "s")
    .replace(/kyo/g, "kio")
    .replace(/yo/g, "o")
    .replace(/yu/g, "u")
    .replace(/ya/g, "a")
    .replace(/kh/g, "h")
    .replace(/ee+/g, "e")
    .replace(/oo+/g, "o")
    .replace(/uu+/g, "u")
    .replace(/ii+/g, "i")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A place word by sound, «ay» and «ai» being one («Mayron», «Mairon»). */
export const placeSound = (word: string) => phoneticLatinText(word).replace(/([aeou])y(?=[bcdfghjklmnpqrstvwxz])/g, "$1i");

const GENERIC_ROUTE_WORDS_PHONETIC = new Set(
  Array.from(GENERIC_ROUTE_WORDS, (word) => phoneticLatinText(word)).filter(Boolean),
);

/**
 * A token that describes a KIND of trip or is filler ("шууд", "нислэгтэй", "газрын", "нь",
 * "тэр"), in either script. Used to tell "шууд нислэгтэй нь" — a pick from a list — from a
 * message that also asks something.
 */
export function isGenericRouteToken(token: string): boolean {
  const word = token.toLowerCase();
  return GENERIC_ROUTE_WORDS.has(word) || GENERIC_ROUTE_WORDS_PHONETIC.has(phoneticLatinText(word));
}

/**
 * "my" / "mine" taken out before trip words are read: «За миний дүү …» was read as «МИНИ» (Mini Avatar) — in Latin
 * both are "mini" — and a Shanghai question got that trip's dates (live 2026-11-28). The place is written «мини».
 */
const POSSESSIVE = /(^|[^\p{L}])(?:миний|минийх|минийхээ|minii|miniy|miniih)(?=[^\p{L}]|$)/giu;
const withoutPossessives = (text: string) => String(text ?? "").replace(POSSESSIVE, "$1 ");

export function keywordTokens(text: string) {
  return normText(withoutPossessives(text))
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length >= 2 && !GENERIC_ROUTE_WORDS.has(word) && !isHomeCityWord(word));
}

/** «Хоног» (days of stay) in any ending: a length, never a place, even when a trip's name holds «14 хоног». */
export const DAY_COUNT_WORD = /^(?:хоног|honog)\p{L}*$/u;

export function phoneticKeywordTokens(text: string) {
  return phoneticLatinText(withoutPossessives(text))
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length >= 2 && !GENERIC_ROUTE_WORDS_PHONETIC.has(word) && !isHomeCityWord(word));
}

export function unique<T>(values: T[]) {
  return Array.from(new Set(values));
}

function isOneEditApart(a: string, b: string): boolean {
  if (a === b) return true;
  // Five letters with one edit made everyday words into places ("дулаан"/"удаан" read as "улаан",
  // so "warm place" got one trip's card). A typo keeps the first letter and needs six letters.
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else {
      i += 1;
      j += 1;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * True when the LONGER token is the shorter one plus a trailing Mongolian
 * case suffix — "далянийн" (genitive of "<хот>") vs "dalan"/"dalanin" in
 * phonetic space: "dalanin".startsWith("dalan"). Case endings (genitive,
 * accusative, dative...) add letters rather than substitute them, so this is
 * NOT a typo (isOneEditApart's territory, capped at 1 substitution) — a real
 * customer asking "Далянийн аялалын үнэ хэд вэ?" got "not_found" from the
 * resolver because the query token never equalled the bare route token.
 * Minimum shared length guards against short tokens prefix-matching by
 * coincidence, mirroring the same idiom already used for scoped-clarification
 * attribute answers (fastPathRouting.ts's filterCandidatesByAttribute).
 */
export function isCaseSuffixedForm(a: string, b: string): boolean {
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.length < 4 || longer.length <= shorter.length || !longer.startsWith(shorter)) return false;
  // A four-letter token inside a longer word is a coincidence unless what follows is a case ending:
  // a four-letter place token was the start of the everyday words "санал" (suggestion) and
  // "санагдах" (to seem), and those messages resolved to that one trip.
  if (shorter.length >= MIN_AFFIXED_WORD_LETTERS) return true;
  // A lengthened final vowel ("sana" typed "sanaa", "sanaagiin") is the same word.
  let rest = longer.slice(shorter.length);
  const last = shorter.at(-1) || "";
  if (/[aeiouy]/.test(last) && rest.startsWith(last)) rest = rest.slice(1);
  return rest === "" || isMongolianCaseEnding(rest);
}

const CASE_ENDINGS_CYRILLIC = [
  "ы", "ий", "ын", "ийн", "д", "т", "ыг", "ийг", "аас", "ээс", "оос", "өөс", "аар", "ээр", "оор", "өөр",
  "тай", "тэй", "той", "төй", "ууд", "үүд", "ынх", "ийнх",
];
// The same endings as people type them in Latin letters.
const CASE_ENDINGS_LATIN = ["yn", "iyn", "iin", "yg", "iyg", "iig", "tai", "tei", "toi", "uud", "uld",
  "as", "aas", "es", "ees", "os", "oos", "us", "uus", "ar", "aar", "er", "eer", "or", "oor", "ur", "uur"];
const CASE_LINKERS = ["", "г", "н", "g", "n"];
let caseEndings: ReadonlySet<string> | null = null;

/** Below this many letters a word matches inside a longer word only before a case ending. */
export const MIN_AFFIXED_WORD_LETTERS = 5;

/**
 * Is `suffix` one Mongolian case ending (genitive, dative, accusative, ablative, instrumental,
 * comitative, plural) from a CLOSED list, with or without the linking consonant, in Cyrillic, typed
 * Latin or the phonetic spelling the matchers compare?
 */
export function isMongolianCaseEnding(suffix: string): boolean {
  if (!caseEndings) {
    const raw = new Set<string>(["н", "г", "n", "g"]);
    for (const linker of CASE_LINKERS) {
      for (const ending of [...CASE_ENDINGS_CYRILLIC, ...CASE_ENDINGS_LATIN]) raw.add(linker + ending);
    }
    const all = new Set<string>(raw);
    for (const ending of raw) {
      const phonetic = phoneticLatinText(ending);
      if (phonetic) all.add(phonetic);
    }
    caseEndings = all;
  }
  return caseEndings.has(suffix);
}

export function phoneticTokenMatches(queryToken: string, candidateToken: string): boolean {
  return (
    queryToken === candidateToken ||
    isOneEditApart(queryToken, candidateToken) ||
    isCaseSuffixedForm(queryToken, candidateToken)
  );
}

/** «4-үүлээ», «4уулаа», «4uulee», «5лаа»: so many of us in all, the children among them. */
export const ALL_OF_US = /(?<![\d.,/-])([2-9])\s*-?\s*(?:үү|уу|vv|uu)?л(?:ээ|аа)(?!\p{L})|(?<![\d.,/-])([2-9])\s*-?\s*(?:uu|vv|u|v)?l(?:ee|aa)(?!\p{L})/iu;

/**
 * The party words as customers type them in Latin or short ("3tom hun 1 huhd 1 nyrai", "2 hvvhed", "1 nyalh"), read as
 * the Cyrillic words the party readers know (live 12-10: the child and the infant were dropped and the total was the
 * adults' alone). Whole words only.
 */
export function canonicalPartyWords(text: string): string {
  return text
    .replace(/(?<!\p{L})t[oу]m\s*h[uvү]n(?!\p{L})/giu, "том хүн")
    .replace(/(?<!\p{L})(?:h[uvү]{1,2}h?e?d|h[uvү]{2}hd|хүүхд|хvvхэд|хуухэд)(?!\p{L})/giu, "хүүхэд")
    .replace(/(?<!\p{L})(?:ny?a?rai|niarai|nyalh|nialh|нялх|нярйа)(?!\p{L})/giu, "нярай")
    // «2 ohintoi», «1 охин 5 настай», «2 хүүтэй»: counted daughters and sons are children.
    .replace(/(?<![\d.,/-])(\d)\s*(?:о(?:хин|хид)|o(?:k?hin|k?hid)|хүү|h[uv]{2})(?:той|тэй|toi|tei|tai)?(?!\p{L})/giu, "$1 хүүхэд")
    // «8 nas ohin», «14,7,2 nastai huuhduud»: a girl, a boy (only right after an age) and "children".
    .replace(/(?<!\p{L})h[uvү]{2}hd[uvү]{2}d(?!\p{L})/giu, "хүүхдүүд")
    .replace(/(?<!\p{L})o(?:k?h)in(?!\p{L})/giu, "охин")
    .replace(/((?:nas(?:tai|nii|ny)?|нас(?:тай|ны)?)\s+)h[uvү]{2}(?!\p{L})/giu, "$1хүү");
}
