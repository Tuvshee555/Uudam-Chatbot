import type { NextApiRequest, NextApiResponse } from "next";
import { readAdminSession, requireAdminAccess } from "../../../lib/adminAccess";
import { todayParts } from "../../../lib/contracts/form";
import { beginRequestTrace, finishRequestTrace, logError, logInfo } from "../../../lib/observability";
import { isSheetKey, linkSheet, readSheetStatus, syncSheet } from "../../../lib/register/sheetStore";
import { readOwners, RegisterRefusal } from "../../../lib/register/store";

export const config = { api: { bodyParser: false }, maxDuration: 60 };
/** Vercel takes 4.5 MB; her file is about 1 MB. */
const MAX_BYTES = 4_400_000;

async function bodyOf(req: NextApiRequest): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += (part as Buffer).length;
    if (size > MAX_BYTES) throw new RegisterRefusal("Файл хэт том байна (4 MB хүртэл).", 413);
    parts.push(Buffer.from(part as Buffer));
  }
  return Buffer.concat(parts);
}

/**
 * GET               how the last update went (owners)
 * POST              the Excel file itself: from an owner's screen, or with the key of the script beside the file
 * POST ?link=1      { address } → the script to paste, with a new key (owners)
 *
 * Owners only: the file holds land prices.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const trace = beginRequestTrace({ route: "api.admin.register_sheet", method: req.method, url: req.url });
  res.setHeader("Cache-Control", "no-store");
  const { year, month, day } = todayParts();
  const today = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  try {
    const key = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1] ?? "";
    if (req.method === "POST" && !req.query.link && key && (await isSheetKey(key))) {
      const { payments, created, doubts } = await syncSheet(await bodyOf(req), "Drive", today);
      logInfo("register.sheet_synced", { payments, created, doubts: doubts.length });
      // A script in somebody's account needs no names.
      return res.status(200).json({ ok: true, payments, created, toCheck: doubts.length });
    }
    if (!(await requireAdminAccess(req, res, "api.admin.register_sheet"))) return;
    const me = readAdminSession(req)?.email.toLowerCase() ?? "";
    if (!me || !(await readOwners()).includes(me)) throw new RegisterRefusal("Үүнийг зөвхөн эрхтэй хүн хийнэ.", 403);
    if (req.method === "GET") return res.status(200).json(await readSheetStatus());
    if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
    const body = await bodyOf(req);
    if (req.query.link) {
      const { address } = (JSON.parse(body.toString("utf8") || "{}") ?? {}) as { address?: unknown };
      const host = req.headers["x-forwarded-host"] ?? req.headers.host;
      return res.status(200).json({ script: await linkSheet(address, `https://${Array.isArray(host) ? host[0] : host}`, me) });
    }
    return res.status(200).json({ last: await syncSheet(body, me, today) });
  } catch (error) {
    if (error instanceof RegisterRefusal) return res.status(error.status).json({ error: error.message });
    logError("register.sheet_failed", { message: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ error: "Excel-ээс шинэчилж чадсангүй. Дахин оролдоно уу." });
  } finally {
    finishRequestTrace(trace, res.statusCode || 500, {});
  }
}
