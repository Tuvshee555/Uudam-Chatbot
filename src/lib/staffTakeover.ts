/**
 * Has a consultant replied to this customer, so the bot must stay out?
 *
 * Two paths answer it with the SAME classification below. Since 2026-10-31 `message_echoes`
 * reach the webhook: a consultant's echo, proven against Meta's record of that message, pauses
 * the customer at once (echoObserver.ts verifyHumanEcho). And before replying, the bot reads the
 * thread (Conversations API), which catches anything an echo could not prove.
 *
 * Every Page message comes back "from" the Page — this bot, a consultant, Meta's automations
 * and inbox notices alike. Production threads (takeover diagnostics, 2026-10-30, 60 customers):
 * a consultant on the phone app is `source:mobile`; the bot, a consultant on a computer
 * (Business Suite) and Meta's automations are all `source:web`. So:
 * - the bot's own messages are known by the id Meta returned when it sent them
 *   (outboundMessages.ts), or by matching a reply the bot stored at that moment;
 * - `source:mobile` is a consultant;
 * - any other `source:web` Page message is a consultant on a computer, except Meta's
 *   automations and notices, which come within seconds of the customer's message, open the
 *   conversation before the customer's first message (the automated welcome greeting, live
 *   2026-10-30 22:37 UTC), or read as a notice;
 * - a `source:web` message from before the bot recorded its ids cannot be told apart and
 *   counts only as before (not a consultant).
 * A lookup that fails says so ("unverified"); it never reads as "no consultant".
 */
import { GRAPH_API_BASE } from "./metaGraph";
import { isCheckInLine } from "./staffCheckIn";

// The database is loaded on use, so the classification above stays importable on its own.
const db = () => import("./neonDb");

export type ThreadMessage = {
  id?: string;
  from?: { id?: string };
  message?: string;
  created_time?: string;
  tags?: { data?: Array<{ name?: string }> };
};

export type ThreadLookup =
  | { status: "ok"; messages: ThreadMessage[] }
  | { status: "unverified"; reason: "timeout" | "permission" | "api_error" | "incomplete" };

export type PageMessageOrigin = "bot" | "staff_mobile" | "staff_web" | "automation" | "legacy" | "other";

/**
 * How recent a consultant message in the thread must be to take the conversation over when the
 * customer next writes. The takeover itself lasts until «Ботод буцаах» (travelSessionDb.ts).
 */
export const STAFF_TAKEOVER_MS = 3 * 24 * 60 * 60 * 1000;
/** Meta's instant replies, away messages and inbox notices follow the customer within seconds. */
export const AUTOMATION_WINDOW_MS = 20_000;
/** Meta sends an automation's parts together (welcome burst: notice, greeting, card within ~2 s). */
export const AUTOMATION_BURST_MS = 5_000;
/**
 * Faster than a person reads and types: a long text that arrives sooner after the customer than
 * this rate allows was not typed — a personalised automated reply (204 characters, 21 s after the
 * customer, 2026-10-31) was read as a consultant on a computer.
 */
export const HUMAN_TYPING_CHARS_PER_SECOND = 6;
const TYPED_TEXT_MIN_CHARS = 40;
// Meta's own inbox notices and prompts, shown in the thread as Page messages (14-day study,
// 2026-10-31: "Lead stage set to …" in 50 conversations, comment private-reply notices).
// "Hi <name>! Please let us know how we can help you." is Meta's own greeting: at the top of a thread too long to be read
// from its start it was taken for a consultant, and the customer was never answered again (7 people by 2026-12-24).
const META_NOTICE = /(?:replied to|responded to|responding to a (?:user )?comment|clicked (?:on )?(?:your|an) ad|via an ad|from an ad|automated (?:welcome )?message|started (?:this|a) conversation|lead stage set to|call now for faster service|^\s*hi\b.{0,80}! please let us know how we can help you)/i;

export type ClassifyContext = {
  pageId: string;
  /** The thread was read from its start (fewer messages than the lookup's limit). */
  threadComplete?: boolean;
  /** Ids the bot recorded when sending (outboundMessages.ts). */
  botMids?: Set<string>;
  /** When the bot began recording ids; null: unknown, every source:web message is legacy. */
  recordingSince?: number | null;
  /** Replies the bot stored for this customer, the fallback for an unrecorded id. */
  botReplies?: Array<{ at: number; text: string; attachments?: number }>;
  /**
   * When staff last handed the conversation back to the bot ("Ботод буцаах"). Consultant
   * messages at or before this moment do not take the conversation over again — without it,
   * the next customer message re-reads the thread, finds the same old consultant reply inside
   * the 3-day window and silently re-pauses the conversation staff just released.
   */
  botReleasedAt?: number | null;
};

