import type { NextApiRequest, NextApiResponse } from "next";
import { safeSecretCompare } from "../../../lib/adminAuth";
import { getEnv } from "../../../lib/env";
import { checkMessengerPages } from "../../../lib/messengerPageHealth";
import { logError } from "../../../lib/observability";

export const config = { maxDuration: 30 };

/**
 * 200 while the bot can receive and answer Messenger messages, 503 when every configured page is dead
 * (messengerPageHealth.ts). .github/workflows/messenger-health.yml calls it for both bots, and a
 * failed run is emailed by GitHub. Read-only.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).end();
  const secret = process.env.CRON_SECRET || "";
  const header = req.headers.authorization;
  const provided = Array.isArray(header) ? header[0] : header || "";
  if (!secret || !safeSecretCompare(`Bearer ${secret}`, provided)) return res.status(401).json({ error: "unauthorized" });
  const env = getEnv();
  const pages = env.facebookPages.length ? env.facebookPages : env.tokenPage ? [{ pageId: env.facebookPageId, token: env.tokenPage }] : [];
  const health = await checkMessengerPages(pages);
  if (!health.ok) logError("messenger.page_unreachable", { pages: health.pages });
  res.setHeader("Cache-Control", "no-store");
  return res.status(health.ok ? 200 : 503).json(health);
}
