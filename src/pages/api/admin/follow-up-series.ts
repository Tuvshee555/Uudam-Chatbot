import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { seriesReport } from "../../../lib/followUpSeries";
import { ensureTravelSchema } from "../../../lib/travelSchema";

/**
 * What the follow-up series (followUpSeries.ts) sent, would have sent in a dry run, and left alone in the last days:
 * counts, reasons and the bot's own wording. No customer ids and no customer text.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!await requireAdminAccess(req, res, "api.admin.follow_up_series")) return;
  if (req.method !== "GET") return res.status(405).end();
  res.setHeader("Cache-Control", "no-store");
  if (!await ensureTravelSchema()) return res.status(503).json({ error: "database unavailable" });
  const days = Number(Array.isArray(req.query.days) ? req.query.days[0] : req.query.days) || 7;
  return res.status(200).json({ ok: true, report: await seriesReport(days) });
}
