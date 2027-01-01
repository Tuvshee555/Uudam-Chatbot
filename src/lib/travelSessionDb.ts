/**
 * Neon-backed conversation & sender-session state.
 *
 * Extracted from travelDb.ts (over the 2,000-line cap). Covers chat history,
 * per-sender activity/pause tracking, greeting/goodbye/reminder/season claims,
 * and handoff. Depends only on the Neon client and the schema bootstrap — no
 * other travelDb function — so the split is a clean leaf. Re-exported from
 * travelDb.ts so existing importers keep working unchanged.
 */

import { queryNeon } from "./neonDb";
import { getBrand, ownedBrandSql } from "./brand";
import { HUMAN_OWNER_REASONS } from "./takeoverGuard";
import { ensureTravelSchema } from "./travelSchema";

const MAX_HISTORY_ROWS = 50;
// The admin inbox view also holds 'staff' rows, so it keeps more than the model's 50.
const MAX_CONVERSATION_VIEW_ROWS = 200;
// What the model and the inbox read; older rows are deleted daily (chatRetention.ts CHAT_RETENTION_DAYS).
const HISTORY_TTL_DAYS = 90;

export type ChatAttachment = {
  type: "image" | "file";
  url: string;
  caption?: string;
};

export type HistoryRow = {
  id: number;
  role: "user" | "assistant";
  text: string;
  attachments: ChatAttachment[];
  created_at: string;
};

/**
 * The admin inbox's view of one stored message. 'staff' rows are consultant replies captured
 * from the Page thread (staffTakeover.ts) so a reviewer can tell AI from human; the model and
 * every bot decision read only 'user'/'assistant' rows (dbGetHistory/dbGetHistorySince filter).
 */
export type ConversationRole = "user" | "assistant" | "staff";
export type ConversationRow = Omit<HistoryRow, "role"> & { role: ConversationRole };

export type CustomerMemoryRow = {
  sender_id: string;
  memory_text: string;
  last_conversation_id: number;
  updated_at: string;
};

export async function dbGetHistory(
  senderId: string,
): Promise<HistoryRow[]> {
  const ready = await ensureTravelSchema();
  if (!ready) return [];
  const result = await queryNeon<{
    id: number;
    role: string;
    text: string;
    attachments: unknown;
    created_at: string;
  }>(
    `SELECT id, role, text, attachments, created_at FROM travel_conversations
     WHERE sender_id = $1
       AND role IN ('user','assistant')
       AND created_at > NOW() - INTERVAL '${HISTORY_TTL_DAYS} days'
     ORDER BY id DESC
     LIMIT $2`,
    [senderId, MAX_HISTORY_ROWS],
  );
  if (!result) return [];
  return result.rows.reverse().map((r) => ({
    id: Number(r.id),
    role: r.role as "user" | "assistant",
    text: r.text,
    attachments: Array.isArray(r.attachments) ? (r.attachments as ChatAttachment[]) : [],
    created_at: r.created_at,
  }));
}

export async function dbGetHistorySince(
  senderId: string,
  afterConversationId: number,
  limit = 80,
): Promise<HistoryRow[]> {
  const ready = await ensureTravelSchema();
  if (!ready) return [];
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
  const result = await queryNeon<{
    id: number;
    role: string;
    text: string;
    attachments: unknown;
    created_at: string;
  }>(
    `SELECT id, role, text, attachments, created_at FROM travel_conversations
     WHERE sender_id = $1
       AND role IN ('user','assistant')
       AND id > $2
     ORDER BY id ASC
     LIMIT $3`,
    [senderId, Math.max(0, Math.trunc(afterConversationId || 0)), safeLimit],
  );
  if (!result) return [];
  return result.rows.map((r) => ({
    id: Number(r.id),
    role: r.role as "user" | "assistant",
    text: r.text,
    attachments: Array.isArray(r.attachments) ? (r.attachments as ChatAttachment[]) : [],
    created_at: r.created_at,
  }));
}

/**
 * The whole stored conversation for the admin inbox, 'staff' rows included. Ordered by
 * created_at (staff rows are back-dated to Meta's send time, so insertion order lies).
 */
