/**
 * Does a message name a PLACE that no catalogue trip goes to?
 *
 * A date or holiday question is either about a trip already in the conversation ("2 сард явмаар
 * байна" under a trip card) or about a NEW destination ("Лондон 2 сард"). Telling them apart used to
 * be a whitelist of date words: any sentence with one unlisted word ("тааруулсан", "юмаа", a typo
 * of "оны") was read as a new destination and the customer got silence (live 2026-11-01).
 *
 * The test is inverted: a word counts as a place only when it is NOT
 *   - a number, a date, a holiday or a time word,
 *   - a passenger / party word,
 *   - a question, filler or particle,
 *   - a verb (a known verb stem with a verb ending, or a verb ending of its own: "-маар", "-аад",
 *     "-сан", "-даг", "-вал", "-х"),
 *   - a word of the catalogue itself (then it is a named destination, not an unknown one).
 * What is left is a word nothing else explains, and that is treated as an unknown place.
 *
 * The failure direction is the safe one: an ordinary word this module does not know reads as a
 * place and the customer is handed to staff in silence, exactly as before. It never makes the bot
 * answer about a trip the customer did not ask about.
 *
 * No place, trip or price lives here: places come from the catalogue only.
 */

import { editWithin } from "./catalogue/intent";
import { CALENDAR_FOLLOWUP_WORDS } from "./dateWords";
import { withoutHolidayWords } from "./holidayCalendar";
import { getTripNameHaystack } from "./travelFastPathsSearch";
import { isAttributeWord } from "./travelModeWords";
import { GENERIC_ROUTE_WORDS, isHomeCityWord, phoneticLatinText, placeSound } from "./travelTextNorm";
import type { TravelTrip } from "./travelTypes";

