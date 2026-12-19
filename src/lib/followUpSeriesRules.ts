/**
 * The follow-up series, decided by rules alone (owner, 2026-12-18: "people get their answer and go quiet … triple
 * text back … I want cost to be nearly a zero"). No model call anywhere: fixed wordings, picked by rule.
 *
 * Up to three messages while the customer stays silent, all inside Meta's 24 hours from the customer's last message:
 *   1. an hour after the last message in the chat, about that chat (the bot's own next question, or what staff sent);
 *   2. about four hours after message 1: leave your number, or call us;
 *   3. the last one, about 23 hours after the customer's last message: «did you pick your trip?».
 * A reply from the customer ends the series; a check-in staff pasted counts as one of the three; nothing goes out
 * between 22:00 and 09:00 (the last message is pulled back to 21:00).
 *
 * After a consultant wrote, the series runs only when everything the consultant wrote is trip information the rules
 * can read (a link, a price, a date, a programme, a pasted «we are busy, call us») and nothing came of it. Buying talk
 * on either side (payment, contract, passport, deposit, discount, the office, a call), a phone number, a file, a
 * booking, «Би хариулна», or a consultant's text the rules cannot read: silence. Not sure means no message.
 *
 * Pure: everything here is decided from what it is handed (followUpSeries.ts reads the database and Meta).
 */
import { isQuietHour, NOT_AN_ANSWER, STAFF_NEEDS } from "./followUp";
import { SERIES_AFTER_LINK, SERIES_AFTER_LIST, SERIES_AFTER_NO_ANSWER, SERIES_AFTER_STAFF_QUESTION, SERIES_ASK_AGAIN, SERIES_FINAL, SERIES_FINAL_NO_NUMBER, SERIES_GENERIC, SERIES_PHONE,
  SERIES_PHONE_NO_NUMBER, SERIES_QUESTION_LEADS, seriesGreeting } from "./followUpSeriesText";
import { classifyMessageNeed, isSocialMessage } from "./messageNeed";
import { isNextQuestionText, withoutNextQuestion } from "./nextQuestionText";
import type { SeriesMode } from "./followUpSeriesMode";
import { checkInKey } from "./staffCheckIn";
import { customerPhoneIn } from "./webhookMedia";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Message 1: this long after the last message in the chat (owner: "a full one hour"). */
export const SERIES_FIRST_DELAY_MS = 60 * MIN;
/** Message 2: this long after message 1. */
export const SERIES_SECOND_DELAY_MS = 4 * HOUR;
/** The last message: this long after the customer's last message (owner: "23 is fine"). */
export const SERIES_FINAL_AFTER_MS = 23 * HOUR;
/** Nothing is sent later than this after the customer's last message (Meta's 24 hours, with room). */
export const SERIES_WINDOW_MS = 23.5 * HOUR;
/** Messages 1 and 2 are dropped when the last one is this close. */
const ROOM_BEFORE_FINAL_MS = 2 * HOUR;
/** The last message keeps this distance from the one before it. */
const FINAL_GAP_MS = 90 * MIN;
/** A chat the rules cannot follow up yet (nobody answered the customer, staff still owe an answer) is looked at again this often. */
export const SERIES_POLL_MS = 60 * MIN;
/** Send times are spread by up to this much per customer, so messages do not leave on the minute. */
const JITTER_MS = 10 * MIN;
const STAFF_DAYS = 30;
const UB_OFFSET_MS = 8 * HOUR;
const FINAL_EVENING_HOUR = 21;
/** A consultant's or the bot's message this long after the one before it is a nudge, not a reply. */
const NUDGE_GAP_MS = 20 * MIN;

export type ChatMessage = {
  at: number;
  from: "customer" | "bot" | "staff" | "automation";
  text: string;
  /** A picture, file or sticker with no text. */
  attachment?: boolean;
};

export type LeadFact = { kind: string; status: string; assigned: boolean; phone: boolean; at: number };