export async function dbGetConversationRows(
  senderId: string,
): Promise<ConversationRow[]> {
  const ready = await ensureTravelSchema();
  if (!ready) return [];
  const result = await queryNeon<{
    id: number;
    role: string;
    text: string;
    attachments: unknown;
    created_at: string;
  }>(
    `SELECT id, role, text, attachments, created_at FROM travel_conversations
     WHERE sender_id = $1
       AND created_at > NOW() - INTERVAL '${HISTORY_TTL_DAYS} days'
     ORDER BY created_at DESC, id DESC
     LIMIT $2`,
    [senderId, MAX_CONVERSATION_VIEW_ROWS],
  );
  if (!result) return [];
  return result.rows.reverse().map((r) => ({
    id: Number(r.id),
    role: (r.role === "staff" ? "staff" : r.role === "assistant" ? "assistant" : "user") as ConversationRole,
    text: r.text,
    attachments: Array.isArray(r.attachments) ? (r.attachments as ChatAttachment[]) : [],
    created_at: r.created_at,
  }));
}

export type StaffThreadMessage = { mid: string; text: string; at: Date };

/**
 * Consultant replies seen in the Page thread (staffTakeover.ts), stored as role 'staff' with
 * Meta's message id and send time. The same thread is read on every inbound message, so the
 * unique index on mid keeps each reply stored once. These rows feed only the admin inbox.
 */
export async function dbAppendStaffMessages(
  senderId: string,
  messages: StaffThreadMessage[],
): Promise<void> {
  if (messages.length === 0) return;
  const ready = await ensureTravelSchema();
  if (!ready) return;
  for (const message of messages.slice(0, 50)) {
    if (!message.mid || Number.isNaN(message.at.getTime())) continue;
    await queryNeon(
      `INSERT INTO travel_conversations (sender_id, role, text, attachments, created_at, mid)
       VALUES ($1, 'staff', $2, '[]'::jsonb, $3, $4)
       ON CONFLICT (mid) WHERE mid IS NOT NULL DO NOTHING`,
      [senderId, message.text, message.at.toISOString(), message.mid],
    );
  }
}

/**
 * Has a consultant written to this customer within `days` days? ('staff' rows, stored from the Page
 * thread and from echoes.) Such a customer is not a prospect: the bot does not try to sell them
 * alternatives (dateMiss.ts). False when the database is unavailable.
 */
export async function dbHasRecentStaffMessage(senderId: string, days = 30): Promise<boolean> {
  const ready = await ensureTravelSchema();
  if (!ready) return false;
  const horizon = Math.max(1, Math.trunc(days));
  const result = await queryNeon<{ role: string; created_at: string }>(
    `SELECT role, created_at FROM (
       SELECT role, created_at FROM travel_conversations WHERE sender_id = $1 AND role = 'staff'
       UNION ALL
       -- The reply itself is deleted after 90 days (chatRetention.ts); its time stays on the sender.
       SELECT 'staff', last_staff_reply_at FROM travel_senders WHERE sender_id = $1 AND last_staff_reply_at IS NOT NULL
     ) staff WHERE created_at > NOW() - INTERVAL '${horizon} days'
     ORDER BY created_at DESC LIMIT 1`,
    [senderId],
  );
  const cutoff = Date.now() - horizon * 86_400_000;
  return Boolean(result?.rows.some((row) => row.role === "staff" && Date.parse(row.created_at) > cutoff));
}

export async function dbAppendMessage(
  senderId: string,
  role: "user" | "assistant",
  text: string,
  attachments: ChatAttachment[] = [],
): Promise<number | null> {
  const ready = await ensureTravelSchema();
  if (!ready) return null;
  const inserted = await queryNeon<{ id: number }>(
    `INSERT INTO travel_conversations (sender_id, role, text, attachments) VALUES ($1, $2, $3, $4) RETURNING id`,
    [senderId, role, text, JSON.stringify(attachments)],
  );
  // Old rows are deleted by the daily cleanup (chatRetention.ts), which keeps their counts.
  const id = inserted?.rows[0]?.id;
  return id === undefined || id === null ? null : Number(id);
}

/**
 * Removes the customer rows a failed webhook attempt wrote before anything was sent: Meta
 * redelivers the message and the next attempt writes it again, so a message that failed
 * five times used to appear five times in the inbox.
 */
export async function dbRemoveFailedAttemptRows(senderId: string, ids: number[]): Promise<void> {
  if (!ids.length) return;
  await queryNeon(
    `DELETE FROM travel_conversations WHERE sender_id = $1 AND role = 'user' AND id = ANY($2::bigint[])`,
    [senderId, ids],
  );
}

const MAX_ADMIN_MESSAGE_ROWS = 300;

