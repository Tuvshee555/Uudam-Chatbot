import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { listAds, setAdTrips } from "../../../lib/adOverview";
import { listTrips } from "../../../lib/travelOps";
import { upcomingDepartures } from "../../../lib/tripFareBlock";

const MAX_TRIPS = 12;

/** The «Зар, бүүст» card: which ads people came from, and the trips the bot answers about for each. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (!await requireAdminAccess(req, res, "api.admin.ads")) return;
  try {
    if (req.method === "GET") {
      const days = req.query.days === "30" ? 30 : 7;
      const trips = (await listTrips({ limit: 5000 })).filter((trip) => trip.status === "active");
      const ads = await listAds(days, trips);
      return res.status(200).json({ ok: true, days, ads,
        trips: trips.filter((trip) => upcomingDepartures(trip, new Date()).length > 0).map((trip) => ({ id: trip.id, name: trip.route_name })).sort((a, b) => a.name.localeCompare(b.name, "mn")) });
    }
    if (req.method === "PATCH") {
      const { ad_id: adId, trip_ids: tripIds } = req.body || {};
      if (typeof adId !== "string" || !Array.isArray(tripIds) || tripIds.length > MAX_TRIPS || tripIds.some((id) => typeof id !== "string" || !id || id.length > 200)) {
        return res.status(400).json({ ok: false, error: `Нэг зард ${MAX_TRIPS} хүртэл аялал сонгоно.` });
      }
      const open = new Set((await listTrips({ limit: 5000 })).filter((trip) => trip.status === "active").map((trip) => trip.id));
      if (tripIds.some((id) => !open.has(id))) return res.status(400).json({ ok: false, error: "Идэвхтэй аялал сонгоно уу." });
      if (!await setAdTrips(adId, [...new Set<string>(tripIds)])) return res.status(404).json({ ok: false, error: "Энэ зар олдсонгүй." });
      return res.status(200).json({ ok: true });
    }
    res.setHeader("Allow", "GET, PATCH");
    return res.status(405).end();
  } catch {
    return res.status(503).json({ ok: false, error: "Зарын мэдээллийг ачаалж чадсангүй. Дахин оролдоно уу." });
  }
}
