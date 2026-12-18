import { normText, phoneticLatinText } from "./travelTextNorm";

/** Details outside the catalog's supported hotel identity and fare fields. */
export const REQUESTED_FACT_FIELDS = [
  "hotel.connectivity", "hotel.facilities", "hotel.room", "hotel.location", "hotel.rating", "other.unsupported",
] as const;
export type RequestedFactField = typeof REQUESTED_FACT_FIELDS[number];
export type RequestedFact = { field: RequestedFactField; evidence: string };

const PROPERTY_FAMILIES: Array<{ field: RequestedFactField; hotelOnly?: boolean; pattern: RegExp }> = [
  { field: "hotel.connectivity", pattern: /(?:^|\s)(?:wi\s*fi|wifi|интерн[еэ]т|вай\s*фай|вайфай)(?=\s|$)/iu },
  // Mongolian adds case and "with" endings: "усан сантай", "бассейнтай", "лифттэй" (held-out 2026-11-02).
  { field: "hotel.facilities", hotelOnly: true, pattern: /(?:^|\s)(?:усан\s*сан\p{L}*|бассейн\p{L}*|pool|swimming|фитнес\p{L}*|fitness|gym|саун\S*|spa|спа\p{L}*|лифт\p{L}*|elevator)(?=\s|$)/iu },
  { field: "hotel.room", hotelOnly: true, pattern: /(?:^|\s)(?:өрөө\S*|орны|ор\s|rooms?|beds?)(?=\s|$)/iu },
  { field: "hotel.location", hotelOnly: true, pattern: /(?:^|\s)(?:байршил\S*|хаана|төвөөс|зайтай|distance|location|where)(?=\s|$)/iu },
  // "Буудал далайгаас хэр хол вэ", "ойрхон уу": a distance the catalogue does not hold.
  { field: "hotel.location", hotelOnly: true, pattern: /(?:^|\s)(?:хэр|hed|her|ямар)\s+(?:хол|ойр\S*|hol|oir\S*)(?=\s|$)|(?:^|\s)(?:хол|ойрхон|ойр|hol|oirhon)\s+(?:уу|юу|вэ|uu|yu|ve)(?=\s|$)|(?:^|\s)(?:далайгаас|далайн\s+эргээс|төвөөс|dalaigaas|tuvuus)(?=\s|$)/iu },
  { field: "hotel.rating", hotelOnly: true, pattern: /(?:^|\s)(?:одтой|одны|од|stars?|rating)(?=\s|$)/iu },
  // "Хэдэн цаг нисэх вэ": flight time is not a trip field; it goes to staff, never guessed.
  // "Нислэг хэдэн цагт" (at what o'clock) is the itinerary's clock time, answered from data: only a
  // duration ("хэдэн цаг нисэх", "нислэг хэдэн цаг") is unsupported.
  { field: "other.unsupported", pattern: /(?:^|\s)(?:хэдэн|хэд|heden|hed)\s+(?:цаг|tsag)(?![\p{L}])\s*(?:нис\S*|яв\S*|nis\S*|yav\S*)|(?:^|\s)(?:нислэг\S*|нисэх|nisleg\S*|niseh)\s+(?:хэдэн\s+цаг(?![\p{L}])|хугацаа\S*|heden\s+tsag(?![\p{L}])|hugatsaa\S*)|flight\s+(?:time|hours|duration)/iu },
  // «Нийт хэдэн хүн явдаг вэ» asks how big the group is, not how many the customer brings (live 12-17: the price again).
  { field: "other.unsupported", pattern: /(?:^|\s)(?:(?:хэдэн|хэд|heden|hed)\s+(?:хүн|hun)\S*\s+(?:явдаг|yavdag)|(?:нийт|niit)\s+(?:хэдэн|хэд|heden|hed)\s+(?:хүн|hun)\S*\s+(?:явах|явдаг|байдаг|yavah|yavdag|baidag))/iu },
  // «…-аас нисэх үү» asks where the flight leaves from: not a new search and not the price (live 12-18).
  // «… нисдэг аялал байна уу» is a search, so a message naming a trip word is left alone.
  { field: "other.unsupported", pattern: /^(?!.*(?:аял|ayl|ayal)).*(?:аас|ээс|оос|өөс|aas|ees|oos)\s+(?:(?:шууд|shuud)\s+)?(?:нисэх|нисдэг|niseh|nisdeg|nisne)(?:\s+(?:юм\s+)?(?:үү|уу|юу|uu|yu))?[\s?.!]*$/iu },
];

/** A «does it fly from there?» fact: a land or direct-flight trip's transport answers it, a land+flight one does not. */
export const isFlightOriginAsk = (evidence: string) => /(?:нисэх|нисдэг|niseh|nisdeg|nisne)(?:\s+(?:юм\s+)?(?:үү|уу|юу|uu|yu))?\s*$/iu.test(evidence)
  && /(?:аас|ээс|оос|өөс|aas|ees|oos)\s/iu.test(evidence);

const fieldSet = new Set<string>(REQUESTED_FACT_FIELDS);
const evidenceIn = (evidence: string, text: string) => {
  const normalized = normText(evidence);
  if (normalized.length < 2) return false;
  if (normText(text).includes(normalized)) return true;
  const phonetic = phoneticLatinText(evidence);
  return phonetic.length >= 3 && phoneticLatinText(text).includes(phonetic);
};

/** A model can identify a question, but cannot manufacture its customer evidence. */
export function parseRequestedFacts(value: unknown, customerText: string): RequestedFact[] {
  if (!Array.isArray(value)) return [];
  const facts = new Map<string, RequestedFact>();
  for (const item of value.slice(0, 12)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (typeof record.field !== "string" || !fieldSet.has(record.field) || typeof record.evidence !== "string") continue;
    const evidence = record.evidence.trim();
    if (evidence.length > 240 || !evidenceIn(evidence, customerText)) continue;
    facts.set(record.field, { field: record.field as RequestedFactField, evidence });
  }
  return [...facts.values()];
}

/**
 * Bounded hotel-property coverage supplements model extraction. Identity text
 * is removed first: selecting a hotel named after an amenity is not a question
 * about that amenity. These requirements never choose trips or invent facts.
 */
export function requestedFactsFromText(customerText: string, options: { ignoredPhrases?: string[]; hotelContext?: boolean } = {}): RequestedFact[] {
  let text = normText(customerText);
  const hotelContext = options.hotelContext || /буудал|hotel|buudal/iu.test(text);
  for (const phrase of [...(options.ignoredPhrases || [])].sort((a, b) => b.length - a.length)) {
    const identity = normText(phrase);
    if (identity) text = text.split(identity).join(" ");
  }
  return PROPERTY_FAMILIES.flatMap(({ field, hotelOnly, pattern }) => {
    if (hotelOnly && !hotelContext) return [];
    const evidence = pattern.exec(text)?.[0].trim();
    return evidence ? [{ field, evidence }] : [];
  });
}
