/**
 * «Өдрийн шалгалт»: one day's messages the bot should have answered and did not, found by plain rules from stored
 * records (no model). Either it stayed silent on a question, or the message was lost before it was handled. The admin's
 * own answer is shown beside the question: it is the right one, and says what the bot should learn. Read-only.
 */
import { isNotAQuestion } from "./adminAnalytics";
import { normalizeQuestion } from "./analyticsMinimization";
import { getBrand } from "./brand";
import type { CheckItem, DailyCheckResponse } from "./dailyCheckTypes";
import { queryNeon } from "./neonDb";
import { hashIdentifier } from "./observability";

export type ChatRow = { id: number; senderId: string; name: string; role: string; text: string; at: number };
export type OutcomeRow = { senderHash: string; at: number; status: string; silent: string };
export type LostRow = { senderHash: string; at: number };

const MINUTE = 60_000, DAY = 86_400_000, UB = 8 * 3_600_000;
/** Silent on purpose: a person has the chat, the page is paused, or there was nothing to answer. */
const ON_PURPOSE = /^(?:paused:|page_paused|staff_takeover|takeover_unverified|greeting_after_get_started|booked_|catalogue_)|punctuation_only|attachment_reply|booking_collect_done/;

const isQuestion = (text: string) => /[\p{L}\d]/u.test(text) && !isNotAQuestion(text) && !/^\[[^\]]*\]$/.test(text.trim());

/** Everything to look at in [from, to); `rows` reach a day further, for the admin's later answers. */
export function checkDay(input: { rows: ChatRow[]; outcomes: OutcomeRow[]; lost: LostRow[]; from: number; to: number }): CheckItem[] {
  const chats = new Map<string, ChatRow[]>();
  for (const row of [...input.rows].sort((a, b) => a.at - b.at || a.id - b.id)) {
    const chat = chats.get(row.senderId);
    if (chat) chat.push(row); else chats.set(row.senderId, [row]);
  }
  const outcomes = new Map<string, OutcomeRow[]>();
  for (const row of input.outcomes) outcomes.set(row.senderHash, [...(outcomes.get(row.senderHash) ?? []), row]);
  const silent = new Map<string, CheckItem>();
  const lost: CheckItem = { kind: "lost", question: "", people: [] };
  const person = (rows: ChatRow[], at: number) => ({
    senderId: rows[0].senderId, name: rows[0].name, at: new Date(at).toISOString(),
    admin: rows.filter((row) => row.role === "staff" && row.at > at && row.at <= at + DAY).slice(0, 3).map((row) => row.text.trim()).filter(Boolean).join(" / ").slice(0, 400),
  });
  for (const [senderId, rows] of chats) {
    const hash = hashIdentifier(senderId);
    const own = outcomes.get(hash) ?? [];
    const missed = input.lost.find((row) => row.senderHash === hash && row.at >= input.from && row.at < input.to);
    if (missed) lost.people.push(person(rows, missed.at));
    rows.forEach((row, index) => {
      if (row.role !== "user" || row.at < input.from || row.at >= input.to || !isQuestion(row.text)) return;
      const next = rows.slice(index + 1).find((later) => later.role === "user");
      const until = Math.min(next?.at ?? Infinity, row.at + 10 * MINUTE);
      if (rows.some((later) => later.role === "assistant" && later.at >= row.at && later.at < until)) return;
      const outcome = own.find((one) => one.at >= row.at - 5_000 && one.at <= row.at + 10 * MINUTE);
      if (!outcome || outcome.status === "answered" || ON_PURPOSE.test(outcome.silent)) return;
      const key = normalizeQuestion(row.text) || row.text;
      const item = silent.get(key) ?? { kind: "silent" as const, question: row.text.trim().slice(0, 300), people: [] };
      if (!item.people.some((one) => one.senderId === senderId)) item.people.push(person(rows, row.at));
      silent.set(key, item);
    });
  }
  // The question most people asked first: one fix there helps the most. Then the newest.
  const newest = (item: CheckItem) => item.people.reduce((last, one) => (one.at > last ? one.at : last), "");
  return [...(lost.people.length ? [lost] : []),
    ...[...silent.values()].sort((a, b) => b.people.length - a.people.length || newest(b).localeCompare(newest(a)))];
}

