import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { callFactsText, runCallAssist } from "../../../lib/callAssist";
import { loadCallCatalogue } from "../../../lib/callAssist/catalogue";
import { askCallCoach, MAX_QUESTION_CHARS } from "../../../lib/callAssist/coach";
import { beginRequestTrace, finishRequestTrace, logError } from "../../../lib/observability";
import { getClientKey, rateLimitAsync } from "../../../lib/rateLimit";

export const config = { maxDuration: 40 };

const COACH_RATE_LIMIT = 20;
const COACH_RATE_WINDOW_MS = 10 * 60 * 1000;

/**
 * "Ask the coach": the only call-helper route that spends model credit, and only when the button is pressed. The facts
 * the model may use are rebuilt here from the call state, never taken from the browser.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const trace = beginRequestTrace({ route: "api.admin.call_coach", method: req.method, url: req.url });
  try {
    const allowed = await requireAdminAccess(req, res, "api.admin.call_coach");
    if (!allowed) return;
    if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
    const limit = await rateLimitAsync(`call-coach:${getClientKey(req)}`, COACH_RATE_LIMIT, COACH_RATE_WINDOW_MS);
    if (!limit.allowed) return res.status(429).json({ error: "Хэт олон асуулт боллоо. Хэдэн минутын дараа дахин оролдоно уу." });
    const body = (req.body || {}) as Record<string, unknown>;
    const question = typeof body.question === "string" ? body.question.slice(0, MAX_QUESTION_CHARS) : "";
    const { trips } = await loadCallCatalogue();
    const card = await runCallAssist({ state: body.state as Record<string, unknown> | undefined, trips });
    const outcome = await askCallCoach({ facts: callFactsText(card), question });
    if (!outcome.ok) return res.status(503).json({ error: outcome.error });
    return res.status(200).json({ answer: outcome.answer, warning: outcome.warning });
  } catch (error) {
    logError("call_coach.failed", { message: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ error: "Туслах ажиллахгүй байна. Дахин оролдоно уу." });
  } finally {
    finishRequestTrace(trace, res.statusCode || 500, {});
  }
}
