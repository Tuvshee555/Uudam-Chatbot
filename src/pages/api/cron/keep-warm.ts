import type { NextApiRequest, NextApiResponse } from "next";
import { safeSecretCompare } from "../../../lib/adminAuth";
import { keepClaudeCacheWarm } from "../../../lib/anthropicChat";

// GitHub Actions calls this (.github/workflows/keep-warm.yml): the cached prompts are kept from expiring when few
// webhook calls come to do it, at night (promptKeepWarm.ts). It reads the shared notepad alone, so the database stays
// asleep, and it never writes to a customer: the timed follow-up messages were removed (owner, 2026-12-22).
export const config = { maxDuration: 60 };

// Same as reminder.ts: FAIL CLOSED in production when CRON_SECRET is missing.
function isCronAuthorized(req: NextApiRequest): boolean {
  const secret = process.env.CRON_SECRET || "";
  const production = process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production";
  if (!secret) return !production;
  const header = req.headers.authorization;
  const provided = Array.isArray(header) ? header[0] : header || "";
  return safeSecretCompare(`Bearer ${secret}`, provided);
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).end();
  if (!isCronAuthorized(req)) return res.status(401).json({ error: "unauthorized" });
  res.setHeader("Cache-Control", "no-store");
  const touched = await keepClaudeCacheWarm().catch(() => 0);
  return res.status(200).json({ ok: true, touched });
}
