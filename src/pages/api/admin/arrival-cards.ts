import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { loadCallCatalogue, loadEndedTrips } from "../../../lib/callAssist/catalogue";
import { tripPrograms } from "../../../lib/contracts/fares";
import { todayParts } from "../../../lib/contracts/form";
import { beginRequestTrace, finishRequestTrace, logError } from "../../../lib/observability";
import { arrivalCards } from "../../../lib/register/arrivalPack";
import { readBookings } from "../../../lib/register/store";

/** GET: everybody who still has to enter China, with passport photos and the trip's days, for the arrival-card panel. Staff sign-in only; read only. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const trace = beginRequestTrace({ route: "api.admin.arrival_cards", method: req.method, url: req.url });
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!(await requireAdminAccess(req, res, "api.admin.arrival_cards"))) return;
    if (req.method !== "GET") return res.status(405).json({ error: "method_not_allowed" });
    const { year, month, day } = todayParts();
    const [bookings, open, ended] = await Promise.all([
      readBookings(false),
      // Without the trips' days the people are still listed, and staff type the days.
      loadCallCatalogue().then(({ trips }) => trips).catch((error) => { logError("arrival_cards.trips_failed", { message: error instanceof Error ? error.message : String(error) }); return []; }),
      // A trip leaving tomorrow may be off sale already.
      loadEndedTrips().catch(() => []),
    ]);
    const programs = tripPrograms([...open, ...ended.filter((trip) => !open.some((other) => other.id === trip.id))]);
    return res.status(200).json(arrivalCards(bookings, programs, `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`));
  } catch (error) {
    logError("arrival_cards.failed", { message: error instanceof Error ? error.message : String(error) });
    return res.status(503).json({ error: "Бүртгэл түр уншигдсангүй. Дахин оролдоно уу." });
  } finally {
    finishRequestTrace(trace, res.statusCode || 500, {});
  }
}
