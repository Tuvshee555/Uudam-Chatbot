/**
 * A customer a consultant once answered, who comes back days later with a NEW question about a trip. The consultant's reply
 * keeps the bot out until «Ботод буцаах» (owner, 2026-10-31), so that question waited for a person and some never got one.
 * Owner, 2026-12-29: after two days without a staff message the bot answers again, but only what a trip's data answers;
 * what a person has to know (a booking, a payment, papers, what was said on the phone) stays with staff.
 *
 * Rules only, no model. Every doubt keeps the chat with staff: silence there is what happened before.
 */
import { getAdContext } from "./adContext";
import { classifyMessageNeed } from "./messageNeed";
import { asksForTripInfo } from "./reply";
import { namedCountry } from "./countryAsk";
import { NEED_TAG } from "./needDispatch";
import { logWarn } from "./observability";
import { staffMessagesInThread, takeoverContext, type ThreadLookup } from "./staffTakeover";
import { requestedDepartureScope } from "./travelDates";
import { isGenericTripRequest, resolveTripFromUserMessage } from "./travelFastPathsSearch";
import { listTrips } from "./travelOps";
import { dbReturnToBot } from "./travelSessionDb";
import type { TravelTrip } from "./travelTypes";

export const STAFF_QUIET_MS = 48 * 60 * 60 * 1000;
/** A longer message tells a story; a person reads it. */
const MAX_LETTERS = 140;

/** Money, papers, seats and tickets of somebody who is already going. Cyrillic, then the Latin spellings customers type. */
const BOOKING = /(?<!хө|хо)т[өо]лб[өо]р|т[өо]лс[өо]н|т[өо]лл?[өо]|т[өо]л[өо]х|үлдэгдэл|шилжүүл|мөнг|данс|урьдчилгаа|гэрээ|паспорт|пасспорт|бичиг\s*баримт|баримт|бүртг|баталгаа|захиал|тийз|билет|тасалбар|суудл?[аы]|дүүр|цуцл|буцаа|хойшл|нэхэмжл|виз|даатгал|итгэмжлэл|(?<!\p{L})(?:qr|кюар)/iu;
const BOOKING_LATIN = /(?<!ho|hu|xu|xo)t[uoö]lb[uoö]r|t[uo]ls[uo]n|t[uo]l[uo]h|[uv]ldegdel|shil[jz]|mongo|m[uo]ng[uo]|(?<!\p{L})dans|uridchilgaa|geree|pas+port|barimt|b[uv]rtg|batalga|zahial|zaxial|ti+z(?!\p{L}{4})|bilet|tasalbar|suudal|suudl|d[uv]{1,2}r[seg]|tsutsl|cucl|butsaa|(?<!\p{L})vi[sz]a?(?!\p{L})|daatgal/iu;
/** Somebody spoken to before: «сая ярьсан хүн», «хэлсэн», «гэсэн», «… билээ», «хариу өгөөч». */
const SPOKEN_BEFORE = /(?<!\p{L})сая(?!\p{L})|ярьс|ярил|ярьж|залгас|залгая|утсаар|өчигдөр|уржигдар|(?<!\p{L})гэс[эн]|(?<!\p{L})гэж|хэлс|хэллээ|бичс|бичих|явуулсан|илгээсэн|илгээлээ|өгсөн|амлас|(?<!\p{L})билээ|(?<!\p{L})билүү|(?<!\p{L})бил[эү](?!\p{L})|хариу|(?<!\p{L})бсан|байсан|болсон|болчих|болчл/iu;
const SPOKEN_BEFORE_LATIN = /(?<!\p{L})say(?:a)?(?!\p{L})|yari|yarj|zalgas|zalgay|utsaar|[uo]chi?g[uie]d|(?<!\p{L})ges[en]|(?<!\p{L})gsen|(?<!\p{L})gej|hels|xels|hell?ee|bichs|bichih|yavuulsan|ywuulsan|ilgees|ilgeel|[uo]gs[uo]n|(?<!\p{L})bi?lee|(?<!\p{L})bile(?!\p{L})|(?<!\p{L})bilu|hariu|xariu|(?<!\p{L})bsan|baisan|bolson|bolisn|bolchih/iu;
/** «манай хүмүүс», «бидний», «маань», «миний»: their own group, which staff know and the bot does not. */
const OWN_PARTY = /(?<!\p{L})(?:мана\p{L}*|бидн\p{L}*|маань|минь|миний|нөгөө|өнөө(?!д)\p{L}*|manai\p{L}*|mnai\p{L}*|bidn\p{L}*|maani?|mini|minii|nogoo|nuguu)(?!\p{L})/iu;
/** «энэ аялал», «тэр өдөр»: something a person showed them. */
const POINTS_AT = /(?<!\p{L})(?:энэ\p{L}*|эн[дэ]\p{L}*|тэр\p{L}*|түүн\p{L}*|дээрх\p{L}*|мөн|ene\p{L}*|ter(?:nii|en)?|end)(?!\p{L})/iu;
/** Already on the way, or a day from it. */
const ON_THE_WAY = /маргааш|өнөөдөр|нөгөөдөр|margaa|marga(?!d)|[uo]n[uo]{1,2}d[uo]r|(?<!\p{L})явж|(?<!\p{L})явлаа|ирлээ|ирсэн|очоод|очс|уулз|(?<!\p{L})ya?wa?j|irlee|irsen|ochood|uulz|онгоцны\s+буудал|вагон|wagon|vagon|тосох|tosoh|групп?\s*чат|group\s*chat|chat\s*group|хөтөч|гид(?!р)|gid(?!r)/iu;
/** An upset customer. */
const UPSET = /яагаад|болохгүй|муу|гомд|худал|залилан|итгэл|хуурс|yagaad|bolohg|bolohgv|muu|gomd|hudal|zalilan|[?!]{3,}/iu;
/** Halfway through a talk with somebody: «… юм байна тэ», «явъя», «хасуулаад», «багтаах уу», where and when a chosen trip starts. */
const MID_TALK = /(?<!\p{L})(?:биз|biz|явсан|явчих|явахаар|ya?[vw]a?haar|ya?[vw]a?san|тэгэхээр|tegeheer|зөв|zuv|zow|zov)|(?<!\p{L})(?:тэ|тээ|те|te|tee|аан|aan|сорри|sorr?y|хэрэв|herev|за|za|тэгээд|тэгвэл|teged|tegeed|tegvel|tegwel)(?!\p{L})|(?<!\p{L})(?:явъя|явья|явна|явнаа|явий|явах\s+бол|yavi?ya|yvi?y|ywi?y|ywyoo|yavna|ywna|yvna)|олдв|oldv|oldw|хасуул|hasuul|багта|bagta|эхлэх|ehleh|exleh|цагт|tsagt|cagt|купе|kupe|буудал|buudal|бичлэг|bichleg|чөлөөл?т\s+өд|өрөө|(?<!\p{L})[uo]r[uo]{2}|ажилт|ajilt|бол[иь]шд|bolishd|шүү\s*дээ/iu;
const PERSON = [BOOKING, BOOKING_LATIN, SPOKEN_BEFORE, SPOKEN_BEFORE_LATIN, OWN_PARTY, POINTS_AT, ON_THE_WAY, UPSET, MID_TALK];

