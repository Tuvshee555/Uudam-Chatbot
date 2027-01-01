/**
 * «Ирсэн зургууд» → a person's chat deleted for good (owner, 2026-12-27): every message, photo, request and note we hold.
 *
 * Kept on purpose, and said before the button is pressed:
 *  - bookings, contracts and payments: they are the company's own papers, never a part of the chat;
 *  - for somebody with a booking or a contract, the passports and transfer screenshots it stands on, and their name.
 * Messenger and Instagram keep their own copy of the chat.
 */
import { hashIdentifier, logError, logInfo } from "./observability";
import { purgeCustomerDocument, removeUnusedCopy } from "./customerDocumentPurge";
import { queryNeon, withNeonClient } from "./neonDb";
import { withRedis } from "./redisState";
import { readBookings } from "./register/store";
import { ensureTravelSchema } from "./travelSchema";

/** Tables that hold only the chat and what was read out of it. One that is not in this database is skipped. */
const CHAT_TABLES = ["travel_conversations", "travel_messages", "travel_admin_messages", "travel_leads", "travel_customer_memories", "travel_ad_referrals",
  "travel_chat_daily", "travel_follow_up_series_log", "catalogue_held_requests"];
/** What the bot remembers of a chat for some hours. */
const MEMORY_KEYS = ["trip_selection", "clarification_state", "constraint_ledger", "offered_list", "photo_only_state", "ad_context", "booking_collect", "flow_state:facebook", "flow_state:instagram"];
const FILES_AT_ONCE = 6;

type FileRow = { id: string; stored_url: string; kept: boolean };
export type PersonPlan = { messages: number; files: number; keptFiles: number; bookings: number };
export type PersonDeleted = PersonPlan & { /** Files the storage refused: hidden now, tried again every day. */ failedFiles: number };

async function rowsOf<T extends Record<string, unknown>>(sql: string, params: unknown[]): Promise<T[]> {
  const result = await queryNeon<T>(sql, params);
  if (!result) throw new Error("database_unavailable");
  return result.rows;
}

async function look(senderId: string): Promise<{ plan: PersonPlan; files: FileRow[] }> {
  if (!(await ensureTravelSchema())) throw new Error("database_unavailable");
  // Not known whether they have a booking = nothing is deleted.
  const bookings = (await readBookings(false)).filter((booking) => booking.senderId === senderId).length;
  const [files, counted] = await Promise.all([
    rowsOf<FileRow>(
      `SELECT d.id, d.stored_url,
              (d.matched_payment_id IS NOT NULL
               OR EXISTS (SELECT 1 FROM travel_register_entries e WHERE e.document_id = d.id AND e.removed_at IS NULL)
               OR EXISTS (SELECT 1 FROM travel_register_people p WHERE p.document_id = d.id AND p.removed_at IS NULL)
               OR ($2 AND d.retention_hidden_at IS NULL AND d.category IN ('passport', 'payment_screenshot'))) AS kept
         FROM travel_customer_documents d WHERE d.sender_id = $1 ORDER BY d.id`, [senderId, bookings > 0]),
    rowsOf<{ n: number }>("SELECT COUNT(*)::int AS n FROM travel_conversations WHERE sender_id = $1", [senderId]),
  ]);
  const kept = files.filter((file) => file.kept).length;
  return { files, plan: { messages: counted[0].n, files: files.length - kept, keptFiles: kept, bookings } };
}

/** What the button would delete and what would stay. */
export const planPersonDelete = async (senderId: string): Promise<PersonPlan> => (await look(senderId)).plan;

export async function deletePerson(senderId: string, actor: string, deps = { purge: purgeCustomerDocument, removeCopy: removeUnusedCopy }): Promise<PersonDeleted> {
  const { plan, files } = await look(senderId);
  // The stored files first, the words last: when something stops half way, the person is still in the list and the button works again.
  const copies = await rowsOf<{ conversation_id: string; idx: number; status: string; blob_url: string | null }>(
    `SELECT a.conversation_id, a.idx, a.status, a.blob_url FROM travel_conversation_attachments a
       JOIN travel_conversations c ON c.id = a.conversation_id WHERE c.sender_id = $1 ORDER BY a.conversation_id, a.idx`, [senderId]);
  for (const copy of copies) {
    if (copy.status === "private" && copy.blob_url) await deps.removeCopy(copy.blob_url);
    await rowsOf("DELETE FROM travel_conversation_attachments WHERE conversation_id = $1 AND idx = $2", [copy.conversation_id, copy.idx]);
  }
  const going = files.filter((file) => !file.kept);
  await rowsOf("UPDATE travel_customer_documents SET retention_hidden_at = COALESCE(retention_hidden_at, NOW()), updated_at = NOW() WHERE id = ANY($1::bigint[])", [going.map((file) => file.id)]);
  // Rows of one file go one after another: the last of them is the one that deletes it.
  const sameFile = new Map<string, FileRow[]>();
  for (const file of going) sameFile.set(file.stored_url || String(file.id), [...(sameFile.get(file.stored_url) ?? []), file]);
  const byFile = [...sameFile.values()];
  const gone: string[] = [];
  const work = async () => {
    for (let same = byFile.shift(); same; same = byFile.shift()) {
      for (const file of same) {
        const { outcome } = await deps.purge(Number(file.id), actor);
        if (outcome === "purged" || outcome === "already_purged") gone.push(file.id);
      }
    }
  };
  await Promise.all(Array.from({ length: FILES_AT_ONCE }, work));

  const known = new Set((await rowsOf<{ t: string }>(
    "SELECT table_name AS t FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'sender_id' AND table_name = ANY($1::text[])", [CHAT_TABLES])).map((row) => row.t));
  const done = await withNeonClient(async (client) => {
    await client.query("BEGIN");
    try {
      for (const table of CHAT_TABLES) if (known.has(table)) await client.query(`DELETE FROM ${table} WHERE sender_id = $1`, [senderId]);
      await client.query("UPDATE travel_customer_documents SET duplicate_of_id = NULL WHERE duplicate_of_id = ANY($1::bigint[])", [gone]);
      // The history of a passport's corrections holds the passport's own words.
      await client.query("DELETE FROM travel_customer_document_audit WHERE document_id = ANY($1::bigint[])", [gone]);
      await client.query("DELETE FROM travel_document_migration WHERE document_id = ANY($1::bigint[])", [gone]);
      await client.query("DELETE FROM travel_customer_documents WHERE id = ANY($1::bigint[])", [gone]);
      // A booking still shows whose chat it came from.
      if (!plan.bookings && !plan.keptFiles) await client.query("DELETE FROM travel_senders WHERE sender_id = $1", [senderId]);
      else await client.query("UPDATE travel_senders SET profile = NULL WHERE sender_id = $1", [senderId]);
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  });
  if (!done) throw new Error("database_unavailable");
  await withRedis("person.delete", (redis) => redis.del(...MEMORY_KEYS.map((key) => `${key}:${senderId}`)));
  const result = { ...plan, files: gone.length, failedFiles: going.length - gone.length };
  logInfo("person.deleted", { senderHash: hashIdentifier(senderId), actor, ...result });
  if (result.failedFiles) logError("person.files_left", { senderHash: hashIdentifier(senderId), failed: result.failedFiles });
  return result;
}
