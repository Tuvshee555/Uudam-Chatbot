/**
 * Daily cleanup of stored chats (owner, 2026-12-12: first 15 days, then "after 3 months delete the old chats"; useless photos too).
 *
 * Deleted once older than CHAT_RETENTION_DAYS: every chat row, the inbox copies of its attachments, and the customer
 * files nobody needs again (voice clips, videos, screenshots of our own trips), and the public profile of somebody
 * with no chat left. Messenger keeps the real thread.
 *
 * Kept on purpose:
 *  - passports, payment slips, travel documents, and any image the model never read: it may be one of those;
 *  - leads, the customer memory and the sender row, which hold what the bot and the staff still use;
 *  - each trip's newest pictures, and any set a stored chat still shows;
 *  - one count per customer, role and day (travel_chat_daily), so the 30-day dashboard stays true without the words.
 *
 * Only the primary brand's daily job runs it: the tables are shared by both brands.
 */
import { purgeCustomerDocument, removeUnusedCopy } from "./customerDocumentPurge";
import { queryNeon } from "./neonDb";
import { logInfo, logWarn } from "./observability";
import { ensureTravelSchema } from "./travelSchema";

export const CHAT_RETENTION_DAYS = 90;
const BATCH_ROWS = 2_000;
const MAX_BATCHES = 20;

/** One statement, so a chat row is never deleted without its count and the consultant's last reply time being kept. */
export const DELETE_OLD_CHATS_SQL = `
  WITH gone AS (
    DELETE FROM travel_conversations WHERE id IN (
      SELECT id FROM travel_conversations WHERE created_at < $1::timestamptz ORDER BY id LIMIT $2)
    RETURNING sender_id, platform, role, created_at
  ), counted AS (
    INSERT INTO travel_chat_daily (sender_id, platform, role, day, n)
    SELECT sender_id, platform, role, (created_at AT TIME ZONE 'Asia/Ulaanbaatar')::date, COUNT(*)
      FROM gone WHERE sender_id NOT LIKE 'demo:%' GROUP BY 1, 2, 3, 4
    ON CONFLICT (sender_id, platform, role, day) DO UPDATE SET n = travel_chat_daily.n + EXCLUDED.n
  ), staffed AS (
    UPDATE travel_senders s SET last_staff_reply_at = GREATEST(COALESCE(s.last_staff_reply_at, g.at), g.at)
      FROM (SELECT sender_id, MAX(created_at) AS at FROM gone WHERE role = 'staff' GROUP BY 1) g
     WHERE s.sender_id = g.sender_id
  )
  SELECT COUNT(*)::int AS n FROM gone`;

/** Files with no further use: our own trip's screenshot (read as one, with confidence) and voice or video clips. */
export const USELESS_FILES_SQL = `
  SELECT d.id FROM travel_customer_documents d
   WHERE COALESCE(d.received_at, d.created_at) < $1::timestamptz AND d.purged_at IS NULL AND d.matched_payment_id IS NULL
     AND d.status <> 'verified'
     AND ((d.category = 'trip_screenshot' AND d.confidence >= 0.6)
       OR (d.category = 'other' AND (d.mime_type ~* '^(audio|video)/' OR d.extracted_json->'file'->>'attachment_type' IN ('audio', 'video'))))
     AND NOT EXISTS (SELECT 1 FROM travel_customer_documents x WHERE x.duplicate_of_id = d.id AND x.matched_payment_id IS NOT NULL)
   ORDER BY d.id LIMIT $2`;

/**
 * Trip pictures nobody can see again: a set a newer one replaced, that no stored chat shows (the inbox draws what a
 * customer was sent from here). Each trip's newest set stays, a closed trip's too: it may reopen.
 */
