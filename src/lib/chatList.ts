/**
 * «Чатын түүх»: everybody who wrote in the last 90 days, newest first, found by name, phone number or any word
 * in any message. A name is matched by its sound, so «Зенора» finds «Zenora», and also by the name on the person's
 * contract or passport, which is often not the one they use on Messenger. Read only.
 */
import { ATTENTION_DAYS } from "./leadAttention";
import { ownedBrandSql } from "./brand";
import { readableMessage, type ChatListResponse, type ChatRole, type ChatRow, type ChatView } from "./chatListTypes";
import { CHAT_RETENTION_DAYS } from "./chatRetention";
import { shortWordsWrittenOut } from "./fromDay";
import { isKnownGreetingPhrase } from "./greetingPhrases";
import { isSocialMessage } from "./messageNeed";
import { queryNeon } from "./neonDb";
import { PROFILE_FRESH_MS } from "./profilePhotos";
import { nameKey } from "./register/sheet";
import { ensureTravelSchema } from "./travelSchema";

export const CHAT_PAGE = 40;
const MAX_WAITING = 500;
const SNIPPET = 160;

type Row = {
  sender_id: string; display_name: string | null; platform: string; created_at: string | Date; role: string; text: string; file: string | null;
  profile: { username?: string; followers?: number | null; followsUs?: boolean; checkedAt?: string } | null; has_photo?: boolean;
  pause_reason: string | null; expires_at: string | Date | null; paused: boolean;
  hit_id?: string | number | null; hit_role?: string | null; hit_text?: string | null; found_by?: string;
};

const iso = (value: string | Date) => new Date(value).toISOString();
const roleOf = (role: string): ChatRole => (role === "staff" || role === "assistant" ? role : "user");
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/** A sticker, a full stop, «за», «ok»: the chat ended there and nobody owes an answer. */
const CLOSING = /^(?:\[Хэрэглэгч стикер илгээсэн\]|[\p{P}\p{S}\s]*|(?:[аa]+н*\s*)?(?:з+а+|z+a+|ok(?:ay|ey)?|ок(?:ей)?|tgi+|тэгий|тэгье|tgy)(?:\s*(?:з+а+|z+a+|ok|ок))*[\p{P}\p{S}\s]*)$/iu;
const closes = (text: string) => text !== "" && (CLOSING.test(text) || isSocialMessage(text));
/** «sn bnu» and nothing after it, where no consultant has taken over: the greeting was answered (often by Meta's own, which is not stored). */
const onlyGreets = (text: string) => text !== "" && isKnownGreetingPhrase(shortWordsWrittenOut(text));
const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

/** The part of a message around the searched words, so they are visible in one short line. */
export function snippetAround(text: string, words: string, length = SNIPPET): string {
  const line = oneLine(text);
  const at = line.toLocaleLowerCase("mn").indexOf(oneLine(words).toLocaleLowerCase("mn"));
  const from = at > 30 ? line.lastIndexOf(" ", at - 20) + 1 : 0;
  return `${from > 0 ? "…" : ""}${line.slice(from, from + length)}`;
}

function toChat(row: Row, words: string, now: number): ChatRow {
  const role = roleOf(row.role);
  const fresh = now - new Date(row.created_at).getTime() < ATTENTION_DAYS * 86_400_000;
  const text = oneLine(row.text ?? "");
  const askedForPerson = row.paused && row.pause_reason === "handoff" && role !== "staff";
  return {
    senderId: row.sender_id,
    name: row.display_name?.trim() ?? "",
    instagram: row.platform === "instagram",
    profile: row.profile?.username ? { username: row.profile.username, followers: row.profile.followers ?? null, followsUs: row.profile.followsUs === true } : null,
    photo: row.has_photo ? `/api/admin/chat-photo?${new URLSearchParams({ sender_id: row.sender_id, v: row.profile?.checkedAt ?? "" })}` : "",
    profileDue: !row.profile?.checkedAt || now - Date.parse(row.profile.checkedAt) > PROFILE_FRESH_MS,
    lastAt: iso(row.created_at),
    lastRole: role,
    lastText: readableMessage(text).slice(0, SNIPPET),
    lastFile: row.file === "image" ? "image" : row.file ? "file" : "",
    waiting: fresh && (askedForPerson || (role === "user" && !closes(text) && (row.paused || !onlyGreets(text)))),
    paused: row.paused ? { reason: row.pause_reason ?? "", until: row.expires_at ? iso(row.expires_at) : null } : null,
    found: row.hit_id ? { id: Number(row.hit_id), role: roleOf(row.hit_role ?? ""), text: snippetAround(row.hit_text ?? "", words) } : null,
    foundBy: row.found_by ?? "",
  };
}