/** Messages per thread lookup (fetchThreadMessages); a full page may not start at the beginning. */
export const THREAD_LOOKUP_LIMIT = 25;

const tagsOf = (message: ThreadMessage) => (message.tags?.data ?? []).map((tag) => tag.name ?? "");

function matchesStoredReply(message: ThreadMessage, at: number, replies: ClassifyContext["botReplies"]): boolean {
  const text = String(message.message ?? "").trim();
  // An image (no text) matches only a stored reply that carried one: a consultant's photo sent
  // right after a bot reply is not the bot.
  return (replies ?? []).some((reply) => Math.abs(reply.at - at) < 120_000
    && (text === "" ? (reply.attachments ?? 0) > 0 : reply.text.trim().startsWith(text.slice(0, 40)) || reply.text.includes(text.slice(0, 30))));
}

/**
 * Who sent one Page message; `previousCustomerAt` is the customer's last message before it, and
 * `opener` says it opens the conversation (only Meta's automations before it, in a thread read
 * from its start).
 */
export function classifyPageMessage(message: ThreadMessage, previousCustomerAt: number | null, context: ClassifyContext, opener = false): PageMessageOrigin {
  const at = Date.parse(message.created_time ?? "");
  const tags = tagsOf(message);
  if (message.id && context.botMids?.has(message.id)) return "bot";
  // The phone app is only ever a person; the bot sends from the web.
  if (tags.includes("source:mobile")) return "staff_mobile";
  if (!tags.includes("source:web")) return "other";
  if (matchesStoredReply(message, at, context.botReplies)) return "bot";
  const since = context.recordingSince ?? null;
  if (since === null || !(at >= since)) return "legacy";
  if (META_NOTICE.test(String(message.message ?? ""))) return "automation";
  // The conversation's opener, before the customer's first message: Meta's automated welcome
  // greeting, never a consultant replying.
  if (opener && previousCustomerAt === null) return "automation";
  if (previousCustomerAt !== null && at - previousCustomerAt >= 0 && at - previousCustomerAt < AUTOMATION_WINDOW_MS) return "automation";
  const text = String(message.message ?? "").trim();
  if (previousCustomerAt !== null && text.length >= TYPED_TEXT_MIN_CHARS
    && text.length / Math.max(1, (at - previousCustomerAt) / 1000) > HUMAN_TYPING_CHARS_PER_SECOND) return "automation";
  return "staff_web";
}

/** Latest consultant message in the thread within `windowMs`, and how it was recognised. */
export function latestStaffReply(input: {
  messages: ThreadMessage[];
  now?: Date;
  windowMs?: number;
} & ClassifyContext): { at: Date; origin: "staff_mobile" | "staff_web" } | null {
  const now = (input.now ?? new Date()).getTime();
  const windowMs = input.windowMs ?? STAFF_TAKEOVER_MS;
  let latest: { at: Date; origin: "staff_mobile" | "staff_web" } | null = null;
  const releasedAt = input.botReleasedAt ?? null;
  for (const { at, origin } of classifyThread(input.messages, input)) {
    if (now - at > windowMs) continue;
    // Already handed back to the bot: only a NEWER consultant message takes over again.
    if (releasedAt !== null && at <= releasedAt) continue;
    if ((origin === "staff_mobile" || origin === "staff_web") && (!latest || at > latest.at.getTime())) latest = { at: new Date(at), origin };
  }
  return latest;
}

