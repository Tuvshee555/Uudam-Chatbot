/**
 * The follow-up series' sweep: finds the customers who went quiet, hands each chat to the rules
 * (followUpSeriesRules.ts) and sends, records or drops what they decide. No model call anywhere.
 *
 * Modes (settings `extra.follow_up_series`, or `FOLLOW_UP_SERIES`): "dry_run" (the default) records what it would
 * send in travel_follow_up_series_log and sends nothing, while the old 30-minute follow-up (followUp.ts) keeps
 * running; "on" sends, and the old follow-up is off (its question is message 1 here); "off" does nothing.
 *
 * A chat a consultant holds (pause "operator_reply") gets a message only when the rules read everything the
 * consultant wrote as trip information. The conversation is then handed back to the bot first, exactly as «Ботод
 * буцаах» does, so the customer's reply is answered by the bot (buying talk still goes to staff as a lead) and a
 * consultant who writes again takes it over again. «Би хариулна» (pause "manual") is never touched.
 *
 * Every send re-reads the pause and the stored conversation right before it leaves, and is claimed atomically.
 */
import { getEnv, pageTokenForRecipient } from "./env";
import { ownedBrandSql, getBrand } from "./brand";
import { contactSettingsOf } from "./contactReplies";
import { followUpDisabledByEnv, isQuietHour } from "./followUp";
import { followUpSeriesMode, type SeriesMode } from "./followUpSeriesMode";
import { checkInKey, planSeries, SERIES_FIRST_DELAY_MS, SERIES_WINDOW_MS, type ChatMessage, type LeadFact, type SeriesPlan } from "./followUpSeriesRules";
import { sendTextMessage, sendTypingOn } from "./messenger";
import { isMetaOutboundDisabled } from "./metaOutboundKillSwitch";
import { queryNeon } from "./neonDb";
import { hashIdentifier, logInfo, logWarn, recordCounter } from "./observability";
import { classifyThread, fetchThreadMessages, takeoverContext } from "./staffTakeover";
import { isStaffTakeoverSendBlocked } from "./takeoverGuard";
import { getBotControl, getTravelBotSettings, isPagePaused } from "./travelOps";
import { ensureTravelSchema } from "./travelSchema";
import { dbAppendMessage, dbGetConversationRows, dbPauseReason, dbResumeSender, type ConversationRow } from "./travelSessionDb";

const MIN = 60_000;
/** A customer is first looked at this long after their last message (message 1 needs an hour of silence in the chat). */
const FIRST_LOOK_MS = SERIES_FIRST_DELAY_MS - 5 * MIN;
const SWEEP_LIMIT = 15;
/** One sweep stops taking new customers after this long (real time): it also runs after a webhook reply, inside that call's 60 seconds. */
const SWEEP_BUDGET_MS = 20_000;
/** A consultant's text counts as pasted when the same words went to this many other customers (as staffCheckIn.ts). */
const PASTED_TO_OTHERS = 2;
const PASTED_MIN_LETTERS = 30;
const CUSTOMER_FILE = /^\[Хэрэглэгч\s[^\]]*илгээсэн\]$/u;

/** How long «typing…» shows before a message (FOLLOW_UP_TYPING_MS, 0 = none). */
function typingMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.FOLLOW_UP_TYPING_MS);
  return Number.isFinite(raw) && raw >= 0 ? Math.min(raw, 5_000) : 1_500;
}

export type SeriesSweepResult = {
  ok: boolean;
  mode: SeriesMode;
  disabled?: string;
  deferred?: string;
  candidates: number;
  sent: number;
  /** Messages a dry run recorded instead of sending. */
  wouldSend: number;
  /** Counts per reason; never sender ids or text (the workflow log is public). */
  skipped: Record<string, number>;
};

type Candidate = {
  sender_id: string; spell_at: string | Date | null; step: number; last_at: string | Date | null;
  question: string; armed_at: string | Date | null; last_user: string | Date;
};

const ms = (value: string | Date | null | undefined) => (value ? new Date(value).getTime() : null);

