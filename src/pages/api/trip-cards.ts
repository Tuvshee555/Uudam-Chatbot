/**
 * A trip's phone pictures (src/lib/tripCards).
 *   GET ?id=<trip>            -> { version, count }; draws them when the trip changed
 *   GET ?id=<trip>&v=..&n=1   -> that JPEG, as Messenger fetches it
 * Public like the trip's own website page, and only for trips that have one.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { logError } from "@/lib/observability";
import { ensureTripCards, readTripCard } from "@/lib/tripCards/store";

export const config = { maxDuration: 60 };

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value.trim() : "");

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const id = one(req.query.id);
  const version = one(req.query.v);
  const n = Number(one(req.query.n));
  if (!/^[A-Za-z0-9_-]{3,160}$/.test(id)) return res.status(400).json({ error: "Valid trip id is required" });
  try {
    if (!version) {
      res.setHeader("Cache-Control", "no-store");
      const set = await ensureTripCards(id);
      return set ? res.status(200).json(set) : res.status(404).json({ error: "No pictures for this trip" });
    }
    if (!/^[a-z0-9-]{10,60}$/.test(version) || !Number.isInteger(n) || n < 1 || n > 50) {
      return res.status(400).json({ error: "Bad picture" });
    }
    const jpeg = await readTripCard(id, version, n);
    if (!jpeg) return res.status(404).json({ error: "Picture not found" });
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Content-Length", String(jpeg.length));
    res.setHeader("Content-Disposition", `inline; filename="ayalal-${n}.jpg"`);
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.status(200).send(jpeg);
  } catch (error) {
    logError("trip_cards.request_failed", { tripId: id, message: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ error: "Could not draw the pictures" });
  }
}
