/**
 * Everyday words the way customers type them on a phone, written the way the rules read them. One missing spelling was
 * one unanswered customer: in the week to 2026-12-28 «2 tom hvn 2 hvvhed», «Мэдээлэл авий», «12сарийн29», «Une ged be»
 * all got silence, while the same words spelled out were answered. Only words that can be nothing else; never a place
 * (places are matched against the catalogue, placeLikeTokens.ts). What is stored for the consultant stays as typed.
 */
import { readableDates } from "./customerDateSpelling";

const L = "(?<!\\p{L})", R = "(?!\\p{L})";
const word = (source: string, flags = "giu") => new RegExp(`${L}(?:${source})${R}`, flags);

const SPELLINGS: Array<[RegExp, string]> = [
  // Who travels: «hvn», «xvn», «хvн»; «hvvhed», «xvvxed», «huuhd», «хуухэд».
  [/(?<!\p{L})(?:[hx]v{1,2}|xu)n(?=(?:tei|ii|iig|ees)?(?!\p{L}))/giu, "hun"],
  [/(?<!\p{L})[хh]vн/giu, "хүн"],
  [/(?<!\p{L})[hx](?:uu|vv|uv|vu|u|v)[hx]e?d(?!ii|e)/giu, "huuhed"],
  [/(?<!\p{L})[hx](?:vv|uv|vu|v)[hx]d(?=ii)/giu, "huuhd"],
  [/(?<!\p{L})х(?:vv|v|уу|у)х(?=э?д)/giu, "хүүх"],
  // «neg 3 nast huuhd» is one child of three; «Hvvhed 9nas» and «9 настай хүүхэд» say the same.
  [/(?<!\p{L})(?:neg|нэг)\s+(?=\d{1,2}\s*(?:nas|нас))/giu, "1 "],
  [/(\d)\s*nast(?!\p{L})/giu, "$1 nastai"],
  [/(?<!\p{L}|\d\s*)(?:huuhed|хүүхэд)\s*[-:]?\s*(\d{1,2})\s*(?:nas|нас)(?:tai|тай)?(?!\p{L})/giu, "$1 настай хүүхэд"],
  [/(?<=\d\s*(?:tom\s*|том\s*)?)hun\s?tei(?!\p{L})/giu, "hun"],
  // «5 suudal sonirhoj bna»: five people. «1 сарын 5 суудал» is a day.
  [/(?<!(?:сарын|сар|sariin|sar)\s*|[\d./-])(\d{1,2})\s*(?:ширхэг\s*)?(?:suudal|суудал)(?=\s+(?:сонирх|sonirh|захиал|zahial|ав[ъь]?я|авмаар|авах|avya|avmaar|avah))/giu, "$1 хүн"],
  // «мэдээлэл авы / авий / awaya», «Medeelel baya», «harah gsiiin».
  [word("авы|авий|авии|авия|авъяа|авьяа|авьяа|авя"), "авъя"],
  [word("[ae]w?v?[wv]a?ya+|[ae][wv]iya+|[ae][wv]iy"), "avya"],
  [/(?<=(?:medee?l+el|hutulbur|hotolbor|une)\s+)ba?ya(?!\p{L})/giu, "avya"],
  [word("ge?s[ie]{1,4}n"), "gesen"],
  // «Une ged be», «Үнэ хэмжээ хэд вэ».
  [/(?<=(?<!\p{L})(?:une|vne|unii|үнэ)\s+)ged(?!\p{L})/giu, "hed"],
  [/(?<!\p{L})үнэ\s+хэмжээ(?!\p{L})/giu, "үнэ"],
  // «une hedwe», «hedve»; «medeelel garsanu».
  [word("[hx]ed[vw]e+"), "hed ve"],
  // «shuud nisleg munuu»: «мөн үү».
  [/(?<=nisleg(?:tei)?\s+)m[uo]+n\s?(?:uu|vv|u)(?!\p{L})/giu, "bnu"],
  [/(?<=(?<!\p{L})gar(?:a?san|na))u{1,2}(?!\p{L})/giu, " uu"],
  // Days and months: «12сарийн29», «30. Нд.», «12.30 niih», «11-ных», «12.30 ни».
  [/(?<=\d\s*)сар[иы]й?н(?!\p{L})/giu, " сарын "],
  [/(?<=\d)\s*\.\s*(нд|ны|ний)(?!\p{L})\.?/giu, " $1"],
  [/(?<=\d\s?)(?:niih|nih|n?i{2,3})(?!\p{L})/giu, "nii"],
  // «1.20 noor», «1.20-ноор», «20-ны орчим»: about that day; the day itself is looked up, then the nearest ones.
  [/(?<=\d)\s*-?\s*(?:noo?r|ноо?р)(?!\p{L})/giu, "-нд"],
  [/(?<=\d)\s*-?\s*(?:nd|нд|nii|ны|ний)\s+(?:orchim|орчим|ойролцоо|oirolts?oo)(?:oor|оор|d|д)?(?!\p{L})/giu, "-нд"],
  // «mrgsh», «mrgshiin garah», «margaashiin», «маргашийн».
  [word("m(?:a?rga*|rg)s?h(?:iin|iyn|in|nii)?"), "margaash"],
  [word("марга+ш(?:ийн|ны|ын)?"), "маргааш"],
  [/(?<=\d)\s*-?\s*(?:ных|нийх)(?!\p{L})/giu, "-ний"],
  [/(?<=\d\s?)ни(?!\p{L})/giu, "ний"],
  [word("хув[иа]а?рь?"), "хуваарь"],
  // «шинэ он гаргах аялал»: seeing the New Year in.
  [/(?<!\p{L})шинэ\s+он(?:ыг)?\s+гарга\p{L}*/giu, "шинэ оны"],
  // «байгаа юж», «бгаамуу», «bgamuu».
  [/(?<=(?:байгаа|бгаа)\s*)юж(?!\p{L})/giu, "юу"],
  [word("ба?й?га+м\\s?у+"), "байгаа юу"],
  [word("ба?й?на+у+"), "байна уу"],
  [word("ba?i?ga+m\\s?u+"), "baigaa yu"],
  // «шууд нэислэг», «нислег».
  [/(?<!\p{L})(?!нислэг)н[эеи]{1,3}сл[эе]г/giu, "нислэг"],
  // «5 өдрийн аялал», «5 honogiin aylal», «7 udriin ayalal»: a trip's length, said the way the rules read it. A day of the
  // month («1 сарын 5 өдрийн») is not one.
  [/(?<!(?:сарын|сар|sariin|sar)\s*|[\d./,-]\s?)(\d{1,2})\s*-?\s*(?:өдрийн|[uoө]d[uoö]?r(?:iin|iyn|in)|[hx]on[ou]?g(?:iin|iyn|in))(?=\s+(?:аял|a[iy]a?l|хөтөлбөр|h[uo]t[uo]l))/giu, "$1 хоногийн"],
  // «Ямар2 аялал», «yamar2 aylal», «юу2 авах»: the word said twice.
  [/(?<!\p{L})(ямар|юу|хаана|хэзээ|yamar|yuu?|haana|hezee)\s?2(?=\s+\p{L})/giu, "$1 $1"],
  // «Ойрхон нислэг явах газар бну»: somewhere to fly to, «газар» being a place and not «by land».
  [/(?:(?<!\p{L})(?:ойрхон|oirhon)\s+)?(?<!\p{L})(?:нисл[эе]г(?:ээр|т[эе]й)?|nisl[ei]g(?:eer|tei)?)\s+(?:(?:явах|yvah|yavah|yawah)\s+)?(?:газар|gazar)(?=\s*(?:бн|бай|бий|бол|bn|bai|bii|bga|[?.!]|$))/giu, "ямар нислэгтэй аяллууд"],
  // «Би нь ганцаараа явах нь ээ»: one grown-up. A question («ганцаараа явж болох уу») is not one.
  [/^\s*(?:(?:би|bi)\s+)?(?:(?:нь|ni)\s+)?(?:ганцаараа|gan[ct]?[sz]?aaraa)(?:\s+(?:явна|явах|явмаар|явъя|yavna|yvna|yavah|yvah|yawna|yawah))?(?:\s+(?:байна|бна|байгаа|юм|bna|bgaa|yum))?(?:\s+(?:нь|ni))?(?:\s*(?:ээ|аа|шүү|ee|shuu))?\s*[.!]*\s*$/iu, "1 том хүн"],
  // The Russian spelling of a Chinese name: «чж» is the sound Mongolian writes «ж».
  [/чж/giu, "ж"],
  // «Саынмбнуу», «Сайнбнуу»: the greeting run together.
  [/^\s*са\p{L}{1,2}н?м?бн[ау]+(?!\p{L})/iu, "сайн байна уу"],
];