const PAUSED = "(s.paused AND (s.expires_at IS NULL OR s.expires_at > NOW()))";
/** The newest message of every person; test chats are left out. */
const lastMessage = (where = "") => `last AS (
  SELECT DISTINCT ON (c.sender_id) c.sender_id, c.role, LEFT(c.text, 400) AS text, c.attachments->0->>'type' AS file, c.created_at
    FROM travel_conversations c
   WHERE c.created_at > NOW() - INTERVAL '${CHAT_RETENTION_DAYS} days' AND c.sender_id NOT LIKE 'demo:%' ${where}
   ORDER BY c.sender_id, c.created_at DESC, c.id DESC)`;
const COLUMNS = `s.sender_id, s.display_name, s.platform, s.profile - 'photo' AS profile, s.profile->>'photo' IS NOT NULL AS has_photo, s.pause_reason, s.expires_at, ${PAUSED} AS paused, last.role, last.text, last.file, last.created_at`;

async function read(sql: string, params: unknown[]): Promise<Row[]> {
  const result = await queryNeon<Row>(sql, params);
  if (!result) throw new Error("database_unavailable");
  return result.rows;
}

async function waitingChats(now: number): Promise<ChatRow[]> {
  const rows = await read(
    `WITH ${lastMessage()} SELECT ${COLUMNS} FROM last JOIN travel_senders s USING (sender_id)
      WHERE ${ownedBrandSql("s.")} AND last.created_at > NOW() - INTERVAL '${ATTENTION_DAYS} days'
        AND (last.role = 'user' OR (${PAUSED} AND s.pause_reason = 'handoff'))
      ORDER BY last.created_at DESC, s.sender_id LIMIT ${MAX_WAITING}`, []);
  return rows.map((row) => toChat(row, "", now)).filter((chat) => chat.waiting);
}

/** Digits only, with the spaces and dashes people put inside a phone number: searched without them. */
const phoneIn = (words: string) => (/^[\d\s+-]{4,}$/.test(words) ? words.replace(/\D/g, "") : "");

/** One spelling for the ways a name is written: Мөнх, Munkh, Monh; Даваа, Davaa, Dawaa. */
const soundsOf = (name: string): string[] => nameKey(name.replace(/x/gi, "h")).replace(/ie/g, "e").replace(/w/g, "v").replace(/o/g, "u").replace(/dj/g, "j").split(" ").map((word) => word.replace(/(.)\1+/g, "$1")).filter((word) => word.length > 1);

/** Every word typed begins some word of the name, in any order. */
export function nameSoundsLike(name: string, typed: string): boolean {
  const wanted = soundsOf(typed);
  if (!wanted.length) return false;
  const own = soundsOf(name);
  return wanted.every((word) => own.some((part) => part.startsWith(word)));
}

/** People whose name sounds like the words: on Messenger (""), on their contract, or on a passport they sent. */
async function peopleNamed(words: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (!soundsOf(words).length) return found;
  type Named = { sender_id: string; name: string | null };
  // The contract table belongs to another tab and may not be there yet: the search then goes on without it.
  const extra = (sql: string) => queryNeon<Named>(sql, []).catch(() => null);
  const [own, contracts, passports] = await Promise.all([
    queryNeon<Named>(`SELECT sender_id, display_name AS name FROM travel_senders WHERE display_name <> '' AND ${ownedBrandSql()}`, []),
    extra("SELECT sender_id, tourist_name AS name FROM travel_contracts WHERE deleted_at IS NULL AND sender_id IS NOT NULL AND tourist_name <> '' ORDER BY created_at DESC"),
    extra("SELECT sender_id, extracted_json->'passport'->>'full_name' AS name FROM travel_customer_documents WHERE category = 'passport' AND retention_hidden_at IS NULL AND COALESCE(extracted_json->'passport'->>'full_name', '') <> '' ORDER BY id DESC"),
  ]);
  for (const [rows, label] of [[own, ""], [contracts, "Гэрээ: "], [passports, "Паспорт: "]] as const) {
    for (const row of rows?.rows ?? []) {
      if (!found.has(row.sender_id) && nameSoundsLike(row.name ?? "", words)) found.set(row.sender_id, label && `${label}${oneLine(row.name ?? "")}`);
    }
  }
  return found;
}

