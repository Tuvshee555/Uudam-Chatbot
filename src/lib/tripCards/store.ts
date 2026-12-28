/**
 * The drawn trip pages, kept in Neon per brand and content hash: a trip is drawn once, then served from here until its
 * data changes. A page drawn without its photo (the photo host was down) is drawn again after an hour. Until 2026-12-13
 * a trip had several pictures (`idx` 1..`total`); now it has one, and the old sets stay readable until they age out.
 */
import { publishedTripWebsiteLink } from "../bookingWebsite";
import { getBrand } from "../brand";
import { queryNeon } from "../neonDb";
import { getTravelBotSettings, listTrips } from "../travelDb";
import { tripCardHash } from "./content";
import { cardContentOf, coverPhotoOwners, LASTING_PAGE } from "./covers";
import { renderTripPage } from "./render";

let tableReady: Promise<boolean> | null = null;
function ensureTable(): Promise<boolean> {
  tableReady ??= queryNeon(`CREATE TABLE IF NOT EXISTS trip_card_images (
      brand TEXT NOT NULL, trip_id TEXT NOT NULL, version TEXT NOT NULL, idx INT NOT NULL, total INT NOT NULL,
      complete BOOLEAN NOT NULL, jpeg BYTEA NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (brand, trip_id, version, idx))`)
    .then(async (result) => Boolean(result) && Boolean(await queryNeon(`CREATE TABLE IF NOT EXISTS trip_card_claims (
      brand TEXT NOT NULL, trip_id TEXT NOT NULL, hash TEXT NOT NULL, claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (brand, trip_id, hash))`)))
    .catch(() => { tableReady = null; return false; });
  return tableReady;
}

/** A drawing claimed by another instance is given up after this long (a drawing takes about 10–25 s). */
const CLAIM_SECONDS = 90;
/** How long a caller waits for another instance's drawing of the same content before it gives up for now. */
const CLAIM_WAIT_MS = 20_000;

async function storedSet(brand: string, tripId: string, hash: string): Promise<TripCardSet | null> {
  const stored = await queryNeon<{ version: string }>(
    `SELECT version FROM trip_card_images WHERE brand = $1 AND trip_id = $2 AND version LIKE $3 AND idx = 1
       AND ${LASTING_PAGE}
     ORDER BY created_at DESC LIMIT 1`, [brand, tripId, `${hash}-%`]);
  return stored?.rows[0] ? { version: stored.rows[0].version } : null;
}

/**
 * One drawing of one content across every instance: the claim row is taken (or an expired one renewed) by exactly one
 * caller. Several customers' list turns and the sweeps on separate instances each drew and stored the same set. No
 * database answer = no other instance to agree with: draw.
 */
async function claimDrawing(brand: string, tripId: string, hash: string): Promise<boolean> {
  const claimed = await queryNeon(`INSERT INTO trip_card_claims (brand, trip_id, hash) VALUES ($1, $2, $3)
      ON CONFLICT (brand, trip_id, hash) DO UPDATE SET claimed_at = NOW()
      WHERE trip_card_claims.claimed_at < NOW() - INTERVAL '${CLAIM_SECONDS} seconds'
      RETURNING 1`, [brand, tripId, hash]).catch(() => null);
  return !claimed || claimed.rows.length > 0;
}

export type TripCardSet = { version: string };

const inFlight = new Map<string, Promise<TripCardSet | null>>();

/** The current page of a trip customers can open on the website; null for any other trip. Draws it when needed. */
export async function ensureTripCards(tripId: string, now = new Date()): Promise<TripCardSet | null> {
  const [trips, settings] = await Promise.all([listTrips({ status: "active", limit: 5000 }), getTravelBotSettings()]);
  const trip = trips.find((entry) => entry.id === tripId);
  if (!trip || !publishedTripWebsiteLink(trip) || !(await ensureTable())) return null;
  const brand = getBrand();
  // The same content the list's cover check hashes (covers.ts).
  const content = cardContentOf(trip, settings, coverPhotoOwners(trips), now);
  const hash = tripCardHash(content);
  const stored = await storedSet(brand.key, tripId, hash);
  if (stored) return stored;
  const key = `${tripId}:${hash}`;
  const running = inFlight.get(key);
  if (running) return running;
  const job = (async (): Promise<TripCardSet | null> => {
    if (!(await claimDrawing(brand.key, tripId, hash))) {
      // Another instance is drawing it: its set, once stored; else nothing this time (the next ask finds it).
      for (const until = Date.now() + CLAIM_WAIT_MS; Date.now() < until;) {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        const drawn = await storedSet(brand.key, tripId, hash);
        if (drawn) return drawn;
      }
      return null;
    }
    // Stored by another instance between the first look and the claim.
    const drawnMeanwhile = await storedSet(brand.key, tripId, hash);
    if (drawnMeanwhile) return drawnMeanwhile;
    let page: Awaited<ReturnType<typeof renderTripPage>>;
    try {
      page = await renderTripPage(content);
    } catch (error) {
      // The claim goes with a failed drawing, so the next caller may try (warm.ts skips a trip that keeps failing).
      await queryNeon(`DELETE FROM trip_card_claims WHERE brand = $1 AND trip_id = $2 AND hash = $3`, [brand.key, tripId, hash]).catch(() => null);
      throw error;
    }
    // A redraw of the same content gets its own version, so a URL always means one picture.
    const version = `${hash}-${now.getTime().toString(36)}`;
    const saved = await queryNeon(`INSERT INTO trip_card_images (brand, trip_id, version, idx, total, complete, jpeg) VALUES ($1,$2,$3,1,1,$4,$5)
      ON CONFLICT DO NOTHING`, [brand.key, tripId, version, page.complete, page.jpeg]);
    if (!saved) return null;
    // Old pages stay a month for the admin's conversation view; those without their photo a day, for one is drawn every hour.
    await queryNeon(`DELETE FROM trip_card_images WHERE brand = $1 AND trip_id = $2
        AND created_at < NOW() - (CASE WHEN complete THEN INTERVAL '30 days' ELSE INTERVAL '1 day' END)`, [brand.key, tripId]).catch(() => null);
    return { version };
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