export type SeriesState = { spellKey: number | null; step: number; lastAt: number | null };

export type SeriesInput = {
  now: number;
  /** The Messenger thread as Meta returned it, oldest first (the last 25 messages). */
  thread: ChatMessage[];
  /** The stored conversation (90 days), any order. */
  stored: ChatMessage[];
  /** The stored time of the customer's last message: names this silence in the database. */
  spellKey: number;
  state: SeriesState;
  /** The next question the bot's last answer armed (nextQuestion.ts), if any. */
  armed: { text: string; at: number } | null;
  pause: string | null;
  leads: LeadFact[];
  /** Is this consultant text one pasted to several other customers (staffCheckIn.ts)? */
  isPasted: (text: string) => boolean;
  /** The contact numbers as the settings hold them. */
  phones: string;
  /** Any stable value per customer: spreads the send time and picks the wording. */
  senderKey: string;
  /** Dry run beside the old 30-minute follow-up: that message is read as if it had not been sent. */
  ignoreLegacyFollowUp?: boolean;
};

export type SeriesKind = "question" | "generic" | "ask_again" | "after_list" | "after_link" | "after_call_us" | "staff_question" | "phone" | "final";

export type SeriesPlan =
  | { action: "send"; step: 1 | 2 | 3; kind: SeriesKind; text: string; final: boolean; staffChat: boolean; nextAt: number | null }
  | { action: "wait"; reason: string; nextAt: number }
  | { action: "stop"; reason: string; staffChat: boolean };

// ── Reading what a consultant wrote ────────────────────────────────────────────────────────────────

const WORD_START = String.raw`(?<![\p{L}])`;
/**
 * Buying talk, in a chat a consultant is part of: money, papers, a booking, a discount, the office, a call that was
 * made. «хөтөлбөр» is not «төлбөр», and «төлөвлөж» (planning) is not paying: each word is anchored at its start.
 */
const BUSINESS = new RegExp(`${WORD_START}(?:`
  + "данс|банк|голомт|qpay|кюпэй|гэрээ|пасс?порт|урьдчилгаа|урьдчилж|төлбөр|төлөх|төлье|төлъе|төлнө|төлсөн|төллөө|төлчих|төлж|төлөлт"
  + "|шилжүүл|захиал|бүртгүүл|бүртгэл|хямд|хөнгөл|урамшуул|нэхэмжлэ|баримт|зээл|лизинг|цуцл|буцаалт|буцаан\\s+олг"
  + "|оффис|офис|хаяг|очъё|очиё|очно|очих|очлоо|уулзъя|уулзах|ирээрэй|залгая|залгъя|залгалаа|залгасан|ярьсан|ярилцсан|ярилаа"
  + "|dans|bank|geree|pass?port|uridchilgaa|tulbur|tolbor|tolbur|tuluh|tulnu|tulsun|tulluu|tulj"
  + "|shiljuul|zahial|zaxial|burtguul|hyamd|hymd|himd|hungul|hongol|nehemjle|barimt|zeel|lizing|tsutsl|cucl"
  + "|office|of+is|hayag|xayag|ochno|ochih|ochyo|ochii|uulz|zalgay|zalgalaa|zalgasan|yarisan|yarsan"
  + ")", "iu");

/** «We are busy, call us» and «which trip are you interested in?»: a consultant's stand-in for an answer. */
/** A consultant already asked the last message's question in this silence. */
const FINAL_ASKED = /аяллаа\s+сонго|сонгож\s+амж|явахаа\s+шийд|ayllaa\s+songo/iu;
const CALL_US = /ачаалал\s+ихтэй|шууд\s+залга|дугаар(?:т|луу|руу)?\s+(?:шууд\s+)?(?:холбогд|залга)|холбоо\s+барих\s+дугаар|сонирхож\s+бай(?:на|гаа)\s*(?:вэ|уу|бэ|\?)|аяллаа\s+сонгосон/iu;

