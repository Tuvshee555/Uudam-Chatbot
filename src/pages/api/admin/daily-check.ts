import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { readDailyCheck } from "../../../lib/dailyCheck";
import { CHECK_DAYS } from "../../../lib/dailyCheckTypes";

/** One day's questions the bot left unanswered (dailyCheck.ts). Read-only, no model. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (!await requireAdminAccess(req, res, "api.admin.daily-check")) return;
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).end();
  }
  const day = Number(req.query.day ?? 0);
  if (!Number.isInteger(day) || day < 0 || day >= CHECK_DAYS) return res.status(400).json({ ok: false, error: "Сүүлийн 7 хоногийн өдөр сонгоно уу." });
  try {
    return res.status(200).json(await readDailyCheck(day));
  } catch {
    return res.status(503).json({ ok: false, error: "Өдрийн шалгалтыг ачаалж чадсангүй. Дахин оролдоно уу." });
  }
}
