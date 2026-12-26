/** «Ээжтэйгээ яваа»: staff looked at a child's papers and settled it, so the «итгэмжлэл» reminder rests (guardianConsent.ts). Kept with the passport, for every screen. */
import { UB_DAY } from "./register/base";
import { writeDocumentAudit, type CustomerDocument } from "./customerDocuments";
import { childrenWithoutFather } from "./guardianConsent";
import { queryNeon } from "./neonDb";

/** For the list of customers: the children each of them has to be asked about. Nobody is in it when there is nothing to ask. */
export async function childrenToAskAbout(senderIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!senderIds.length) return out;
  const result = await queryNeon<{ id: string; sender_id: string; read: Record<string, unknown>; today: string }>(
    `SELECT id, sender_id, ${UB_DAY("NOW()")} AS today, jsonb_build_object('passport', extracted_json->'passport', 'visible_text', extracted_json->'visible_text', 'summary', extracted_json->'summary') AS read
     FROM travel_customer_documents WHERE sender_id = ANY($1::text[]) AND category = 'passport' AND retention_hidden_at IS NULL ORDER BY id`, [senderIds]);
  for (const sender of new Set(result?.rows.map((row) => row.sender_id))) {
    const own = result!.rows.filter((row) => row.sender_id === sender);
    const names = childrenWithoutFather(own.map((row) => ({ id: Number(row.id), extracted_json: row.read })), own[0].today).filter((child) => !child.settled).map((child) => child.name);
    if (names.length) out.set(sender, names);
  }
  return out;
}

/** Said, or taken back, for every photo of one passport. Only this is written: a correction made meanwhile stays. */
export async function setWithMother(documentIds: number[], on: boolean, actor: string): Promise<CustomerDocument[] | null> {
  const result = await queryNeon<CustomerDocument>(
    `UPDATE travel_customer_documents SET updated_at = NOW(), extracted_json = jsonb_set(extracted_json, '{passport}',
       CASE WHEN $2::boolean THEN (extracted_json->'passport') || jsonb_build_object('with_mother_on', ${UB_DAY("NOW()")}) ELSE (extracted_json->'passport') - 'with_mother_on' END)
     WHERE id = ANY($1::bigint[]) AND category = 'passport' AND retention_hidden_at IS NULL AND jsonb_typeof(extracted_json->'passport') = 'object' RETURNING *`, [documentIds, on]);
  if (!result) return null;
  for (const row of result.rows) await writeDocumentAudit({ documentId: Number(row.id), action: on ? "with_mother" : "with_mother_undone", actor });
  return result.rows;
}
