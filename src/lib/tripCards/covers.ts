/**
 * Which trips' pages are already drawn and stored, without drawing anything: the webhook reads this before a trip list
 * goes out as an album of them (listPages.ts). Light on purpose: never imports render.ts or store.ts, which pull in the
 * browser that draws.
 */
import { publishedTripWebsiteLink } from "../bookingWebsite";
import { getBrand } from "../brand";
import { parsePhones } from "../catalogue/contact";
import { contactSettingsOf } from "../contactReplies";
import { queryNeon } from "../neonDb";
import { logWarn } from "../observability";
import { getTravelBotSettings, listTrips } from "../travelDb";
import type { TravelTrip } from "../travelTypes";
import { buildTripCardContent, tripCardHash, type TripCardContent } from "./content";
import { pagePhotoOwners } from "./pagePhotos";
import { tripCardsEnabled } from "./send";
import { warmTripCards } from "./warm";

/**
 * The content a trip's pictures are drawn from: the same here and in store.ts, so both compute the same hash. `owners`
 * is {@link coverPhotoOwners} of every active trip.
 */
export function cardContentOf(trip: TravelTrip, settings: { extra?: unknown } | null | undefined, owners: ReadonlyMap<string, string>, now = new Date()): TripCardContent {
  const phones = parsePhones(getBrand().contactPhones || contactSettingsOf(settings?.extra).phones);
  return buildTripCardContent(trip, { phones, now, photoOwners: owners });
}

/** Which published trip's page shows which photo, so no two pages of a list show the same one. */
export const coverPhotoOwners = (activeTrips: TravelTrip[]): Map<string, string> =>
  pagePhotoOwners(activeTrips.filter((trip) => publishedTripWebsiteLink(trip)));

/** A page drawn without its photo (the photo host was down) counts for an hour only, then it is drawn again. */
export const LASTING_PAGE = "(complete OR created_at > NOW() - INTERVAL '1 hour')";

/**
 * tripId -> the version of its stored, CURRENT page (drawn from the trip as it is now). A trip whose data changed since
 * its page was drawn is absent. Never throws; an unreadable table is an empty map (the list then goes out as cards).
 */
export async function storedCoverVersions(tripIds: string[], now = new Date()): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  try {
    if (!tripIds.length) return found;
    // The RAW trips, as store.ts reads them: the webhook's sanitized trips hash differently.
    const [trips, settings] = await Promise.all([listTrips({ status: "active", limit: 5000 }), getTravelBotSettings()]);
    const wanted = new Set(tripIds);
    const owners = coverPhotoOwners(trips);
    const hashes = new Map(trips.filter((trip) => wanted.has(trip.id) && publishedTripWebsiteLink(trip))
      .map((trip) => [trip.id, tripCardHash(cardContentOf(trip, settings, owners, now))] as const));
    if (!hashes.size) return found;
    const ids = [...hashes.keys()];
    const result = await queryNeon<{ trip_id: string; version: string }>(
      `SELECT DISTINCT ON (trip_id) trip_id, version FROM trip_card_images
        WHERE brand = $1 AND idx = 1 AND trip_id = ANY($2::text[]) AND split_part(version, '-', 1) = ANY($3::text[]) AND ${LASTING_PAGE}
        ORDER BY trip_id, created_at DESC`, [getBrand().key, ids, ids.map((id) => hashes.get(id)!)]);
    for (const row of result?.rows ?? []) {
      if (row.version.startsWith(`${hashes.get(row.trip_id)}-`)) found.set(row.trip_id, row.version);
    }
  } catch (error) {
    found.clear();
    logWarn("trip_cards.cover_lookup_failed", { message: error instanceof Error ? error.message.slice(0, 200) : String(error) });
  }
  return found;
}

/**
 * How long a customer's turn waits for that lookup. It was 1.5 s, and a server that had just started (the quieter
 * brand's nearly always has) needs longer: on 2026-12-12 all seven covers of a list were drawn and current, and every
 * one was skipped. Normally the answer takes a fraction of a second.
 */
export const COVER_LOOKUP_MS = 8_000;

/** {@link storedCoverVersions} within {@link COVER_LOOKUP_MS}; an empty map when it takes longer. */
export async function storedCoverVersionsInTime(tripIds: string[], now = new Date(), waitMs = COVER_LOOKUP_MS): Promise<Map<string, string>> {
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let late = false;
  const versions = await Promise.race([
    storedCoverVersions(tripIds, now),
    new Promise<Map<string, string>>((resolve) => { timer = setTimeout(() => { late = true; resolve(new Map()); }, waitMs); }),
  ]).finally(() => clearTimeout(timer));
  const ms = Date.now() - startedAt;
  if (late || ms > 1_500) logWarn("trip_cards.cover_lookup_slow", { ms, late, asked: tripIds.length, found: versions.size });
  return versions;
}

/**
 * Draws the active published trips that have no current page, one at a time within 20 s, so a list's pages are normally
 * ready. Production only (the traffic sweep calls it at most every few minutes). Returns how many are still without one.
 * Never throws.
 */
export async function warmStaleTripCovers(now = new Date()): Promise<number> {
  if (process.env.VERCEL_ENV !== "production" || !tripCardsEnabled()) return 0;
  try {
    const trips = (await listTrips({ status: "active", limit: 5000 })).filter((trip) => publishedTripWebsiteLink(trip));
    const stored = await storedCoverVersions(trips.map((trip) => trip.id), now);
    const missing = trips.filter((trip) => !stored.has(trip.id)).map((trip) => trip.id);
    if (!missing.length) return 0;
    await warmTripCards(missing, 30_000, 20_000);
    return missing.length - (await storedCoverVersions(missing, now)).size;
  } catch {
    // Only pictures: a list without them is today's text.
    return 0;
  }
}

/** The daily cron: drawing claims (store.ts) older than a day are of no use. Never throws. */
export async function dropOldDrawingClaims(): Promise<void> {
  await queryNeon(`DELETE FROM trip_card_claims WHERE brand = $1 AND claimed_at < NOW() - INTERVAL '1 day'`, [getBrand().key]).catch(() => null);
}