const LAST_MESSAGES = `SELECT sender_id, date_trunc('milliseconds', MAX(created_at)) AS last_user FROM travel_conversations
                        WHERE role = 'user' AND created_at > $1::timestamptz GROUP BY sender_id`;

/**
 * Every statement of the series, in one place: the tests mock the database, so these are also run as they are against
 * scratch copies of the tables before a change to them ships.
 */
export const seriesSql = {
  /** [window start, quiet since, now, limit] */
  candidates: () => `SELECT s.sender_id, s.series_spell_at AS spell_at, s.series_step AS step, s.series_last_at AS last_at,
            s.follow_up_question AS question, s.follow_up_armed_at AS armed_at, u.last_user
       FROM travel_senders s JOIN (${LAST_MESSAGES}) u ON u.sender_id = s.sender_id
      WHERE s.platform = 'facebook' AND s.sender_id NOT LIKE 'demo:%' AND ${ownedBrandSql("s.")}
        AND u.last_user <= $2::timestamptz
        AND (s.series_spell_at IS DISTINCT FROM u.last_user
             OR (s.series_done = FALSE AND (s.series_next_at IS NULL OR s.series_next_at <= $3::timestamptz)))
      ORDER BY u.last_user ASC LIMIT $4`,
  /** [window start] */
  nextDue: () => `SELECT MIN(CASE WHEN s.series_spell_at IS NOT DISTINCT FROM u.last_user THEN s.series_next_at
                     ELSE u.last_user + INTERVAL '${Math.round(FIRST_LOOK_MS / MIN)} minutes' END) AS at
       FROM travel_senders s JOIN (${LAST_MESSAGES}) u ON u.sender_id = s.sender_id
      WHERE s.platform = 'facebook' AND s.sender_id NOT LIKE 'demo:%' AND ${ownedBrandSql("s.")}
        AND NOT (s.series_spell_at IS NOT DISTINCT FROM u.last_user AND s.series_done)`,
  /** [sender, silence, finished, look again at] */
  settle: `UPDATE travel_senders SET series_spell_at = $2::timestamptz,
            series_step = CASE WHEN series_spell_at IS DISTINCT FROM $2::timestamptz THEN 0 ELSE series_step END,
            series_last_at = CASE WHEN series_spell_at IS DISTINCT FROM $2::timestamptz THEN NULL ELSE series_last_at END,
            series_done = $3::boolean, series_next_at = $4::timestamptz
      WHERE sender_id = $1`,
  /** [sender, silence, messages already sent, that plus one, now, finished, look again at] */
  claim: `UPDATE travel_senders SET series_spell_at = $2::timestamptz, series_step = $4::int, series_last_at = $5::timestamptz,
            series_done = $6::boolean, series_next_at = $7::timestamptz
      WHERE sender_id = $1
        AND ((series_spell_at IS DISTINCT FROM $2::timestamptz AND $3::int = 0)
             OR (series_spell_at = $2::timestamptz AND series_step = $3::int AND series_done = FALSE))
      RETURNING sender_id`,
  record: `INSERT INTO travel_follow_up_series_log (sender_id, brand, spell_at, step, kind, outcome, reason, staff_chat, text)
     VALUES ($1, $2, $3::timestamptz, $4, $5, $6, $7, $8, $9)`,
  leads: `SELECT kind, lead_status, assigned_to, contact_phone, created_at FROM travel_leads
      WHERE sender_id = $1 AND created_at > NOW() - INTERVAL '14 days'`,
  prune: `DELETE FROM travel_follow_up_series_log WHERE created_at < NOW() - INTERVAL '45 days'`,
  /** Messages per kind with the customers who wrote back [brand, days]; silences left alone by reason [brand, days]; the latest messages [brand]. */
  report: [
    `SELECT l.outcome, l.kind, l.staff_chat, COUNT(*)::int AS count,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM travel_conversations c WHERE c.sender_id = l.sender_id AND c.role = 'user'
                                 AND c.created_at > l.created_at AND c.created_at < l.created_at + INTERVAL '24 hours'))::int AS answered
         FROM travel_follow_up_series_log l
        WHERE l.brand = $1 AND l.outcome IN ('sent', 'dry_run') AND l.created_at > NOW() - ($2 || ' days')::interval
        GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`,
    `SELECT split_part(reason, ':', 1) AS reason, staff_chat, COUNT(*)::int AS count FROM travel_follow_up_series_log
        WHERE brand = $1 AND outcome = 'skipped' AND created_at > NOW() - ($2 || ' days')::interval
        GROUP BY 1, 2 ORDER BY 3 DESC`,
    `SELECT created_at AS at, outcome, step, kind, staff_chat, text FROM travel_follow_up_series_log
        WHERE brand = $1 AND outcome IN ('sent', 'dry_run') ORDER BY created_at DESC LIMIT 60`,
  ],
} as const;