/**
 * Every message of the thread in time order, each Page message with its origin. The opening run —
 * in a thread read from its start, before the customer's first message and before any Page message
 * that is not an automation — is Meta's automated greeting.
 *
 * Meta's keyword automations also fire in bursts and repeat themselves word for word: on
 * 2026-10-31 one sent the same phone-number line 4, 17 and 20.0 s after the customer — the last
 * one just outside the 20-s window — and was read as a consultant on a computer, silencing the
 * customer. So a `source:web` message that would count as a consultant is an automation when it
 * repeats an earlier Page message of the thread verbatim, or comes within AUTOMATION_BURST_MS of
 * one of Meta's automations or notices: Meta re-sends its welcome burst (notice, greeting, card,
 * "Call now") to a returning customer with no customer message near it. The bot's own replies do
 * NOT open such a window: 9% of real consultant take-overs come within 20 s of the bot's reply
 * (14-day study, 300 threads). A phone message (`source:mobile`) is never affected: only a person
 * sends from the phone app.
 */
export function classifyThread(messages: ThreadMessage[], context: ClassifyContext): Array<{ message: ThreadMessage; at: number; origin: PageMessageOrigin | "customer" }> {
  const ordered = [...messages].sort((a, b) => Date.parse(a.created_time ?? "") - Date.parse(b.created_time ?? ""));
  let previousCustomerAt: number | null = null;
  let previousAutomationAt: number | null = null;
  const earlierPageTexts = new Set<string>();
  let opening = context.threadComplete ?? messages.length < THREAD_LOOKUP_LIMIT;
  const classified: Array<{ message: ThreadMessage; at: number; origin: PageMessageOrigin | "customer" }> = [];
  for (const message of ordered) {
    const at = Date.parse(message.created_time ?? "");
    if (Number.isNaN(at)) continue;
    if (message.from?.id !== context.pageId) {
      previousCustomerAt = at;
      opening = false;
      classified.push({ message, at, origin: "customer" });
      continue;
    }
    let origin = classifyPageMessage(message, previousCustomerAt, context, opening);
    const text = String(message.message ?? "").trim();
    if (origin === "staff_web" && ((text && earlierPageTexts.has(text))
      || (previousAutomationAt !== null && at - previousAutomationAt >= 0 && at - previousAutomationAt < AUTOMATION_BURST_MS))) {
      origin = "automation";
    }
    if (origin !== "automation") opening = false;
    if (origin === "automation") previousAutomationAt = at;
    if (text) earlierPageTexts.add(text);
    classified.push({ message, at, origin });
  }
  // Meta's notice can come AFTER the part it announces: on 2026-11-10/12/14 a returning customer's
  // personalised welcome greeting and the "replied to your automated welcome message" notice shared
  // one second, the greeting sorted first, and it read as a consultant — 5 customers were muted and
  // never answered. A `source:web` message just before one of Meta's notices belongs to its burst.
  const noticeTimes = classified.filter(({ message, origin }) => origin === "automation"
    && message.from?.id === context.pageId && META_NOTICE.test(String(message.message ?? ""))).map(({ at }) => at);
  for (const entry of classified) {
    if (entry.origin === "staff_web" && noticeTimes.some((at) => at - entry.at >= 0 && at - entry.at < AUTOMATION_BURST_MS)) entry.origin = "automation";
  }
  return classified;
}

/** Back-compatible: the latest consultant message time, or null. */
export function latestStaffReplyAt(input: { messages: ThreadMessage[]; now?: Date; windowMs?: number } & ClassifyContext): Date | null {
  return latestStaffReply(input)?.at ?? null;
}

const PERMISSION_CODES = new Set([10, 190, 200, 230, 294, 298, 299]);

/** Reads the thread from Meta; a failure is reported as such, never as an empty thread. */
export async function fetchThreadMessages(input: {
  token: string;
  senderId: string;
  timeoutMs: number;
}): Promise<ThreadLookup> {
  const { appsecretProofFor } = await import("./env");
  const appsecretProof = appsecretProofFor(input.token);
  const proof = appsecretProof ? `&appsecret_proof=${appsecretProof}` : "";
  const url = `${GRAPH_API_BASE}/me/conversations?platform=messenger&user_id=${encodeURIComponent(input.senderId)}`
    + `&fields=messages.limit(${THREAD_LOOKUP_LIMIT}){id,from,message,created_time,tags}&access_token=${encodeURIComponent(input.token)}${proof}`;
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(input.timeoutMs) });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    return { status: "unverified", reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "api_error" };
  }
  const body = await response.json().catch(() => null) as { data?: Array<{ messages?: { data?: unknown } }>; error?: { code?: number } } | null;
  if (!response.ok) {
    const code = Number(body?.error?.code);
    return { status: "unverified", reason: response.status === 401 || response.status === 403 || PERMISSION_CODES.has(code) ? "permission" : "api_error" };
  }
  if (!body || !Array.isArray(body.data)) return { status: "unverified", reason: "incomplete" };
  if (body.data.length === 0) return { status: "ok", messages: [] };
  const messages = body.data[0]?.messages?.data;
  if (!Array.isArray(messages)) return { status: "unverified", reason: "incomplete" };
  return { status: "ok", messages: messages as ThreadMessage[] };
}