/** Whole words (exact match) that are never a place: time, party, question and filler words. */
const FUNCTION_WORDS = new Set<string>([
  // time and calendar
  "хатөлбөр", "хөдөлбөр", "hatulbur", "udruud", "udruudad", "udriin", "оны", "ионы", "оноос", "онд", "жил", "жилийн", "жилд", "жилээс", "сар", "сарын", "сард", "саруудад", "сараас", "сарыг", "сарынх",
  "хоног", "хоногт", "хоногийн", "өдөр", "өдрийн", "өдрүүд", "өдөрт", "шөнө", "шөнийн", "долоо", "хугацаа", "хугацаанд", "хугацаагаар",
  "улирал", "улиралд", "өвөл", "өвлийн", "хавар", "хаврын", "зун", "зуны", "намар", "намрын", "амралт", "амралтаар", "амралтанд",
  "хэзээ", "хэдэнд", "хэдний", "одоо", "удахгүй", "ойрд", "ойрын", "ирэх", "дараа", "дараах", "өмнө", "өмнөх", "хойш", "хүртэл",
  "хооронд", "эхээр", "эхэнд", "эхний", "дундуур", "дунд", "сүүлээр", "сүүлийн", "сүүлчийн", "орчим", "хавьцаа", "хавьд", "хавь", "хавиар", "хавьхан", "үеэр", "үед",
  "өнөөдөр", "маргааш", "нөгөөдөр", "энэ", "тэр", "тэдгээр", "ингээд", "тэгээд", "тэгвэл", "тэгэхээр", "тиймээс", "харин", "гэхдээ", "мөн", "бас", "болон", "эсвэл", "буюу",
  // party
  "хүн", "хүний", "хүнтэй", "хүүхэд", "хүүхдийн", "хүүхдүүд", "хүүхдүүдтэй", "хүүхэдтэй", "том", "томчууд", "томчуудын", "нярай", "нярайтай",
  "настай", "насны", "нас", "сартай", "гэр", "бүл", "бүлээрээ", "бүлтэйгээ", "найз", "найзууд", "найзуудтайгаа", "нөхөр", "эхнэр",
  "аав", "ээж", "ахтай", "эгчтэй", "дүүтэй", "өвөө", "эмээ", "хоёулаа", "гурвуулаа", "дөрвүүлээ", "ганцаараа", "хамт", "хамтдаа", "бид", "бидэнд", "намайг", "надад", "миний", "бидний",
  // questions, fillers, particles
  "юу", "уу", "үү", "вэ", "бэ", "билүү", "юмуу", "юмаа", "юм", "лээ", "шүү", "даа", "дээ", "аа", "байна", "байгаа", "байх", "байдаг", "байсан", "байвал", "байлаа", "байхгүй", "байгаагүй",
  // «12 сарын 29, 30-нд бхгүй юу» read as a place no trip has, and got silence (12-13)
  "наар", "наана", "авий", "сонгох", "сонгоё", "сонголоо", "songoh", "songoy", "tasalbar", "тасалбар", "сонирх", "avei", "haaguur", "хаагуур", "hugatsaa", "hugatsa", "hugacaa", "hugaca", "танилцуулга", "танилцуулгыг", "taniltsuulga",
  "бхгүй", "бхгуй", "байхгуй", "bhgui", "bhgvi", "bhgu", "baihgui", "baihgu",
  "бна", "бнаа", "бнуу", "бга", "бгаа", "бгаюу", "бол", "болох", "болно", "болов", "болж", "болоод", "биздээ", "бизээ", "bizdee", "bolj", "боломжтой", "болзошгүй", "чадах", "чадна", "хэрэв", "хэрэг", "хэрэгтэй",
  "ямар", "хаашаа", "хаана", "хаанаас", "хэн", "хэнд", "яг", "аль", "хэд", "хэдэн", "хэрхэн", "яаж", "яагаад", "ийм", "иймэрхүү", "тийм", "ингэж", "тэгж", "гэж", "гээд", "гэсэн", "гэдэг", "нь", "ч", "л", "бээ", "сайн", "баярлалаа",
  "мэдээлэл", "мэдэх", "манай", "танай", "манайх", "танайх", "танайхаас", "манайхаас", "танд", "нийтдээ", "гадаад", "гадаадад", "гадаадын", "гадагшаа", "орон", "оронд", "улс", "улсад", "улсруу", "хот", "хотод", "газарт", "чиглэл", "чиглэлд", "чиглэлийн", "хөтөлбөр", "хөтөлбөртэй", "хуваарь", "хуваарьтай", "хуваарийг", "үнэ", "үнийн", "үнэтэй", "үнийг", "төлбөр", "төлбөрийг", "нийт", "төгрөг",
  "нислэг", "нислэгтэй", "шууд", "газрын", "газар", "хосолсон", "аялал", "аяллын", "аяллууд", "аялалууд", "аялалтай", "аялагч",
  "билет", "захиалга", "захиалах", "суудал", "сул", "багтах", "хэмжээнд", "маршрут", "зураг", "зургийг", "хямд", "хямдрал", "хямдхан",
  "хамгийн", "өөр", "бусад", "дахиад", "дахин", "бүх", "бүгд", "зарим", "олон", "цөөн", "бага", "маш", "арай", "илүү", "ойрхон", "холын", "урт", "богино", "удаан",
  "trip", "trips", "tour", "tours", "travel", "price", "cost", "info", "what", "where", "when", "have", "there", "about", "available", "going", "want", "would", "could", "like", "from", "with", "please", "thanks", "thank", "family", "children", "kids", "adults", "people", "month", "year", "next", "this", "that", "holiday", "vacation", "book", "booking", "schedule", "departure", "dates", "date", "awii", "avii", "avya", "avy", "awy", "awya", "aviya", "aviy", "avay", "avia", "ymar", "ymr", "marshrut", "hamgiin", "oor", "busad", "bugd", "buh", "hyamd", "hyamdral",
  // corrections and repeats: "үгүй 2 сарын 13", "dahin 2 sard" correct or repeat the date, they name no place
  "үгүй", "угүй", "үгуй", "үгэй", "буруу", "уучлаарай", "зүгээр", "дахиж", "дахиад", "ugui", "ugvi", "bish", "buruu", "uuchlaarai", "zugeer",
  "dahin", "dahiad", "dahij", "dahiin",
  // numbers in words
  "нэг", "хоёр", "гурав", "дөрөв", "тав", "зургаа", "найм", "ес", "арав", "арван",
  // Latin typing of the same words
  "oni", "ony", "jil", "jiliin", "sar", "sard", "sariin", "saraar", "saruud", "honog", "udur", "shunu", "hezee", "hedend", "odoo", "udahgui", "ireh", "daraa", "umnu", "hoish", "hurtel",
  "hooron", "eheer", "ehnii", "dundur", "suuleer", "orchim", "havicaa", "uyeer", "uyed", "ene", "ter", "ingeed", "tegeed", "tegvel", "tegehdee", "harin", "gehdee", "bas", "bolon", "esvel",
  "hun", "huuhed", "huuhdiin", "huuhduud", "tom", "nyarai", "nastai", "nas", "gerbul", "naiz", "naizuud", "hamt", "hamtdaa", "bid", "bidend", "namaig", "nadad", "minii",
  "hello", "sain", "haashaa", "haana", "hashaa", "gadaad", "gadagshaa", "ulsruu", "orond", "yu", "uu", "ve", "be", "bilu", "yum", "yumaa", "lee", "shuu", "daa", "dee", "baina", "baigaa", "baih", "baidag", "bna", "bnaa", "bnuu", "bga", "bgaa", "bol", "boloh", "bolno", "bolomjtoi",
  "gadaadad", "yamar", "ali", "hed", "heden", "yaaj", "yagaad", "iim", "tiim", "gej", "geed", "gesen", "gedeg", "ni", "mdeelel", "medeelel", "medeelliig", "huvaari", "une", "vne", "unetei", "tulbur", "niit", "tugrug",
  "aylal", "ayalal", "aylaliin", "aylaluud", "ayaluud", "aylaltai", "nisleg", "nislegtei", "shuud", "shiud", "shuul", "шуул", "gazar", "gazriin", "hosolson", "tsagaan", "uyeer", "bayar", "bayaraar",
  "neg", "nig", "hoyor", "hoyr", "gurav", "dorov", "tav", "zurgaa", "naim", "yes", "arav", "arvan",
]);