/** Customers whose last message is inside the window, quiet long enough, and whose silence is neither finished nor waiting. */
async function dueCandidates(now: Date): Promise<Candidate[]> {
  const result = await queryNeon<Candidate>(
    seriesSql.candidates(),
    [new Date(now.getTime() - SERIES_WINDOW_MS).toISOString(), new Date(now.getTime() - FIRST_LOOK_MS).toISOString(), now.toISOString(), SWEEP_LIMIT],
  );
  return result?.rows ?? [];
}

/** When the series next has something to look at, or null. A customer it has not looked at yet counts from their last message. */
export async function nextSeriesDue(now: Date): Promise<number | null> {
  const extra = ((await getTravelBotSettings().catch(() => null))?.extra ?? {}) as Record<string, unknown>;
  if (followUpSeriesMode(extra) === "off" || followUpDisabledByEnv() || extra.follow_up_enabled === false) return null;
  const result = await queryNeon<{ at: string | Date | null }>(
    seriesSql.nextDue(),
    [new Date(now.getTime() - SERIES_WINDOW_MS).toISOString()],
  );
  return ms(result?.rows[0]?.at);
}

/** Records the plan for this silence: look again at `nextAt`, or finished. Keeps the count of what already went out. */
async function settle(senderId: string, spellAt: string, done: boolean, nextAt: number | null): Promise<void> {
  await queryNeon(
    seriesSql.settle,
    [senderId, spellAt, done, nextAt === null ? null : new Date(nextAt).toISOString()],
  );
}

/** Atomic: one sweep takes message number `ownSteps + 1` of this silence. */
async function claim(senderId: string, spellAt: string, ownSteps: number, now: Date, done: boolean, nextAt: number | null): Promise<boolean> {
  const result = await queryNeon<{ sender_id: string }>(
    seriesSql.claim,
    [senderId, spellAt, ownSteps, ownSteps + 1, now.toISOString(), done, nextAt === null ? null : new Date(nextAt).toISOString()],
  );
  return Boolean(result?.rows.length);
}

type LogRow = { senderId: string; spellAt: string; step: number; kind: string; outcome: "sent" | "dry_run" | "skipped"; reason: string; staffChat: boolean; text: string };

async function record(row: LogRow): Promise<void> {
  await queryNeon(
    seriesSql.record,
    [row.senderId, getBrand().storageKey, row.spellAt, row.step, row.kind, row.outcome, row.reason, row.staffChat, row.text],
  ).catch(() => {});
}

/** Deletes log rows older than 45 days (the daily job). */
export async function pruneSeriesLog(): Promise<void> {
  if (!await ensureTravelSchema()) return;
  await queryNeon(seriesSql.prune).catch(() => {});
}

function storedChat(rows: ConversationRow[]): ChatMessage[] {
  return rows.map((row) => {
    const text = String(row.text ?? "");
    const file = row.role === "user" && (CUSTOMER_FILE.test(text.trim()) || (!text.trim() && row.attachments.length > 0));
    return { at: new Date(row.created_at).getTime(), from: row.role === "user" ? "customer" as const : row.role === "staff" ? "staff" as const : "bot" as const,
      text: file ? "" : text, ...(file ? { attachment: true } : {}) };
  });
}