// Her replies sometimes contain a customer's own phone number ("тэгвэл
// 9911-2233 руу залгаарай"). These rows later get quoted into OTHER
// customers' prompts as tone examples — a real phone number must never ride
// along, so it's scrubbed at capture time, not just at read time.
const MOBILE_NUMBER_RE = /(?<!\d)[689]\d{3}[\s-]?\d{4}(?!\d)/g;

// She reuses saved canned replies that greet the customer by their Facebook
// display name ("Сайн байна уу Ganbold Tsendsuren!..." or Cyrillic "Ариун
// Сарнай"). Two consecutive capitalized words — Latin or Cyrillic — is a
// solid heuristic for "this is a person's full name", worth the rare false
// positive (e.g. a two-word proper noun) given the alternative is a
// stranger's real name sitting in another customer's prompt.
const LATIN_FULL_NAME_RE = /\b[A-Z][a-zA-Z'-]+\s+[A-Z][a-zA-Z'-]+\b/g;
// No \b here: JS's \b is defined against ASCII \w only, so it silently never
// matches around Cyrillic letters (a Cyrillic char counts as "non-word" on
// both sides, so \b never anchors) — this regex relied on \b and quietly
// matched nothing until caught by a spot-check. The case-transition pattern
// (capital letter, then a lowercase run) is self-delimiting without it.
// A single Cyrillic name token — including compound given names like
// "Бат-Эрдэнэ" or "Болор-Эрдэнэ", which are capitalized on BOTH sides of the
// hyphen. An earlier version of this pattern treated the hyphen as part of a
// lowercase run, so it only ever matched the first half ("Бат-") and left the
// second half ("Эрдэнэ") sitting unredacted right next to the "[нэр]" tag.
const CYRILLIC_NAME_WORD = "[А-ЯЁӨҮ][а-яёөү]+(?:-[А-ЯЁӨҮ][а-яёөү]+)?";
const CYRILLIC_FULL_NAME_RE = new RegExp(`${CYRILLIC_NAME_WORD}\\s+${CYRILLIC_NAME_WORD}`, "g");
// Her most common canned opener addresses customers by "Овгийн товчлол. Нэр"
// (e.g. "Ө. Цэрэнбаяр", "В. Өлзийдүүрэн") rather than two full words — that
// shape has no lowercase run after the first capital, so CYRILLIC_FULL_NAME_RE
// above never matches it. Caught live: a real customer's initial+surname was
// sitting unredacted in the production tone-sample table.
const CYRILLIC_INITIAL_SURNAME_RE = new RegExp(`[А-ЯЁӨҮ]\\.\\s*${CYRILLIC_NAME_WORD}`, "g");

/** Strips phone numbers and likely personal names before a reply is stored as a tone sample. */
export function sanitizeToneSample(text: string): string {
  return text
    .replace(MOBILE_NUMBER_RE, "[утас]")
    .replace(LATIN_FULL_NAME_RE, "[нэр]")
    .replace(CYRILLIC_INITIAL_SURNAME_RE, "[нэр]")
    .replace(CYRILLIC_FULL_NAME_RE, "[нэр]");
}

/** Captures an operator-typed Messenger reply as a raw tone-reference sample. */
export async function dbAppendAdminMessage(
  senderId: string,
  text: string,
): Promise<void> {
  const ready = await ensureTravelSchema();
  if (!ready) return;
  const safeText = sanitizeToneSample(text);
  await queryNeon(
    `INSERT INTO travel_admin_messages (sender_id, text) VALUES ($1, $2)`,
    [senderId, safeText],
  );
  // Keep the sample pool bounded — only the most recent rows are ever read.
  await queryNeon(
    `DELETE FROM travel_admin_messages
     WHERE id NOT IN (
       SELECT id FROM travel_admin_messages ORDER BY id DESC LIMIT ${MAX_ADMIN_MESSAGE_ROWS}
     )`,
  );
}

/** Most recent admin-typed replies, newest first — used as LLM tone examples. */
export async function dbGetRecentAdminMessages(limit: number): Promise<string[]> {
  const ready = await ensureTravelSchema();
  if (!ready) return [];
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 50);
  const result = await queryNeon<{ text: string }>(
    `SELECT text FROM travel_admin_messages ORDER BY id DESC LIMIT $1`,
    [safeLimit],
  );
  if (!result) return [];
  return result.rows.map((r) => r.text);
}