/** «We are busy, call us»: the consultant did not take the chat up. */
const BRUSH_OFF = /ачаалал\s+ихтэй|шууд\s+залга/iu;
/** The text asks the customer something. */
const ASKS = /\?|(?<![\p{L}])(?:вэ|бэ|уу|үү)(?![\p{L}])/iu;
/** A numbered list of trips («1. <trip> · 1,000,000₮ … Аль аяллыг нь сонирхож байна вэ?»). */
const isTripList = (text: string) => (text.match(/^\s*\d+[.)]\s+\S/gmu)?.length ?? 0) >= 2 && /₮|аяллууд|аль\s+(?:аяллыг\s+)?нь/iu.test(text);

/** Words of trip information and plain courtesy. Up to three letters: the whole word; longer: the word's start. */
const INFO_WORDS = new Set([
  "хэд", "аль", "юм", "шүү", "даа", "аа", "ээ", "өө", "ок", "ok", "та", "нь", "ба", "за", "уу", "үү", "юу", "вэ", "бэ", "бий", "он", "оны", "онд", "бол", "бна", "бн", "нас", "том", "хүн", "сар", "тус", "нэг", "тав", "ес", "мөн", "энэ", "тэр", "виз", "хот", "улс", "өдөр", "шөнө",
]);
const INFO_STEMS = [
  "сайн", "байна", "байгаа", "байх", "өдрийн", "өдрөөр", "мэнд", "оройн", "өглөөний", "танд", "таны", "танай", "манай", "эдгээр", "болон", "эсвэл", "гэхдээ", "харин", "тийм", "алга",
  "аялал", "аялл", "аялах", "хөтөлбөр", "үнэ", "үний", "төгрөг", "сая", "мянга", "хүний", "хүнд", "хүүх", "нярай", "наст", "насн", "өдөр", "өдрийн", "өдрүүд", "шөнө", "хоног",
  "сарын", "сард", "гарна", "гарах", "гарч", "явна", "явах", "хөдөл", "хөдл", "буцна", "буцах", "ирнэ", "ирэх", "нисл", "шууд", "дамж", "галт", "тэрэг", "автобус", "газар", "газраар",
  "буудал", "буудл", "зочид", "одтой", "хоол", "багт", "орсон", "ороогүй", "суудал", "суудл", "дүүр", "үлдсэн", "нээлттэй", "визгүй", "шаардлага", "хэрэг", "дээр", "доор",
  "эндээс", "үзээрэй", "үзнэ", "харна", "харж", "болно", "вэб", "сайт", "линк", "холбоос", "мэдээл", "дэлгэрэнгүй", "баярлалаа", "хуваарь", "хуваари", "чиглэл", "далай",
  "хэзээ", "хаашаа", "хаана", "хэдэн", "хэдүүлээ", "ямар", "сонирх", "бичээрэй", "бичнэ", "хэлээрэй", "асуу", "хариу", "өгье", "өгнө", "аваарай", "үзэх",
  "сорри", "уучлаарай", "ороод", "дараад", "дарж", "тохир", "таар", "болох",
  "амралт", "багц", "хувил", "сонголт", "боломж", "нийт", "бүр", "хоёр", "гурав", "гурван", "дөрөв", "дөрвөн", "таван", "зургаа", "долоо", "найм", "есөн", "арав", "арван",
  "хорин", "гучин", "орчим", "хүртэл", "хойш", "өмнө", "эхээр", "сүүлээр", "ойрын", "дараагийн", "шинэ", "жил", "цагаан", "наадам", "илгээ", "явуул",
];

const wordsOf = (text: string) => text.toLowerCase().match(/\p{L}+/gu) ?? [];
const withoutLinks = (text: string) => text.replace(/https?:\/\/\S+/gu, " ");

export type StaffTextKind = "link" | "call_us" | "info";

/**
 * What a consultant's message is, when the rules can read it as trip information: a link, a «call us» stand-in, or
 * prices / dates / programme words. Null: unreadable (a picture, a text of their own) — the series stays out.
 * `known`: words the customer or the bot already used in this chat, so a place they named is not a new word.
 */
