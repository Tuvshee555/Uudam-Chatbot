/** «Ээжтэйгээ яваа»: staff looked at a child's papers and settled it, so the «итгэмжлэл» reminder rests (guardianConsent.ts). Kept with the passport, for every screen. */
import { UB_DAY } from "./register/base";
import { writeDocumentAudit, type CustomerDocument } from "./customerDocuments";
import { queryNeon } from "./neonDb";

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