export async function dbGetCustomerMemory(
  senderId: string,
): Promise<CustomerMemoryRow | null> {
  const ready = await ensureTravelSchema();
  if (!ready) return null;
  const result = await queryNeon<CustomerMemoryRow>(
    `SELECT sender_id, memory_text, last_conversation_id, updated_at
     FROM travel_customer_memories
     WHERE sender_id = $1`,
    [senderId],
  );
  const row = result?.rows[0];
  if (!row) return null;
  return {
    sender_id: row.sender_id,
    memory_text: row.memory_text || "",
    last_conversation_id: Number(row.last_conversation_id || 0),
    updated_at: row.updated_at,
  };
}

export async function dbUpsertCustomerMemory(input: {
  senderId: string;
  memoryText: string;
  lastConversationId: number;
}): Promise<void> {
  const ready = await ensureTravelSchema();
  if (!ready) return;
  await queryNeon(
    `INSERT INTO travel_customer_memories (sender_id, memory_text, last_conversation_id, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (sender_id) DO UPDATE
       SET memory_text = EXCLUDED.memory_text,
           last_conversation_id = GREATEST(travel_customer_memories.last_conversation_id, EXCLUDED.last_conversation_id),
           updated_at = NOW()
     WHERE travel_customer_memories.last_conversation_id <= EXCLUDED.last_conversation_id`,
    [input.senderId, input.memoryText, Math.max(0, Math.trunc(input.lastConversationId || 0))],
  );
}

// ----------------------------------------------------------------
// Neon-backed per-sender pause + activity tracking
// ----------------------------------------------------------------
export const AUTO_PAUSE_RESET_DAYS = 30;

export type SenderRow = {
  sender_id: string;
  platform: string;
  display_name: string;
  last_seen: string;
  msg_count: number;
  paused: boolean;
  pause_reason: string;
  paused_at: string | null;
  expires_at: string | null;
};

export type TrackedSender = {
  msg_count: number;
  prev_msg_at: string | null;
  get_started_at: string | null;
};

export async function dbTrackSender(
  senderId: string,
  platform = "facebook",
): Promise<TrackedSender> {
  const ready = await ensureTravelSchema();
  if (!ready) return { msg_count: 0, prev_msg_at: null, get_started_at: null };
  const result = await queryNeon<{
    msg_count: number;
    prev_msg_at: string | null;
    get_started_at: string | null;
  }>(
    `INSERT INTO travel_senders (sender_id, platform, last_seen, msg_count, last_msg_at, updated_at, brand)
     VALUES ($1, $2, NOW(), 1, NOW(), NOW(), $3)
     ON CONFLICT (sender_id) DO UPDATE
       SET last_seen   = NOW(),
           platform    = EXCLUDED.platform,
           msg_count   = travel_senders.msg_count + 1,
           updated_at  = NOW()
     RETURNING msg_count, last_msg_at AS prev_msg_at, get_started_at`,
    [senderId, platform, getBrand().storageKey],
  );
  // Update last_msg_at AFTER reading the old value (so we get the gap)
  await queryNeon(
    `UPDATE travel_senders SET last_msg_at = NOW() WHERE sender_id = $1`,
    [senderId],
  );
  const row = result?.rows[0];
  return {
    msg_count: row ? Number(row.msg_count) : 0,
    prev_msg_at: row?.prev_msg_at ? String(row.prev_msg_at) : null,
    get_started_at: row?.get_started_at ? new Date(row.get_started_at).toISOString() : null,
  };
}

// Records a Messenger "Get Started" tap WITHOUT counting it as a customer
// message: msg_count stays untouched (0 for a brand-new sender) so the first
// real message still qualifies for the welcome flow, and last_msg_at is left
// alone so the reminder/inactivity logic sees no phantom activity. The stamp is
// what lets a "hi" typed right after the tap be recognised as the same opening
// gesture instead of drawing a second greeting.
export async function dbMarkGetStarted(
  senderId: string,
  platform = "facebook",
): Promise<void> {
  const ready = await ensureTravelSchema();
  if (!ready) return;
  await queryNeon(
    `INSERT INTO travel_senders (sender_id, platform, last_seen, msg_count, get_started_at, updated_at, brand)
     VALUES ($1, $2, NOW(), 0, NOW(), NOW(), $3)
     ON CONFLICT (sender_id) DO UPDATE
       SET get_started_at = NOW(),
           last_seen      = NOW(),
           updated_at     = NOW()`,
    [senderId, platform, getBrand().storageKey],
  );
}