/**
 * "Show me", "reply", "send", "rest", "country's": everyday words the verb rule below does not reach, compared as typed
 * (doubled letters aside). One ended trip's name began like "hari", so "<city> aylal hari" named a place no open trip
 * has and got silence (owner's own test, 2026-12-13).
 */
const ASKING_WORDS = new Set<string>([
  "хариу", "хариуг", "хариулт", "hariu", "hariult", "khariu",
  "илгээ", "илгээе", "ilgee", "ilgeeye", "явуул", "yavuul", "ywuul", "yvuul", "uzuul", "uzeheer", "uzehuu", "uzehgui", "ороогүй", "хийлгэж", "хичээл", "hicheel",
  "амрах", "амралтын", "amrah", "amralt", "amraltiin", "amraltaar", "amraltig", "amrana", "сурагчид", "сурагчдын", "suragchid", "suragchdiin",
  "улсын", "ulsiin", "олонд", "olon", "хоорондоо", "hoorond", "khoorond", "энгийн", "engiin", "хямдралын", "hyamdralin", "байгуулъя", "байгаамуу", "байгаан", "baidalaa", "урагшаа", "uragshaa",
  // 12-20 .. 12-22: «4 hun yawnaa», «medeelel away», «хүүхдийн насны хязгаар», «төлбөртэй эсэх» met silence.
  "yawna", "yavna", "ywna", "yvna", "авья", "авя", "away", "awya", "awiya", "хязгаар", "хязгаартай", "hyazgaar", "hyzgaar", "эсэх", "эсэхийг", "eseh", "esehiig",
  "охин", "охид", "охинтой", "ohin", "ohid", "ohintoi", "ohinoo", "охиноо", "цамхаг", "цамхагт", "цамхагад", "tsamhag",
  // 2026-12-29 .. 2027-01-02: «1.3 ni aylal hamragdah», «бүх зардал», «Дэлгэрэнгүй хөтөлбөр», «хугацааг», «haanaas ehleh ve» met silence.
  "дэлгэрэнгүй", "дэлгэрэнгүйг", "дэлгэрүүлж", "delgerengui", "delgerenguy", "зардал", "зардлыг", "зардлын", "zardal", "zardliig", "хугацааг", "хугацааны", "hugatsaag",
  "bolhu", "bolhuu", "төгийн", "төгрөгийн", "tugrugiin", "buudald", "буудалд", "buudal", "буудал", "төлбөрөөс", "явуулаач", "явуулаарай", "ywuulaach", "yavuulaach", "үзье", "бичих",
].map((word) => word.replace(/(\p{L})\1+/gu, "$1")));

/** «Let me see it» as typed: "хари", "хариа", "харъя", "харж", "hari", "hariya", "khari". */
const LET_ME_SEE = /^(?:хар(?:[иы]й?[ая]?|[ъь]я|и?ж)|(?:k?h|x)ar(?:i?y?a?|i?j))$/u;

/** «Programme» in Latin letters, any vowels and ending: "hotolbor", "hutulburtei", "xutulbur". */
const LATIN_PROGRAMME = /^[hx][aeouv]t[aeouv]?lb[aeouv]?r\p{L}*$/u;