type ThreadRead = { token: string; chat: ChatMessage[] } | { skip: string };

/** The customer's Messenger thread on the page it is on, each message with who sent it. A failed read is never an empty thread. */
async function readThread(senderId: string): Promise<ThreadRead> {
  const env = getEnv();
  const pages = env.facebookPages.length ? env.facebookPages : env.tokenPage ? [{ pageId: env.facebookPageId, token: env.tokenPage }] : [];
  let pausedPage = false;
  for (const page of pages) {
    if (await isPagePaused(page.pageId)) { pausedPage = true; continue; }
    const token = pageTokenForRecipient(page.pageId, senderId) ?? page.token;
    const lookup = await fetchThreadMessages({ token, senderId, timeoutMs: 5_000 });
    if (lookup.status !== "ok") return { skip: `thread_${lookup.reason}` };
    if (!lookup.messages.length) continue;
    const context = await takeoverContext({ messages: lookup.messages, pageId: page.pageId, senderId });
    const chat = classifyThread(lookup.messages, context).map(({ message, at, origin }): ChatMessage => {
      const text = String(message.message ?? "");
      // A Page message the rules cannot place (sent before the bot recorded its ids) is read as a consultant's.
      const from = origin === "customer" ? "customer" : origin === "bot" ? "bot" : origin === "automation" ? "automation" : "staff";
      return { at, from, text, ...(text.trim() ? {} : { attachment: true }) };
    });
    return { token, chat };
  }
  return { skip: pausedPage ? "page_paused" : "thread_not_found" };
}

async function leadFacts(senderId: string): Promise<LeadFact[]> {
  const result = await queryNeon<{ kind: string; lead_status: string; assigned_to: string | null; contact_phone: string | null; created_at: string | Date }>(
    seriesSql.leads, [senderId],
  );
  return (result?.rows ?? []).map((row) => ({ kind: String(row.kind ?? ""), status: String(row.lead_status ?? "new_lead"),
    assigned: Boolean(String(row.assigned_to ?? "").trim()), phone: Boolean(String(row.contact_phone ?? "").trim()), at: new Date(row.created_at).getTime() }));
}

/** Which consultant texts of the last 30 days went to whom, by their letters (staffCheckIn.ts): read once per sweep. */
async function pastedTexts(): Promise<Map<string, Set<string>>> {
  const sent = await queryNeon<{ who: string; said: string }>(
    `SELECT sender_id AS who, text AS said FROM travel_conversations
      WHERE role = 'staff' AND sender_id <> $1 AND sender_id NOT LIKE 'demo:%'
        AND created_at > NOW() - INTERVAL '30 days' AND length(text) >= ${PASTED_MIN_LETTERS}`, [""],
  ).catch(() => null);
  const byText = new Map<string, Set<string>>();
  for (const row of sent?.rows ?? []) {
    const key = checkInKey(String(row.said ?? ""));
    if (key.length < PASTED_MIN_LETTERS) continue;
    if (!byText.has(key)) byText.set(key, new Set());
    byText.get(key)!.add(String(row.who));
  }
  return byText;
}

