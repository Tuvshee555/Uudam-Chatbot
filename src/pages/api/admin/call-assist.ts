import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { runCallAssist } from "../../../lib/callAssist";
import { loadCallCatalogue, loadEndedTrips } from "../../../lib/callAssist/catalogue";
import { beginRequestTrace, finishRequestTrace, logError } from "../../../lib/observability";

const MAX_LINE_CHARS = 400;

/**
 * The call helper: one typed line (or a tapped trip) and the call so far in, the card out (src/lib/callAssist).
 * Reads only: nothing is saved, no customer is contacted and no model is called.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const trace = beginRequestTrace({ route: "api.admin.call_assist", method: req.method, url: req.url });
  try {
    const allowed = await requireAdminAccess(req, res, "api.admin.call_assist");
    if (!allowed) return;
    if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
    const body = (req.body || {}) as Record<string, unknown>;
    const text = typeof body.text === "string" ? body.text.slice(0, MAX_LINE_CHARS) : "";
    const pickTripId = typeof body.pickTripId === "string" && body.pickTripId.trim() ? body.pickTripId.trim().slice(0, 120) : undefined;
    const { trips, at } = await loadCallCatalogue(body.fresh === true);
    if (!trips.length) return res.status(503).json({ error: "catalogue_unavailable" });
    const result = await runCallAssist({ text, pickTripId, state: body.state as Record<string, unknown> | undefined, trips, loadEnded: loadEndedTrips });
    return res.status(200).json({ result, loadedAt: at });
  } catch (error) {
    logError("call_assist.failed", { message: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ error: "call_assist_failed" });
  } finally {
    finishRequestTrace(trace, res.statusCode || 500, {});
  }
}