export const REPLACED_PICTURES_SQL = `
  WITH sets AS (
    SELECT brand, trip_id, version, MAX(created_at) AS at,
           ROW_NUMBER() OVER (PARTITION BY brand, trip_id ORDER BY MAX(created_at) DESC, version DESC) AS k
      FROM trip_card_images GROUP BY brand, trip_id, version
  ), shown AS (
    SELECT DISTINCT (regexp_matches(attachments::text, '[?&]v=([a-z0-9-]{10,60})', 'g'))[1] AS version
      FROM travel_conversations WHERE role = 'assistant' AND attachments::text LIKE '%/api/trip-cards?%'
  )
  DELETE FROM trip_card_images t USING sets s
   WHERE t.brand = s.brand AND t.trip_id = s.trip_id AND t.version = s.version
     AND s.k > 1 AND s.at < $1::timestamptz AND s.version NOT IN (SELECT version FROM shown)`;

/** Midnight in Ulaanbaatar CHAT_RETENTION_DAYS back: whole days only, so a day is either all chats or all counts. */
export function chatCutoff(now: Date): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ulaanbaatar", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return new Date(Date.parse(`${today}T00:00:00+08:00`) - CHAT_RETENTION_DAYS * 86_400_000).toISOString();
}

export type ChatRetentionResult = { chats: number; copies: number; files: number; pictures: number; failed: number };

export async function runChatRetention(now = new Date(), maxFiles = 40): Promise<ChatRetentionResult> {
  const result: ChatRetentionResult = { chats: 0, copies: 0, files: 0, pictures: 0, failed: 0 };
  if (!(await ensureTravelSchema())) return result;
  const cutoff = chatCutoff(now);
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const deleted = (await queryNeon<{ n: number }>(DELETE_OLD_CHATS_SQL, [cutoff, BATCH_ROWS]))?.rows[0]?.n;
    if (deleted === undefined) throw new Error("chat_retention_database_unavailable");
    result.chats += deleted;
    if (deleted < BATCH_ROWS) break;
  }
  // Inbox copies whose chat row is gone. A copy that points at a customer document only loses the pointer.
  const copies = (await queryNeon<{ conversation_id: string; idx: number; status: string; blob_url: string }>(
    `SELECT conversation_id, idx, status, blob_url FROM travel_conversation_attachments a
      WHERE created_at < $1::timestamptz AND NOT EXISTS (SELECT 1 FROM travel_conversations c WHERE c.id = a.conversation_id)
      ORDER BY conversation_id LIMIT 200`, [cutoff]))?.rows ?? [];
  for (const copy of copies) {
    try {
      if (copy.status === "private" && copy.blob_url) await removeUnusedCopy(copy.blob_url);
      await queryNeon(`DELETE FROM travel_conversation_attachments WHERE conversation_id = $1 AND idx = $2`, [copy.conversation_id, copy.idx]);
      result.copies += 1;
    } catch (error) {
      result.failed += 1;
      logWarn("chat_retention.copy_failed", { conversationId: copy.conversation_id, message: error instanceof Error ? error.message : String(error) });
    }
  }
  const files = (await queryNeon<{ id: string }>(USELESS_FILES_SQL, [cutoff, maxFiles]))?.rows ?? [];
  for (const file of files) {
    // The same two steps as an admin's delete: hidden first, then the stored file is removed and audited.
    await queryNeon(`UPDATE travel_customer_documents SET retention_hidden_at = COALESCE(retention_hidden_at, NOW()), updated_at = NOW() WHERE id = $1`, [file.id]);
    const { outcome } = await purgeCustomerDocument(Number(file.id), "chat_retention");
    if (outcome === "purged") result.files += 1;
    else result.failed += 1;
  }
  // A set replaced in the last day may still be on its way to a customer. (No pictures table yet = nothing to do.)
  result.pictures = (await queryNeon(REPLACED_PICTURES_SQL, [new Date(now.getTime() - 86_400_000).toISOString()]).catch(() => null))?.rowCount ?? 0;
  await queryNeon(`UPDATE travel_senders s SET profile = NULL WHERE s.profile IS NOT NULL AND s.last_seen < $1::timestamptz
    AND NOT EXISTS (SELECT 1 FROM travel_conversations c WHERE c.sender_id = s.sender_id)`, [cutoff]);
  logInfo("chat_retention.done", result);
  return result;
}
