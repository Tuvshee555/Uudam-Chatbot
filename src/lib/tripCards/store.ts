/**
 * The drawn trip pictures, kept in Neon per brand and content hash: a trip is drawn once, then served from here until
 * its data changes. A set drawn without all its photos (the photo host was down) is drawn again after an hour, any
 * other after a week, so the "as of" date on the price pictures stays recent.
 */
import { publishedTripWebsiteLink } from "../bookingWebsite";
import { getBrand } from "../brand";
import { parsePhones } from "../catalogue/contact";
import { contactSettingsOf } from "../contactReplies";
import { queryNeon } from "../neonDb";
import { getTravelBotSettings, listTrips } from "../travelDb";
import { buildTripCardContent, tripCardHash } from "./content";
import { renderTripCards } from "./render";

let tableReady: Promise<boolean> | null = null;
function ensureTable(): Promise<boolean> {
  tableReady ??= queryNeon(`CREATE TABLE IF NOT EXISTS trip_card_images (
      brand TEXT NOT NULL, trip_id TEXT NOT NULL, version TEXT NOT NULL, idx INT NOT NULL, total INT NOT NULL,
      complete BOOLEAN NOT NULL, jpeg BYTEA NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (brand, trip_id, version, idx))`)
    .then((result) => Boolean(result)).catch(() => { tableReady = null; return false; });
  return tableReady;
}

export type TripCardSet = { version: string; count: number };

const inFlight = new Map<string, Promise<TripCardSet | null>>();

/** The current pictures of a trip customers can open on the website; null for any other trip. Draws them when needed. */
export async function ensureTripCards(tripId: string, now = new Date()): Promise<TripCardSet | null> {
  const [trips, settings] = await Promise.all([listTrips({ status: "active", limit: 5000 }), getTravelBotSettings()]);
  const trip = trips.find((entry) => entry.id === tripId);
  if (!trip || !publishedTripWebsiteLink(trip) || !(await ensureTable())) return null;
  const brand = getBrand();
  const phones = parsePhones(brand.contactPhones || contactSettingsOf(settings.extra).phones);
  const content = buildTripCardContent(trip, { phones, now });
  const hash = tripCardHash(content);
  const stored = await queryNeon<{ version: string; total: number }>(
    `SELECT version, total FROM trip_card_images WHERE brand = $1 AND trip_id = $2 AND version LIKE $3 AND idx = 1
       AND created_at > NOW() - (CASE WHEN complete THEN INTERVAL '7 days' ELSE INTERVAL '1 hour' END)
     ORDER BY created_at DESC LIMIT 1`, [brand.key, tripId, `${hash}-%`]);
  if (stored?.rows[0]) return { version: stored.rows[0].version, count: stored.rows[0].total };
  const key = `${tripId}:${hash}`;
  const running = inFlight.get(key);
  if (running) return running;
  const job = (async (): Promise<TripCardSet | null> => {
    const { images, complete } = await renderTripCards(content, now);
    if (!images.length) return null;
    // A redraw of the same content gets its own version, so a URL always means one picture.
    const version = `${hash}-${now.getTime().toString(36)}`;
    const values = images.map((_, i) => `($1,$2,$3,${i + 1},$4,$5,$${i + 6})`).join(",");
    const saved = await queryNeon(`INSERT INTO trip_card_images (brand, trip_id, version, idx, total, complete, jpeg) VALUES ${values}
      ON CONFLICT DO NOTHING`, [brand.key, tripId, version, images.length, complete, ...images]);
    if (!saved) return null;
    // Old sets stay a month for the admin's conversation view.
    await queryNeon(`DELETE FROM trip_card_images WHERE brand = $1 AND trip_id = $2 AND created_at < NOW() - INTERVAL '30 days'`, [brand.key, tripId]).catch(() => null);
    return { version, count: images.length };
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}

export async function readTripCard(tripId: string, version: string, idx: number): Promise<Buffer | null> {
  if (!(await ensureTable())) return null;
  const result = await queryNeon<{ jpeg: Buffer }>(
    `SELECT jpeg FROM trip_card_images WHERE brand = $1 AND trip_id = $2 AND version = $3 AND idx = $4`, [getBrand().key, tripId, version, idx]);
  return result?.rows[0]?.jpeg ?? null;
}
