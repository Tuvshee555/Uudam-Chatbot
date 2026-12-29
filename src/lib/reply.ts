import type { TravelTrip } from "./travelTypes";
import { parseDepartureDateText, withoutVerifiedReturnDays } from "./travelDates";
import { withoutHolidaySpans } from "./holidayCalendar";
import { BOOKING_WEBSITE_URL } from "./bookingWebsite";
import { ALL_TRIPS_WEB_LINE, NEXT_QUESTION_DESTINATION } from "./nextQuestionText";
import { mentionedOfferHotel, quotablePrices, tripBookingFacts, tripSupportsDate } from "./tripFacts";

const WEBSITE_URL = "";
const WEBSITE_REPLY =
  "Төлбөрийн заавар, дансны мэдээллийг чат дээр баталгаажуулахгүй. Тухайн оператороос албан ёсоор баталгаажуулж авна уу.";

/**
 * REFER protocol — the model's machine-readable "I don't have this data"
 * signal. Callers should create/alert a staff handoff and acknowledge that
 * handoff to the customer without exposing the token or inventing an answer.
 * "SILENT" is kept as a legacy alias.
 *
 * Lives here (env-free reply helpers) rather than in conversation.ts so tests
 * and callers can use it without dragging in the DB/env import chain.
 */
export function isReferReply(text: string): boolean {
  const firstLine = (text || "").trim().split("\n")[0]?.trim().toUpperCase() ?? "";
  return firstLine === "REFER" || firstLine === "SILENT" || /^(REFER|SILENT)\b/.test(firstLine);
}

/**
 * Machine token (like REFER) returned by the program builder when a customer
 * asks specifically for pictures and the trip has no photos or brochure.
 * Never shown to anyone: the no-data silence patterns match it, so both the
 * webhook and the demo suppress the reply and record the handoff.
 */
export const TRIP_MEDIA_UNAVAILABLE_SILENT = "NOTRIPMEDIA";

export const NO_DATA_HANDOFF_REPLY =
  "Энэ асуултыг манай аяллын зөвлөхөд дамжууллаа. Мэдээллийг шалгаад танд энд хариу өгнө 🙏";

/**
 * Asked when a customer wants a price / programme / information but names no
 * trip ("Үнэ", "Хөтөлбөр", "Хэд хоногийн аялал хэдэн төг вээ"). Staff hand-off
 * (and a paused bot) is for questions the bot truly cannot answer; this one it
 * can, by asking the same thing a person would.
 */
export const WHICH_TRIP_CLARIFY_REPLY =
  "Ямар аялал сонирхож байна вэ? Чиглэл эсвэл явах сараа бичээрэй 😊";

/** Asked a second time in a row: not the same line again, but where every trip and day can be seen. */
export const WHICH_TRIP_AGAIN_REPLY = `Бүх аялал, гарах өдөр, үнэ эндээс харагдана: ${BOOKING_WEBSITE_URL}/departures\nТаалагдсан аяллынхаа нэр эсвэл чиглэлийг бичээрэй, дэлгэрэнгүйг нь хэлж өгье 😊`;

/** The same single question for a customer writing English. */
export const WHICH_TRIP_CLARIFY_REPLY_EN =
  "Which trip are you interested in? A city or a month is enough 😊";

const TRIP_WORD = /аял|ayal|ayl/iu;
const INFO_WORD = /мэдээлэл|medeelel|medelel/iu;
/**
 * "Аяллын мэдээлэл авъя" wants to know what trips there are: a bare "Аль аялал вэ?" left the customer talking to a wall
 * (owner, 2026-12-03). The website, then the one question that moves it on; the question stays last (nextQuestionText.ts).
 */
export const TRIP_INFO_REPLY = `${ALL_TRIPS_WEB_LINE} ${BOOKING_WEBSITE_URL}\n${NEXT_QUESTION_DESTINATION}`;

/** "Аяллын мэдээлэл авъя", whether or not it also names a trip. */
export function asksForTripInfo(text: string): boolean {
  return TRIP_WORD.test(text) && INFO_WORD.test(text);
}

/** The bot's own «which trip?» question, in either language. */
export function isWhichTripQuestion(reply: string): boolean {
  return [WHICH_TRIP_CLARIFY_REPLY, WHICH_TRIP_AGAIN_REPLY, WHICH_TRIP_CLARIFY_REPLY_EN].includes(reply.trim());
}

export function whichTripClarifyReply(text: string, lastBotReply?: string | null): string {
  if (lastBotReply && isWhichTripQuestion(lastBotReply)) return WHICH_TRIP_AGAIN_REPLY;
  if (asksForTripInfo(text)) return TRIP_INFO_REPLY;
  // «hi medeelel uguuch» is Mongolian with a greeting on it, not English (live 12-18).
  const mongolian = /\b(?:medee?lel|medelel|uguu\p{L}*|ugnu|avii|avya|bn|bna|baina|bga|yu|uu|ve|hed|une|aylal|ayalal|sain)\b/iu.test(text);
  const english = !mongolian && !/[\u0400-\u04FF]/.test(text) && /\b(?:you|your|the|about|can|could|tell|ad|ads|please|info|information|details|hello|hi|how|much|price|tour|trip|travel)\b/i.test(text);
  return english ? WHICH_TRIP_CLARIFY_REPLY_EN : WHICH_TRIP_CLARIFY_REPLY;
}

/**
 * Sent when the AI provider cannot be used (billing, key, rate limit, outage) and only after the
 * staff lead was saved: an outage is never unexplained silence (owner, 2026-10-30). Missing data
 * is a different case and stays silent.
 */
export const AI_OUTAGE_HANDOFF_REPLY =
  "Уучлаарай, систем түр саатаж байна. Таны асуултыг аяллын зөвлөхөд дамжууллаа, удахгүй энд хариулна 🙏";

export function buildHandoffAcknowledgement(options: { aiOutage?: boolean } = {}) {
  return options.aiOutage ? AI_OUTAGE_HANDOFF_REPLY : NO_DATA_HANDOFF_REPLY;
}

