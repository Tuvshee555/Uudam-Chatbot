/**
 * The photo on a listed trip's card (listCovers.ts): the trip's own photo, square, nothing drawn on it. The name, price
 * and dates are the card's own text in Messenger. The dark information picture used before was rejected by the owner
 * (2026-12-13: "those photos are really ugly"), and its text was unreadable at the size a phone shows it.
 */
import { createHash } from "node:crypto";
import sharp from "sharp";
import type { TravelTrip } from "../travelTypes";

const SIZE = 1080;
export const PHOTO_VERSION_PREFIX = "photo-";

const usable = (trip: Pick<TravelTrip, "photo_urls">) => (trip.photo_urls || []).filter((url) => typeof url === "string" && url.startsWith("https://"));

/** The `v` of a photo in the picture's address: another photo is another address. */
export const photoVersion = (url: string): string => `${PHOTO_VERSION_PREFIX}${createHash("sha256").update(`square-1:${url}`).digest("hex").slice(0, 16)}`;

/** The photo for one card: the trip's first that no earlier card of the list shows (sister trips share photos). */
export function listPhotoOf(trip: Pick<TravelTrip, "photo_urls">, taken: ReadonlySet<string> = new Set()): string | null {
  const photos = usable(trip);
  return photos.find((url) => !taken.has(url)) ?? photos[0] ?? null;
}

/** The trip's photo an address was made for; its first one when that photo was replaced since. */
export function photoOfVersion(trip: Pick<TravelTrip, "photo_urls">, version: string): string | null {
  const photos = usable(trip);
  return photos.find((url) => photoVersion(url) === version) ?? photos[0] ?? null;
}

/** The photo, square. Unreadable or missing: the brand's logo on white, so no card is ever without a picture. */
export async function squarePhoto(photo: Buffer | null, logo: Buffer | null): Promise<Buffer> {
  const square = photo && await sharp(photo).rotate().resize(SIZE, SIZE, { fit: "cover", position: "attention" })
    .jpeg({ quality: 86, mozjpeg: true }).toBuffer().catch(() => null);
  if (square) return square;
  const mark = logo ? await sharp(logo).resize({ width: 560, height: 560, fit: "inside" }).png().toBuffer().catch(() => null) : null;
  return sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: "#ffffff" } })
    .composite(mark ? [{ input: mark, gravity: "centre" }] : []).jpeg({ quality: 90 }).toBuffer();
}
