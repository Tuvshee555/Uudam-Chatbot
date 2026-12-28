import type { NextApiRequest, NextApiResponse } from "next";
import { safeSecretCompare } from "../../../lib/adminAuth";
import { getEnv } from "../../../lib/env";
import { checkLentInstagram, checkMessengerPages } from "../../../lib/messengerPageHealth";
import { logError } from "../../../lib/observability";
import { ursgalHubConfig } from "../../../lib/ursgalHub";
import { fetchPageToken } from "../../../lib/ursgalHubClient";

export const config = { maxDuration: 30 };

/**
 * 200 while the bot can receive and answer, 503 when every configured Messenger page is dead or Meta refuses the
 * Instagram login the hub lends (messengerPageHealth.ts). .github/workflows/messenger-health.yml calls it for both bots, and a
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
  const hub = ursgalHubConfig(process.env, env.facebookPageId);
  const [health, instagram] = await Promise.all([
    checkMessengerPages(pages),
    hub ? fetchPageToken(hub.url, hub.routeId, hub.secret, hub.pageId)
      .then((lent) => checkLentInstagram(lent.instagramId ? { ...lent, instagramId: lent.instagramId } : null)).catch(() => null) : null,
  ]);
  if (!health.ok) logError("messenger.page_unreachable", { pages: health.pages });
  if (instagram?.ok === false) logError("instagram.login_refused", { page: instagram });
  const ok = health.ok && instagram?.ok !== false;
  res.setHeader("Cache-Control", "no-store");
  return res.status(ok ? 200 : 503).json({ ...health, ok, instagram });
}