/** Something only a person can know or should answer. */
export function needsAPerson(text: string): boolean {
  const value = text.normalize("NFC");
  return value.length > MAX_LETTERS || /\d{6,}/.test(value.replace(/[\s-]/g, "")) || PERSON.some((words) => words.test(value))
    || !["social", undefined].includes(classifyMessageNeed(value, { hasTripContext: true })?.need);
}

const TRIP_WORD = /аял|a[yj]a?l/iu;
const PROGRAMME = /хөтөлбөр|[hx][uo]t[uo]lb[uo]r/iu;
/** «Үнэ хэд вэ», «мэдээлэл авъя» within this time of opening one of our ads are about the ad. */
const FRESH_AD_MS = 30 * 60 * 1000;
/** «Хэдэн өдрийн аялал вэ» with no place is about the trip they were shown. */
const HOW_MANY = /(?<!\p{L})(?:хэд|hed|xed)/iu;

/** The message says by itself which trip, place, country or day it is about; «суудал», «үнэ», «2» point at an earlier talk. */
export function asksForATrip(text: string, trips: TravelTrip[], now = new Date()): boolean {
  if (!/\p{L}{3}/u.test(text)) return false;
  return namedCountry(text, trips, now) !== null
    || resolveTripFromUserMessage(text, trips, { allowLooseFallback: false }).status !== "not_found"
    // «Цагаан сарын хөтөлбөр»: the trips of that time.
    || (PROGRAMME.test(text) && requestedDepartureScope(text, now) !== null)
    || (TRIP_WORD.test(text) && !HOW_MANY.test(text) && (isGenericTripRequest(text) || requestedDepartureScope(text, now) !== null));
}

/** Words of a booking under way, in what either side wrote: a bank account, a contract, tickets, a payment. */
const DEAL = /данс|гэрээ|паспорт|урьдчилгаа|төлбөр(?:өө|ийн|ээ)|баталгааж|шилжүүл|тийз|билет|geree|pasport|(?<!\p{L})dans(?!\p{L})|shiljuul/iu;