/** A consultant message found in the thread, with the id and time Meta gave it. */
export type StaffMessage = { mid: string; text: string; at: Date; origin: "staff_mobile" | "staff_web" };

export type TakeoverCheck =
  | { status: "checked"; staff: { at: Date; origin: "staff_mobile" | "staff_web" } | null; staffMessages: StaffMessage[] }
  | { status: "unverified"; reason: "timeout" | "permission" | "api_error" | "incomplete" };

/**
 * Every consultant message in the thread, any age — stored as history (role 'staff') so the
 * admin inbox can tell AI from human. Only messages with an id are returned: the id is the
 * dedupe key across repeated thread reads. 'legacy' stays out — it may be the bot.
 */
export function staffMessagesInThread(messages: ThreadMessage[], context: ClassifyContext): StaffMessage[] {
  const staff: StaffMessage[] = [];
  for (const { message, at, origin } of classifyThread(messages, context)) {
    if (origin !== "staff_mobile" && origin !== "staff_web") continue;
    if (!message.id) continue;
    staff.push({ mid: message.id, text: String(message.message ?? ""), at: new Date(at), origin });
  }
  return staff;
}

/** What the classification needs besides the thread: the bot's recorded ids and stored replies. */
export async function takeoverContext(input: { messages: ThreadMessage[]; pageId: string; senderId: string }): Promise<ClassifyContext> {
  const pageMessages = input.messages.filter((message) => message.from?.id === input.pageId);
  const { knownOutboundMids, outboundRecordingSince } = await import("./outboundMessages");
  const { queryNeon } = await db();
  const [botMids, recordingSince, replies, released] = await Promise.all([
    knownOutboundMids(pageMessages.map((message) => message.id ?? "").filter(Boolean)).catch(() => new Set<string>()),
    outboundRecordingSince().catch(() => null),
    queryNeon<{ at: string; text: string; attachments: number }>(
      `SELECT created_at AS at, text, CASE WHEN jsonb_typeof(attachments) = 'array' THEN jsonb_array_length(attachments) ELSE 0 END AS attachments
         FROM travel_conversations
        WHERE sender_id=$1 AND role='assistant' AND created_at > NOW() - INTERVAL '4 days'`, [input.senderId],
    ).catch(() => null),
    // A failed read must NOT look like a release (null would re-honour an old consultant
    // reply, never the other way round) — it only loses the release and errs towards holding.
    queryNeon<{ released: string | null }>(
      "SELECT bot_released_at AS released FROM travel_senders WHERE sender_id=$1", [input.senderId],
    ).catch(() => null),
  ]);
  const botReplies = (replies?.rows ?? []).map((row) => ({ at: Date.parse(String(row.at)), text: String(row.text ?? ""), attachments: Number(row.attachments) || 0 }));
  const releasedRaw = released?.rows[0]?.released;
  const botReleasedAt = releasedRaw ? Date.parse(String(releasedRaw)) : null;
  return { pageId: input.pageId, botMids, recordingSince, botReplies,
    botReleasedAt: Number.isFinite(botReleasedAt) ? botReleasedAt : null,
    threadComplete: input.messages.length < THREAD_LOOKUP_LIMIT };
}

/** The thread, classified with the bot's recorded ids and stored replies. */
export async function detectStaffTakeover(input: { lookup: ThreadLookup; pageId: string; senderId: string; now?: Date }): Promise<TakeoverCheck> {
  if (input.lookup.status !== "ok") return input.lookup;
  if (!input.lookup.messages.some((message) => message.from?.id === input.pageId)) return { status: "checked", staff: null, staffMessages: [] };
  const context = await takeoverContext({ messages: input.lookup.messages, pageId: input.pageId, senderId: input.senderId });
  return {
    status: "checked",
    staff: await latestTakeover({ messages: input.lookup.messages, now: input.now, ...context }, input.senderId),
    staffMessages: staffMessagesInThread(input.lookup.messages, context),
  };
}