// Returns true if this is the first-ever message from this sender (greeting not yet sent).
// Atomically marks greeting as sent so concurrent requests can't double-send.
export async function dbClaimGreeting(senderId: string): Promise<boolean> {
  const ready = await ensureTravelSchema();
  if (!ready) return false;
  const result = await queryNeon<{ claimed: boolean }>(
    `UPDATE travel_senders
     SET greeting_sent = TRUE, updated_at = NOW()
     WHERE sender_id = $1 AND greeting_sent = FALSE
     RETURNING TRUE AS claimed`,
    [senderId],
  );
  return (result?.rows[0]?.claimed) === true;
}

/**
 * The admin "quick info" reply (company intro, website, phone numbers) goes to a
 * customer once, ever. It was sent on every bare "Мэдээлэл", so returning
 * customers kept getting the same welcome (2026-10-18..27). Atomic like the
 * greeting claim; a send still in history (before this column existed) counts
 * as already sent. An admin resets it by clearing quick_info_sent_at.
 */
export async function dbClaimQuickInfo(senderId: string, replyOpening: string): Promise<boolean> {
  const ready = await ensureTravelSchema();
  if (!ready) return false;
  const opening = replyOpening.trim().slice(0, 40);
  const result = await queryNeon<{ claimed: boolean }>(
    `UPDATE travel_senders
     SET quick_info_sent_at = NOW(), updated_at = NOW()
     WHERE sender_id = $1 AND quick_info_sent_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM travel_conversations
         WHERE sender_id = $1 AND role = 'assistant' AND $2 <> '' AND left(text, length($2)) = $2)
     RETURNING TRUE AS claimed`,
    [senderId, opening],
  );
  return (result?.rows[0]?.claimed) === true;
}

/** Undo a claim whose reply was withheld or failed to send, so a retry can still deliver it. */
export async function dbReleaseQuickInfo(senderId: string): Promise<void> {
  const ready = await ensureTravelSchema();
  if (!ready) return;
  await queryNeon(`UPDATE travel_senders SET quick_info_sent_at = NULL, updated_at = NOW() WHERE sender_id = $1`, [senderId]);
}

// Returns true if we should send the goodbye message now (not sent in the last 2 days).
// Atomically sets goodbye_sent_at so it won't fire again within the cooldown window.
export async function dbClaimGoodbye(senderId: string): Promise<boolean> {
  const ready = await ensureTravelSchema();
  if (!ready) return false;
  const FOURTEEN_DAYS_AGO = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const result = await queryNeon<{ claimed: boolean }>(
    `UPDATE travel_senders
     SET goodbye_sent_at = NOW(), updated_at = NOW()
     WHERE sender_id = $1
       AND (goodbye_sent_at IS NULL OR goodbye_sent_at < $2)
     RETURNING TRUE AS claimed`,
    [senderId, FOURTEEN_DAYS_AGO],
  );
  return (result?.rows[0]?.claimed) === true;
}

export type ReminderCandidate = {
  sender_id: string;
  platform: string;
  last_msg_at: string;
};

// Returns all senders eligible for a follow-up reminder:
// - last_msg_at is between 12h and 24h ago. Messages here use
//   messaging_type RESPONSE, which Facebook only accepts inside the 24h
//   window from the user's last message — the window can widen toward 12h
//   but must never approach/exceed 24h. Widened from the ideal 23-24h
//   because Vercel Hobby crons only run once daily, so a single run must
//   reliably catch senders somewhere in this range before their window closes.
// - reminder_sent_at is NULL or older than 6 months (cooldown)
// - not currently paused
export async function dbGetPendingReminders(): Promise<ReminderCandidate[]> {
  const ready = await ensureTravelSchema();
  if (!ready) return [];
  const SIX_MONTHS_AGO = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString();
  const result = await queryNeon<ReminderCandidate>(
    `SELECT sender_id, platform, last_msg_at
     FROM travel_senders
     WHERE platform = 'facebook'
       AND ${ownedBrandSql()}
       AND last_msg_at < NOW() - INTERVAL '12 hours'
       AND last_msg_at > NOW() - INTERVAL '24 hours'
       AND (reminder_sent_at IS NULL OR reminder_sent_at < $1)
       AND (paused = FALSE OR expires_at < NOW())
       -- A consultant's conversation gets no automated follow-up, even after the pause ends,
       -- unless staff handed it back to the bot ("Ботод буцаах") after their last reply.
       AND (last_staff_reply_at IS NULL OR last_staff_reply_at < NOW() - INTERVAL '3 days'
            OR last_staff_reply_at <= COALESCE(bot_released_at, '-infinity'::timestamptz))`,
    [SIX_MONTHS_AGO],
  );
  return result?.rows ?? [];
}