/** Verb stems (a verb is a stem plus an ending, see VERB_ENDING). Cyrillic and Latin typing. */
const VERB_STEMS = [
  "гар", "яв", "оч", "ир", "ав", "хий", "үз", "мэд", "сонирх", "хүс", "тохир", "тааруул", "төлөвл", "бод", "шийд", "захиал", "бүртг", "асуу", "хэл", "өг", "илгээ", "хамрагд", "hamragd", "бүртгүүл", "burtguul", "duur", "дүүр",
  "танилц", "танилцуул", "явуул", "харуул", "аял", "байр", "сана", "хүр", "зөвш", "дурл", "таар", "хар", "эхл", "эхэл", "дуус", "буц", "ирэ", "очи", "очо", "үзэ", "авъ", "хүлээ", "бич", "авч", "тод",
  "taniltsuul", "yav", "yaw", "yv", "yw", "gar", "och", "ir", "av", "hiy", "uz", "med", "sonirh", "hus", "tohir", "taaruul", "bod", "shiid", "zahial", "burtg", "asuu", "hel", "og", "ilgee", "ayal", "ehl", "buc", "bich", "huleel",
];
const VERB_ENDING = /^(?:х|ах|ох|эх|өх|үх|на|нэ|но|нө|ана|эна|с(?:ан|эн|он|өн)\p{L}*|сны\p{L}*|сний\p{L}*|аад|ээд|оод|өөд|даг|дэг|дог|дөг|вал|вэл|бал|бэл|маар|мээр|моор|мөөр|хаар|хээр|хоор|хөөр|ъя|ье|яа|ч|ж|аж|иж|ыж|ээ|оо|өө|аа|лаа|лээ|лоо|лөө|уул|үүл|аарай|ээрэй|оорой|өөрэй|гүй|ах\p{L}*|эх\p{L}*|ох\p{L}*|өх\p{L}*|h|ah|eh|oh|uh|aad|eed|ood|san|sen|dag|deg|val|vel|bal|bel|maar|meer|moor|muur|haar|heer|ya|ye|j|ch|aaraai|eerei|gui)$/u;

/** A word that carries a verb ending by itself: "явмаар", "тааруулсан", "гараад", "tegvel". */
// A polite imperative, even misspelt: "өнөөрэй" for "өгөөрэй" (send it, live 12-08) is a verb, never a place.
const BARE_VERB_ENDING = /(?:аарай|ээрэй|оорой|өөрэй|aarai|eerei|маар|мээр|моор|мөөр|хаар|хээр|аад|ээд|оод|өөд|сан|сэн|сон|сөн|даг|дэг|дог|дөг|вал|вэл|лаа|лээ|aad|eed|ood|maar|meer|moor|san|sen|dag|deg|val|vel)$/u;
/** Comitative / reflexive endings of party words: "хүүхдүүдтэйгээ", "гэр бүлээрээ", "найзуудтайгаа". */
const REFLEXIVE_ENDING = /(?:(?:тай|тэй|той|төй)(?:гаа|гээ|гоо|гөө)|аараа|ээрээ|оороо|өөрөө|тайгаа|тэйгээ)$/u;
const COMITATIVE_ENDING = /(?:тай|тэй|той|төй|tai|tei)$/u;

/** Chat typing doubles letters ("үеээр", "байнаа") and drops vowels ("ямр", "бн"): compare on a collapsed form. */
const collapseRuns = (word: string) => word.replace(/(\p{L})\1+/gu, "$1");
const VOWELS = /[аэиоуөүыеёюяaeiou]/gu;
const skeleton = (word: string) => word.charAt(0) + word.slice(1).replace(VOWELS, "");
const COLLAPSED_FUNCTION_WORDS = new Set([...FUNCTION_WORDS, ...CALENDAR_FOLLOWUP_WORDS].map(collapseRuns));
const FUNCTION_SKELETONS = new Set([...FUNCTION_WORDS, ...CALENDAR_FOLLOWUP_WORDS].filter((word) => word.length >= 3).map(skeleton));

/** A typed variant of a known function word: same word with doubled letters, or with its vowels left out. */
function isTypedFunctionWord(word: string): boolean {
  const collapsed = collapseRuns(word);
  if (COLLAPSED_FUNCTION_WORDS.has(collapsed)) return true;
  // Vowel-dropped typing only when the customer really dropped them (at most one vowel left), so a
  // real place name full of vowels is never mistaken for a filler word.
  const vowels = (collapsed.slice(1).match(VOWELS) || []).length;
  return vowels <= 1 && collapsed.length <= 6 && FUNCTION_SKELETONS.has(skeleton(collapsed));
}