/** The latest consultant message that takes the conversation over: a check-in sent to many customers does not (staffCheckIn.ts). */
async function latestTakeover(input: Parameters<typeof latestStaffReply>[0], senderId: string) {
  let messages = input.messages;
  const lineOf = (message: ThreadMessage) => ({ text: String(message.message ?? ""), at: Date.parse(String(message.created_time)) });
  const lines = messages.map((message) => ({ ...lineOf(message), customer: message.from?.id !== input.pageId }));
  for (;;) {
    const staff = latestStaffReply({ ...input, messages });
    if (!staff) return null;
    const sent = messages.find((message) => message.from?.id === input.pageId && Date.parse(String(message.created_time)) === staff.at.getTime());
    if (!sent || !(await isCheckInLine(senderId, lineOf(sent), lines))) return staff;
    messages = messages.filter((message) => message !== sent);
  }
}

/**
 * Did nothing but Meta's own text take this chat from the bot (operator_reply)? Then no consultant is in it, and it goes
 * back to the bot. A chat with any other stored message, or with none, stays held.
 */
export async function heldByMetaTextOnly(senderId: string): Promise<boolean> {
  const { queryNeon } = await db();
  const rows = (await queryNeon<{ text: string }>(
    "SELECT text FROM travel_conversations WHERE sender_id=$1 AND role='staff' ORDER BY created_at DESC LIMIT 60", [senderId],
  ).catch(() => null))?.rows ?? [];
  return rows.length > 0 && rows.every((row) => META_NOTICE.test(String(row.text ?? "")));
}

/**
 * Records when a consultant last replied, so a later failed lookup still knows staff are involved,
 * and from which surface (the admin shows who took over).
 */
export async function markStaffReply(senderId: string, at: Date, origin?: "staff_mobile" | "staff_web"): Promise<void> {
  const { queryNeon } = await db();
  await queryNeon(
    `UPDATE travel_senders SET last_staff_reply_at = GREATEST(COALESCE(last_staff_reply_at, $2::timestamptz), $2::timestamptz),
            takeover_source = COALESCE($3, takeover_source)
      WHERE sender_id = $1`, [senderId, at.toISOString(), origin ?? null],
  );
}

/**
 * When the thread cannot be read, is this a conversation the bot could talk over a consultant
 * in? A consultant replied in the last week, a lead is assigned to someone, or the customer has
 * an open booking or consultant request from the last three days. Null: answer as usual.
 */
export async function takeoverRisk(senderId: string): Promise<"recent_staff_reply" | "assigned_lead" | "open_lead" | null> {
  const { queryNeon, isNeonConfigured } = await db();
  // No database at all (local runs): nothing can mark a conversation as staff-owned.
  if (!isNeonConfigured()) return null;
  const result = await queryNeon<{ staff: boolean; assigned: boolean; open: boolean }>(
    `SELECT
       COALESCE((SELECT last_staff_reply_at > NOW() - INTERVAL '7 days'
                   AND last_staff_reply_at > COALESCE(bot_released_at, '-infinity'::timestamptz)
                  FROM travel_senders WHERE sender_id=$1), FALSE) AS staff,
       EXISTS (SELECT 1 FROM travel_leads WHERE sender_id=$1 AND assigned_to <> '' AND lead_status IN ('new_lead','contacted','no_answer')
                 AND COALESCE(last_activity_at, created_at) > NOW() - INTERVAL '14 days') AS assigned,
       EXISTS (SELECT 1 FROM travel_leads WHERE sender_id=$1 AND lead_status IN ('new_lead','contacted','no_answer')
                 AND COALESCE(last_activity_at, created_at) > NOW() - INTERVAL '3 days') AS open`,
    [senderId],
  ).catch(() => null);
  const row = result?.rows[0];
  // Holding a reply needs evidence that staff are involved. When even that cannot be read (the
  // database is failing too) there is none, and holding would only add silence to an outage.
  if (!row) {
    const { logError } = await import("./observability");
    logError("staff_takeover.risk_unreadable", { hint: "Thread and database both unavailable; the customer is answered as usual." });
    return null;
  }
  return row.staff ? "recent_staff_reply" : row.assigned ? "assigned_lead" : row.open ? "open_lead" : null;
}