export function readStaffText(text: string, isPasted: (text: string) => boolean, known: ReadonlySet<string> = new Set()): StaffTextKind | null {
  const raw = text.trim();
  if (!raw || BUSINESS.test(raw)) return null;
  const hasLink = /https?:\/\/\S+/u.test(raw);
  // An ending glued to a number («15-нд», «3р», «5н») is part of the number.
  const words = wordsOf(withoutLinks(raw).replace(/(\d)-?\p{L}{1,4}(?![\p{L}])/gu, "$1 "));
  if (!words.length) return hasLink ? "link" : /\d/.test(raw) ? "info" : null;
  if (CALL_US.test(raw)) return "call_us";
  if (isPasted(raw)) return hasLink ? "link" : "info";
  const readable = words.every((word) => INFO_WORDS.has(word) || (word.length > 3 && INFO_STEMS.some((stem) => word.startsWith(stem)))
    || (word.length >= 4 && known.has(word.slice(0, 5))));
  return readable ? (hasLink ? "link" : "info") : null;
}

/** «No», «not interested», «we booked elsewhere» as the whole of a short message. */
const DECLINE = /(?<![\p{L}])(?:үгүй|угуй|ugui|ugvi|хэрэггүй|heregui|hereggui|болилоо|болил|болъё|bolilo+|boliloo|авахгүй|явахгүй|сонирхохгүй|өөр\s+газраас|шаардлагагүй|stop)(?![\p{L}])/iu;
const isDecline = (text: string) => wordsOf(text).length <= 6 && DECLINE.test(text);

// ── Timing ─────────────────────────────────────────────────────────────────────────────────────────

/** The last moment the last message may go: 23 hours after the customer's last message, pulled back to 21:00 when that falls in the quiet hours. */
export function finalMoment(lastCustomerAt: number): number {
  const due = lastCustomerAt + SERIES_FINAL_AFTER_MS;
  if (!isQuietHour(new Date(due))) return due;
  const local = new Date(due + UB_OFFSET_MS);
  const evening = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), FINAL_EVENING_HOUR) - UB_OFFSET_MS;
  return local.getUTCHours() >= 22 ? evening : evening - DAY;
}

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  return value >>> 0;
}

// ── Wording ────────────────────────────────────────────────────────────────────────────────────────

const firstPhone = (phones: string) => phones.match(/\d{4}[\s-]?\d{4}/)?.[0] ?? "";

/** One wording of the kind, different from anything this customer was already sent. */
function wording(variants: readonly string[], input: SeriesInput, salt: string): string {
  const phone = firstPhone(input.phones);
  const ubHour = new Date(input.now + UB_OFFSET_MS).getUTCHours();
  const sentBefore = new Set([...input.thread, ...input.stored].filter((message) => message.from === "bot").map((message) => message.text.trim()));
  const start = hash(`${input.senderKey}:${input.spellKey}:${salt}`) % variants.length;
  let text = "";
  for (let offset = 0; offset < variants.length; offset += 1) {
    const index = (start + offset) % variants.length;
    text = variants[index].replace("{hi}", seriesGreeting(ubHour, index % 2 === 0)).replace("{phone}", phone);
    if (!sentBefore.has(text)) break;
  }
  return text;
}

// ── The plan ───────────────────────────────────────────────────────────────────────────────────────

