import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { signUploadParams, uploadTarget } from "../../../lib/mediaUpload";

// Signs a browser upload straight to our media service (or Cloudinary, see
// mediaUpload.ts) without exposing the API secret client-side.

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const allowed = await requireAdminAccess(req, res, "api.admin.upload-image");
  if (!allowed) return;

  if (req.method !== "POST") return res.status(405).end();

  const target = uploadTarget();
  if (!target) return res.status(503).json({ error: "cloudinary_not_configured" });

  const timestamp = Math.round(Date.now() / 1000);
  const folder = "uudam-travel-trips";
  const signature = signUploadParams({ folder, timestamp }, target.apiSecret);

  return res.status(200).json({
    signature,
    timestamp,
    cloudName: target.cloudName,
    uploadOrigin: target.uploadOrigin,
    apiKey: target.apiKey,
    folder,
  });
}