/** A thumbs-up is stored like a file, and nobody has to look at it. */
const STICKER = /^\[Хэрэглэгч стикер илгээсэн\]$/u;

export type HeldChat = {
  pause_reason: string | null; paused_at: string | null; staff_at: string | null;
  /** A contract, a «Бүртгэл» row, a payment, a passport, a booking request, or a lead staff took. */
  booked: boolean; upset: boolean;
  /** The stored conversation, newest first. */
  rows: Array<{ role: string; text: string; at: string; files: number }>;
};

/** Is the chat nobody's: staff quiet for two days, no booking in it, and nothing for a person since their last word? */
export function nobodyIsOnIt(chat: HeldChat, now = Date.now()): boolean {
  if (chat.pause_reason !== "operator_reply" || chat.booked || chat.upset) return false;
  const lastStaff = chat.rows.findIndex((row) => row.role === "staff");
  const seen = [chat.paused_at, chat.staff_at, lastStaff < 0 ? null : chat.rows[lastStaff].at].filter((at) => at !== null).map((at) => Date.parse(String(at)));
  if (!seen.length || seen.some((at) => !(now - at >= STAFF_QUIET_MS))) return false;
  if (chat.rows.some((row) => DEAL.test(row.text))) return false;
  return !(lastStaff < 0 ? chat.rows : chat.rows.slice(0, lastStaff)).some((row) => row.role === "user" && !STICKER.test(row.text) && (row.files > 0 || needsAPerson(row.text)));
}

async function readHeldChat(senderId: string): Promise<HeldChat | null> {
  const { queryNeon } = await import("./neonDb");
  const [chat, rows] = await Promise.all([
    queryNeon<Omit<HeldChat, "rows">>(
      `SELECT s.pause_reason, s.paused_at, s.last_staff_reply_at AS staff_at,
         EXISTS (SELECT 1 FROM travel_contracts WHERE sender_id = $1 AND deleted_at IS NULL)
           OR EXISTS (SELECT 1 FROM travel_register WHERE sender_id = $1)
           OR EXISTS (SELECT 1 FROM travel_payments WHERE sender_id = $1)
           OR EXISTS (SELECT 1 FROM travel_customer_documents WHERE sender_id = $1 AND category IN ('passport', 'payment_screenshot', 'travel_document'))
           OR EXISTS (SELECT 1 FROM travel_leads WHERE sender_id = $1 AND (kind = 'booking' OR assigned_to <> '' OR lead_status <> 'new_lead')) AS booked,
         EXISTS (SELECT 1 FROM travel_leads WHERE sender_id = $1 AND context LIKE '%' || $2 || '%') AS upset
       FROM travel_senders s WHERE s.sender_id = $1`, [senderId, NEED_TAG("complaint")]),
    queryNeon<HeldChat["rows"][number]>(
      `SELECT role, text, created_at AS at, CASE WHEN jsonb_typeof(attachments) = 'array' THEN jsonb_array_length(attachments) ELSE 0 END AS files
         FROM travel_conversations WHERE sender_id = $1 ORDER BY created_at DESC, id DESC LIMIT 400`, [senderId]),
  ]);
  return chat?.rows[0] && rows ? { ...chat.rows[0], rows: rows.rows } : null;
}

/**
 * Hands the chat back to the bot when all of it holds: a trip question that stands by itself, a chat nobody is on, and
 * Meta's own thread, just read, with no staff message in two days. True once released. Anything unread: it stays held.
 */
export async function returnsToTheBot(input: { senderId: string; text: string; pageId: string; thread: Promise<ThreadLookup | null> }): Promise<boolean> {
  try {
    if (needsAPerson(input.text)) return false;
    const chat = await readHeldChat(input.senderId);
    if (!chat || !nobodyIsOnIt(chat)) return false;
    const ad = await getAdContext(input.senderId);
    const aboutAd = Boolean(ad?.tripIds.length && Date.now() - ad.createdAt < FRESH_AD_MS && (isGenericTripRequest(input.text) || asksForTripInfo(input.text)));
    if (!aboutAd && !asksForATrip(input.text, (await listTrips({ limit: 5000 })).filter((trip) => trip.status === "active"))) return false;
    const lookup = await input.thread;
    if (lookup?.status !== "ok") return false;
    const context = await takeoverContext({ messages: lookup.messages, pageId: input.pageId, senderId: input.senderId });
    const quietSince = Date.now() - STAFF_QUIET_MS;
    if (staffMessagesInThread(lookup.messages, { ...context, botReleasedAt: null }).some((message) => message.at.getTime() > quietSince)) return false;
    return await dbReturnToBot(input.senderId, new Date(quietSince));
  } catch (error) {
    logWarn("returning_customer.unread", { message: error instanceof Error ? error.name : "unknown" });
    return false;
  }
}