/**
 * "байна уу" / "байгаа юу" typed as one word: "bainu", "bainuu", "bnauu", "бнауу", "bgayu", "байгаюу". Read as a
 * place no trip goes to, it silenced "<holiday> aylal bainu" although the trips were there (live 2026-12-03).
 */
const JOINED_QUESTION = /^(?:бай?нн?у+|b(?:ai)?n+a*u+|b(?:ai)?ga+y?u+|б(?:ай)?н+а*у+|б(?:ай)?га+ю+у*)$/u;

export function isVerbOrFunctionWord(word: string): boolean {
  // «haanaas» as typed: in the list above its doubled letters go, and that is the name of a lake.
  if (/^(?:хаанаас|haanaas|hanaas)$/u.test(word)) return true;
  if (FUNCTION_WORDS.has(word) || CALENDAR_FOLLOWUP_WORDS.has(word) || JOINED_QUESTION.test(word)) return true;
  if (isTypedFunctionWord(word) || ASKING_WORDS.has(collapseRuns(word)) || LET_ME_SEE.test(collapseRuns(word)) || LATIN_PROGRAMME.test(word)) return true;
  // A light verb in any form ("болгооч", "өгөөч", "bolgooch") is a verb, never a place.
  if (LIGHT_VERB.test(word)) return true;
  // "аялал" in any case ("аяллыг", "аялалд") and its Latin spellings: the word for a trip is never a place.
  if (/^(?:аял|ayal|ayl)/u.test(word)) return true;
  // «талаар», «талаарх», «тухай», "talaar" ("about …") in any ending.
  if (/^(?:талаар|talaar|тухай|tuhai|tuxai)/u.test(word)) return true;
  if (BARE_VERB_ENDING.test(word) && word.length >= 5) return true;
  if (REFLEXIVE_ENDING.test(word)) return true;
  // "хөтөлбөртэй", "хүүхэдтэй", "нислэгтэй": a thing the trip HAS, not a place.
  if (COMITATIVE_ENDING.test(word) && word.length >= 5) return true;
  for (const stem of VERB_STEMS) {
    if (word.length > stem.length && word.startsWith(stem) && VERB_ENDING.test(word.slice(stem.length))) return true;
  }
  return false;
}

/** Words of the catalogue: any word inside a trip's name or aliases (a place the customer may name). */
function catalogueWords(trips: TravelTrip[]): { cyrillic: string[]; phonetic: string[] } {
  const cyrillic = new Set<string>();
  const phonetic = new Set<string>();
  for (const trip of trips) {
    for (const word of getTripNameHaystack(trip).split(" ")) {
      if (word.length < 3) continue;
      cyrillic.add(word);
      const latin = phoneticLatinText(word);
      if (latin.length >= 3) phonetic.add(latin);
    }
  }
  return { cyrillic: [...cyrillic], phonetic: [...phonetic] };
}

function stem(word: string): string {
  return word.slice(0, Math.max(4, word.length - 2));
}

function inCatalogue(word: string, words: ReturnType<typeof catalogueWords>): boolean {
  const prefix = stem(word);
  if (words.cyrillic.some((known) => known.startsWith(prefix) || (known.length >= 5 && word.startsWith(known.slice(0, Math.max(4, known.length - 2)))))) return true;
  const latin = placeSound(word);
  if (latin.length < 4) return false;
  const latinPrefix = stem(latin);
  return words.phonetic.some((known) => known.startsWith(latinPrefix) || latin.startsWith(stem(known)));
}

/** Case endings as customers type them ("janjajue giin", "далатаас"): set aside before comparing a place word. */
const PLACE_CASE_ENDING = /(?:giin|iin|iig|aas|ees|oos|ruu|luu|руу|лүү|рүү|луу|гийн|ийн|ын|ийг|аас|ээс|оос|өөс)$/u;
const MIN_MISSPELLED_PLACE = 6;

/**
 * The message with a misspelled place word replaced by the catalogue word it is closest to, or null when there is none.
 * Live 2026-12-03: a long place name typed with two wrong letters matched nothing, so the answer came from the trip
 * the customer had tapped hours earlier. For a long word only: one wrong letter with the first two agreeing, two from
 * seven letters on with the first four agreeing. Case endings never count as agreement: "тэнгисийн" (sea) and
 * "тэнгэрийн" (sky) are different words. Two different places equally close are no correction. Asked only when the
 * message as typed names no trip of its own.
 */