/** Runs the series once for every customer who is due. Safe to run concurrently (per-message atomic claim). */
export async function runFollowUpSeriesSweep(options: { now?: Date } = {}): Promise<SeriesSweepResult> {
  const now = options.now ?? new Date();
  const result: SeriesSweepResult = { ok: true, mode: "off", candidates: 0, sent: 0, wouldSend: 0, skipped: {} };
  if (followUpDisabledByEnv()) return { ...result, disabled: "env" };
  if (!await ensureTravelSchema()) return { ...result, ok: false, disabled: "db_unavailable" };
  const settings = await getTravelBotSettings();
  const extra = (settings?.extra ?? {}) as Record<string, unknown>;
  const mode = followUpSeriesMode(extra);
  result.mode = mode;
  if (mode === "off") return { ...result, disabled: "off" };
  if (extra.follow_up_enabled === false) return { ...result, disabled: "settings" };
  if (mode === "on" && isMetaOutboundDisabled()) return { ...result, disabled: "meta_outbound_off" };
  const control = await getBotControl();
  if (control.bot_paused) return { ...result, disabled: "bot_paused" };
  if (control.photo_only) return { ...result, disabled: "photo_only" };
  if (isQuietHour(now)) return { ...result, deferred: "quiet_hours" };
  const candidates = await dueCandidates(now);
  result.candidates = candidates.length;
  if (!candidates.length) return result;
  const pasted = await pastedTexts();
  const phones = contactSettingsOf(extra).phones;
  const startedAt = performance.now();
  for (const candidate of candidates) {
    if (performance.now() - startedAt > SWEEP_BUDGET_MS) { result.skipped.out_of_time = (result.skipped.out_of_time || 0) + 1; continue; }
    const outcome = await seriesOne(candidate, { now, mode, pasted, phones }).catch((error) => {
      logWarn("follow_up_series.failed", { senderHash: hashIdentifier(candidate.sender_id), message: error instanceof Error ? error.name : "unknown" });
      return "error";
    });
    if (outcome === "sent") result.sent += 1;
    else if (outcome === "dry_run") result.wouldSend += 1;
    else result.skipped[outcome] = (result.skipped[outcome] || 0) + 1;
  }
  return result;
}

type SweepContext = { now: Date; mode: SeriesMode; pasted: Map<string, Set<string>>; phones: string };

