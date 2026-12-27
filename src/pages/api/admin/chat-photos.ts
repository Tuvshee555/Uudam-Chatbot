import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { photosInChat } from "../../../lib/chatPhotos";
import { logError } from "../../../lib/observability";

export const config = { maxDuration: 60 };

/** The photos one customer sent to this deployment's page, as Facebook keeps them. Read only; for the other brand's server (chatPhotos.ts). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (!(await requireAdminAccess(req, res, "api.admin.chat_photos"))) return;
  if (req.method !== "GET") return res.status(405).json({ error: "method_not_allowed" });
  const senderId = typeof req.query.sender_id === "string" ? req.query.sender_id.trim() : "";
  if (!/^\d{5,30}$/.test(senderId)) return res.status(400).json({ error: "bad_request" });
  try { return res.status(200).json({ chat: await photosInChat(senderId) }); }
  catch (error) {
    logError("chat_photos.failed", { message: error instanceof Error ? error.message.slice(0, 60) : "unknown" });
    return res.status(502).json({ error: "facebook" });
  }
}
