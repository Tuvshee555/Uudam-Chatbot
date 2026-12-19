import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { loadCallCatalogue } from "../../../lib/callAssist/catalogue";
import { contractFares, contractTripOptions } from "../../../lib/contracts/fares";
import { beginRequestTrace, finishRequestTrace, logError } from "../../../lib/observability";

const one = (value: unknown) => (typeof value === "string" ? value.slice(0, 200) : "");

/** The trips and days a contract can be for; with ?tripId=&date= the fares of that day (?hotel= / ?package= when the trip sells several). Read only. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const trace = beginRequestTrace({ route: "api.admin.contract_trips", method: req.method, url: req.url });
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!(await requireAdminAccess(req, res, "api.admin.contract_trips"))) return;
    if (req.method !== "GET") return res.status(405).json({ error: "method_not_allowed" });
    const { trips } = await loadCallCatalogue();
    const tripId = one(req.query.tripId);
    if (!tripId) return res.status(200).json({ trips: contractTripOptions(trips) });
    const trip = trips.find((candidate) => candidate.id === tripId);
    const date = one(req.query.date);
    if (!trip || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(404).json({ error: "Аялал олдсонгүй." });
    return res.status(200).json({ fares: contractFares(trip, { date, hotel: one(req.query.hotel), package: one(req.query.package) }) });
  } catch (error) {
    logError("contract_trips.failed", { message: error instanceof Error ? error.message : String(error) });
    return res.status(503).json({ error: "Аяллын мэдээлэл түр уншигдсангүй. Дахин оролдоно уу." });
  } finally {
    finishRequestTrace(trace, res.statusCode || 500, {});
  }
}