// Atomically claim the reminder slot for a sender (prevents double-send if cron overlaps).
export async function dbClaimReminder(senderId: string): Promise<boolean> {
  const ready = await ensureTravelSchema();
  if (!ready) return false;
  const SIX_MONTHS_AGO = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString();
  const result = await queryNeon<{ claimed: boolean }>(
    `UPDATE travel_senders
     SET reminder_sent_at = NOW(), updated_at = NOW()
     WHERE sender_id = $1
       AND (reminder_sent_at IS NULL OR reminder_sent_at < $2)
     RETURNING TRUE AS claimed`,
    [senderId, SIX_MONTHS_AGO],
  );
  return result?.rows[0]?.claimed === true;
}

// Returns true if this season album hasn't been sent to this sender yet (within the session).
// If not sent, atomically marks it as sent and returns true.
export async function dbClaimSeasonSend(senderId: string, seasonId: string): Promise<boolean> {
  const ready = await ensureTravelSchema();
  if (!ready) return false;
  // Only send each season album once per 10-hour window — reset by clearing the array
  const result = await queryNeon<{ claimed: boolean }>(
    `UPDATE travel_senders
     SET season_sent_ids = array_append(season_sent_ids, $2), updated_at = NOW()
     WHERE sender_id = $1 AND NOT ($2 = ANY(season_sent_ids))
     RETURNING TRUE AS claimed`,
    [senderId, seasonId],
  );
  return (result?.rows[0]?.claimed) === true;
}

// Call this when the user signals real intent (phone number given, or booking keyword).
// Pauses bot for this sender so a human consultant takes over.
export async function dbAutoHandoffSender(senderId: string): Promise<void> {
  const ready = await ensureTravelSchema();
  if (!ready) return;
  const expiresAt = new Date(Date.now() + AUTO_PAUSE_RESET_DAYS * 86400_000).toISOString();
  await queryNeon(
    `UPDATE travel_senders
     SET paused = TRUE, pause_reason = 'auto_handoff', paused_at = NOW(), expires_at = $2, updated_at = NOW()
     WHERE sender_id = $1 AND paused = FALSE`,
    [senderId, expiresAt],
  );
}

/**
 * Whether a stored pause row should still silence the bot for this sender.
 *
 * A paused row with NO expiry can never clear itself under the old rule
 * (`expires_at && expired`): a null expiry skipped the auto-clear branch and
 * fell straight through to "still paused", forever. Legacy rows — paused
 * before dbPauseSender always stamped an expiry — silenced those customers
 * permanently. Confirmed live 2026-09-11: two senders paused since June 28
 * with expires_at = NULL, whose messages the bot received and then dropped
 * without ever replying. Nothing may pause indefinitely, so a missing expiry
 * counts as already expired.
 *
 * Split out from dbIsPaused so the decision is testable without a database.
 */
export function pauseRowStillActive(
  row: { paused: boolean; expires_at: string | null } | undefined,
  now = new Date(),
): boolean {
  if (!row) return false;
  if (!row.paused) return false;
  if (!row.expires_at) return false;
  return new Date(row.expires_at) >= now;
}

export async function dbIsPaused(senderId: string): Promise<boolean> {
  return (await dbPauseReason(senderId)) !== null;
}

/** Why an active pause holds ("booked_customer", "operator_reply", "manual", …), or null when not paused. */
export async function dbPauseReason(senderId: string): Promise<string | null> {
  const ready = await ensureTravelSchema();
  if (!ready) return null;
  const result = await queryNeon<{ paused: boolean; expires_at: string | null; pause_reason?: string | null }>(
    `SELECT paused, expires_at, pause_reason FROM travel_senders WHERE sender_id = $1`,
    [senderId],
  );
  const row = result?.rows[0];
  if (!row) return null;
  if (pauseRowStillActive(row)) return row.pause_reason || "manual";
  // Expired, or never given an expiry — clear it so the row stops lying.
  if (row.paused) await dbClearPause(senderId);
  return null;
}