const CHILD = /хүүх|huuh|нярай|nyarai/iu;
const BIRTH_YEAR = /(?<![\d./-])(20\d\d)(?!\d|[./-]\d|\s*(?:он\p{L}*|on\p{L}*)?\s*\d{1,2}\s*-?\s*(?:р\s*)?(?:сар|sar))\s*(?:(?:он|on)(?:ы|д|ii|nii|d|y)?(?!\p{L}))?/giu;
const SAID_AGES = /(?<!\d)\d{1,2}(?:\s+\d{1,2})*\s*(?:настай|нас|nastai|nas)(?!\p{L})/giu;

/**
 * «3 хүүхэд 2012, 2015, 2019 оны», «2012 bolon 2015 bolon 2019»: children told by the year they were born in, as some fares
 * are written (live 2026-12-26: read as no party at all). Written as ages with a mark («төрсөн 14, 11 настай»), so the request
 * keeps the exact year (tripRequest.ts); only beside a child word, or years alone.
 */
function birthYearsAsAges(text: string, now: Date): string {
  const years = [...text.matchAll(BIRTH_YEAR)].map((match) => Number(match[1]));
  const ages = years.map((year) => now.getUTCFullYear() - year);
  if (!ages.length || ages.some((age) => age < 0 || age > 17)) return text;
  const rest = text.replace(BIRTH_YEAR, " ").replace(/(?<!\p{L})(?:болон|ба|bolon|ba|төрсөн|tursun|torson)(?!\p{L})|[,.;:&+]/giu, " ").replace(/\s+/gu, " ").trim();
  // «2014 онд төрсөн 12 настай»: the age is already said, and is the same child.
  const said = [...rest.matchAll(SAID_AGES)].flatMap((match) => match[0].match(/\d{1,2}/g) ?? []);
  if (said.length && said.length !== ages.length) return text;
  if (rest ? !CHILD.test(rest) || /аялал|a[iy]a?lal|үнэ|(?<!\p{L})une/iu.test(rest) : ages.length < 2 && ages[0] < 1) return text;
  return `${rest.replace(SAID_AGES, " ")} төрсөн ${ages.join(", ")} настай`.replace(/\s+/gu, " ").trim();
}

/** The message with these words written out; the same string when there is nothing to change. */
export function readableSpelling(text: string, now = new Date()): string {
  let read = text;
  for (const [typed, plain] of SPELLINGS) read = read.replace(typed, plain);
  read = birthYearsAsAges(readableDates(read, now), now);
  return read === text ? text : read.replace(/[^\S\n]+/gu, " ").trim();
}