async function seriesOne(candidate: Candidate, sweep: SweepContext): Promise<string> {
  const { now, mode } = sweep;
  const senderId = candidate.sender_id;
  const senderHash = hashIdentifier(senderId);
  const spellAt = new Date(candidate.last_user).toISOString();
  const spellKey = Date.parse(spellAt);
  const sameSpell = ms(candidate.spell_at) === spellKey;
  const ownSteps = sameSpell ? Number(candidate.step) || 0 : 0;
  const count = (reason: string) => { recordCounter("follow_up_series.skipped_total", 1, { reason: reason.split(":")[0] }); return reason.split(":")[0]; };

  const thread = await readThread(senderId);
  // Not known who spoke last: nothing is decided, the next sweep reads again.
  if ("skip" in thread) { logInfo("follow_up_series.deferred", { senderHash, reason: thread.skip }); return count(thread.skip); }
  const isPasted = (text: string) => {
    const others = sweep.pasted.get(checkInKey(text));
    return Boolean(others) && [...others!].filter((who) => who !== senderId).length >= PASTED_TO_OTHERS;
  };
  const armedAt = ms(candidate.armed_at);
  const inputs = async () => ({
    now: now.getTime(), thread: thread.chat, stored: storedChat(await dbGetConversationRows(senderId)), spellKey,
    state: { spellKey: ms(candidate.spell_at), step: Number(candidate.step) || 0, lastAt: ms(candidate.last_at) },
    armed: candidate.question && armedAt !== null ? { text: candidate.question, at: armedAt } : null,
    pause: await dbPauseReason(senderId), leads: await leadFacts(senderId), isPasted, phones: sweep.phones, senderKey: senderHash,
    ignoreLegacyFollowUp: mode === "dry_run",
  });
  const first = await inputs();
  const plan: SeriesPlan = planSeries(first);

  if (plan.action === "wait") {
    await settle(senderId, spellAt, false, plan.nextAt);
    return count(`wait_${plan.reason}`);
  }
  if (plan.action === "stop") {
    await settle(senderId, spellAt, true, null);
    await record({ senderId, spellAt, step: ownSteps, kind: "", outcome: "skipped", reason: plan.reason, staffChat: plan.staffChat, text: "" });
    logInfo("follow_up_series.stopped", { senderHash, reason: plan.reason, staffChat: plan.staffChat });
    return count(plan.reason);
  }

  if (!await claim(senderId, spellAt, ownSteps, now, plan.final, plan.nextAt)) return count("claimed_elsewhere");
  const row = { senderId, spellAt, step: plan.step, kind: plan.kind, staffChat: plan.staffChat, text: plan.text };
  if (mode === "dry_run") {
    await record({ ...row, outcome: "dry_run", reason: "" });
    recordCounter("follow_up_series.dry_run_total", 1, { kind: plan.kind });
    logInfo("follow_up_series.dry_run", { senderHash, step: plan.step, kind: plan.kind, staffChat: plan.staffChat });
    return "dry_run";
  }
  // The customer may have written, or a consultant taken over, while the thread was read.
  const again = await inputs();
  if (again.stored.some((message) => message.from === "customer" && message.at > spellKey)) return count("before_send_customer_wrote");
  const recheck = planSeries(again);
  if (recheck.action !== "send") {
    await record({ ...row, outcome: "skipped", reason: `before_send:${recheck.reason}` });
    return count(`before_send_${recheck.reason}`);
  }
  try {
    // A consultant's chat the rules read as information only: handed back to the bot, as «Ботод буцаах» does. Without
    // it the customer's reply would find the consultant's old message in the thread and be left unanswered.
    if (plan.staffChat) await dbResumeSender(senderId);
    const wait = typingMs();
    if (wait > 0) {
      await sendTypingOn(senderId, thread.token, { source: "api.cron.follow_up_series" }).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    // The bot's own send path: the bot metadata makes the send-time takeover guard apply («Би хариулна» set meanwhile).
    await sendTextMessage(senderId, plan.text, thread.token, { source: "api.cron.follow_up_series" });
  } catch (error) {
    const reason = isStaffTakeoverSendBlocked(error) ? `takeover_blocked:${error.reason}` : "send_failed";
    if (reason === "send_failed") logWarn("follow_up_series.send_failed", { senderHash, message: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
    await record({ ...row, outcome: "skipped", reason });
    return count(reason);
  }
  await dbAppendMessage(senderId, "assistant", plan.text).catch(() => null);
  await record({ ...row, outcome: "sent", reason: "" });
  recordCounter("follow_up_series.sent_total", 1, { kind: plan.kind, staff_chat: String(plan.staffChat) });
  logInfo("follow_up_series.sent", { senderHash, step: plan.step, kind: plan.kind, staffChat: plan.staffChat });
  return "sent";
}

// ── What the admin reads ───────────────────────────────────────────────────────────────────────────

export type SeriesReport = {
  mode: SeriesMode;
  days: number;
  /** Messages sent (or, in a dry run, recorded) per kind, and how many of those customers wrote back within a day. */
  messages: Array<{ outcome: string; kind: string; staff_chat: boolean; count: number; answered: number }>;
  /** Silences the series left alone, by reason. */
  stopped: Array<{ reason: string; staff_chat: boolean; count: number }>;
  recent: Array<{ at: string; outcome: string; step: number; kind: string; staff_chat: boolean; text: string }>;
};

/** The last `days` days of the series for this brand. No customer ids, no customer text. */
export async function seriesReport(days = 7): Promise<SeriesReport> {
  const span = Math.min(45, Math.max(1, Math.trunc(days)));
  const extra = ((await getTravelBotSettings().catch(() => null))?.extra ?? {}) as Record<string, unknown>;
  const brand = getBrand().storageKey;
  const [messages, stopped, recent] = await Promise.all([
    queryNeon<{ outcome: string; kind: string; staff_chat: boolean; count: number; answered: number }>(seriesSql.report[0], [brand, String(span)]),
    queryNeon<{ reason: string; staff_chat: boolean; count: number }>(seriesSql.report[1], [brand, String(span)]),
    queryNeon<{ at: string | Date; outcome: string; step: number; kind: string; staff_chat: boolean; text: string }>(seriesSql.report[2], [brand]),
  ]);
  return {
    mode: followUpSeriesMode(extra), days: span, messages: messages?.rows ?? [], stopped: stopped?.rows ?? [],
    recent: (recent?.rows ?? []).map((row) => ({ ...row, at: new Date(row.at).toISOString() })),
  };
}