/**
 * An organisation, a team or a group of colleagues asking for travel, or a customer asking for a
 * route / quote outside the standard programmes (needDispatch.ts). Only what the company itself
 * publishes on its custom-trip page: trips on the customer's own dates exist for family, friends and
 * colleagues; staff prepare a programme and a price offer once the customer gives the destination,
 * approximate dates and number of travellers; a booking is confirmed only after the terms are agreed.
 * It must never mention a discount, free seats, barter or a guaranteed price: none of that is data.
 */
export const GROUP_INQUIRY_REPLY =
  "Манайд гэр бүл, найз нөхөд, хамт олны хүссэн өдрөөр тусгай аялал зохион байгуулах боломж бий. Та чиглэл, ойролцоо огноо, аялагчдын тоогоо хэлбэл аяллын зөвлөх хөтөлбөр, үнийн санал бэлтгэнэ. Захиалга нь нөхцөл тохирсны дараа баталгаажна.";

/** Added only after the staff lead was saved: it states a fact that is then true. */
export const GROUP_INQUIRY_HANDOFF_LINE = "Таны хүсэлтийг аяллын зөвлөхөд дамжууллаа.";

/** The ONE detail asked next, in this order of usefulness; never all of them at once. */
export const GROUP_INQUIRY_QUESTIONS = {
  groupSize: "Нийт хэдэн хүн явах вэ?",
  destination: "Аль чиглэлд явахыг хүсэж байна вэ?",
  month: "Аль сард явахыг хүсэж байна вэ?",
  budget: "Нэг хүнд ногдох төсөв хэд орчим вэ?",
} as const;

const PAYMENT_LEAK_PATTERNS: RegExp[] = [
  /\/register/i,
  /регистер\s*хуудас/i,
  /register\s*page/i,
  /данс\s*(?:руу\s*)?шилжүүл/i,
  /данс(?:аар|ны\s*дугаар)/i,
  /qpay\s*(?:эсвэл|болон|-?р\s*төл|-?аар\s*төл)/i,
  /(?:qpay|кюпэй).{0,30}(?:төл|шилжүүл)/i,
  /төлбөрийг\s*(?:qpay|кюпэй|данс)/i,
];

