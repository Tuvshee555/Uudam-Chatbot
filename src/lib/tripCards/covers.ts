/**
 * Which trips' cover pictures (the first trip card) are already drawn and stored, without drawing anything: the
 * webhook reads this before it decides whether a trip list goes out with numbered pictures (listCovers.ts). Light on
 * purpose: never imports render.ts or store.ts, which pull in the browser that draws.
 */
import { createHash } from "node:crypto";
import { publishedTripWebsiteLink } from "../bookingWebsite";
import { getBrand } from "../brand";
import { parsePhones } from "../catalogue/contact";
import { contactSettingsOf } from "../contactReplies";
import { queryNeon } from "../neonDb";
import { getTravelBotSettings, listTrips } from "../travelDb";
import type { TravelTrip } from "../travelTypes";
import { buildTripCardContent, tripCardHash, type TripCardContent } from "./content";
import { tripCardsEnabled } from "./send";
import { warmTripCards } from "./warm";

/** The content a trip's pictures are drawn from: the same here and in store.ts, so both compute the same hash. */
export function cardContentOf(trip: TravelTrip, settings: { extra?: unknown } | null | undefined, now = new Date()): TripCardContent {
  const phones = parsePhones(getBrand().contactPhones || contactSettingsOf(settings?.extra).phones);
  return buildTripCardContent(trip, { phones, now });
}

/**
 * The `v` of a trip's stand-in cover: its photo and name with the number, made when Meta fetches it (/api/trip-cards).
 * Null for a trip with no photo or no public website page. It changes with the photo and the name, so the picture's year-long cache never shows an old one.
 */
export function photoVersion(trip: Pick<TravelTrip, "photo_urls" | "route_name" | "status" | "extra">): string | null {
  const photo = trip.photo_urls?.find((url) => url.startsWith("https://"));
  if (!photo || !publishedTripWebsiteLink(trip)) return null;
  return `${PHOTO_VERSION_PREFIX}${createHash("sha256").update(`${photo}\n${trip.route_name}`).digest("hex").slice(0, 16)}`;
}
export const PHOTO_VERSION_PREFIX = "photo-";

/**
 * tripId -> the version of its stored, CURRENT cover (drawn from the trip as it is now). A trip whose data changed
 * since its pictures were drawn is absent. Any age counts: the cover carries no «as of» date. Never throws; an
 * unreadable table is an empty map (the list then goes out as today's text).
 */
export async function storedCoverVersions(tripIds: string[], now = new Date()): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  try {
    if (!tripIds.length) return found;
    // The RAW trips, as store.ts reads them: the webhook's sanitized trips hash differently.
    const [trips, settings] = await Promise.all([listTrips({ status: "active", limit: 5000 }), getTravelBotSettings()]);
    const wanted = new Set(tripIds);
    const hashes = new Map(trips.filter((trip) => wanted.has(trip.id) && publishedTripWebsiteLink(trip))
      .map((trip) => [trip.id, tripCardHash(cardContentOf(trip, settings, now))] as const));
    if (!hashes.size) return found;
    const ids = [...hashes.keys()];
    const result = await queryNeon<{ trip_id: string; version: string }>(
      `SELECT DISTINCT ON (trip_id) trip_id, version FROM trip_card_images
        WHERE brand = $1 AND idx = 1 AND trip_id = ANY($2::text[]) AND split_part(version, '-', 1) = ANY($3::text[])
        ORDER BY trip_id, created_at DESC`, [getBrand().key, ids, ids.map((id) => hashes.get(id)!)]);
    for (const row of result?.rows ?? []) {
      if (row.version.startsWith(`${hashes.get(row.trip_id)}-`)) found.set(row.trip_id, row.version);
    }
  } catch {
    found.clear();
  }
  return found;
}

/**
 * Draws the pictures of active published trips that have no current cover, one at a time within 20 s, so a list's
 * pictures are normally ready. Production only (the traffic sweep calls it at most every few minutes). Never throws.
 */
export async function warmStaleTripCovers(now = new Date()): Promise<void> {
  if (process.env.VERCEL_ENV !== "production" || !tripCardsEnabled()) return;
  try {
    const trips = (await listTrips({ status: "active", limit: 5000 })).filter((trip) => publishedTripWebsiteLink(trip));
    const stored = await storedCoverVersions(trips.map((trip) => trip.id), now);
    const missing = trips.filter((trip) => !stored.has(trip.id)).map((trip) => trip.id);
    if (missing.length) await warmTripCards(missing, 30_000, 20_000);
  } catch {
    // Only pictures: a list without them is today's text.
  }
}

/** The daily cron: drawing claims (store.ts) older than a day are of no use. Never throws. */
export async function dropOldDrawingClaims(): Promise<void> {
  await queryNeon(`DELETE FROM trip_card_claims WHERE brand = $1 AND claimed_at < NOW() - INTERVAL '1 day'`, [getBrand().key]).catch(() => null);
}
