/**
 * Everyday words the way customers type them on a phone, written the way the rules read them. One missing spelling was
 * one unanswered customer: in the week to 2026-12-28 «2 tom hvn 2 hvvhed», «Мэдээлэл авий», «12сарийн29», «Une ged be»
 * all got silence, while the same words spelled out were answered. Only words that can be nothing else; never a place
 * (places are matched against the catalogue, placeLikeTokens.ts). What is stored for the consultant stays as typed.
 */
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
  // Days and months: «12сарийн29», «30. Нд.», «12.30 niih», «11-ных», «12.30 ни».
  [/(?<=\d\s*)сар[иы]й?н(?!\p{L})/giu, " сарын "],
  [/(?<=\d)\s*\.\s*(нд|ны|ний)(?!\p{L})\.?/giu, " $1"],
  [/(?<=\d\s?)niih(?!\p{L})/giu, "nii"],
  [/(?<=\d)\s*-?\s*(?:ных|нийх)(?!\p{L})/giu, "-ний"],
  [/(?<=\d\s?)ни(?!\p{L})/giu, "ний"],
  [word("хув[иа]а?рь?"), "хуваарь"],
  // «шинэ он гаргах аялал»: seeing the New Year in.
  [/(?<!\p{L})шинэ\s+он(?:ыг)?\s+гарга\p{L}*/giu, "шинэ оны"],
  // «байгаа юж», «бгаамуу», «bgamuu».
  [/(?<=(?:байгаа|бгаа)\s*)юж(?!\p{L})/giu, "юу"],
  [word("ба?й?га+м\\s?у+"), "байгаа юу"],
  [word("ba?i?ga+m\\s?u+"), "baigaa yu"],
  // «шууд нэислэг», «нислег».
  [/(?<!\p{L})(?!нислэг)н[эеи]{1,3}сл[эе]г/giu, "нислэг"],
  // «5 өдрийн аялал», «5 honogiin aylal», «7 udriin ayalal»: a trip's length, said the way the rules read it. A day of the
  // month («1 сарын 5 өдрийн») is not one.
  [/(?<!(?:сарын|сар|sariin|sar)\s*|[\d./,-]\s?)(\d{1,2})\s*-?\s*(?:өдрийн|[uoө]d[uoö]?r(?:iin|iyn|in)|[hx]on[ou]?g(?:iin|iyn|in))(?=\s+(?:аял|a[iy]a?l|хөтөлбөр|h[uo]t[uo]l))/giu, "$1 хоногийн"],
  // «Саынмбнуу», «Сайнбнуу»: the greeting run together.
  [/^\s*са\p{L}{1,2}н?м?бн[ау]+(?!\p{L})/iu, "сайн байна уу"],
];

/** The message with these words written out; the same string when there is nothing to change. */
export function readableSpelling(text: string): string {
  let read = text;
  for (const [typed, plain] of SPELLINGS) read = read.replace(typed, plain);
  return read === text ? text : read.replace(/[^\S\n]+/gu, " ").trim();
}