function containsLeakedPaymentInstruction(text: string) {
  if (!text) return false;
  if (WEBSITE_URL && text.includes(WEBSITE_URL)) return false;
  return PAYMENT_LEAK_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Payment instructions (bank transfer, QPay) never go out in chat. Only the
 * lines that carry them are removed: replacing the whole reply turned a trip
 * list for "мэдээлэл явуулаад өгөөрэй" into a payment warning because one line
 * mentioned paying "дансаар". When the payment lines were the answer (little
 * else left), the reply is the standard warning.
 */
export function enforceWebsiteForPayment(text: string) {
  if (!containsLeakedPaymentInstruction(text)) return text;
  const kept = text
    .split("\n")
    .filter((line) => !containsLeakedPaymentInstruction(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (containsLeakedPaymentInstruction(kept) || kept.length < text.trim().length * 0.5) return WEBSITE_REPLY;
  return kept;
}

export function reconcilePhotoAttachmentReply(text: string, hasAttachedMedia: boolean) {
  if (!hasAttachedMedia) return text;
  return text.replace(
    /\n\nОдоогоор энэ аяллын нэмэлт зураг системд ороогүй байна\. 🙌/g,
    "\n\nЗургийг хавсаргалаа.",
  );
}

const NO_DATA_REPLY_PATTERNS: RegExp[] = [
  /^NOTRIPMEDIA\b/,
  /\u0433\u0430\u0440\u0430\u0445\s+\u0430\u044f\u043b\u0430\u043b\s+\u0430\u043b\u0433\u0430\s+\u0431\u0430\u0439\u043d\u0430/i,
  /\u043e\u0434\u043e\u043e\u0433\u0438\u0439\u043d\s+\u043c\u044d\u0434\u044d\u044d\u043b\u044d\u043b\u0434\s+\u0430\u043b\u0433\u0430\s+\u0431\u0430\u0439\u043d\u0430/i,
  /\u043c\u044d\u0434\u044d\u044d\u043b\u044d\u043b\s+\u0431\u0430\u0439\u0445\u0433\u04af\u0439\s+\u0431\u0430\u0439\u043d\u0430/i,
  /\u0442\u043e\u0445\u0438\u0440\u043e\u0445\s+\u04af\u043d\u0438\u0439\u043d\s+\u043c\u044d\u0434\u044d\u044d\u043b\u044d\u043b\s+\u043e\u043b\u0434\u0441\u043e\u043d\u0433\u04af\u0439/i,
  /(?:аялал|чиглэлд).{0,80}тодорхой олдсонгүй/i,
  /үнийн мэдээлэл (?:олдсонгүй|одоогоор тодорхойгүй)/i,
  /мэдээлэл(?:\s+одоогоор)?\s+тодорхойгүй байна/i,
  /үнэ\s+тодорхойгүй/i,
  /зөвлөхөөр.{0,40}баталгаажуул(?:ах|на)\s*(?:хэрэгтэй|шаардлагатай|уу)/i,
  /баталгаажуулах шаардлагатай/i,
  /мэдээлэл одоогоор тодорхойгүй/i,
  // NOTE deliberately absent: "зураг системд ороогүй". That phrase was the
  // harmless no-photos FOOTNOTE appended to complete, correct program answers
  // (name, dates, prices, itinerary) — matching it here ghosted customers on
  // 18 of 25 active trips that simply lack photos. Missing pictures are not
  // missing data; only genuine no-answer replies belong in this list.
  /хүний ажилтантай холбож өгье/i,
  // The model stating it lacks the answer instead of outputting REFER. The owner's
  // rule is silence when the answer is unknown, so these are never sent.
  /мэдээлэлд\s+байхгүй/i,
  /мэдэхгүй байна/i,
  /туслах боломжгүй/i,
  // The same refusal in other words (real replies 10-01..10-18): "энэ талаар мэдээлэл өгөх
  // боломжгүй", "PDF шууд илгээх боломжгүй", "QR код унших боломжгүй", "вэбсайтын хаяг /
  // оффисын дугаар өгөх боломжгүй" (both exist), "<аялал>-ын мэдээлэл харагдахгүй байна",
  // "энэ асуулт аялалтай холбоогүй". Each answered nothing and sent the customer away.
  /(?:өгөх|хуваалцах|илгээх|унших|нээх|татах)\s+боломжгүй/i,
  /(?:мэдээлэл|аялал)[^.!?]{0,40}харагдахгүй\s+байна/i,
  /аялалтай\s+холбоогүй/i,
  // "<газар> чиглэлийн аялал манайд байхгүй", "систем алдаатай байна", "… татаж чадсангүй",
  // "мессеж илгээхэд алдаа гарлаа": the bot saying it has nothing or failed is not an answer.
  /манайд\s+(?:одоогоор\s+)?байхгүй/i,
  // The model denying a kind of trip ("Хайнан чиглэлд шууд нислэгтэй аялал байхгүй байна") while
  // the catalogue has them (real chat 10-26). Which trips fly direct is answered from the data
  // by code, never by the model; its own "there is none" is a guess.
  /(?:нислэгтэй|нислэг\s+хосолсон|газрын)\s+аялал\s+(?:одоогоор\s+)?байхгүй/i,
  // The same for a date: "2-р сарын 3-нд гарах аялал байхгүй байна" / "1 сарын 20-нд гарах Хайнан
  // чиглэлийн аялал байхгүй" for a trip that does depart then (real chats 10-26, 10-27).
  // Which dates a trip leaves on is read from its data by code; the model's "none" is a guess.
  /гарах\s+(?:\S+\s+){0,3}аялал\s+(?:одоогоор\s+)?байхгүй/i,
  /алдаатай\s+байна|алдаа\s+гарлаа/i,
  /(?:татаж|олж|уншиж|илгээж|нээж|хариулж)\s+чадсангүй/i,
  // The prompt's own section name leaking into a reply ("одоогоор Context-д байхгүй").
  /(?:^|[^\p{L}])context(?:[^\p{L}]|$)/iu,
];

// The phone-number ask on its own ("Утасны дугаараа үлдээвэл … залгана 🙌")
// answers nothing — a replayed real question about return seats got only this.
const PHONE_ASK_ONLY = /^(?:утасны дугаараа үлдээвэл[^.!?]*?(?:залгана|холбогдоно)[^\p{L}]*)$/iu;

// "Contact our consultant for details" as the WHOLE answer: no number, no price, nothing
// from the data — a deflection, e.g. "Хувиараа явах гэж байгаа бол аяллын зөвлөхтэй
// холбогдож дэлгэрэнгүй мэдээлэл авахыг зөвлөж байна." Staff take these silently.
const CONSULTANT_REDIRECT = /зөвлөх(?:тэй|өөс|өд)\s+(?:холбогдо|хандаж|тодруул)/i;

export function shouldSilenceNoDataReply(text: string): boolean {
  const normalized = (text || "").replace(/\s+/g, " ").trim();
  if (!normalized) return true;
  if (PHONE_ASK_ONLY.test(normalized)) return true;
  // A reply that names a trip (catalog names are written in capitals) carries a fact and is kept.
  if (CONSULTANT_REDIRECT.test(normalized) && !/[А-ЯӨҮЁ]{4,}/.test(normalized)
    && !/\d|https?:\/\//.test(normalized.replace(/Утасны дугаараа үлдээвэл[^.!?🙌]*[.!?🙌]*/gi, ""))) return true;
  return NO_DATA_REPLY_PATTERNS.some((pattern) => pattern.test(normalized));
}

// Booking terms the model must never make up: each topic is allowed in a reply
// only when the catalog Context it was given talks about it.
const BOOKING_TERM_TOPICS: Array<{ reply: RegExp; context: RegExp }> = [
  { reply: /урьдчилгаа/i, context: /урьдчилгаа/i },
  { reply: /цуцл|буцаалт|буцаан олгол/i, context: /цуцл|буцаалт|буцаан олгол/i },
  { reply: /бичиг баримт|паспорт/i, context: /бичиг баримт|паспорт/i },
  { reply: /(?:^|[^\p{L}])виз/iu, context: /(?:^|[^\p{L}])виз/iu },
  { reply: /бүрэн\s+төл/i, context: /бүрэн\s+төл|төлбөрийн нөхцөл/i },
];

/**
 * The prompt already says to answer deposits, documents, visas and
 * cancellation only from a trip's 'Захиалгын нөхцөл'. The model still wrote
 * "pay in full before the trip; contract, passport, visa" for a customer when
 * no such terms existed. A reply that states a term the Context never
 * mentions becomes REFER: staff answer it, the bot does not invent policy.
 */
export function guardInventedBookingTerms(
  reply: string,
  promptUserText: string,
  candidateTrips: TravelTrip[] = [],
): string {
  const start = promptUserText.indexOf("Context:");
  const tail = start >= 0 ? promptUserText.slice(start) : promptUserText;
  const end = tail.search(/\n(?:Persistent customer memory|Private pre-answer analysis|Conversation so far|User):/);
  const catalogContext = end >= 0 ? tail.slice(0, end) : tail;
  const relevantContext = candidateTrips.length > 0
    ? candidateTrips.map(tripBookingFacts).join("\n")
    : catalogContext;
  const invented = BOOKING_TERM_TOPICS.some(
    (topic) => topic.reply.test(reply) && !topic.context.test(relevantContext),
  );
  return invented ? "REFER" : reply;
}

// Commercial terms are company policy, not something a model may infer: a reply may state a
// discount, a group price, barter or a contract / corporate benefit only when the trip data or the
// configured settings (discount_policies, special_offers, faq) hold it. A real reply on 2026-11-05
// answered "Тийм. 40-45 хүнтэй группт тусгай хямдрал санал болгодог" with every one of those empty.
const COMMERCIAL_CLAIM_TOPICS: Array<{ reply: RegExp; fact: RegExp }> = [
  { reply: /хямдр|хөнгөлөлт|урамшуул|hongolt|discount|promotion|\bpromo\b|2\+1|5\+1/iu, fact: /хямдр|хөнгөлөлт|урамшуул|discount|promo|2\+1|5\+1|bonus|бонус|үнэгүй/iu },
  { reply: /групп\p{L}*\s+(?:үнэ|тариф|нөхцөл)|group\s+(?:price|rate|terms)|хамт\s*олн\p{L}*\s+(?:үнэ|тариф|нөхцөл)|тусгай\s+үнэ/iu, fact: /групп|group|хамт\s*олон|тусгай\s+үнэ/iu },
  { reply: /бартер|barter/iu, fact: /бартер|barter/iu },
  { reply: /байгууллагын\s+(?:гэрээ|үнэ|хөнгөл|хямдр)|корпорат|corporate|нэхэмжлэ[хл]|гэрээгээр/iu, fact: /байгууллагын\s+(?:гэрээ|үнэ|хөнгөл|хямдр)|корпорат|corporate|нэхэмжлэ[хл]|гэрээгээр/iu },
];

/**
 * `commercialFacts` is the text a reply may rely on for commercial terms (commercialFacts.ts: the
 * candidate trips' own notes and discount data, plus the configured offers, policies and FAQ). A
 * claim the facts do not contain becomes REFER: staff answer it, the bot does not invent policy.
 */
export function guardInventedCommercialClaims(reply: string, commercialFacts: string): string {
  const invented = COMMERCIAL_CLAIM_TOPICS.some((topic) => topic.reply.test(reply) && !topic.fact.test(commercialFacts));
  return invented ? "REFER" : reply;
}

// A tugrik figure in a reply: "3,490,000₮", "3.490.000 ₮", "3490000 төгрөг".
// No trailing \b: "₮" is not a "word" character to JS regex, so \b right
// after it never matches when followed by punctuation or end-of-string
// (which is most of the time) — it silently matched nothing at all.
const TUGRIK_AMOUNT_RE = /(\d{1,3}(?:[.,]\d{3}){1,4}|\d{4,})\s*(?:₮|төгрөг|tugrik|mnt)(?![\p{L}])/giu;

/** Exact names scope a reply section; an embedded shorter name is not a second trip. */
/**
 * The line without the trips' own names and their own departure texts, for reading dates out of it. A
 * date inside a trip's name («… - 2026-12-15-с өмнөх өдрүүдэд хамт олны захиалга авна») or inside its
 * departure rule («12/15-аас өмнөх өдрүүдэд хамт олны захиалгаар») is the operator's own wording, not a
 * departure the reply claims: read as one, every answer about such a trip was silenced (2026-11-11).
 */
export function withoutOwnTripWords(line: string, trips: TravelTrip[]): string {
  let rest = line.normalize("NFKC");
  const own = trips.flatMap((trip) => [trip.route_name, ...(trip.departure_dates || []).filter((date) => !/^\d{4}-\d{2}-\d{2}$/.test(String(date)))])
    .map((text) => String(text || "").trim().normalize("NFKC")).filter((text) => text.length >= 8).sort((a, b) => b.length - a.length);
  for (const text of own) {
    const at = rest.toLowerCase().indexOf(text.toLowerCase());
    if (at >= 0) rest = `${rest.slice(0, at)} ${rest.slice(at + text.length)}`;
  }
  return rest;
}

export function replySectionTrips(line: string, trips: TravelTrip[]): TravelTrip[] {
  let remaining = line.normalize("NFKC").toLowerCase();
  const named: TravelTrip[] = [];
  for (const trip of [...trips].sort((a, b) => b.route_name.length - a.route_name.length)) {
    const name = trip.route_name.trim().normalize("NFKC").toLowerCase();
    if (!name || !remaining.includes(name)) continue;
    named.push(trip);
    remaining = remaining.split(name).join(" ");
  }
  return named;
}

/**
 * Reads every ₮ amount out of an AI reply and confirms each one is a real,
 * quotable price on one of the trips the reply is actually about. A price
 * the model invented, misremembered, or copied from the wrong departure date
 * (the base fare instead of that date's price-group fare) fails this check —
 * REFER instead of a wrong number reaching the customer. Deliberately code
 * only, no second model call: a checker that can itself hallucinate is not a
 * safety net.
 *
 * `candidateTrips` should be the trip(s) the reply is grounded in — the
 * resolved/relevant trip(s) for this turn, not the whole catalog, so a price
 * that is real on some OTHER trip does not accidentally pass. When nothing
 * resolved a specific trip (a broad "list your trips under 2 million"
 * question, say), there is no single trip to check against — same as the
 * wrong-trip guard, this stays out rather than silencing a legitimate broad
 * answer it has no way to verify.
 */
export function guardUnverifiedPrices(
  reply: string,
  candidateTrips: TravelTrip[],
  now = new Date(),
): string {
  if (candidateTrips.length === 0) return reply;
  const lines = reply.split(/\r?\n/);
  // A trip's day of coming back («… гараад 12 сарын 26-нд ирнэ») is not a departure to price; guardUnverifiedDates checks it.
  const leavesOn = (trip: TravelTrip, ymd: string) => tripSupportsDate(trip, ymd, now) === "match";
  const departureDatesIn = (text: string) => parseDepartureDateText(withoutOwnTripWords(withoutVerifiedReturnDays(text, candidateTrips, now, leavesOn) ?? text, candidateTrips), now);
  const allReplyDates = departureDatesIn(reply);
  let activeDates = allReplyDates.length === 1 ? allReplyDates : [];
  let activeTrips = candidateTrips;
  const activeHotels = new Map<string, string>();
  for (const [index, line] of lines.entries()) {
    const named = replySectionTrips(line, candidateTrips);
    if (named.length) {
      activeTrips = named;
      // A date can be printed below its fare. Look only within this trip's
      // section, so neither earlier nor later trips can supply that date.
      const sectionDates = new Set<string>();
      for (let next = index; next < lines.length; next++) {
        if (next > index && replySectionTrips(lines[next], candidateTrips).length) break;
        for (const date of departureDatesIn(lines[next])) sectionDates.add(date);
      }
      activeDates = sectionDates.size === 1 ? [...sectionDates] : [];
      activeHotels.clear();
    }
    const lineDates = departureDatesIn(line);
    if (lineDates.length > 0) activeDates = lineDates;
    for (const trip of activeTrips) {
      const hotel = mentionedOfferHotel(trip, line, now);
      if (hotel) activeHotels.set(trip.id, hotel);
    }
    const amounts = [...line.matchAll(TUGRIK_AMOUNT_RE)]
      .map((match) => Number(match[1].replace(/[.,]/g, "")))
      .filter((amount) => Number.isFinite(amount) && amount >= 1_000);
    if (amounts.length === 0) continue;
    for (const amount of amounts) {
      const supported = activeTrips.some((trip) => {
        const mentionedHotel = mentionedOfferHotel(trip, line, now);
        const hotel = mentionedHotel || activeHotels.get(trip.id) || null;
        if (activeDates.length === 0) return quotablePrices(trip, undefined, now, hotel).has(amount);
        return activeDates.some((date) => quotablePrices(trip, date, now, hotel).has(amount));
      });
      if (!supported) return "REFER";
    }
  }
  return reply;
}

// A reply claiming a date is this trip's departure or availability.
const DATE_CLAIM_WORDS = /гарна|гарах|гардаг|идэвхтэй|боломжтой|суудал|нээлттэй|захиалга/i;

/**
 * Every explicit date in an AI reply (not "маргааш"/"өнөөдөр" — only ones
 * precise enough to be wrong, "10 сарын 8", "2026-12-03") must be a real
 * departure date of one of the trips this turn resolved to. Catches the
 * model stating a date the trip does not actually run on — same shape and
 * same reasoning as guardUnverifiedPrices: a checker with no model call of
 * its own, so it cannot itself hallucinate a pass.
 *
 * `candidateTrips` must be the resolved trip(s) for this turn. Dates repeated
 * from the customer's question are still checked because "yes, that date"
 * is a factual confirmation.
 */
export function guardUnverifiedDates(
  reply: string,
  candidateTrips: TravelTrip[],
  _customerText?: string,
  now = new Date(),
): string {
  if (candidateTrips.length === 0) return reply;
  if (!DATE_CLAIM_WORDS.test(reply)) return reply;
  let activeTrips = candidateTrips;
  for (const line of withoutHolidaySpans(reply).split(/\r?\n/)) {
    const named = replySectionTrips(line, candidateTrips);
    if (named.length) activeTrips = named;
    // «2 сарын 10 гараад 2 сарын 15-нд ирнэ»: the day of coming back is checked by the trip's length, not as a departure.
    const checked = withoutVerifiedReturnDays(line, activeTrips, now, (trip, ymd) => tripSupportsDate(trip, ymd, now) === "match");
    if (checked === null) return "REFER";
    const dates = parseDepartureDateText(withoutOwnTripWords(checked, candidateTrips), now);
    if (dates.length === 0) continue;
    // A truthful denial may repeat a date that is absent from the schedule.
    if (/байхгүй|алга|гарахгүй|хуваарьгүй/i.test(line)) continue;
    // "11 сарын 1 – 11 сарын 6-ны хооронд" restates the span the customer asked about; the trips under
    // it carry their own dates, which are checked line by line.
    if (dates.length === 2 && /хооронд|хүртэл/i.test(line)) continue;
    for (const date of dates) {
      if (!activeTrips.some((trip) => tripSupportsDate(trip, date, now) === "match")) return "REFER";
    }
  }
  return reply;
}

// A customer's own text claim ("5 сая шилжүүлсэн", "screenshot явуулсан",
// "миний төлбөр орсон уу?") is not proof of payment — the bot has no bank/QPay
// access and can only see what the customer typed. The model is prompted not
// to confirm from this, but a money-trust claim needs a code-level backstop
// too: this pattern set matches the customer message, not the reply, so it
// only fires when the conversation is actually about a payment claim.
const PAYMENT_CLAIM_PATTERNS: RegExp[] = [
  /шилжүүл(?:сэн|лээ|эв)/i,
  /төл(?:сөн|лөө|бөр).{0,20}(?:орсон|хийсэн|хийлээ)/i,
  /баримт/i,
  /screenshot|скриншот/i,
  /миний төлбөр орсон уу/i,
  /баталгаажуул/i,
  /данс руу шилжүүл/i,
];

// The reply text asserting confirmation — this is what must never leave the
// bot for a text-only payment claim, regardless of what the customer typed.
const PAYMENT_CONFIRMATION_CLAIM_PATTERNS: RegExp[] = [
  /захиалг(?:а|ыг).{0,20}баталгаажс?/i,
  /төлбөр(?:ийг)?.{0,20}хүлээн авлаа/i,
  /баталгаажуулж байна/i,
  /баталгаажсан байна/i,
  /зөв байх ёстой/i,
];

export const PAYMENT_VERIFICATION_DEFERRAL_REPLY =
  "Төлбөр, захиалгын баталгаажуулалтыг манай аяллын зөвлөх шалгаж баталгаажуулдаг. Зөвлөх тантай удахгүй холбогдож шалгаад мэдэгдэх болно 🙏";

// Stricter than PAYMENT_CLAIM_PATTERNS above — that set includes a bare
// /баримт/i, which also matches innocent questions like "бичиг баримт
// хэрэгтэй юу?" (visa document question). Fine for its original job (only
// fires if the REPLY separately also claims confirmation — a rare
// coincidence), but too broad to gate fast-path routing on: it would make a
// document question get told "only the consultant can verify payments"
// instead of answered. This set requires an unambiguous money-transfer or
// payment-proof signal.
// Mongolian marks a completed action with the infix -чих- ("төлчихлөө",
// "шилжүүлчихлээ", "гүйлгээ хийчихлээ"), which is how customers actually write
// this — so every "done" verb stem takes an optional чих before its ending.
//
// MN_WORD_TAIL stops a stem from matching deeper into an unrelated word. Without
// it /төл(?:өв)/ matches inside "төлөвлөгөө" (itinerary) and "төлөвлөж байна"
// ("I'm planning a trip"), so asking for the itinerary was answered with "only a
// consultant can verify your payment".
const MN_WORD_TAIL = "(?![а-яёөү])";
const STRONG_PAYMENT_CLAIM_PATTERNS: RegExp[] = [
  new RegExp(`шилжүүл(?:чих)?(?:сэн|лээ|эв)${MN_WORD_TAIL}`, "i"),
  new RegExp(`төл(?:чих)?(?:сөн|лөө|өв)${MN_WORD_TAIL}`, "i"),
  /төл(?:сөн|лөө|бөр).{0,20}(?:орсон|хий(?:чих)?(?:сэн|лээ))/i,
  /\d[\d\s,.]{4,}.{0,30}(?:төл(?:чих)?(?:сөн|лөө|өв)|шилжүүл|баталгаажуул)/i,
  /screenshot|скриншот/i,
  /миний төлбөр орсон уу/i,
  /данс руу шилжүүл/i,
  /(?:төлбөр|захиалг(?:а|ыг)).{0,15}баталгаажуул/i,
  // A money noun followed by a completed transfer verb: "гүйлгээ хийчихлээ",
  // "мөнгө явуулсан", "урьдчилгаагаа өглөө", "дансанд хийчихсэн". The verb has
  // to carry a past/completive ending, which is what keeps ordinary questions
  // out — "яаж төлбөрөө хийх вэ?" and "урьдчилгаа хэд төлөх вэ?" ask how to pay
  // and must still be answered normally.
  new RegExp(
    `(?:төлбөр|мөнг|урьдчилгаа|гүйлгээ|данс)\\S*(?:\\s+\\S+){0,2}\\s+` +
      `(?:хий|өг|явуул|илгээ|тушаа|оруул)(?:чих)?(?:сэн|сан|лээ|лаа|лөө|лоо)${MN_WORD_TAIL}`,
    "i",
  ),
  // The same claims typed in Latin letters: "Uridchilgaa 30% tulluu" got the
  // trip's seat status back instead of the payment acknowledgement (2026-10-06).
  /(?:^|[^a-z])(?:t[uo]l(?:chi[hx])?(?:luu|loo|sun|son)|shilj[uü]+l(?:chi[hx])?(?:sen|lee|luu))(?![a-z])/i,
  /(?:tulbur|mungu|mongo|uridchilgaa|guilgee|dans)\S*(?:\s+\S+){0,2}\s+(?:hii|ug|yavuul|ywuul|ilgee)(?:chi[hx])?(?:sen|san|lee|laa|luu|loo)(?![a-z])/i,
];

/**
 * True when the customer's OWN message is itself a payment/booking
 * confirmation claim ("5 сая шилжүүлсэн", "screenshot явуулсан"). Callers use
 * this to short-circuit trip/date/price fast-paths BEFORE they run — those
 * fast-paths are blind text/number matchers and were hijacking payment claims
 * (e.g. "5 сая шилжүүлсэн" matched a trip alias containing "5 өдөр", "8 сая"
 * matched August availability) into an unrelated trip reply instead of
 * acknowledging the payment claim at all.
 */
export function hasPaymentClaimIntent(userText: string): boolean {
  return STRONG_PAYMENT_CLAIM_PATTERNS.some((pattern) => pattern.test(userText));
}

/**
 * "за дансаа", "дансны дугаараа явуулаач": the customer is ready to pay and
 * wants the bank account. Account details are never given in chat (see
 * WEBSITE_REPLY) — the model answered a real one with "your account and
 * profile" nonsense (2026-09-12). Staff send the account; this only has to
 * say so and alert them.
 */
const BANK_ACCOUNT_REQUEST_PATTERN =
  // "Данс аа явуулаач": the possessive typed as a separate word (held-out 2026-11-02).
  /(?:^|[^\p{L}])(?:данс(?:\s?(?:аа|ыг)(?!\p{L})|ны\s*(?:дугаар|мэдээлэл)\S*|\s+(?:явуул|өг|хэлээ|бичээ|руу))|dans(?:\s?(?:aa|iig)(?!\p{L})|nii|\s+(?:ywuul|yavuul|ug|ruu|ru\b)))/iu;

export function hasBankAccountRequest(userText: string): boolean {
  const text = (userText || "").trim();
  return text.length <= 80 && BANK_ACCOUNT_REQUEST_PATTERN.test(text) && !hasPaymentClaimIntent(text);
}

export const BANK_ACCOUNT_REQUEST_REPLY =
  "Төлбөрийн дансны мэдээллийг манай аяллын зөвлөх танд албан ёсоор илгээнэ 🙌 Түр хүлээнэ үү.";

/**
 * Backstops the prompt rule: no matter what the model wrote, a text-only
 * payment claim must never come back as a confirmed booking/payment. Only
 * runs when the customer's OWN message is a payment claim — normal trip
 * questions that happen to mention "баталгаажуулах" in another sense are
 * unaffected because the reply-side pattern also has to match.
 */
export function enforcePaymentNeverSelfConfirmed(userText: string, replyText: string) {
  const claimsPayment = PAYMENT_CLAIM_PATTERNS.some((pattern) => pattern.test(userText));
  if (!claimsPayment) return replyText;
  const confirmsInReply = PAYMENT_CONFIRMATION_CLAIM_PATTERNS.some((pattern) =>
    pattern.test(replyText),
  );
  if (!confirmsInReply) return replyText;
  return PAYMENT_VERIFICATION_DEFERRAL_REPLY;
}

// The AI prompt shows the model a fill-in-the-blank example ('[Чиглэл]
// чиглэлд 3 өөр аялал байна...') so it can copy the sentence shape. The model
// occasionally echoes the literal bracket placeholder instead of substituting
// the real destination name — this strips the token so a leaked "[Чиглэл]"
// never reaches a customer even if the prompt instruction is ignored.
function stripLeakedPlaceholders(text: string): string {
  return text.replace(/\[Чиглэл\]\s*/gi, "");
}

function stripMarkdown(text: string): string {
  return text
    // A hotel stored only as its stars («****») is said in words; read as bold marks it left «Буудал: **».
    .replace(/(?<=[^\s*][ \t]*)(?<![\p{L}\d*])(\*{3,5})(?=[ \t]*[,;.)]|[ \t]+[^\s*]|[ \t]*$)/gmu, (stars) => `${stars.length} одтой`)
    // [link text](url) → just the url
    .replace(/\[([^\]]*)\]\((https?:\/\/[^)]+)\)/g, "$2")
    // **bold** or __bold__ → plain
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    // *italic* or _italic_ → plain
    .replace(/\*(.+?)\*/g, "$1")
    .replace(/_(.+?)_/g, "$1")
    // # headers → plain
    .replace(/^#{1,6}\s+/gm, "")
    // bullet points * or - at line start → plain
    .replace(/^[\*\-]\s+/gm, "")
    // dedupe consecutive identical URLs on separate lines
    .replace(/(https?:\/\/[^\s]+)\n\1/g, "$1");
}

function stripControlTokens(text: string): string {
  return text
    .replace(/(^|\s)\b(?:REFER|SILENT)\b(?=\s|$)/gi, " ")
    .replace(/[ \t]{2,}/g, " ");
}

function stripScoldingRepeatPhrases(text: string): string {
  return text
    // Remove the preface, not the answer and conditions in the same sentence.
    .replace(/өмнө нь хэлсэн(?:члэн|ээр)?\s*[,;:]?\s*/gi, "")
    .replace(/\bas I mentioned(?:\s+(?:earlier|before))?\s*[,;:]?\s*/gi, "")
    .replace(/\b(?:I(?:'ve| have)?\s+)?already (?:told|shared)(?:\s+(?:you|this))?\s*[,;:]?\s*/gi, "");
}

function normalizeWhitespace(text: string) {
  return text.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function normalizeForCompare(text: string) {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function isGreetingBlock(text: string) {
  // A greeting paragraph may also hold the fare or an essential condition.
  // Only discard a paragraph made entirely of a greeting and decoration.
  return /^(?:сайн\s+байна(?:\s+уу)?|сайн\s+уу|тавтай\s+морил(?:но\s+уу)?|hello|hi)(?:[\s!,.?…:;]|\p{Extended_Pictographic}|\p{Emoji_Modifier}|\uFE0F|\u200D)*$/iu.test(text.trim());
}

/**
 * What sanitizeAssistantReply returns when nothing is left of a reply. It is never meant to reach a
 * customer: every exit treats it as no data (NO_DATA_REPLY_PATTERNS → silence + a staff lead), and
 * an answer plan whose text came out empty is a hand-off (tripAnswerDecision.ts). Before 2026-11-12
 * that plan path sent it as an answer ("Үнэ" → this line, nine times in a week, with no lead).
 */
export const EMPTY_REPLY_FALLBACK = "Энэ мэдээлэл одоогоор тодорхойгүй байна. Хүний ажилтантай холбож өгье.";

/** The model correcting itself mid-reply («…\n\nЗассан хариу:\n…»): only the corrected answer is a reply (12-14). */
const SELF_CORRECTION = /(?:^|\n)[ \t*_#>]*(?:зассан|засварласан)\s+(?:хариу|хариулт|хувилбар)[ \t*_]*:[ \t*_]*|(?:^|\n)[ \t*_#>]*corrected\s+(?:answer|reply|response)[ \t*_]*:[ \t*_]*/giu;

function correctedDraft(text: string): string {
  const drafts = text.split(SELF_CORRECTION).map((draft) => draft.trim()).filter(Boolean);
  return drafts.at(-1) ?? "";
}

export function sanitizeAssistantReply(text: string) {
  // URLs can contain underscores, control words and case-sensitive signatures.
  // Keep them outside prose cleanup, including internal-vocabulary replacement.
  let urlPrefix = "REPLYURLPLACEHOLDER";
  while (text.includes(urlPrefix)) urlPrefix += "X";
  const urls: string[] = [];
  const protectedText = correctedDraft(text)
    .replace(/\[([^\]]*)\]\((https?:\/\/[^)]+)\)/g, "$2")
    .replace(/https?:\/\/[^\s<>]+/g, (url) => `${urlPrefix}${urls.push(url) - 1}END`);
  const withoutInternalVocabulary = protectedText
    // «Таны нэр <word> юу?», «<word> гэж ойлголоо.»: a joke word taken for a name (live 12-29); the bot never asks who somebody is.
    .replace(/Таны\s+нэр\s+\p{L}+\s+(?:юу|уу|үү|юү)\s*\?\s*/giu, "")
    .replace(/^\s*\p{L}+\s+гэж\s+ойлголоо\s*[.!]\s*/iu, "")
    .replace(/\bContext-(?:д|т)/gi, "манай аяллын мэдээлэлд")
    .replace(/\bContext\b/gi, "аяллын мэдээлэл");
  const cleaned = normalizeWhitespace(stripScoldingRepeatPhrases(stripControlTokens(stripMarkdown(stripLeakedPlaceholders(withoutInternalVocabulary)))))
    .replace(new RegExp(`${urlPrefix}(\\d+)END`, "g"), (_, index: string) => urls[Number(index)]);
  if (!cleaned) return EMPTY_REPLY_FALLBACK;

  // Split on blank lines (paragraph breaks) — preserve them so the AI's
  // line-by-line trip details format (price on one line, date on next, etc.)
  // is kept intact when sent to Messenger.
  const blocks = cleaned.split(/\n\n+/);
  const dedupedBlocks: string[] = [];
  const seenLines = new Set<string>();

  for (const block of blocks) {
    // Within each block, deduplicate individual lines (not sentences) so
    // the emoji-prefixed detail lines are each preserved separately.
    const lines = block.split("\n");
    const uniqueLines: string[] = [];
    // A price line repeated under a DIFFERENT departure heading is a real
    // fact about that departure, not the model repeating itself: "• Нярай:
    // 390,000₮" under a second date section was being deleted, so the later
    // sections showed only the adult fare. Price lines are deduplicated
    // within their own block only; everything else across the whole reply.
    // The same holds for a section's own headings: a second "Буудал: …" or
    // "11 сарын 4-ний гаралт" deleted from a later section left its fares under
    // the previous hotel (a partner trip, 2026-10-16).
    const seenPriceLinesInBlock = new Set<string>();
    for (const line of lines) {
      const norm = /https?:\/\//i.test(line) ? line.trim() : normalizeForCompare(line);
      if (!norm) continue;
      // A list card's length/fare/dates line belongs to its own trip: two trips
      // of the same length both keep "⏳ 10 өдөр 9 шөнө".
      const isPriceLine = /\d[\d,.\s]*₮/.test(line) || /^\s*(?:⏳|💰|📅)/u.test(line);
      const isSectionHeading = /^\s*(?:буудал|багц)\s*:/i.test(line)
        || (line.length <= 120 && !/[.?!]\s*$/.test(line.trim()) && parseDepartureDateText(line).length > 0);
      const seen = isPriceLine || isSectionHeading ? seenPriceLinesInBlock : seenLines;
      if (seen.has(norm)) continue;
      seen.add(norm);
      uniqueLines.push(line.trim());
    }
    if (uniqueLines.length) {
      dedupedBlocks.push(uniqueLines.join("\n"));
    }
  }

  return dedupedBlocks.join("\n\n").trim() || EMPTY_REPLY_FALLBACK;
}

export function stripRepeatedGreeting(replyText: string, hasPriorAssistantReply: boolean) {
  if (!hasPriorAssistantReply) return replyText;
  const blocks = replyText.split(/\n\n+/).map((block) => block.trim()).filter(Boolean);
  if (blocks.length <= 1) return replyText;
  if (!isGreetingBlock(blocks[0])) return replyText;
  return blocks.slice(1).join("\n\n").trim();
}

const BUTTONS_LINE_PATTERN = /\nBUTTONS:\s*(.+)$/;

export function extractButtons(text: string): { text: string; buttons: string[] } {
  const match = text.match(BUTTONS_LINE_PATTERN);
  if (!match) return { text, buttons: [] };
  const cleanText = text.slice(0, match.index).trim();
  const buttons = match[1]
    .split("|")
    .map((b) => b.trim())
    .filter((b) => b.length > 0 && b.length <= 60)
    // The prompt promises up to 10 buttons (one per trip in disambiguation
    // lists); slicing to 3 silently cut those taps. Messenger allows 13.
    .slice(0, 10);
  return { text: cleanText, buttons };
}

export function isDuplicateReply(
  previousReply: string | undefined,
  nextReply: string,
) {
  if (!previousReply) return false;
  return normalizeForCompare(previousReply) === normalizeForCompare(nextReply);
}

function isGenericTripClarifier(text: string) {
  const normalized = normalizeForCompare(text);
  return (
    normalized.includes("ямар аялалд сонирхож байна вэ") ||
    normalized.includes("тодорхой мэдээлэл өгвөл илүү сайн туслах боломжтой") ||
    normalized.includes("сонирхож байгаа аяллынхаа нэрийг бичиж үлдээнэ үү")
  );
}

function isLowSignalFollowUp(text: string) {
  const normalized = normalizeForCompare(text);
  if (!normalized) return true;
  if (normalized.length <= 18) return true;
  if (/^\d{6,8}$/.test(normalized)) return true;
  return (
    normalized.includes("kkk") ||
    normalized.includes("haha") ||
    normalized.includes("hehe") ||
    normalized.includes("би бна") ||
    normalized.includes("mun bna") ||
    normalized.includes("мөн bna") ||
    normalized.includes("мөн байна") ||
    normalized.includes("say utsaar") ||
    normalized.includes("утсаар") ||
    normalized.includes("ярьсан") ||
    // Word-boundary matches: substring "за"/"ok" wrongly fired on "Захиалах"
    // ("за…") and romanized "Tokio" ("…ok…"), muting real trip questions.
    /(^|\s)за($|\s)/.test(normalized) ||
    /(^|\s)ok($|\s)/.test(normalized)
  );
}

function hasRecentStructuredTripReply(recentAssistantReplies: string[]) {
  return recentAssistantReplies.some(
    (reply) =>
      reply.includes("✈️") &&
      (reply.includes("💰") || reply.includes("📅") || reply.includes("өдөр")),
  );
}

export function rewriteRepeatedGenericClarifier(input: {
  userText: string;
  replyText: string;
  recentAssistantReplies: string[];
}) {
  const { userText, replyText, recentAssistantReplies } = input;
  if (!isGenericTripClarifier(replyText)) return replyText;

  const alreadyAskedRecently = recentAssistantReplies.some((reply) =>
    isGenericTripClarifier(reply),
  );
  if (!alreadyAskedRecently) return replyText;

  if (hasRecentStructuredTripReply(recentAssistantReplies)) {
    return "Ойлголоо 😊 Дээрх аяллын талаар үнэ, хугацаа, гарах өдөр, эсвэл хүүхдийн үнээс аль нь хэрэгтэйгээ бичээрэй.";
  }

  if (isLowSignalFollowUp(userText)) {
    return "Ойлголоо 😊 Сонирхож байгаа аяллынхаа нэрийг нэг бичээрэй, эсвэл үнэ, өдөр, гарах огнооноос аль нь хэрэгтэйгээ хэлээрэй.";
  }

  return "Аль аяллын талаар мэдээлэл авах вэ? Аяллын нэрээ нэг бичээрэй. 😊";
}