/** The hold ends. Unlike «Ботод буцаах» (dbResumeSender) a consultant's message still in the thread takes the chat again. */
export async function dbClearPause(senderId: string): Promise<void> {
  await queryNeon(
    `UPDATE travel_senders SET paused = FALSE, pause_reason = '', paused_at = NULL, expires_at = NULL, updated_at = NOW() WHERE sender_id = $1`,
    [senderId],
  );
}

const MAX_PAUSE_MS = AUTO_PAUSE_RESET_DAYS * 24 * 60 * 60 * 1000;

/**
 * A person's take-over with no chosen duration — a consultant's Messenger reply ("operator_reply")
 * or "Би хариулна" / «Гараар» ("manual") — lasts until staff press «Ботод буцаах» (owner,
 * 2026-10-31): time alone never hands a consultant's customer back to the bot. One exception (owner, 2026-12-29): after
 * two days without a staff message a NEW trip question does, for "operator_reply" only (returningCustomer.ts). Stored as a
 * far-future expiry, never NULL — a NULL expiry reads as expired (pauseRowStillActive), the guard
 * against the forever-silent rows of 2026-09-11. While held, every customer message still reaches
 * staff as a lead follow-up.
 */
export const UNTIL_RELEASED_AT = "2999-12-31T00:00:00.000Z";

export async function dbPauseSender(
  senderId: string,
  durationMs?: number,
  reason = "manual",
): Promise<void> {
  const ready = await ensureTravelSchema();
  if (!ready) return;
  const chosen = typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0;
  // Timed pauses and the bot's own markers are capped at 30 days; a person's take-over is not.
  const expiresAt = !chosen && HUMAN_OWNER_REASONS.has(reason)
    ? UNTIL_RELEASED_AT
    : new Date(Date.now() + (chosen ? Math.min(durationMs, MAX_PAUSE_MS) : MAX_PAUSE_MS)).toISOString();
  await queryNeon(
    `INSERT INTO travel_senders (sender_id, paused, pause_reason, paused_at, expires_at, updated_at, brand)
     VALUES ($1, TRUE, $2, NOW(), $3, NOW(), $4)
     ON CONFLICT (sender_id) DO UPDATE
       SET paused = TRUE, pause_reason = $2, paused_at = NOW(), expires_at = $3, updated_at = NOW()`,
    [senderId, reason, expiresAt, getBrand().storageKey],
  );
}

export async function dbResumeSender(senderId: string): Promise<void> {
  const ready = await ensureTravelSchema();
  if (!ready) return;
  // bot_released_at: the takeover check ignores consultant messages from before this moment,
  // so an old staff reply in the thread cannot re-pause a conversation staff just handed back.
  await queryNeon(
    `UPDATE travel_senders
     SET paused = FALSE, pause_reason = '', paused_at = NULL, expires_at = NULL, msg_count = 0,
         bot_released_at = NOW(), updated_at = NOW()
     WHERE sender_id = $1`,
    [senderId],
  );
}

/**
 * A consultant's hold ends for a customer who came back with a new trip question (returningCustomer.ts). Their messages up
 * to now no longer take the chat; a new one does. One statement: a consultant who wrote meanwhile (a fresh paused_at or
 * last_staff_reply_at) keeps it. False when nothing was released.
 */
export async function dbReturnToBot(senderId: string, staffQuietSince: Date): Promise<boolean> {
  const released = await queryNeon<{ sender_id: string }>(
    `UPDATE travel_senders SET paused = FALSE, pause_reason = '', paused_at = NULL, expires_at = NULL, bot_released_at = NOW(), updated_at = NOW()
      WHERE sender_id = $1 AND paused AND pause_reason = 'operator_reply' AND paused_at <= $2::timestamptz
        AND (last_staff_reply_at IS NULL OR last_staff_reply_at <= $2::timestamptz)
      RETURNING sender_id`,
    [senderId, staffQuietSince.toISOString()],
  );
  return Boolean(released?.rows.length);
}

export async function dbStoreSenderName(senderId: string, name: string): Promise<void> {
  const ready = await ensureTravelSchema();
  if (!ready) return;
  await queryNeon(
    `INSERT INTO travel_senders (sender_id, display_name, updated_at, brand)
     VALUES ($1, $2, NOW(), $3)
     ON CONFLICT (sender_id) DO UPDATE SET display_name = $2, updated_at = NOW()`,
    [senderId, name, getBrand().storageKey],
  );
}

