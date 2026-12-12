/**
 * A trip's phone pictures (src/lib/tripCards).
 *   GET ?id=<trip>            -> { version, count }; draws them when the trip changed
 *   GET ?id=<trip>&v=..&n=1   -> that JPEG, as Messenger fetches it
 *   GET ?list=4&id=<trip>&v=.. -> the trip's cover (picture 1) with «4» stamped on it: its number in a trip list
 *                                 (tripCards/listCovers.ts). Never draws: a stored cover, or with v=photo-… the
 *                                 same facts made without the browser (its drawn cover was not ready).
 * Public like the trip's own website page, and only for trips that have one.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { NextApiRequest, NextApiResponse } from "next";
import { logError } from "@/lib/observability";
import { publishedTripWebsiteLink } from "@/lib/bookingWebsite";
import { getBrand } from "@/lib/brand";
import { defaultImageFetcher } from "@/lib/catalogue/render/images";
import { getTravelBotSettings, listTrips } from "@/lib/travelDb";
import { stampListNumber, standInCover } from "@/lib/tripCards/badge";
import { cardContentOf, PHOTO_VERSION_PREFIX } from "@/lib/tripCards/covers";
import { ensureTripCards, readTripCard } from "@/lib/tripCards/store";

export const config = { maxDuration: 60 };

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value.trim() : "");
const VERSION = /^[a-z0-9-]{10,60}$/;
/** travelFastPathsPricing PICTURE_LIST_MAX: a list with pictures shows at most ten trips. */
const LIST_MAX = 10;
// Meta fetches each list picture once or twice; the stamped JPEG is kept for the second fetch.
const stamped = new Map<string, Buffer>();
const STAMPED_KEEP = 24;
const PHOTO_WAIT_MS = 7_000;

/** The stand-in cover of an open trip customers can open on the website. `complete`: its photo could be read. */
async function photoCoverOf(id: string): Promise<{ jpeg: Buffer; complete: boolean } | null> {
  const trip = (await listTrips({ status: "active", limit: 5000 })).find((entry) => entry.id === id);
  if (!trip || !publishedTripWebsiteLink(trip)) return null;
  const url = (trip.photo_urls || []).find((entry) => entry.startsWith("https://"));
  // Meta is waiting for the picture: a slow photo host gives the card without its photo, never no picture.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bytes = url ? await Promise.race([
    defaultImageFetcher(url).catch(() => null),
    new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), PHOTO_WAIT_MS); }),
  ]).finally(() => clearTimeout(timer)) : null;
  const [settings, logo] = await Promise.all([
    getTravelBotSettings().catch(() => null),
    readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), getBrand().posterLogoPath)).catch(() => null),
  ]);
  return { jpeg: await standInCover(bytes ? Buffer.from(bytes) : null, cardContentOf(trip, settings), logo), complete: Boolean(bytes) };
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
      const key = `${id}:${version}:${number}`;
      let jpeg = stamped.get(key);
      let lasting = true;
      if (!jpeg) {
        const photo = version.startsWith(PHOTO_VERSION_PREFIX) ? await photoCoverOf(id) : null;
        const cover = photo?.jpeg ?? (version.startsWith(PHOTO_VERSION_PREFIX) ? null : await readTripCard(id, version, 1));
        lasting = photo?.complete ?? true;
        if (!cover) return res.status(404).json({ error: "Picture not found" });
        try {
          jpeg = await stampListNumber(cover, number);
        } catch (error) {
          logError("trip_cards.badge_failed", { tripId: id, number, message: error instanceof Error ? error.message : String(error) });
          return res.status(500).json({ error: "Could not number the picture" });
        }
        if (lasting) stamped.set(key, jpeg);
        if (stamped.size > STAMPED_KEEP) stamped.delete(stamped.keys().next().value!);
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
