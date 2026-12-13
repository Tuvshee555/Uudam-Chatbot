/**
 * A trip's phone pictures (src/lib/tripCards).
 *   GET ?id=<trip>            -> { version, count }; draws them when the trip changed
 *   GET ?id=<trip>&v=..&n=1   -> that JPEG, as Messenger fetches it
 *   GET ?list=4&id=<trip>&v=photo-.. -> the photo of the trip's card in a trip list (tripCards/listCovers.ts): the trip's
 *                                 own photo, square, nothing drawn on it (listPhoto.ts).
 * Public like the trip's own website page, and only for trips that have one.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { NextApiRequest, NextApiResponse } from "next";
import { logError } from "@/lib/observability";
import { publishedTripWebsiteLink } from "@/lib/bookingWebsite";
import { getBrand } from "@/lib/brand";
import { defaultImageFetcher } from "@/lib/catalogue/render/images";
import { listTrips } from "@/lib/travelDb";
import { photoOfVersion, squarePhoto } from "@/lib/tripCards/listPhoto";
import { ensureTripCards, readTripCard } from "@/lib/tripCards/store";

export const config = { maxDuration: 60 };

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value.trim() : "");
const VERSION = /^[a-z0-9-]{10,60}$/;
/** travelFastPathsPricing PICTURE_LIST_MAX: a list with pictures shows at most ten trips. */
const LIST_MAX = 10;
// Meta fetches each list photo once or twice, and the same trips are listed all day: the square JPEG is kept.
const squares = new Map<string, Buffer>();
const SQUARES_KEEP = 24;
const PHOTO_WAIT_MS = 7_000;

/** The card photo of an open trip customers can open on the website. `lasting`: its photo could be read. */
async function listPhoto(id: string, version: string): Promise<{ jpeg: Buffer; lasting: boolean } | null> {
  const trip = (await listTrips({ status: "active", limit: 5000 })).find((entry) => entry.id === id);
  if (!trip) return null;
  const url = publishedTripWebsiteLink(trip) ? photoOfVersion(trip, version) : null;
  // Meta is waiting for the picture: a slow photo host gives the logo, never no picture.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bytes = url ? await Promise.race([
    defaultImageFetcher(url).catch(() => null),
    new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), PHOTO_WAIT_MS); }),
  ]).finally(() => clearTimeout(timer)) : null;
  const logo = bytes ? null : await readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), getBrand().posterLogoPath)).catch(() => null);
  return { jpeg: await squarePhoto(bytes ? Buffer.from(bytes) : null, logo), lasting: Boolean(bytes) || !url };
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const id = one(req.query.id);
  const version = one(req.query.v);
  const n = Number(one(req.query.n));
  if (!/^[A-Za-z0-9_-]{3,160}$/.test(id)) return res.status(400).json({ error: "Valid trip id is required" });
  const list = one(req.query.list);
  if (list) {
    const number = Number(list);
    if (!VERSION.test(version) || !/^\d{1,2}$/.test(list) || number < 1 || number > LIST_MAX) return res.status(400).json({ error: "Bad picture" });
    try {
      const key = `${id}:${version}`;
      let jpeg = squares.get(key);
      let lasting = true;
      if (!jpeg) {
        const made = await listPhoto(id, version);
        if (!made) return res.status(404).json({ error: "Picture not found" });
        ({ jpeg, lasting } = made);
        if (lasting) squares.set(key, jpeg);
        if (squares.size > SQUARES_KEEP) squares.delete(squares.keys().next().value!);
      }
      res.setHeader("Content-Type", "image/jpeg");
      res.setHeader("Content-Length", String(jpeg.length));
      res.setHeader("Content-Disposition", `inline; filename="ayalal-${number}.jpg"`);
      // Without its photo (the host did not answer) the picture is made again at the next ask.
      res.setHeader("Cache-Control", lasting ? "public, max-age=31536000, s-maxage=31536000, immutable" : "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.status(200).send(jpeg);
    } catch (error) {
      logError("trip_cards.request_failed", { tripId: id, message: error instanceof Error ? error.message : String(error) });
      return res.status(500).json({ error: "Could not read the picture" });
    }
  }
  try {
    if (!version) {
      res.setHeader("Cache-Control", "no-store");
      const set = await ensureTripCards(id);
      return set ? res.status(200).json(set) : res.status(404).json({ error: "No pictures for this trip" });
    }
    if (!VERSION.test(version) || !Number.isInteger(n) || n < 1 || n > 50) {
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