export function respelledPlaces(text: string, trips: TravelTrip[]): string | null {
  const known = new Map<string, { word: string; stem: string; tripIds: Set<string> }>();
  for (const trip of trips) {
    for (const word of getTripNameHaystack(trip).split(" ")) {
      const latin = phoneticLatinText(word);
      if (latin.length < MIN_MISSPELLED_PLACE || GENERIC_ROUTE_WORDS.has(word) || isVerbOrFunctionWord(word) || isAttributeWord(word) || isHomeCityWord(word)) continue;
      const entry = known.get(latin) ?? { word, stem: phoneticLatinText(word.replace(PLACE_CASE_ENDING, "")), tripIds: new Set<string>() };
      entry.tripIds.add(trip.id);
      known.set(latin, entry);
    }
  }
  let changed = false;
  const said = text.replace(/\p{L}+/gu, (typed) => {
    const word = typed.toLowerCase();
    if (word.length < MIN_MISSPELLED_PLACE || GENERIC_ROUTE_WORDS.has(word) || isVerbOrFunctionWord(word) || isAttributeWord(word) || isHomeCityWord(word)) return typed;
    // A letter doubled before the ending is no letter of the name: «valmorriin» is «valmor» with its ending.
    const forms = [...new Set([word, word.replace(PLACE_CASE_ENDING, ""), word.replace(PLACE_CASE_ENDING, "").replace(/(\p{L})\1$/u, "$1")])]
      .map(phoneticLatinText).filter((form) => form.length >= MIN_MISSPELLED_PLACE);
    if (forms.some((form) => known.has(form))) return typed;
    const bare = phoneticLatinText(word.replace(PLACE_CASE_ENDING, ""));
    for (const distance of [1, 2]) {
      const near = [...known].filter(([latin, entry]) => distance === 1
        ? forms.some((form) => form.slice(0, 2) === latin.slice(0, 2) && editWithin(form, latin, 1))
        : bare.length >= 7 && entry.stem.length >= 7 && bare.slice(0, 4) === entry.stem.slice(0, 4) && editWithin(bare, entry.stem, 2));
      if (!near.length) continue;
      // Two spellings kept on one trip (its name and an alias) are one place; words of unrelated trips are a guess.
      const first = near[0][1];
      if (near.some(([, entry]) => ![...entry.tripIds].some((id) => first.tripIds.has(id)))) return typed;
      changed = true;
      return first.word;
    }
    return typed;
  });
  return changed ? said : null;
}

/**
 * A foreign name whose first «х» Russian writes as «г» («Горвент» for «Хорвент»), or null. Only a word that is no place as
 * typed and is one, letter for letter, with «х» (live 2027-01-01: a trip that is sold met silence).
 */
function russianSpelling(text: string, trips: TravelTrip[]): string | null {
  if (!/(?<!\p{L})г\p{L}{4}/iu.test(text)) return null;
  const known = new Set(trips.filter((trip) => trip.status === "active").flatMap((trip) => getTripNameHaystack(trip).split(" ")));
  let changed = false;
  const said = text.replace(/(?<!\p{L})г\p{L}{4,}/giu, (typed) => {
    const word = typed.toLowerCase();
    // «-ийн» after a name that itself ends in «г» is not «-гийн»; «-т/-д» and «-оор» are how a trip is asked about.
    const forms = [word, word.replace(PLACE_CASE_ENDING, ""), word.replace(/(?:ийн|ын|ийг|ыг|аар|ээр|оор|өөр|ад|эд|од|өд|д|т)$/u, "")];
    // «…жоу»: in Chinese names «г» and «х» are two places.
    if (word.includes("жоу") || forms.some((form) => known.has(form)) || GENERIC_ROUTE_WORDS.has(word) || isVerbOrFunctionWord(word)) return typed;
    const own = forms.map((form) => `х${form.slice(1)}`).find((form) => known.has(form) && !GENERIC_ROUTE_WORDS.has(form) && !isVerbOrFunctionWord(form) && !isAttributeWord(form));
    if (!own) return typed;
    changed = true;
    return own;
  });
  return changed ? said : null;
}

/**
 * Everyday words that lie one slip from a place's name: «яг сайхан амраад ирэх» names no city (found in real chats, 2027-01-01).
 * By sound, so «саихан», «сайхнаа» and «sayhan» are the same word as «сайхан».
 */
const EVERYDAY_SOUND = /^(?:sai[hx](?:an|na)\p{L}*|(?:sanal|[hx]atan)(?:aa?|iig|ig|uud|ud|tai)?)$/u;

