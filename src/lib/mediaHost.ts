/**
 * Our own photo host (github.com/Tuvshee555/media-service), which keeps Cloudinary's paths and
 * resize options. The Cloudinary account was disabled on 2026-12-02, and its files were copied to
 * the host under the same ids. Trips keep their saved Cloudinary links; mediaUrl gives the address
 * to load one from, at the last step before a photo is fetched, sent or drawn.
 *
 * The address is public, so it lives here. NEXT_PUBLIC_MEDIA_ORIGIN replaces it; "off" = Cloudinary.
 * No imports: the admin pages use this too.
 */
const CONFIGURED = process.env.NEXT_PUBLIC_MEDIA_ORIGIN || "https://media-service.tuvshee894.workers.dev";
export const MEDIA_ORIGIN = (CONFIGURED === "off" ? "" : CONFIGURED).trim().replace(/\/+$/, "");

const MOVED = "https://res.cloudinary.com/dbzydfkhc/";

/** Only photos and videos moved; the account's raw files (PDFs, customer documents) did not. */
export function mediaUrl(url: string, origin = MEDIA_ORIGIN): string {
  if (!origin || !url.startsWith(MOVED)) return url;
  const path = url.slice(MOVED.length);
  return /^(?:image|video)\/upload\//.test(path) ? `${origin}/dbzydfkhc/${path}` : url;
}

/** True for a link on our own host. */
export function isMediaHostUrl(url: string, origin = MEDIA_ORIGIN): boolean {
  return origin !== "" && url.startsWith(`${origin}/`);
}

/** A photo whose size and format can be asked for in its address (Cloudinary's options, which our host reads too). */
export function isResizableUrl(url: string): boolean {
  return url.startsWith("https://res.cloudinary.com/") || isMediaHostUrl(url);
}

/** Where the browser posts a file, from what /api/admin/upload-image answered. */
export function uploadEndpoint(signed: { cloudName: string; uploadOrigin?: string }, kind: "image" | "video" = "image"): string {
  return `${signed.uploadOrigin || "https://api.cloudinary.com"}/v1_1/${encodeURIComponent(signed.cloudName)}/${kind}/upload`;
}

/** mediaUrl for every link inside a piece of HTML. */
export function mediaUrlsIn(html: string, origin = MEDIA_ORIGIN): string {
  return origin ? html.replace(/https:\/\/res\.cloudinary\.com\/dbzydfkhc\/(?=(?:image|video)\/upload\/)/g, `${origin}/dbzydfkhc/`) : html;
}
