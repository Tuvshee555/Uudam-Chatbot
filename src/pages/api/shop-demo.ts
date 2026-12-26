import type { NextApiRequest, NextApiResponse } from "next";
import { askOpenAIChatParts } from "../../lib/openaiFallback";
import { getClientKey, rateLimitAsync } from "../../lib/rateLimit";
import { checkShopReply, shopSystemText } from "../../lib/shopDemo";

// Public and paid: a day has a hard ceiling shared by all instances (Redis), and one visitor
// cannot use it all up.
const DAY_MS = 24 * 60 * 60 * 1000;
export const SHOP_DEMO_DAILY_LIMIT = 150;
export const SHOP_DEMO_VISITOR_LIMIT = 30;
const MAX_TEXT = 400;

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "method_not_allowed" }); }
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) return res.status(400).json({ error: "text_required" });
  if (text.length > MAX_TEXT) return res.status(413).json({ error: "text_too_long", max: MAX_TEXT });
  const history = (Array.isArray(req.body?.history) ? req.body.history : []).slice(-8).flatMap((turn: unknown) => {
    const entry = turn as { from?: unknown; text?: unknown } | null;
    return typeof entry?.text === "string" ? [`${entry.from === "bot" ? "SHOP" : "CUSTOMER"}: ${entry.text.slice(0, 600)}`] : [];
  });

  const client = getClientKey(req);
  for (const [key, limit, windowMs, error] of [
    [`shopdemo:min:${client}`, 10, 60_000, "slow_down"],
    [`shopdemo:day:${client}`, SHOP_DEMO_VISITOR_LIMIT, DAY_MS, "daily_limit"],
    ["shopdemo:day:all", SHOP_DEMO_DAILY_LIMIT, DAY_MS, "daily_limit"],
  ] as const) {
    if (!(await rateLimitAsync(key, limit, windowMs)).allowed) return res.status(429).json({ error });
  }

  const result = await askOpenAIChatParts([{ text: [...history, `CUSTOMER: ${text}`].join("\n") }], {
    source: "api.shop_demo", model: "gpt-4o-mini", systemText: shopSystemText(), jsonMode: true,
    temperature: 0.2, maxOutputTokens: 600, timeoutMs: 20_000, maxRetries: 1,
  }).catch(() => null);
  if (!result?.text) return res.status(503).json({ error: "unavailable" });
  return res.status(200).json(checkShopReply(result.text));
}