/**
 * A slip of the fingers in a place name: its letters swapped («Vanlora» for «Valnora»), or one letter (or
 * only its vowels) off when another word of the message names a place of the same trip. Null when nothing is corrected.
 */
export function slippedPlaces(text: string, trips: TravelTrip[]): string | null {
  const russian = russianSpelling(text, trips);
  if (russian) return russian;
  const known = new Map<string, { word: string; tripIds: Set<string> }>();
  const open = trips.filter((trip) => trip.status === "active");
  const skipped = (word: string) => word.length < 5 || (!/^(?:ш|sh)/u.test(word) && EVERYDAY_SOUND.test(placeSound(word))) || GENERIC_ROUTE_WORDS.has(word) || isVerbOrFunctionWord(word) || isAttributeWord(word) || isHomeCityWord(word);
  for (const trip of open) for (const word of getTripNameHaystack(trip).split(" ")) {
    if (skipped(word)) continue;
    const entry = known.get(placeSound(word)) ?? { word, tripIds: new Set<string>() };
    entry.tripIds.add(trip.id);
    known.set(placeSound(word), entry);
  }
  // «я» is «и» and «а» here: the slip is often in where the «и» went.
  const letters = (word: string) => [...collapseRuns(phoneticLatinText(word.replace(/я/g, "иа").replace(/ю/g, "иу")).replace(/y/g, "i"))].sort().join("");
  const said = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  // One word alone is asked about: «Та … чиглэлийг асууж байна уу?» (placeDidYouMean.ts).
  if (said.length < 2) return null;
  const beside = said.flatMap((word) => [...(known.get(placeSound(word))?.tripIds ?? [])]);
  // «Vel Mora» for «Велмора»: a name typed as two words.
  for (let index = 1; index < said.length; index += 1) beside.push(...(known.get(placeSound(said[index - 1] + said[index]))?.tripIds ?? []));
  let changed = false;
  // «Vel Mora» for «Велмора»: two words, neither a place alone, that said together are one place's name.
  const alone = (word: string) => word.length >= 3 && !GENERIC_ROUTE_WORDS.has(word) && !isAttributeWord(word) && !isHomeCityWord(word) && !known.has(placeSound(word));
  const words = [...text.matchAll(/\p{L}+/gu)];
  for (let index = 1; index < words.length; index += 1) {
    const first = words[index - 1], second = words[index];
    const gap = text.slice(first.index + first[0].length, second.index);
    const pair = [first[0].toLowerCase(), second[0].toLowerCase().replace(PLACE_CASE_ENDING, "")];
    if ((gap !== " " && gap !== "-") || !pair.every(alone)) continue;
    const sound = placeSound(pair.join(""));
    // One letter off counts only when neither half is an everyday word by itself.
    const slip = pair.some(isVerbOrFunctionWord) ? 0 : 1;
    const near = sound.length < 7 ? [] : [...known].filter(([other]) => other.slice(0, 2) === sound.slice(0, 2) && editWithin(sound, other, slip));
    if (!near.length || near.some(([, entry]) => ![...entry.tripIds].some((id) => near[0][1].tripIds.has(id)))) continue;
    return text.slice(0, first.index) + near[0][1].word + text.slice(second.index + second[0].length);
  }
  const fixed = text.replace(/\p{L}+/gu, (typed) => {
    const word = typed.toLowerCase(), sound = placeSound(word);
    if (skipped(word) || sound.length < 5 || known.has(sound) || known.has(placeSound(word.replace(PLACE_CASE_ENDING, "")))) return typed;
    const near = [...known].filter(([other, entry]) => other[0] === sound[0] && (
      (sound.length >= 6 && letters(entry.word) === letters(word))
      || (other.slice(0, 2) === sound.slice(0, 2) && (editWithin(sound, other, 1) || (other.length === sound.length && skeleton(other) === skeleton(sound))) && beside.some((id) => entry.tripIds.has(id)))));
    // Two spellings of one place on the same trip are one place; words of unrelated trips are a guess.
    if (!near.length || near.some(([, entry]) => ![...entry.tripIds].some((id) => near[0][1].tripIds.has(id)))) return typed;
    changed = true;
    return near[0][1].word;
  });
  return changed ? fixed : null;
}