/** A name Meta gives, for somebody who has none: it never replaces what staff or a booking wrote. */
export async function dbFillSenderName(senderId: string, name: string): Promise<boolean> {
  if (!await ensureTravelSchema()) return false;
  const filled = await queryNeon(
    `INSERT INTO travel_senders (sender_id, display_name, updated_at, brand)
     VALUES ($1, $2, NOW(), $3)
     ON CONFLICT (sender_id) DO UPDATE SET display_name = $2, updated_at = NOW() WHERE travel_senders.display_name = ''
     RETURNING sender_id`,
    [senderId, name, getBrand().storageKey],
  );
  return Boolean(filled?.rows.length);
}

/** The name an Instagram profile gives by itself, as SQL: senderNames.ts instagramDisplayName. */
const PROFILE_NAME_SQL = `(CASE WHEN COALESCE(travel_senders.profile->>'name', '') IN ('', travel_senders.profile->>'username') THEN '' ELSE (travel_senders.profile->>'name') || ' (' END
  || '@' || COALESCE(travel_senders.profile->>'username', '') || CASE WHEN COALESCE(travel_senders.profile->>'name', '') IN ('', travel_senders.profile->>'username') THEN '' ELSE ')' END)`;

/**
 * A customer's public profile (profilePhotos.ts). The name staff gave them stays; the one from an earlier profile is renewed.
 * `keepPhoto`: the new picture could not be read, the stored one stays. `onlyExisting`: a person deleted meanwhile is not made again.
 */
export async function dbStoreSenderProfile(senderId: string, platform: "facebook" | "instagram", name: string, profile: object,
  { keepPhoto = false, onlyExisting = false }: { keepPhoto?: boolean; onlyExisting?: boolean } = {}): Promise<void> {
  if (!await ensureTravelSchema()) return;
  const set = `profile = $3::jsonb || CASE WHEN $4::boolean AND travel_senders.profile ? 'photo' THEN jsonb_build_object('photo', travel_senders.profile->'photo') ELSE '{}'::jsonb END,
       updated_at = NOW(), display_name = CASE WHEN travel_senders.display_name = '' OR travel_senders.display_name LIKE '@%' OR travel_senders.display_name = ${PROFILE_NAME_SQL}
         THEN $2 ELSE travel_senders.display_name END`;
  const values = [senderId, name, JSON.stringify(profile), keepPhoto];
  if (onlyExisting) await queryNeon(`UPDATE travel_senders SET ${set} WHERE sender_id = $1`, values);
  else await queryNeon(
    `INSERT INTO travel_senders (sender_id, platform, display_name, profile, updated_at, brand)
     VALUES ($1, $5, $2, $3::jsonb, NOW(), $6)
     ON CONFLICT (sender_id) DO UPDATE SET ${set}`,
    [...values, platform, getBrand().storageKey],
  );
}

/** Meta showed nothing new for this person: asked again a week after `checkedAt` (profilePhotos.ts). */
export async function dbMarkProfileChecked(senderId: string, checkedAt = new Date()): Promise<void> {
  await queryNeon(`UPDATE travel_senders SET profile = COALESCE(profile, '{}'::jsonb) || jsonb_build_object('checkedAt', $2::text) WHERE sender_id = $1`,
    [senderId, checkedAt.toISOString()]);
}

export async function dbListPaused(): Promise<SenderRow[]> {
  const ready = await ensureTravelSchema();
  if (!ready) return [];
  const result = await queryNeon<SenderRow>(
    `SELECT sender_id, platform, display_name, last_seen, msg_count,
            paused, pause_reason, paused_at, expires_at
     FROM travel_senders
     WHERE paused = TRUE
       AND ${ownedBrandSql()}
       AND (expires_at IS NULL OR expires_at > NOW())
     ORDER BY paused_at DESC
     LIMIT 100`,
    [],
  );
  return result?.rows ?? [];
}

export async function dbListSendersWithoutName(): Promise<{ sender_id: string; platform: string }[]> {
  const ready = await ensureTravelSchema();
  if (!ready) return [];
  const result = await queryNeon<{ sender_id: string; platform: string }>(
    `SELECT sender_id, platform FROM travel_senders
     WHERE (display_name = '' OR display_name IS NULL) AND ${ownedBrandSql()}
     ORDER BY last_seen DESC
     LIMIT 200`,
    [],
  );
  return result?.rows ?? [];
}
