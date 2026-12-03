/**
 * Moves the trip PDFs stored in Neon (poster_pdf_cache) to private files on the media service
 * (src/lib/poster/pdfCache.ts). Run only once the deployed code reads poster_pdf_files.
 *
 *   node --env-file=.env.local --import tsx scripts/move-poster-pdfs.ts --backup <folder>            copy, verify, keep
 *   node --env-file=.env.local --import tsx scripts/move-poster-pdfs.ts --backup <folder> --delete   also remove verified rows
 *
 * Needs MEDIA_API_KEY and MEDIA_API_SECRET. Every PDF is first written to the backup folder; a Neon row is
 * removed only when the file downloaded again from the service is byte for byte the same and the row has
 * not changed meanwhile. Safe to run again.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { closeNeonPool, queryNeon } from "../src/lib/neonDb";
import { ensureConnectedTripSchema } from "../src/lib/connectedTripStore";
import { uploadTarget } from "../src/lib/mediaUpload";
import { MEDIA_ORIGIN } from "../src/lib/mediaHost";
import { downloadPdfFile, pdfFileKey, uploadPdfFile } from "../src/lib/poster/pdfCache";

const args = process.argv.slice(2);
const folder = args[args.indexOf("--backup") + 1];
const remove = args.includes("--delete");

async function main() {
  if (!args.includes("--backup") || !folder) throw new Error("usage: move-poster-pdfs.ts --backup <folder> [--delete]");
  const target = uploadTarget();
  if (!target || target.uploadOrigin !== MEDIA_ORIGIN) throw new Error("MEDIA_API_KEY and MEDIA_API_SECRET are required");
  mkdirSync(folder, { recursive: true });
  await ensureConnectedTripSchema();
  const rows = (await queryNeon<{ poster_id: string; hash: string; bytes: number }>("SELECT poster_id, hash, octet_length(pdf) AS bytes FROM poster_pdf_cache ORDER BY poster_id"))?.rows ?? [];
  const count = { copied: 0, removed: 0, failed: 0, bytes: 0 };
  for (const row of rows) {
    try {
      const pdf = (await queryNeon<{ pdf: Buffer }>("SELECT pdf FROM poster_pdf_cache WHERE poster_id=$1 AND hash=$2", [row.poster_id, row.hash]))?.rows[0]?.pdf;
      if (!pdf?.length) continue;
      const key = pdfFileKey(row.poster_id, row.hash);
      writeFileSync(path.join(folder, `${createHash("sha256").update(row.poster_id).digest("hex").slice(0, 24)}-${row.hash}.pdf`), pdf);
      if (!(await downloadPdfFile(key, target))?.equals(pdf)) await uploadPdfFile(key, pdf, target);
      if (!(await downloadPdfFile(key, target))?.equals(pdf)) throw new Error("the stored copy differs");
      // A newer drawing made by the live app since then wins.
      await queryNeon("INSERT INTO poster_pdf_files(poster_id,hash,media_key,bytes) VALUES ($1,$2,$3,$4) ON CONFLICT(poster_id) DO NOTHING", [row.poster_id, row.hash, key, pdf.length]);
      count.copied++;
      count.bytes += pdf.length;
      if (remove) count.removed += (await queryNeon("DELETE FROM poster_pdf_cache WHERE poster_id=$1 AND hash=$2", [row.poster_id, row.hash]))?.rowCount ?? 0;
    } catch (error) {
      count.failed++;
      console.log("failed", row.poster_id, error instanceof Error ? error.message : error);
    }
  }
  writeFileSync(path.join(folder, "index.json"), JSON.stringify(rows, null, 1));
  console.log(`${rows.length} PDFs in Neon:`, { ...count, bytes: `${(count.bytes / 1e6).toFixed(1)} MB` });
  if (count.failed) process.exitCode = 1;
}

main().then(() => closeNeonPool(), async (error) => { console.error(error); await closeNeonPool().catch(() => {}); process.exitCode = 1; });