/** «4 хотын аялал», «4hotiin aylal»: the trips named by how many cities they visit (12-23: silence). */
export const CITY_COUNT = /(?<![\d.,/-])([2-9])\s*-?\s*(?:н\s+|n\s+)?(?:хотын|хоттой|[hx]ot(?:iin|in|oin|toi|tei)|(?:хот|[hx]ot)(?=\s*[?.!]*$))(?!\p{L})/iu;
export const tripsOfCityCount = (text: string, trips: TravelTrip[]): TravelTrip[] => {
  const count = CITY_COUNT.exec(text)?.[1];
  return count ? trips.filter((trip) => trip.status === "active" && CITY_COUNT.exec(trip.route_name)?.[1] === count) : [];
};

/** Light verbs that make a compound verb with the noun before them: болгох / өгөх / хүргэх (any ending, any script). */
const LIGHT_VERB = /^(?:болго|bolgo|өгө|өгч|өгөөч|ugu|ugch|ugooch|хүргэ|hurge)/iu;

/** A message longer than this is chatter, not a short place question: nothing in it is judged a place. */
const MAX_WORDS_FOR_PLACE_JUDGEMENT = 9;
/** Latin typing is far less predictable than Cyrillic: only a very short message is judged. */
const MAX_WORDS_FOR_LATIN_PLACE = 6;
const MAX_PLACE_CANDIDATES = 2;

/**
 * The words of the message that look like a place the catalogue does not hold.
 * `text` is the customer's words (trip names already removed is best, not required).
 *
 * Judged only when the message is short (a place question is: "Шинэ жилээр Лондон явах аялал байна уу")
 * and few words stay unexplained. A long, chatty message with several words this module cannot
 * place is left alone, and the caller treats it as it always did. `corroborated` skips that
 * confidence gate: a model already reported a place, this only checks that it is in the message.
 */
export function unknownPlaceTokens(text: string, trips: TravelTrip[], options: { corroborated?: boolean } = {}): string[] {
  const cleaned = withoutHolidayWords(text)
    // A year and its marker, however typed: "2027 оны", "2027 ионы", "2027 ioni" are a time, not a place.
    .replace(/(?<!\d)20\d{2}\s*(?:ионы|ионии|ioni|iony|ionii|оны|онд|ony|onii|он|жилийн|жил|jiliin|jil)?(?![\p{L}])/giu, " ")
    // A token that starts with a digit is a number, a date or a count: "30-нд", "2-р", "990k", "12/30".
    .replace(/(?<![\p{L}\d])\d[\p{L}\d./:-]*/gu, " ");
  const all = cleaned.split(/[^\p{L}]+/u).filter(Boolean);
  // A noun right before a light verb is half of a compound verb, never a place: "санал болгооч"
  // (recommend), "зөвлөгөө өгөөч", "sanal bolgooch" (live 2026-11-07: "Хамгийн хямд аялалыг санал
  // болгооч шинэ жилийн" went silent as an unknown place).
  const lightVerbObjects = new Set(all.filter((word, index) => LIGHT_VERB.test(all[index + 1] || "")).map((word) => word.toLowerCase()));
  const words = all.filter((word) => word.length >= 4 && !lightVerbObjects.has(word.toLowerCase()));
  if (!words.length) return [];
  const known = catalogueWords(trips);
  const found: string[] = [];
  for (const word of words) {
    // A travel mode or trip kind in any case or spelling ("газраар", "газрын", "нислэгээр", "gazraar") says how
    // a trip travels, never where: the word list is shared with trip identity (travelModeWords.ts). Applied
    // here only, not inside isVerbOrFunctionWord, which other matchers also use.
    if (isHomeCityWord(word) || isVerbOrFunctionWord(word) || isAttributeWord(word.toLowerCase()) || inCatalogue(word, known)) continue;
    if (!found.includes(word)) found.push(word);
  }
  if (options.corroborated) return found;
  if (all.length > MAX_WORDS_FOR_PLACE_JUDGEMENT || found.length > MAX_PLACE_CANDIDATES) return [];
  const latin = found.some((word) => /^[a-z]+$/.test(word));
  return latin && all.length > MAX_WORDS_FOR_LATIN_PLACE ? [] : found;
}

/** True when `place` (a place a model reported) is still a word of the message after time words are set aside. */
export function reportedPlaceIsInMessage(place: string, text: string, trips: TravelTrip[]): boolean {
  const reported = unknownPlaceTokens(place, trips, { corroborated: true });
  if (!reported.length) return false;
  const present = unknownPlaceTokens(text, trips, { corroborated: true });
  return reported.some((token) => present.some((word) => word.startsWith(stem(token)) || token.startsWith(stem(word))));
}
