import type { NextApiResponse } from "next";
import { Readable } from "node:stream";
import { readCustomerImage } from "./customerImageStorage";
import { isMediaHostUrl, mediaUrl } from "./mediaHost";
import { cropPhoto, type Cut } from "./passportSplit";

/**
 * Streams a customer file to an admin behind a signed link: from the private Blob store, or
 * (until migrated) from our Cloudinary copy or Meta's CDN, fetched by the server. The
 * browser is never redirected to a public URL. Images and PDFs open inline; every other
 * type is a download, never rendered.
 */
const FETCHABLE_HOST = /(?:^|\.)(?:res\.cloudinary\.com|fbcdn\.net|fbsbx\.com)$/i;

export type ProxyOutcome = "served" | "not_found" | "unavailable";

function setHeaders(res: NextApiResponse, contentType: string, name = "") {
  const type = contentType.split(";")[0].trim().toLowerCase();
  const inline = type.startsWith("image/") || type === "application/pdf";
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Security-Policy", "default-src 'none'");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Type", inline ? type : "application/octet-stream");
  // Saved from the browser, a passport is called by its owner and not «customer-image (3)».
  const owner = name.replace(/[^\p{L}\p{N} .-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!inline) res.setHeader("Content-Disposition", "attachment");
  else if (owner && type.startsWith("image/")) res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(`${owner}.${type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg"}`)}`);
}

async function pipe(res: NextApiResponse, stream: ReadableStream) {
  await new Promise<void>((resolve, reject) => {
    Readable.fromWeb(stream as Parameters<typeof Readable.fromWeb>[0])
      .on("error", reject).pipe(res).on("finish", resolve).on("error", reject);
  });
}

export function isPrivateBlobUrl(url: string): boolean {
  try { return new URL(url).hostname.endsWith(".blob.vercel-storage.com"); } catch { return false; }
}

/** Never throws; the caller turns a non-served outcome into its status code. */
export async function serveAdminFile(
  res: NextApiResponse,
  input: { url: string; mimeType?: string; /** Only this part of the photo (passportSplit.ts). */ cut?: Cut | null; /** Whose passport it is. */ name?: string },
  read: (url: string) => ReturnType<typeof readCustomerImage> = readCustomerImage,
): Promise<ProxyOutcome> {
  let url: URL;
  try { url = new URL(input.url); } catch { return "not_found"; }
  if (url.protocol !== "https:") return "not_found";
  try {
    if (url.hostname.endsWith(".blob.vercel-storage.com")) {
      const blob = await read(input.url);
      if (!blob || blob.statusCode !== 200) return "unavailable";
      if (input.cut) {
        const whole = Buffer.from(await new Response(blob.stream as ReadableStream).arrayBuffer());
        const piece = await cropPhoto(whole, input.cut).catch(() => null);
        setHeaders(res, piece ? "image/jpeg" : blob.blob.contentType || input.mimeType || "", input.name);
        res.end(piece ?? whole);
        return "served";
      }
      setHeaders(res, blob.blob.contentType || input.mimeType || "", input.name);
      await pipe(res, blob.stream as ReadableStream);
      return "served";
    }
    if (!FETCHABLE_HOST.test(url.hostname) && !isMediaHostUrl(url.href)) return "not_found";
    let response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(20_000) });
    // A trip photo the bot sent from the old Cloudinary account is on our own host now; customer files are not.
    const moved = mediaUrl(url.href);
    if (!response.ok && moved !== url.href) response = await fetch(moved, { redirect: "error", signal: AbortSignal.timeout(20_000) });
    if (!response.ok || !response.body) return "unavailable";
    setHeaders(res, response.headers.get("content-type") || input.mimeType || "", input.name);
    await pipe(res, response.body);
    return "served";
  } catch {
    if (res.headersSent) res.destroy();
    return res.headersSent ? "served" : "unavailable";
  }
}