async function searchChats(words: string, view: ChatView, limit: number, offset: number): Promise<Row[]> {
  const digits = phoneIn(words);
  const named = digits ? new Map<string, string>() : await peopleNamed(words);
  const text = digits ? "regexp_replace(c.text, '[[:space:]-]', '', 'g')" : "c.text";
  const rows = await read(
    `WITH ${lastMessage()}, hit AS (
       SELECT DISTINCT ON (c.sender_id) c.sender_id, c.id, c.role, c.text FROM travel_conversations c
        WHERE c.created_at > NOW() - INTERVAL '${CHAT_RETENTION_DAYS} days' AND ${text} ILIKE $1
        ORDER BY c.sender_id, c.created_at DESC, c.id DESC)
     SELECT ${COLUMNS}, hit.id AS hit_id, hit.role AS hit_role, hit.text AS hit_text
       FROM last JOIN travel_senders s USING (sender_id) LEFT JOIN hit USING (sender_id)
      WHERE ${ownedBrandSql("s.")} ${view === "paused" ? `AND ${PAUSED}` : ""}
        AND (hit.id IS NOT NULL OR s.display_name ILIKE $2 OR s.profile->>'username' ILIKE $2 OR s.sender_id = $3 OR s.sender_id = ANY($7::text[])
             OR EXISTS (SELECT 1 FROM travel_leads l WHERE l.sender_id = s.sender_id AND $4 <> '' AND regexp_replace(l.contact_phone, '[^0-9]', '', 'g') LIKE '%' || $4 || '%'))
      ORDER BY (s.display_name ILIKE $2 OR s.sender_id = ANY($7::text[])) IS TRUE DESC, last.created_at DESC, s.sender_id LIMIT $5 OFFSET $6`,
    [like(digits || words), like(words), words, digits, limit, offset, [...named.keys()]]);
  return rows.map((row) => ({ ...row, found_by: named.get(row.sender_id) ?? "" }));
}

export async function listChats(input: { q?: string; view?: ChatView; offset?: number; limit?: number; now?: number }): Promise<ChatListResponse> {
  if (!(await ensureTravelSchema())) throw new Error("database_unavailable");
  const { view = "all", offset = 0, limit = CHAT_PAGE, now = Date.now() } = input;
  const words = oneLine(input.q ?? "").slice(0, 80);
  if (view === "waiting") {
    const all = await waitingChats(now);
    const shown = words ? new Set((await searchChats(words, "all", MAX_WAITING, 0)).map((row) => row.sender_id)) : null;
    const chats = shown ? all.filter((chat) => shown.has(chat.senderId)) : all;
    return { chats: chats.slice(offset, offset + limit), hasMore: chats.length > offset + limit, waiting: all.length };
  }
  const page = words ? searchChats(words, view, limit + 1, offset) : read(
    `WITH ${lastMessage()} SELECT ${COLUMNS} FROM last JOIN travel_senders s USING (sender_id)
      WHERE ${ownedBrandSql("s.")} ${view === "paused" ? `AND ${PAUSED}` : ""}
      ORDER BY last.created_at DESC, s.sender_id LIMIT $1 OFFSET $2`, [limit + 1, offset]);
  const [rows, waiting] = await Promise.all([page, offset ? null : waitingChats(now)]);
  return { chats: rows.slice(0, limit).map((row) => toChat(row, words, now)), hasMore: rows.length > limit, waiting: waiting ? waiting.length : null };
}

/** The same line for one person, for a chat opened from another tab; null when nothing is kept of them. */
export async function chatOf(senderId: string, now = Date.now()): Promise<ChatRow | null> {
  if (!(await ensureTravelSchema())) return null;
  const rows = await read(
    `WITH ${lastMessage("AND c.sender_id = $1")} SELECT ${COLUMNS} FROM last JOIN travel_senders s USING (sender_id) WHERE ${ownedBrandSql("s.")}`, [senderId]);
  return rows[0] ? toChat(rows[0], "", now) : null;
}
