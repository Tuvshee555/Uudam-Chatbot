import { createHash } from "node:crypto";
import { getEnv } from "./env";
import { MEDIA_ORIGIN } from "./mediaHost";

export type UploadTarget = { uploadOrigin: string; cloudName: string; apiKey: string; apiSecret: string };

/**
 * Where trip photos, videos and brochure PDFs are uploaded: our media service when its key is set
 * (MEDIA_API_KEY, MEDIA_API_SECRET), else Cloudinary as before. Null when neither is configured.
 *
 * The service is public to anyone with a link, so customer files never go here (customerImageStorage.ts).
 * CLOUDINARY_* stays the Cloudinary account's own: cloudinaryAdmin.ts still reaches old documents with it.
 */
export function uploadTarget(): UploadTarget | null {
  const apiKey = (process.env.MEDIA_API_KEY || "").trim();
  const apiSecret = (process.env.MEDIA_API_SECRET || "").trim();
  if (MEDIA_ORIGIN && apiKey && apiSecret) return { uploadOrigin: MEDIA_ORIGIN, cloudName: "dbzydfkhc", apiKey, apiSecret };
  const env = getEnv();
  if (!env.cloudinaryCloudName || !env.cloudinaryApiKey || !env.cloudinaryApiSecret) return null;
  return { uploadOrigin: "https://api.cloudinary.com", cloudName: env.cloudinaryCloudName, apiKey: env.cloudinaryApiKey, apiSecret: env.cloudinaryApiSecret };
}

/** Cloudinary's request signature, which our service checks the same way. */
export function signUploadParams(params: Record<string, string | number>, apiSecret: string): string {
  const text = Object.keys(params).sort().map((name) => `${name}=${params[name]}`).join("&");
  return createHash("sha256").update(text + apiSecret).digest("hex");
}
