import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { logError } from "../../../lib/observability";
import { fillProfiles, storedPhoto } from "../../../lib/profilePhotos";

export const config = { maxDuration: 60 };

/**
 * GET ?sender_id=: a customer's public profile picture, our own small copy (profilePhotos.ts).
 * POST { sender_ids }: reads from Meta the profiles of the people on the screen that were not read this week.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!(await requireAdminAccess(req, res, "api.admin.chat-photo"))) return;
  if (req.method === "GET") {
    const photo = await storedPhoto(typeof req.query.sender_id === "string" ? req.query.sender_id : "");
    if (!photo) return res.status(404).end();
    res.setHeader("Content-Type", "image/webp");
    // The address changes with every new copy.
    res.setHeader("Cache-Control", "private, max-age=604800, immutable");
    return res.status(200).send(photo);
  }
  if (req.method !== "POST") return res.status(405).end();
  const ids: unknown = (req.body as { sender_ids?: unknown } | null)?.sender_ids;
  const senderIds = (Array.isArray(ids) ? ids : []).filter((id): id is string => typeof id === "string" && /^\d{5,32}$/.test(id));
  res.setHeader("Cache-Control", "private, no-store");
  try {
    return res.status(200).json({ ok: true, filled: senderIds.length ? await fillProfiles(senderIds) : [] });
  } catch (error) {
    logError("admin.chat_photos_failed", { message: error instanceof Error ? error.message : String(error) });
    return res.status(503).json({ error: "profiles_unavailable" });
  }
}
