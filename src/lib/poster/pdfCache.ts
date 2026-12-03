/**
 * The drawn trip PDFs, one per poster. The files (several MB each) are private files on our media
 * service; Neon keeps only poster_pdf_files: which poster, which content hash, which file.
 *
 * Without the service's key, or when an upload fails, the PDF goes to poster_pdf_cache in Neon as
 * before, so a customer never waits for a redraw because of storage. Code from before 2026-12-03 reads
 * only poster_pdf_cache: finding no row there, it draws the PDF again.
 */
import { createHash } from "node:crypto";
import { logWarn } from "../observability";
import { queryNeon } from "../neonDb";
import { MEDIA_ORIGIN } from "../mediaHost";
import { signUploadParams, uploadTarget, type UploadTarget } from "../mediaUpload";

const PRIVATE = "authenticated";

export type PdfCacheDeps = { query: typeof queryNeon; fetch: typeof fetch; target: () => UploadTarget | null };
const defaultDeps: PdfCacheDeps = { query: queryNeon, fetch: (...args) => fetch(...args), target: uploadTarget };

/** Our service only: Cloudinary's private files work differently. */
function service(deps: PdfCacheDeps): UploadTarget | null {
  const target = deps.target();
  return target && MEDIA_ORIGIN && target.uploadOrigin === MEDIA_ORIGIN ? target : null;
}

export function pdfFileKey(posterId: string, hash: string): string {
  return `poster-pdfs/${createHash("sha256").update(posterId).digest("hex").slice(0, 24)}/${hash}`;
}

function signed(params: Record<string, string>, target: UploadTarget): Record<string, string> {
  const all = { ...params, timestamp: String(Math.floor(Date.now() / 1000)) };
  return { ...all, api_key: target.apiKey, signature: signUploadParams(all, target.apiSecret) };
}

function form(values: Record<string, string>): FormData {
  const body = new FormData();
  for (const [name, value] of Object.entries(values)) body.append(name, value);
  return body;
}

export async function uploadPdfFile(key: string, pdf: Uint8Array, target: UploadTarget, fetcher: typeof fetch = fetch): Promise<void> {
  const body = form(signed({ public_id: key, type: PRIVATE }, target));
  body.append("file", new Blob([new Uint8Array(pdf)], { type: "application/pdf" }), "trip.pdf");
  const response = await fetcher(`${target.uploadOrigin}/v1_1/${target.cloudName}/raw/upload`, { method: "POST", body, signal: AbortSignal.timeout(25_000) });
  const result = await response.json().catch(() => ({})) as { bytes?: number };
  if (!response.ok || result.bytes !== pdf.length) throw new Error(`pdf_upload_${response.status}`);
}

export async function downloadPdfFile(key: string, target: UploadTarget, fetcher: typeof fetch = fetch): Promise<Buffer | null> {
  const query = new URLSearchParams(signed({ public_id: key, format: "pdf", type: PRIVATE }, target));
  const response = await fetcher(`${target.uploadOrigin}/v1_1/${target.cloudName}/raw/download?${query}`, { signal: AbortSignal.timeout(20_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`pdf_download_${response.status}`);
  const pdf = Buffer.from(await response.arrayBuffer());
  return pdf.subarray(0, 4).toString("latin1") === "%PDF" ? pdf : null;
}

/** The stored PDF for exactly this content, or null: the caller then draws it. */
export async function readCachedPdf(posterId: string, hash: string, deps: PdfCacheDeps = defaultDeps): Promise<Buffer | null> {
  const target = service(deps);
  if (target) {
    const file = await deps.query<{ media_key: string }>("SELECT media_key FROM poster_pdf_files WHERE poster_id=$1 AND hash=$2", [posterId, hash]);
    const key = file?.rows[0]?.media_key;
    if (key) {
      const pdf = await downloadPdfFile(key, target, deps.fetch).catch((error) => {
        logWarn("poster_pdf.download_failed", { message: error instanceof Error ? error.message : "unknown" });
        return null;
      });
      if (pdf) return pdf;
    }
  }
  const cached = await deps.query<{ pdf: Buffer }>("SELECT pdf FROM poster_pdf_cache WHERE poster_id=$1 AND hash=$2", [posterId, hash]);
  return cached?.rows[0]?.pdf ?? null;
}

export async function storeCachedPdf(posterId: string, hash: string, pdf: Buffer, deps: PdfCacheDeps = defaultDeps): Promise<void> {
  const target = service(deps);
  if (target) {
    try {
      const key = pdfFileKey(posterId, hash);
      await uploadPdfFile(key, pdf, target, deps.fetch);
      const before = await deps.query<{ media_key: string }>("SELECT media_key FROM poster_pdf_files WHERE poster_id=$1", [posterId]);
      const saved = await deps.query(`INSERT INTO poster_pdf_files(poster_id,hash,media_key,bytes) VALUES ($1,$2,$3,$4)
        ON CONFLICT(poster_id) DO UPDATE SET hash=EXCLUDED.hash,media_key=EXCLUDED.media_key,bytes=EXCLUDED.bytes,updated_at=NOW()`, [posterId, hash, key, pdf.length]);
      if (!saved) throw new Error("pdf_index_unavailable");
      await deps.query("DELETE FROM poster_pdf_cache WHERE poster_id=$1", [posterId]);
      const old = before?.rows[0]?.media_key;
      if (old && old !== key) {
        // The replaced PDF is of no further use; leaving it behind would only take up space.
        await deps.fetch(`${target.uploadOrigin}/v1_1/${target.cloudName}/raw/destroy`, { method: "POST", body: form(signed({ public_id: `${old}.pdf`, type: PRIVATE }, target)), signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
      }
      return;
    } catch (error) {
      logWarn("poster_pdf.upload_failed", { message: error instanceof Error ? error.message : "unknown" });
    }
  }
  await deps.query(`INSERT INTO poster_pdf_cache(poster_id,hash,pdf) VALUES ($1,$2,$3)
    ON CONFLICT(poster_id) DO UPDATE SET hash=EXCLUDED.hash,pdf=EXCLUDED.pdf,updated_at=NOW()`, [posterId, hash, pdf]);
}