/** Ulaanbaatar's day `ago` days back. */
export function dayWindow(ago: number, now = Date.now()): { from: number; to: number } {
  const from = Math.floor((now + UB) / DAY) * DAY - UB - ago * DAY;
  return { from, to: from + DAY };
}

export async function readDailyCheck(ago: number, now = Date.now()): Promise<DailyCheckResponse> {
  const { from, to } = dayWindow(ago, now);
  const time = (at: number) => new Date(at).toISOString();
  const [chats, outcomes, lost] = await Promise.all([
    queryNeon<{ id: string; sender_id: string; name: string | null; role: string; text: string; created_at: Date | string }>(
      `/* daily_check:chats */ SELECT c.id, c.sender_id, s.display_name AS name, c.role, CASE WHEN c.role = 'assistant' THEN '' ELSE left(c.text, 400) END AS text, c.created_at
       FROM travel_conversations c JOIN travel_senders s ON s.sender_id = c.sender_id AND s.brand = $3
       WHERE c.created_at >= $1::timestamptz AND c.created_at < $2::timestamptz AND c.sender_id NOT LIKE 'demo:%'`, [time(from), time(to + DAY), getBrand().storageKey]),
    queryNeon<{ sender_hash: string; created_at: Date | string; status: string | null; silent: string | null }>(
      `/* daily_check:outcomes */ SELECT sender_hash, created_at, fields->>'status' AS status, fields->>'silent' AS silent FROM travel_error_logs
       WHERE event = 'webhook.inbound_outcome' AND fields ? 'deploymentRevision' AND created_at >= $1::timestamptz AND created_at < $2::timestamptz ORDER BY created_at`,
      [time(from - MINUTE), time(to + 10 * MINUTE)]),
    // Received, and then nothing: no record of its own and none for that customer in the next ten minutes. Not in a chat a person has.
    queryNeon<{ sender_hash: string; created_at: Date | string }>(
      `/* daily_check:lost */ SELECT r.sender_hash, MIN(r.created_at) AS created_at FROM travel_error_logs r
       WHERE r.event = 'webhook.inbound_received' AND r.fields ? 'deploymentRevision' AND r.fields->>'kind' = 'text'
         AND r.created_at >= $1::timestamptz AND r.created_at < LEAST($2::timestamptz, $3::timestamptz)
         AND NOT EXISTS (SELECT 1 FROM travel_error_logs o WHERE o.event = 'webhook.inbound_outcome' AND o.created_at >= $1::timestamptz AND o.created_at < $2::timestamptz + INTERVAL '1 day'
           AND (o.fields->>'eventKeyHash' = r.fields->>'eventKeyHash' OR (o.sender_hash = r.sender_hash AND o.created_at BETWEEN r.created_at AND r.created_at + INTERVAL '10 minutes')))
         AND NOT EXISTS (SELECT 1 FROM travel_error_logs p WHERE p.event = 'webhook.inbound_outcome' AND p.sender_hash = r.sender_hash AND p.created_at < r.created_at AND p.fields->>'silent' LIKE 'paused:%')
       GROUP BY 1`, [time(from), time(to), time(now - 15 * MINUTE)]),
  ]);
  if (!chats || !outcomes || !lost) throw new Error("daily_check_unavailable");
  const at = (value: Date | string) => new Date(value).getTime();
  const rows = chats.rows.map((row) => ({ id: Number(row.id), senderId: row.sender_id, name: row.name || "", role: row.role, text: row.text, at: at(row.created_at) }));
  return {
    ok: true, day: ago, wrote: new Set(rows.filter((row) => row.role === "user" && row.at < to).map((row) => row.senderId)).size,
    items: checkDay({ rows, from, to,
      outcomes: outcomes.rows.map((row) => ({ senderHash: row.sender_hash, at: at(row.created_at), status: row.status || "", silent: row.silent || "" })),
      lost: lost.rows.map((row) => ({ senderHash: row.sender_hash, at: at(row.created_at) })) }),
  };
}