/** What the series does for this customer now: send one message, look again later, or stop for this silence. */
export function planSeries(input: SeriesInput): SeriesPlan {
  const { now } = input;
  const thread = [...input.thread].sort((a, b) => a.at - b.at);
  const recent = (message: ChatMessage) => now - message.at < STAFF_DAYS * DAY;
  const everything = [...thread, ...input.stored].filter(recent);
  const staffTexts = everything.filter((message) => message.from === "staff");
  const staffChat = staffTexts.length > 0 || input.pause === "operator_reply";
  const stop = (reason: string): SeriesPlan => ({ action: "stop", reason, staffChat });
  const wait = (reason: string, nextAt: number): SeriesPlan => ({ action: "wait", reason, nextAt });
  const poll = (reason: string): SeriesPlan => wait(reason, now + SERIES_POLL_MS);

  const lastCustomer = thread.findLast((message) => message.from === "customer");
  if (!lastCustomer) return stop("no_customer_in_thread");
  const windowEnd = lastCustomer.at + SERIES_WINDOW_MS;
  if (now >= windowEnd) return stop("window_closed");

  // Who owns the chat.
  if (input.pause === "manual" || input.pause === "booked_customer") return stop(`paused:${input.pause}`);
  if (input.pause && input.pause !== "operator_reply") return poll(`paused:${input.pause}`);
  if (input.leads.some((lead) => lead.kind === "booking" || lead.phone || lead.assigned || lead.status !== "new_lead")) return stop("lead_in_progress");

  // What the customer said.
  const customers = everything.filter((message) => message.from === "customer");
  if (customers.some((message) => customerPhoneIn(message.text))) return stop("phone_given");
  if (lastCustomer.attachment || !lastCustomer.text.trim()) return stop("customer_file");
  if (isDecline(lastCustomer.text)) return stop("customer_declined");
  const previousBot = thread.findLast((message) => message.from === "bot" && message.at < lastCustomer.at && message.text.trim())?.text ?? null;
  const need = classifyMessageNeed(lastCustomer.text, { lastBotReply: previousBot });
  const closer = isSocialMessage(lastCustomer.text) || need?.need === "social";
  if (!closer && need && STAFF_NEEDS.has(need.need)) return stop(`customer_need:${need.need}`);

  // What the Page said after the customer's last message. Meta's automations are not anyone speaking.
  const spoken = thread.filter((message) => message.at > lastCustomer.at && message.from !== "customer" && message.from !== "automation");
  const previousAt = (message: ChatMessage) => thread.findLast((other) => other.at < message.at && other.from !== "automation")?.at ?? lastCustomer.at;
  const legacyFollowUps = spoken.filter((message) => message.from === "bot" && isNextQuestionText(message.text) && message.at - previousAt(message) >= NUDGE_GAP_MS);
  const after = input.ignoreLegacyFollowUp ? spoken.filter((message) => !legacyFollowUps.includes(message)) : spoken;
  const known = new Set(everything.filter((message) => message.from !== "staff").flatMap((message) => wordsOf(withoutLinks(message.text)))
    .filter((word) => word.length >= 4).map((word) => word.slice(0, 5)));

  // A consultant in the chat: only trip information, and nothing that came to anything.
  if (staffChat) {
    if (!staffTexts.length) return stop("staff_unreadable");
    const firstStaffAt = Math.min(...staffTexts.map((message) => message.at));
    const sinceStaff = customers.filter((message) => message.at >= firstStaffAt);
    if (staffTexts.some((message) => BUSINESS.test(message.text)) || sinceStaff.some((message) => BUSINESS.test(message.text))) return stop("business_talk");
    if (sinceStaff.some((message) => message.attachment)) return stop("customer_file");
    for (const message of [...staffTexts].sort((a, b) => a.at - b.at)) {
      if (!readStaffText(message.text, input.isPasted, known)) return stop("staff_unreadable");
    }
  }

  const lastSpoken = after.at(-1) ?? null;
  if (!lastSpoken) {
    // Nobody answered the customer. Thanks or «ok» needs no answer: the last message may still go.
    if (!closer) return poll("customer_unanswered");
  } else if (lastSpoken.from === "bot" && !closer) {
    const lastBotText = after.findLast((message) => message.from === "bot" && message.text.trim())?.text ?? "";
    // A hand-off notice, an outage notice, the contact numbers: staff owe the answer, not the series.
    // Judged on the answer itself: the question and phone ask the bot adds under a trip answer do not make it a «leave your number» message.
    const answerBody = withoutNextQuestion(lastBotText);
    if (lastBotText && !isNextQuestionText(lastBotText) && NOT_AN_ANSWER.some((pattern) => pattern.test(answerBody))) return poll("bot_last_not_answer");
    if (!staffChat && input.leads.some((lead) => lead.at >= lastCustomer.at - 5 * MIN)) return poll("awaiting_staff");
  }

  // What already went out in this silence: the series' own messages, a check-in a consultant pasted, the old follow-up.
  const sameSpell = input.state.spellKey === input.spellKey;
  const ownSteps = sameSpell ? input.state.step : 0;
  const ownLastAt = sameSpell ? input.state.lastAt : null;
  // A consultant's pasted text is a nudge only when someone had already answered the customer: as the first message
  // after the customer's, however late, it is their answer.
  const staffNudges = after.filter((message) => message.from === "staff" && message !== spoken[0] && message.at - previousAt(message) >= NUDGE_GAP_MS
    && (CALL_US.test(message.text) || input.isPasted(message.text)));
  // «Did you pick your trip?» already asked by a consultant in this silence: the series does not ask it again.
  const finalAsked = after.some((message) => message.from === "staff" && FINAL_ASKED.test(message.text));
  const legacy = input.ignoreLegacyFollowUp ? [] : legacyFollowUps;
  const sent = ownSteps + staffNudges.length + legacy.length;
  const nudgeTimes = [ownLastAt, ...staffNudges.map((message) => message.at), ...legacy.map((message) => message.at)].filter((at): at is number => at !== null);
  const lastNudgeAt = nudgeTimes.length ? Math.max(...nudgeTimes) : null;
  const lastAnyAt = Math.max(lastCustomer.at, ...after.map((message) => message.at), ownLastAt ?? 0);
  if (sent >= 3) return stop("series_complete");

  const finalAt = finalMoment(lastCustomer.at);
  const jitter = hash(`${input.senderKey}:${input.spellKey}`) % JITTER_MS;
  const before = (reason: string, at: number): SeriesPlan => (at >= windowEnd ? stop("no_room") : wait(reason, at));
  const send = (step: 1 | 2 | 3, kind: SeriesKind, text: string, nextAt: number | null): SeriesPlan =>
    ({ action: "send", step, kind, text, final: kind === "final", staffChat, nextAt });

  if (now >= finalAt) {
    if (finalAsked) return stop("final_already_asked");
    if (now < lastAnyAt + SERIES_FIRST_DELAY_MS) return before("final_after_last_message", lastAnyAt + SERIES_FIRST_DELAY_MS);
    if (lastNudgeAt !== null && now < lastNudgeAt + FINAL_GAP_MS) return before("final_after_last_nudge", lastNudgeAt + FINAL_GAP_MS);
    return send((sent + 1) as 1 | 2 | 3, "final", wording(firstPhone(input.phones) ? SERIES_FINAL : SERIES_FINAL_NO_NUMBER, input, "final"), null);
  }
  // Thanks or «ok» closed the chat: only the last message, at its time.
  const untilFinal = (reason: string): SeriesPlan => (finalAsked ? stop("final_already_asked") : wait(reason, finalAt));
  if (closer || sent >= 2) return untilFinal(closer ? "closer_waits_for_final" : "waits_for_final");

  const dueAt = sent === 0
    ? lastAnyAt + SERIES_FIRST_DELAY_MS + jitter
    : Math.max((lastNudgeAt ?? lastAnyAt) + SERIES_SECOND_DELAY_MS + jitter, lastAnyAt + SERIES_FIRST_DELAY_MS);
  // No room before the last message (also when this silence is first looked at late): the last message alone.
  if (Math.max(dueAt, now) > finalAt - ROOM_BEFORE_FINAL_MS) return untilFinal("waits_for_final");
  if (now < dueAt) return wait(sent === 0 ? "first_not_due" : "second_not_due", dueAt);

  const step = (sent + 1) as 1 | 2 | 3;
  // The bot's first own message is about the chat, also after a consultant's nudge; its second is the phone, unless a
  // consultant's nudge already gave a number to call.
  if (ownSteps + legacy.length > 0) {
    if (staffNudges.some((message) => CALL_US.test(message.text) && /\d{4}[\s-]?\d{4}/.test(message.text))) return untilFinal("waits_for_final");
    return send(step, "phone", wording(firstPhone(input.phones) ? SERIES_PHONE : SERIES_PHONE_NO_NUMBER, input, "phone"), finalAt);
  }
  const nextAt = Math.min(now + SERIES_SECOND_DELAY_MS, finalAt);
  // Message 1 is about what the customer was last told. A consultant's nudge is not that: what came before it is.
  const context = after.findLast((message) => !staffNudges.includes(message)) ?? null;
  const contextStaffKind = context?.from === "staff" ? readStaffText(context.text, input.isPasted, known) : null;
  // The bot spoke last and armed its own next question: that question, under one line. In a dry run beside the old
  // follow-up, that follow-up already took the armed question: its text is the question.
  const legacyQuestion = input.ignoreLegacyFollowUp && context?.from === "bot" ? legacyFollowUps.at(-1)?.text.trim() ?? null : null;
  const armed = legacyQuestion
    ?? (input.armed && context?.from === "bot" && input.armed.at >= lastCustomer.at - 5 * MIN && input.armed.text.trim() ? input.armed.text.trim() : null);
  if (armed) return send(step, "question", `${wording(SERIES_QUESTION_LEADS, input, "lead")}\n${armed}`, nextAt);
  // The bot had answered, and the consultant then asked the customer something of their own («when? how many of you?»):
  // that question is the open one. An apology for not answering would be untrue here (real chat, 2026-12-19).
  const botAnsweredFirst = context?.from === "staff" && after.some((message) => message.from === "bot" && message.at < context.at && message.text.trim());
  if (contextStaffKind === "call_us" && botAnsweredFirst && context && ASKS.test(context.text) && !BRUSH_OFF.test(context.text)
    && !FINAL_ASKED.test(context.text) && !input.isPasted(context.text)) {
    return send(step, "staff_question", wording(SERIES_AFTER_STAFF_QUESTION, input, "staff_question"), nextAt);
  }
  // «Call us» stood in for an answer: the customer's question is still open.
  if (contextStaffKind === "call_us") return send(step, "after_call_us", wording(SERIES_AFTER_NO_ANSWER, input, "call_us"), nextAt);
  if (contextStaffKind === "link") return send(step, "after_link", wording(SERIES_AFTER_LINK, input, "link"), nextAt);
  // The bot sent a list of trips and nobody picked one. On Messenger the list is an album of pictures under one short
  // line, so the thread alone reads like a bare «which trip?»: the stored answer and the pictures say otherwise. Six of
  // the eight «which direction?» messages of the first morning went to customers who had named a place (2026-12-19).
  const botAfter = [...after, ...input.stored.filter((message) => message.at >= input.spellKey)].filter((message) => message.from === "bot");
  const listShown = botAfter.some((message) => isTripList(message.text)) || after.filter((message) => message.from === "bot" && message.attachment).length >= 2;
  if (context?.from === "bot" && listShown) return send(step, "after_list", wording(SERIES_AFTER_LIST, input, "after_list"), nextAt);
  // The bot's own short question («which trip?») went unanswered: nothing was sent to look at yet.
  const lastBotAfter = after.findLast((message) => message.from === "bot" && message.text.trim())?.text ?? "";
  if (context?.from === "bot" && lastBotAfter.length < 160 && !/₮|https?:\/\//u.test(lastBotAfter)) return send(step, "ask_again", wording(SERIES_ASK_AGAIN, input, "ask_again"), nextAt);
  return send(step, "generic", wording(SERIES_GENERIC, input, "generic"), nextAt);
}

export { checkInKey };
export type { SeriesMode };
