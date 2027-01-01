import { createHash, randomUUID } from "node:crypto";
import { isMediaHostUrl } from "./mediaHost";
import { signUploadParams, uploadTarget } from "./mediaUpload";
import { Pool, type PoolClient } from "pg";
import { queryNeon, withNeonClient } from "./neonDb";
import { ensureConnectedTripSchema } from "./connectedTripStore";
import {
  WEBSITE_FILLED_CLEARED, WEBSITE_FILLED_QUIET, duration, posterPhotos, projectedPatchTransport, record, records, strings, websiteBrochurePdfUrl,
  websiteDayMeals, websiteDepartureSchedule, websiteExtraDetails, websiteFilledFields, websiteItineraryMeals, websiteMarketingBadge,
} from "./connectedTripMapping";
import { websiteAvailabilityForResync, websiteTripPayload } from "./websiteTripPayload";
import { getEnv } from "./env";
import { classifyTripCategory } from "./tripCategorization";
import type { TravelTrip } from "./travelTypes";
import { sameDatabase, websiteProjectionTransaction } from "./websiteSyncTransaction";
import { websiteEndedProgramme, websiteListsTrip } from "./endedTrip";
import { applyWebsiteDetailsPatch, fillWebsiteFields, mergeWebsiteContent, websiteDetailsSnapshot } from "./websiteTripDetails";
import { sameParityValue } from "./tripWebsiteParityValue";
import { MAX_DATE_SEATS, departureSeatsAfterTripEdit } from "./departureSeats";
import type { WebsiteSyncRow } from "./websiteSyncStatus";
import { websiteDepartureDateKey } from "./websiteDepartureDate";
import { websitePricesDiffer, type WebsiteDatePrices, type WebsitePrices } from "./websitePriceDrift";
import { currentWebsiteDepartureRows } from "./websiteDepartureRows";
import { BOOKING_WEBSITE_URL } from "./bookingWebsite";
import { newWebsiteTripSlug } from "./websiteTripSlug";
import { logWarn } from "./observability";
import { waitUntil } from "@vercel/functions";
import { installBrandWriteGuard } from "./brandWriteGuard";
import { installWriteWatch } from "./writeWatch";
import { isSecondaryBrand } from "./brand";
import { inBrandAdminMode, storedPosterPdfUrl } from "./brandAdminMode";
import { safeFetch, SafeFetchError } from "./safeFetch";
import { isHostedPhotoUrl } from "./tripPhotoEdit";
import type { DepartureDateState } from "./travelTypes";
import { DEALS_KEY, dealFromRow, type DepartureDeal } from "./departureDeals";

let pool: Pool | undefined;
// A secondary brand's admin syncs the website like the primary's admin (brandAdminMode.ts): its own
// unguarded connections, chosen per call in the caller's context.
let adminPool: Pool | undefined;
function bookingPool() {
  if (!process.env.BOOKING_DATABASE_URL) throw new Error("BOOKING_DATABASE_URL is not configured");
  const admin = isSecondaryBrand() && inBrandAdminMode();
  const existing = admin ? adminPool : pool;
  if (existing) return existing;
  const url = new URL(process.env.BOOKING_DATABASE_URL);
  if (url.searchParams.has("sslmode")) url.searchParams.set("sslmode", "verify-full");
  const created = new Pool({ connectionString: url.toString(), max: 3, connectionTimeoutMillis: 10000,
    statement_timeout: 20000, idleTimeoutMillis: 10000, allowExitOnIdle: true });
  created.on("error", () => console.error("Booking database connection interrupted"));
  if (admin) adminPool = created;
  else {
    installBrandWriteGuard(created);
    pool = created;
  }
  installWriteWatch(created);
  return created;
}

export async function withWebsiteDepartureAvailability(trips: TravelTrip[]): Promise<TravelTrip[]> {
  if (!process.env.BOOKING_DATABASE_URL || !trips.length) return trips;
  try {
    const [departureResult, slugResult] = await Promise.all([
      // No sourceMetadata here: it is ~15 KB per trip and the join repeats it on
      // every departure row (35 MB for 343 departures, 90 s). The trip rows
      // fetched below carry it once.
      // The date's own fare and its sale/«Онцлох» (departureDeals.ts) come along: a few numbers per row.
      bookingPool().query<{ sourceTripId: string; startDate: string; status: string; seatsLeft: number | null;
        price: number | null; childPrice: number | null; tripPrice: number | null; tripChildPrice: number | null;
        salePrice: number | null; saleChildPrice: number | null; isFeatured: boolean | null }>(`SELECT t."sourceTripId", d."startDate"::text AS "startDate", d.status, d."seatsLeft",
          d.price, d."childPrice", t.price AS "tripPrice", t."childPrice" AS "tripChildPrice",
          d."salePrice", d."saleChildPrice", d."isFeatured"
        FROM "Trip" t JOIN "Departure" d ON d."tripId"=t.id
        WHERE t."sourceTripId"=ANY($1::text[])`, [trips.map((trip) => trip.id)]),
      // The bot sends the live website page instead of the PDF; the slug is
      // whatever the website currently has (staff can rename it there), never
      // guessed here, so a changed slug on the website never 404s for a customer.
      //
      // Do not SELECT t.* here. sourceMetadata contains a complete connected
      // source/poster snapshot and accounted for most of a multi-megabyte row
      // transfer on every catalogue read. Availability only needs its canonical
      // offers, while the admin detail snapshot needs contentConflicts plus the
      // explicit editorial fields below.
      bookingPool().query(`SELECT
          t."sourceTripId", t.slug, t.title, t.summary, t.description,
          t.country, t.city, t.region, t.destinations, t.transport, t.languages,
          t."meetingPoint", t."mapUrl", t.season, t.difficulty,
          t."minTravelers", t."maxTravelers", t."oldPrice", t.discount,
          t."singleSupplement", t."brochurePdfUrl", t."isFeatured", t.highlights,
          t.requirements, t."cancellationPolicy", t."extraFees", t."roomPrices",
          t."childPriceNotes", t.video, t.videos, t."hotelMedia", t."travelerMedia",
          t.weather, t."updatedAt", t."isPublished", t.price, t."childPrice",
          t."infantPrice", t.currency,
          jsonb_build_object(
            'canonicalOffers', COALESCE(t."sourceMetadata"->'canonicalOffers', '[]'::jsonb),
            'contentConflicts', COALESCE(t."sourceMetadata"->'contentConflicts', '[]'::jsonb)
          ) AS "sourceMetadata",
          (SELECT jsonb_agg(i ORDER BY i."dayNumber")
             FROM "ItineraryDay" i
            WHERE i."tripId"=t.id AND i."dayNumber">0) AS itinerary
        FROM "Trip" t
        WHERE t."sourceTripId"=ANY($1::text[])`, [trips.map((trip) => trip.id)]),
    ]);
    const canonicalOffersByTrip = new Map<string, unknown>(
      slugResult.rows.map((row) => [row.sourceTripId as string, record(row.sourceMetadata).canonicalOffers]),
    );
    const rowsByTrip = new Map<string, typeof departureResult.rows>();
    for (const row of departureResult.rows) {
      const entries = rowsByTrip.get(row.sourceTripId) || [];
      entries.push(row);
      rowsByTrip.set(row.sourceTripId, entries);
    }
    const byTrip = new Map(Array.from(rowsByTrip, ([sourceTripId, rows]) => [sourceTripId,
      currentWebsiteDepartureRows(rows).map(row => websiteAvailabilityForResync({
        date: websiteDepartureDateKey(row.startDate),
        status: row.status, seatsLeft: row.seatsLeft,
      }, canonicalOffersByTrip.get(sourceTripId))),
    ]));
    // Sales and «Онцлох» of the dates still ahead and still open (a cancelled or departed row has none).
    const todayKey = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const dealsByTrip = new Map<string, DepartureDeal[]>();
    for (const [sourceTripId, rows] of rowsByTrip) {
      const deals = rows.flatMap((row) => {
        if (["CANCELLED", "DEPARTED"].includes(String(row.status || "").toUpperCase())) return [];
        const date = websiteDepartureDateKey(row.startDate);
        if (!date || date < todayKey) return [];
        const deal = dealFromRow({ ...row, date });
        return deal ? [deal] : [];
      }).sort((a, b) => a.date.localeCompare(b.date));
      if (deals.length) dealsByTrip.set(sourceTripId, deals);
    }
    const slugByTrip = new Map<string, { slug: string; isPublished: boolean; details: Record<string, unknown> }>();
    for (const row of slugResult.rows) {
      if (typeof row.slug === "string" && row.slug.trim()) {
        slugByTrip.set(row.sourceTripId, { slug: row.slug.trim(), isPublished: Boolean(row.isPublished), details: websiteDetailsSnapshot(row) });
      }
    }
    return trips.map((trip) => {
      const slugRow = slugByTrip.get(trip.id);
      const extra = {
        ...trip.extra,
        ...(byTrip.has(trip.id) ? { website_departure_availability: byTrip.get(trip.id) } : {}),
        ...(slugRow ? { website_slug: slugRow.slug, website_published: slugRow.isPublished, website_details: slugRow.details } : {}),
        ...(dealsByTrip.has(trip.id) ? { [DEALS_KEY]: dealsByTrip.get(trip.id) } : {}),
      };
      if (!dealsByTrip.has(trip.id)) delete (extra as Record<string, unknown>)[DEALS_KEY];
      return (byTrip.has(trip.id) || slugRow || dealsByTrip.has(trip.id)) ? { ...trip, extra } : trip;
    });
  } catch {
    console.error("Could not read website departure availability");
    return trips;
  }
}

// The website only draws photos from these hosts (next.config remotePatterns).
// Any other https photo is copied to Cloudinary first, or it shows as a broken image.
const SITE_PHOTO_HOSTS = /^https:\/\/(res\.cloudinary\.com|images\.unsplash\.com)\//;
export function isSitePhotoHost(photo: string): boolean {
  return SITE_PHOTO_HOSTS.test(photo) || isMediaHostUrl(photo);
}

const MAX_REMOTE_PHOTO_BYTES = 12 * 1024 * 1024;

async function uploadToCloudinary(file: string | Blob, hash: string): Promise<string | null> {
  const target = uploadTarget();
  if (!target) return null;
  const timestamp = Math.floor(Date.now() / 1000);
  const publicId = `uudam-connected-trips/${hash}`;
  const signature = signUploadParams({ public_id: publicId, timestamp }, target.apiSecret);
  const form = new FormData();
  form.append("file", file);
  Object.entries({ public_id: publicId, timestamp: String(timestamp), api_key: target.apiKey, signature })
    .forEach(([key, value]) => form.append(key, String(value)));
  const response = await fetch(`${target.uploadOrigin}/v1_1/${target.cloudName}/image/upload`,
    { method: "POST", body: form, signal: AbortSignal.timeout(25000) });
  const body = await response.json().catch(() => ({}));
  return response.ok && typeof body.secure_url === "string" ? body.secure_url : null;
}

/**
 * An outside photo's bytes, fetched through safeFetch: https only, every redirect hop and DNS
 * answer checked against private addresses, 15 s and 12 MB. A refused or dead link is null.
 */
async function downloadRemotePhoto(url: string): Promise<Blob | null> {
  try {
    const response = await safeFetch(url, { timeoutMs: 15000, maxBytes: MAX_REMOTE_PHOTO_BYTES, accept: "image/*" });
    const type = response.contentType.split(";")[0].trim().toLowerCase();
    if (response.status < 200 || response.status >= 300 || !type.startsWith("image/") || response.body.length === 0) return null;
    return new Blob([new Uint8Array(response.body)], { type });
  } catch (error) {
    if (error instanceof SafeFetchError) return null;
    throw error;
  }
}

const DATA_IMAGE = /^data:(image\/(?:png|jpe?g|webp|gif|avif|heic|heif));base64,([a-z0-9+/=\s]+)$/i;

/**
 * One photo on OUR Cloudinary, for the assistant's photo actions: a photo already there is
 * returned as it is; an attached image (data: URL) is uploaded; an outside https link is
 * downloaded through safeFetch (never by an unchecked fetch, never by handing the raw link on)
 * and its bytes uploaded. Same cache as the poster path (connected_trip_assets, keyed by the
 * source). Throws an Error with a plain Mongolian message when the photo cannot be hosted.
 */
export async function hostImage(source: string): Promise<string> {
  const value = String(source || "").trim();
  if (isHostedPhotoUrl(value)) return value;
  if (!uploadTarget()) {
    throw new Error("Зураг байршуулах (Cloudinary) тохиргоо хийгдээгүй байна.");
  }
  const hash = createHash("sha256").update(value).digest("hex");
  const cached = await queryNeon<{ url: string }>("SELECT url FROM connected_trip_assets WHERE hash=$1", [hash]);
  if (cached?.rows[0]?.url && isHostedPhotoUrl(cached.rows[0].url)) return cached.rows[0].url;
  let blob: Blob;
  const inline = value.match(DATA_IMAGE);
  if (inline) {
    const bytes = Buffer.from(inline[2].replace(/\s+/g, ""), "base64");
    if (!bytes.length) throw new Error("Хавсаргасан зураг хоосон байна.");
    if (bytes.length > MAX_REMOTE_PHOTO_BYTES) throw new Error("Зураг 12 MB-аас том байна.");
    blob = new Blob([new Uint8Array(bytes)], { type: inline[1].toLowerCase() });
  } else if (/^https:\/\//i.test(value)) {
    let response: Awaited<ReturnType<typeof safeFetch>>;
    try {
      response = await safeFetch(value, { timeoutMs: 15000, maxBytes: MAX_REMOTE_PHOTO_BYTES, accept: "image/*" });
    } catch (error) {
      if (error instanceof SafeFetchError) throw new Error(`Зургийг татаж чадсангүй: ${error.reason}`);
      throw error;
    }
    const type = response.contentType.split(";")[0].trim().toLowerCase();
    if (response.status < 200 || response.status >= 300) throw new Error("Зургийн холбоос нээгдсэнгүй.");
    if (!type.startsWith("image/") || !response.body.length) throw new Error("Холбоос зураг биш байна.");
    blob = new Blob([new Uint8Array(response.body)], { type });
  } else {
    throw new Error("Зөвхөн https:// зургийн холбоос эсвэл хавсаргасан зураг байршуулна.");
  }
  const url = await uploadToCloudinary(blob, hash).catch(() => null);
  if (!url) throw new Error("Зургийг Cloudinary руу хуулж чадсангүй.");
  await queryNeon("INSERT INTO connected_trip_assets(hash,url) VALUES ($1,$2) ON CONFLICT(hash) DO NOTHING", [hash, url]);
  return url;
}

async function hostedPhoto(photo: string): Promise<string> {
  if (isSitePhotoHost(photo)) return photo;
  const remote = photo.startsWith("https://");
  const hash = createHash("sha256").update(photo).digest("hex");
  const cached = await queryNeon<{ url: string }>("SELECT url FROM connected_trip_assets WHERE hash=$1", [hash]);
  if (cached?.rows[0]) return cached.rows[0].url;
  if (!uploadTarget()) {
    if (remote) return photo;
    throw new Error("Photo hosting is not configured");
  }
  let url: string | null = null;
  try {
    // A web photo: let Cloudinary fetch it; if the source refuses that, download it here and upload the bytes.
    url = await uploadToCloudinary(photo, hash);
    if (!url && remote) {
      const blob = await downloadRemotePhoto(photo);
      if (blob) url = await uploadToCloudinary(blob, hash);
    }
  } catch (error) {
    if (!remote) throw error;
    console.warn("Could not copy an outside photo to Cloudinary:", error instanceof Error ? error.message : error);
  }
  // A dead or refused outside link must never block saving a trip: keep it as it was.
  if (!url) {
    if (remote) return photo;
    throw new Error("Photo upload failed");
  }
  await queryNeon("INSERT INTO connected_trip_assets(hash,url) VALUES ($1,$2) ON CONFLICT(hash) DO NOTHING", [hash, url]);
  return url;
}

export type ContentSnapshot = {
  title: string; summary: string | null; description: string; hotel: string | null;
  included: string[]; excluded: string[]; importantNotes: string[];
};
export function contentSnapshotHash(snapshot: ContentSnapshot): string {
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}
/**
 * A description staff cleared on the website stays cleared. This projection
 * otherwise always fills it, and the chatbot stores both "never written" and
 * "cleared" as "", so falling back to the poster subtitle used to refill every
 * cleared description on the very next sync. No website row yet = fill it.
 */
export function websiteDescription(
  websiteDescriptionNow: unknown, notes: string | null | undefined, subtitle: unknown, routeName: string,
): string {
  if (websiteDescriptionNow !== undefined && websiteDescriptionNow !== null && !String(websiteDescriptionNow).trim()) return "";
  return notes || String(subtitle || routeName);
}
/**
 * Legacy hash-policy helper, retained for compatibility with older callers.
 * The active projection uses mergeWebsiteContent's per-field three-way check.
 * A staff edit on the website only wins when the chatbot side truly has not
 * changed since the last sync (same content hash) — any real chatbot/poster
 * edit (a differing hash) always takes precedence and clears the hold, so a
 * conflict can never lock a trip out of future genuine updates.
 */
export function staffEditHoldsContent(args: {
  hasPriorTrip: boolean; freshHash: string; priorHash: string | null;
  priorUpdatedAt: string | Date | null | undefined; priorLastSyncedAt: string | Date | null | undefined;
}): boolean {
  const { hasPriorTrip, freshHash, priorHash, priorUpdatedAt, priorLastSyncedAt } = args;
  const chatbotContentChanged = !hasPriorTrip || priorHash !== freshHash;
  if (chatbotContentChanged || !priorLastSyncedAt || !priorUpdatedAt) return false;
  return new Date(priorUpdatedAt) > new Date(priorLastSyncedAt);
}

export async function materializePoster(input: unknown) {
  const data = { ...record(input) };
  const photos = posterPhotos(data);
  const urls = new Map<string, string>();
  for (let i = 0; i < photos.length; i += 4) {
    await Promise.all(photos.slice(i, i + 4).map(async photo => urls.set(photo, await hostedPhoto(photo))));
  }
  data.days = records(data.days).map(day => ({ ...day, photo: urls.get(String(day.photo)) || day.photo || null }));
  if (typeof data.hero_image === "string") data.hero_image = urls.get(data.hero_image) || data.hero_image;
  return data;
}

const NOT_HELD = new Set(["id", "createdAt", "updatedAt", "lastSyncedAt", "avgRating", "reviewCount", "salesCount", "weather", "sourceTripId", "slug", "sourceMetadata"]);

/**
 * Website fields with a staff edit the chatbot has not received yet (the
 * website's delivery queue, src/server/tripSyncQueue.ts there). A projection
 * keeps them as they are: preferring the chatbot's value used to wipe such an
 * edit from the website while it waited for delivery. Queue entries from
 * before 2026-10-31 carry a whole-trip baseline instead of named edits.
 */
export function heldWebsiteFields(sourceMetadata: unknown): Set<string> {
  const pending = record(record(sourceMetadata).websiteSyncPending);
  if (typeof pending.id !== "string" || pending.archive === true) return new Set();
  const edits = record(pending.edits);
  if (pending.edits && typeof pending.edits === "object") return new Set(Object.keys(edits));
  const trip = record(pending.trip), previous = record(pending.previousTrip);
  if (!Object.keys(previous).length) return new Set();
  const held = new Set(Object.keys(trip).filter((key) => !NOT_HELD.has(key) && !sameParityValue(trip[key], previous[key])));
  for (const key of ["price_groups", "age_rules", "hotel_profiles", "hotel_links", "canonicalExtraPatch"]) {
    if (!sameParityValue(record(trip.sourceMetadata)[key], record(previous.sourceMetadata)[key])) held.add(`sourceMetadata.${key}`);
  }
  return held;
}

/**
 * The website slug each trip's last delivered sync stored, and whether a later save is
 * still on its way there. A trip the sync never reached is missing from the answer.
 */
export async function websiteSlugsFor(tripIds: string[]): Promise<Record<string, { slug: string | null; pending: boolean }>> {
  const ids = [...new Set(tripIds.filter(Boolean))];
  if (!ids.length) return {};
  const result = await queryNeon<{ trip_id: string; website_slug: string | null; pending: boolean }>(
    "SELECT trip_id, website_slug, revision > synced_revision AS pending FROM trip_website_sync WHERE trip_id = ANY($1::text[])", [ids]);
  return Object.fromEntries((result?.rows || []).map((row) => [row.trip_id, { slug: row.website_slug ? String(row.website_slug) : null, pending: row.pending === true }]));
}

async function upsertWebsiteTrip(client: PoolClient, source: TravelTrip, poster: Record<string, unknown>) {
  // Stable source IDs, not titles, are the identity across both databases.
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [source.id]);
  const prior = (await client.query(`SELECT * FROM "Trip" WHERE "sourceTripId"=$1 FOR UPDATE`, [source.id])).rows[0];
  const id = prior?.id || randomUUID();
  const slug = prior?.slug || newWebsiteTripSlug(source.id);
  const d = duration(source.duration_text);
  // Only photos the website can draw: a source photo that could not be copied to
  // Cloudinary would be a broken image on every page showing the trip.
  const photos = [...new Set([...posterPhotos(poster), ...source.photo_urls])].filter(isSitePhotoHost);
  const previousSnapshot = record(record(prior?.sourceMetadata).connectedSource);
  const now = new Date();
  const previousSource = previousSnapshot.id ? { ...previousSnapshot, extra: record(previousSnapshot.extra), photo_urls: strings(previousSnapshot.photo_urls), departure_dates: strings(previousSnapshot.departure_dates) } as unknown as TravelTrip : null;
  const previousOffering = previousSource ? websiteTripPayload(previousSource, websiteDepartureSchedule(previousSource, now), now) : null;
  const oldDepartures = (await client.query(`SELECT *, "startDate"::text AS "startDate" FROM "Departure" WHERE "tripId"=$1`, [id])).rows;
  const currentDepartures = currentWebsiteDepartureRows(oldDepartures);
  const seatsChanged = !prior || (Object.keys(previousSnapshot).length > 0 &&
    (previousSnapshot.seats_total !== source.seats_total || previousSnapshot.seats_left !== source.seats_left));
  // A draft source can already have a website departure. Publishing it must
  // reopen that departure just like resuming a paused or sold-out source.
  const reopened = Boolean(previousSnapshot.status)
    && previousSnapshot.status !== "active"
    && source.status === "active";
  const liveSource: TravelTrip = { ...source, extra: { ...source.extra,
    website_departure_availability: record(source.extra.partner_sync).source_url
      ? records(source.extra.partner_departure_availability)
      : currentDepartures.map(departure => {
      const availability = websiteAvailabilityForResync({
        date: websiteDepartureDateKey(departure.startDate),
        status: departure.status, seatsLeft: departure.seatsLeft,
      }, record(prior?.sourceMetadata).canonicalOffers);
      return { ...availability,
        // Re-activating a trip reopens closed dates; a date flagged "few seats" stays flagged.
        status: reopened && availability.status !== "ALMOST_FULL" ? "OPEN" : availability.status,
        seatsLeft: departureSeatsAfterTripEdit({
          tripChanged: seatsChanged,
          previousTripSeatsLeft: typeof previousSnapshot.seats_left === "number" ? previousSnapshot.seats_left : null,
          tripSeatsLeft: source.seats_left,
          rowSeatsLeft: availability.seatsLeft,
        }),
      };
    }),
  } };
  const offering = websiteTripPayload(liveSource, websiteDepartureSchedule(source, now), now);
  const hadSourcePhotos = strings(previousSnapshot.photos).length > 0;
  const image = photos[0] || (hadSourcePhotos ? "" : prior?.image || "");
  // The rendered poster first; a brochure staff uploaded when there is no poster PDF.
  // Stored for both brands' sites: always the primary bot's PDF (the secondary site shows its own).
  const pdf = storedPosterPdfUrl(websiteBrochurePdfUrl(source.extra));
  if (!pdf) throw new Error("SITE_URL is required for the shared poster PDF (the trip has no usable uploaded brochure_pdf_url)");
  const marketingBadge = websiteMarketingBadge(source);
  const held = heldWebsiteFields(prior?.sourceMetadata);
  const metadata: Record<string, unknown> = { ...record(prior?.sourceMetadata), ...source.extra,
    price_groups: offering.priceGroups, canonicalOffers: offering.canonicalOffers,
    marketingBadge, connectedSource: { ...source, photos, poster, marketingBadge },
    // Included / own cost / not stated per website day, and the day's meal
    // note: ItineraryDay.meals can only list included meals. A website
    // itinerary edit still on its way here keeps the states it was drawn with.
    ...(held.has("itinerary") ? {} : { itineraryMeals: websiteItineraryMeals(poster.days, source.extra.itinerary_days) }) };
  for (const field of held) {
    if (field.startsWith("sourceMetadata.")) metadata[field.slice("sourceMetadata.".length)] = record(prior?.sourceMetadata)[field.slice("sourceMetadata.".length)];
  }
  // A trip whose dates have all passed keeps its page (owner, 2026-11-22: "the trip stays on the web"): not
  // bookable and not listed, shown as an ended programme with its last date, fares and the group offer
  // (endedTrip.ts websiteEndedProgramme). A re-activated trip drops it. Its old post links no longer 404.
  const endedProgramme = websiteEndedProgramme(source);
  metadata.publicInfoOnly = Boolean(endedProgramme);
  if (endedProgramme) metadata.connectedSource = { ...record(metadata.connectedSource), poster: { ...poster, public_archive: endedProgramme } };
  // Never override a category staff picked by hand — only classify a trip
  // that has none yet (a brand-new sync, or one that predates this feature).
  const categoryId = prior?.categoryId
    ? undefined
    : await classifyTripCategory(client, source).catch(() => null);

  // Website edits first update the canonical chatbot record through the private
  // bridge. This projection is therefore authoritative: a second, stale
  // website representation must not survive as a competing customer fact.
  const contentSnapshot: ContentSnapshot = {
    title: source.route_name,
    summary: typeof source.extra.website_summary === "string" && source.extra.website_summary.trim()
      ? source.extra.website_summary.trim()
      : null,
    description: websiteDescription(prior?.description, source.notes, poster.subtitle, source.route_name),
    hotel: source.hotel || null,
    included: strings(source.extra.included_items), excluded: strings(source.extra.excluded_items),
    importantNotes: strings(source.extra.important_notes),
  };
  const contentHash = contentSnapshotHash(contentSnapshot);
  const sourcePriceFields = websiteExtraDetails({ ...source.extra, age_rules: offering.ageRules, price_groups: offering.priceGroups }, {
    adult: offering.price, child: offering.childPrice, infant: offering.infantPrice,
    currency: source.currency || "MNT",
  });
  const previousExtra = record(previousSnapshot.extra);
  const previousPoster = record(previousSnapshot.poster);
  const baselineContent = record(record(prior?.sourceMetadata).contentSnapshot);
  const fallbackBaseline = {
    title: previousSnapshot.route_name,
    summary: previousExtra.website_summary || null,
    description: previousSnapshot.notes || previousPoster.subtitle || previousSnapshot.route_name,
    hotel: previousSnapshot.hotel || null,
    included: strings(previousExtra.included_items), excluded: strings(previousExtra.excluded_items),
    importantNotes: strings(previousExtra.important_notes),
    image: strings(previousSnapshot.photos)[0] || "",
    extraImages: strings(previousSnapshot.photos).slice(1),
    ...websiteExtraDetails(previousExtra, { adult: previousSnapshot.adult_price as number | null, child: previousSnapshot.child_price as number | null, infant: previousSnapshot.infant_price as number | null, currency: String(previousSnapshot.currency || "MNT") }),
    durationDays: previousExtra.duration_days ?? duration(String(previousSnapshot.duration_text || "")).days,
    durationNights: previousExtra.duration_nights ?? duration(String(previousSnapshot.duration_text || "")).nights,
    price: previousSnapshot.adult_price ?? 0, childPrice: previousSnapshot.child_price ?? null, infantPrice: previousSnapshot.infant_price ?? null,
    currency: previousSnapshot.currency || "MNT", foodIncluded: previousSnapshot.has_food ?? null, departureRule: previousExtra.departure_rule || null,
  };
  const proposedContent = { ...contentSnapshot, image,
    extraImages: photos.length || hadSourcePhotos ? photos.filter(p => p !== image) : prior?.extraImages || [],
    ...sourcePriceFields,
    durationDays: source.extra.duration_days ?? d.days, durationNights: source.extra.duration_nights ?? d.nights,
    price: offering.price ?? 0, childPrice: offering.childPrice, infantPrice: offering.infantPrice,
    currency: source.currency || "MNT", foodIncluded: source.has_food, departureRule: source.extra.departure_rule || null,
  };
  const mergedContent = prior ? mergeWebsiteContent(prior, { ...fallbackBaseline, ...baselineContent }, proposedContent, { preferIncoming: true, hold: held }) : { data: proposedContent, conflicts: [] };
  // Transport tags the new-trip review wrote into the patch for the projection
  // are not a manual override: they follow transport_type like any filled
  // field. Until a sync has stored its own transport baseline, that patch
  // value is what the projection last put on the website.
  const patch = record(source.extra.website_details_patch);
  const patchTransport = projectedPatchTransport(record(patch.values).transport,
    [source.extra.transport_type, previousExtra.transport_type], record(prior?.sourceMetadata).projectedPatchTransport);
  const manualPatch = patchTransport
    ? { ...patch, values: Object.fromEntries(Object.entries(record(patch.values)).filter(([key]) => key !== "transport")) }
    : patch;
  const details = applyWebsiteDetailsPatch(prior, manualPatch);
  // Booking terms, transport, destinations and the solo supplement: staff type
  // these on the website too and it never sends them back, so the chatbot's
  // value fills an empty field or one it wrote itself, never a website edit.
  // A field the admin's own website_details_patch sets is that patch's; once
  // the patch stops naming it, the value it wrote is a website edit (kept).
  const filledProposal = websiteFilledFields(source, offering.priceGroups);
  const filledBaseline = patchTransport && !("transport" in baselineContent) ? { ...baselineContent, transport: patchTransport } : baselineContent;
  const filled = fillWebsiteFields(prior, filledBaseline, filledProposal, {
    hold: held, skip: new Set(Object.keys(record(manualPatch.values))),
    quiet: WEBSITE_FILLED_QUIET, cleared: WEBSITE_FILLED_CLEARED,
  });
  // The stored patch keeps that transport until staff save website details
  // again; remembering it keeps it the projection's after transport_type moves on.
  if (patchTransport) metadata.projectedPatchTransport = patchTransport;
  else delete metadata.projectedPatchTransport;
  const newConflicts = [...mergedContent.conflicts, ...filled.conflicts, ...details.conflicts];
  // Conflicts describe the current three-way merge only. Keeping historical
  // conflicts here made an already-resolved trip look permanently divergent.
  const allConflicts = newConflicts.filter((conflict, index, entries) =>
    entries.findIndex(entry => sameParityValue(entry, conflict)) === index,
  );
  const contentFields = mergedContent.data;
  const data: Record<string, unknown> = {
    ...contentFields,
    ...filled.data,
    ...(categoryId !== undefined ? { categoryId } : {}),
    brochurePdfUrl: pdf,
    ...details.data,
    // The filled fields' proposal is the next sync's "did anyone edit it there"
    // baseline — also for a held or patch-set field, whose website value is
    // then a website edit, never something the next sync may overwrite.
    sourceMetadata: JSON.stringify({ ...metadata, contentHash, contentSnapshot: { ...proposedContent, ...filledProposal }, contentConflicts: allConflicts }),
    // "paused" behaves exactly like sold_out here: visible, just not
    // bookable — the trip stays on the site so customers can still ask
    // about it, but every departure below reads as closed, not open.
    // A trip without a date stays listed when staff keep it published (websiteListsTrip).
    isPublished: websiteListsTrip(source, prior),
  };
  if (prior) for (const field of held) if (field in data && field !== "sourceMetadata" && field in prior) data[field] = prior[field];
  // Timestamps come from the database clock. A JS Date bound to these
  // timestamp-without-time-zone columns is written in the process's local
  // zone, which put lastSyncedAt 8 hours ahead whenever a sync ran from a
  // machine on Ulaanbaatar time.
  if (prior) {
    const entries = Object.entries(data);
    await client.query(`UPDATE "Trip" SET ${entries.map(([key], i) => `"${key}"=$${i + 2}${["sourceMetadata", "hotelMedia", "travelerMedia"].includes(key) ? "::jsonb" : ""}`).join(",")}, "lastSyncedAt"=NOW(), "updatedAt"=NOW() WHERE id=$1`,
      [id, ...entries.map(([key, value]) => ["hotelMedia", "travelerMedia"].includes(key) ? JSON.stringify(value) : value)]);
  } else {
    const entries = Object.entries({ id, slug, sourceTripId: source.id, ...data, isFeatured: false });
    await client.query(`INSERT INTO "Trip" (${entries.map(([key]) => `"${key}"`).join(",")},"lastSyncedAt")
      VALUES (${entries.map(([key], i) => `$${i + 1}${["sourceMetadata", "hotelMedia", "travelerMedia"].includes(key) ? "::jsonb" : ""}`).join(",")},NOW())`, entries.map(([key, value]) => ["hotelMedia", "travelerMedia"].includes(key) ? JSON.stringify(value) : value));
  }
  // A website itinerary edit still on its way to the chatbot keeps its days.
  if (!held.has("itinerary")) {
    const days = records(poster.days);
    const oldDays = (await client.query(`SELECT * FROM "ItineraryDay" WHERE "tripId"=$1 AND "dayNumber">0`, [id])).rows;
    const previousDays = records(previousPoster.days);
    const dayNumbers: number[] = [];
    for (const [i, day] of days.entries()) {
      // Photos are an independent gallery; photo-only slots are not itinerary days.
      if (!day.route && !day.summary && !day.hotel) continue;
      const number = Number(day.day) || i + 1;
      if (dayNumbers.includes(number)) throw new Error("Duplicate itinerary day numbers require review");
      dayNumbers.push(number);
      const previousDay = previousDays.find((entry, index) => (Number(entry.day) || index + 1) === number);
      if (prior && previousDay && sameParityValue(previousDay, day)) continue;
      // Only meals the program says are included are listed; a meal it does not
      // mention stays unlisted and its "not stated" lives in itineraryMeals.
      const dayFields = { title: String(day.route || `${number}-р өдөр`), description: day.summary || null, accommodation: day.hotel || null,
        meals: websiteDayMeals(day.meals), image: typeof day.photo === "string" && isSitePhotoHost(day.photo) ? day.photo : null };
      const oldDay = oldDays.find((entry) => entry.dayNumber === number);
      if (oldDay) {
        const baseline = { title: previousDay?.route, description: previousDay?.summary || null, accommodation: previousDay?.hotel || null,
          meals: websiteDayMeals(previousDay?.meals), image: previousDay?.photo || null };
        const result = mergeWebsiteContent(oldDay, baseline, dayFields, { preferIncoming: true });
        const entries = Object.entries(result.data);
        if (entries.length) await client.query(`UPDATE "ItineraryDay" SET ${entries.map(([key], index) => `"${key}"=$${index + 2}`).join(",")} WHERE id=$1`, [oldDay.id, ...entries.map(([, value]) => value)]);
        for (const conflict of result.conflicts) {
          const entry = { ...conflict, field: `itinerary.${number}.${conflict.field}` };
          newConflicts.push(entry);
          if (!allConflicts.some((saved) => sameParityValue(saved, entry))) allConflicts.push(entry);
        }
      } else await client.query(`INSERT INTO "ItineraryDay" (id,"tripId","dayNumber",title,description,accommodation,meals,image)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [randomUUID(), id, number, dayFields.title, dayFields.description, dayFields.accommodation, dayFields.meals, dayFields.image]);
    }
    // Only archive removed source days when the website has no independent edits.
    let archiveDayNumber = Math.min(0, Number((await client.query(`SELECT MIN("dayNumber") AS minimum FROM "ItineraryDay" WHERE "tripId"=$1`, [id])).rows[0]?.minimum) || 0) - 1;
    for (const [index, previousDay] of previousDays.entries()) {
      const number = Number(previousDay.day) || index + 1;
      if (dayNumbers.includes(number)) continue;
      const oldDay = oldDays.find((entry) => entry.dayNumber === number);
      if (!oldDay) continue;
      const baseline = { title: String(previousDay.route || `${number}-р өдөр`), description: previousDay.summary || null, accommodation: previousDay.hotel || null,
        meals: websiteDayMeals(previousDay.meals), image: previousDay.photo || null };
      if (!mergeWebsiteContent(oldDay, baseline, baseline).conflicts.length) {
        await client.query(`UPDATE "ItineraryDay" SET "dayNumber"=$2 WHERE id=$1`, [oldDay.id, archiveDayNumber--]);
      } else {
        const entry = { field: `itinerary.${number}.removed`, website: oldDay, chatbot: null, base: baseline };
        newConflicts.push(entry);
        if (!allConflicts.some((saved) => sameParityValue(saved, entry))) allConflicts.push(entry);
      }
    }
  }
  // Same for departures: a queued website date or fare edit is not undone here.
  if (!held.has("departures")) {
    const keep: string[] = [];
    for (const dep of offering.departures) {
      const old = currentDepartures.find(row => websiteDepartureDateKey(row.startDate) === dep.start.slice(0, 10));
      const depId = old?.id || randomUUID();
      keep.push(depId);
      const status = dep.status;
      if (old) {
        const previousDeparture = previousOffering?.departures.find((entry) => entry.start.slice(0, 10) === dep.start.slice(0, 10));
        const protectedFares = mergeWebsiteContent(old, {
          price: previousDeparture?.price ?? null, childPrice: previousDeparture?.childPrice ?? null, infantPrice: previousDeparture?.infantPrice ?? null,
          label: previousDeparture?.label ?? null, endDate: previousDeparture?.end ?? null,
        }, { price: dep.price ?? null, childPrice: dep.childPrice ?? null, infantPrice: dep.infantPrice ?? null, label: dep.label, endDate: dep.end }, { preferIncoming: true });
        for (const conflict of protectedFares.conflicts) {
          const entry = { ...conflict, field: `departure.${dep.start.slice(0, 10)}.${conflict.field}` };
          newConflicts.push(entry);
          if (!allConflicts.some((saved) => sameParityValue(saved, entry))) allConflicts.push(entry);
        }
        await client.query(`UPDATE "Departure" SET label=$2,"endDate"=$3,status=$4::"DepartureStatus",
          "seatsTotal"=$5,"seatsLeft"=$6,price=$7,"childPrice"=$8,"infantPrice"=$9 WHERE id=$1`,
          [depId, "label" in protectedFares.data ? protectedFares.data.label : old.label, "endDate" in protectedFares.data ? protectedFares.data.endDate : old.endDate, status,
          seatsChanged ? source.seats_total : old.seatsTotal, dep.seatsLeft,
          "price" in protectedFares.data ? protectedFares.data.price : old.price,
          "childPrice" in protectedFares.data ? protectedFares.data.childPrice : old.childPrice,
          "infantPrice" in protectedFares.data ? protectedFares.data.infantPrice : old.infantPrice]);
      } else {
        await client.query(`INSERT INTO "Departure" (id,"tripId",label,"startDate","endDate","seatsTotal","seatsLeft",price,"childPrice","infantPrice",status)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::"DepartureStatus")`,
          [depId,id,dep.label,dep.start,dep.end,source.seats_total,dep.seatsLeft,
          dep.price ?? null, dep.childPrice ?? null, dep.infantPrice ?? null,status]);
      }
    }
    // Keep records referenced by bookings, but close removed dates to new bookings.
    await client.query(`UPDATE "Departure" SET status='CANCELLED' WHERE "tripId"=$1 AND NOT(id=ANY($2::text[]))`, [id, keep]);
  }
  await client.query(`UPDATE "Trip" SET "sourceMetadata"=jsonb_set("sourceMetadata",'{contentConflicts}',$2::jsonb) WHERE id=$1`, [id, JSON.stringify(allConflicts)]);
  return { id, slug, contentConflict: newConflicts.length > 0 };
}

export type DateSeatState = "open" | "low" | "full";

/**
 * Sets ONE departure date's seat state straight on the website's departure row
 * (the row both admins, the website and the bot read), so it is true everywhere
 * at once. "low" is the status ALMOST_FULL: still bookable, shown as few seats
 * on that date only. Returns false when the trip has no such live departure.
 */
export async function setDepartureSeatState(sourceTripId: string, date: string, state: DateSeatState): Promise<boolean> {
  return (await changeDepartureState(sourceTripId, date, state)).rows.length > 0;
}

/** The website status each assistant date state writes. */
export const DEPARTURE_STATUS_OF: Record<DepartureDateState, string> = { open: "OPEN", low: "ALMOST_FULL", full: "SOLD_OUT", paused: "PAUSED" };

/** One website departure row as it was before a change and as the change left it. */
export type DepartureStateRow = { id: string; status: string; seatsLeft: number | null; after_status: string; after_seats_left: number | null; date?: string };
export type DepartureStateChange = { slug: string | null; rows: DepartureStateRow[] };
/** One website departure row as it is now (raw status, PAUSED included). */
export type DepartureRowState = { id: string; date: string; status: string; seatsLeft: number | null };

/**
 * Every website departure row of one chatbot trip, raw (the status the row holds, not the
 * availability overlay's reading of it). Read before and after a trip-level status change
 * (archive, cancel, pause) so its rollback can put each date back: re-activating a trip in the
 * projection reopens every closed date (upsertWebsiteTrip), which on its own would turn a date
 * that was sold out or paused before the change into a bookable one.
 */
export async function readDepartureRows(sourceTripId: string): Promise<{ slug: string | null; rows: DepartureRowState[] }> {
  const result = await bookingPool().query<{ id: string; date: string; status: string; seats_left: number | null; slug: string | null }>(
    `SELECT d.id, to_char((d."startDate" + interval '8 hours')::date, 'YYYY-MM-DD') AS date, d.status::text AS status,
            d."seatsLeft" AS seats_left, t.slug
       FROM "Departure" d JOIN "Trip" t ON d."tripId"=t.id
      WHERE t."sourceTripId"=$1
      ORDER BY d."startDate", d.id`,
    [sourceTripId],
  );
  return {
    slug: result.rows[0]?.slug ? String(result.rows[0].slug) : null,
    rows: result.rows.map((row) => ({ id: String(row.id), date: String(row.date), status: String(row.status), seatsLeft: row.seats_left ?? null })),
  };
}

/** True while the trip's latest save has not reached the website yet (its projection is queued). */
export async function websiteSyncPending(tripId: string): Promise<boolean> {
  const result = await queryNeon<{ pending: boolean }>("SELECT revision > synced_revision AS pending FROM trip_website_sync WHERE trip_id=$1", [tripId]);
  return result?.rows[0]?.pending === true;
}

/**
 * Sets one departure day's status (OPEN / ALMOST_FULL / SOLD_OUT / PAUSED) and returns every
 * row it changed with its RAW earlier status and seat count, read in the same statement, so a
 * rollback can put back exactly what was there (PAUSED included, which the availability
 * overlay used to read as "open"). Reopening clears a stale zero seat count, as before.
 */
export async function changeDepartureState(
  sourceTripId: string,
  date: string,
  state: DepartureDateState | null,
  /** The day's own seat count (2026-11-27): a number sets it, null clears it, undefined leaves it. */
  seats?: number | null,
): Promise<DepartureStateChange> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { slug: null, rows: [] };
  if (state === null ? seats === undefined : !(state in DEPARTURE_STATUS_OF)) return { slug: null, rows: [] };
  if (typeof seats === "number" && (!Number.isInteger(seats) || seats < 0 || seats > MAX_DATE_SEATS)) return { slug: null, rows: [] };
  const status = state === null ? null : DEPARTURE_STATUS_OF[state];
  const result = await bookingPool().query<{ id: string; status: string; seats_left: number | null; slug: string | null; after_status: string; after_seats_left: number | null }>(
    `WITH target AS (
       SELECT d.id, d.status::text AS status, d."seatsLeft" AS seats_left, t.slug
         FROM "Departure" d JOIN "Trip" t ON d."tripId"=t.id
        WHERE t."sourceTripId"=$1
          AND (d."startDate" + interval '8 hours')::date = $2::date
          AND d.status NOT IN ('CANCELLED','DEPARTED')
        FOR UPDATE OF d
     ), changed AS (
       UPDATE "Departure" d SET
         -- a state is set as asked; a count alone decides it: none left = sold out, seats on a sold-out date reopen it
         -- (a few-seats flag and a pause stay as staff set them)
         status=CASE WHEN $3::text IS NOT NULL THEN $3::"DepartureStatus"
                     WHEN $4::int = 0 THEN 'SOLD_OUT'::"DepartureStatus"
                     WHEN $4::int > 0 AND d.status='SOLD_OUT' THEN 'OPEN'::"DepartureStatus"
                     ELSE d.status END,
         -- a stale zero count would keep a reopened date sold out
         "seatsLeft"=CASE WHEN $5::boolean THEN $4::int
                          WHEN $3::text IN ('OPEN','ALMOST_FULL') AND d."seatsLeft"=0 THEN NULL
                          ELSE d."seatsLeft" END
         FROM target WHERE d.id=target.id
       RETURNING d.id, d.status::text AS after_status, d."seatsLeft" AS after_seats_left
     )
     SELECT target.id, target.status, target.seats_left, target.slug, changed.after_status, changed.after_seats_left
       FROM target JOIN changed ON changed.id=target.id`,
    [sourceTripId, date, status, seats === undefined ? null : seats, seats !== undefined],
  );
  const rows = result.rows.map((row) => ({
    id: String(row.id), status: String(row.status), seatsLeft: row.seats_left ?? null,
    after_status: String(row.after_status), after_seats_left: row.after_seats_left ?? null,
  }));
  if (rows.length) await resendTripPriceRows([sourceTripId]);
  return { slug: result.rows[0]?.slug ? String(result.rows[0].slug) : null, rows };
}

/**
 * The website keeps a copy of each date's seat state inside the trip's price rows, written when the trip is sent.
 * A seat change made on the date row alone left that copy behind: 1/28 set back to «Нээлттэй» still read
 * «Дүүрсэн» and «Үнэ лавлах» in the page's price table (2026-11-23). The trip is sent again after every change.
 */
async function resendTripPriceRows(sourceTripIds: string[]): Promise<void> {
  const ids = [...new Set(sourceTripIds.filter(Boolean))];
  if (!ids.length) return;
  try {
    await queryNeon(`UPDATE trip_website_sync SET revision=revision+1, updated_at=NOW(), last_error=NULL WHERE trip_id=ANY($1::text[])`, [ids]);
    const work = Promise.all(ids.map((id) => flushWebsiteSync(id, 1))).then(() => undefined, () => undefined);
    try { waitUntil(work); } catch { void work; }
  } catch (error) {
    logWarn("website_seat_resend_failed", { error: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
  }
}

/** One date's sale fares and «Онцлох», as a departure row holds them (null = none). */
export type DepartureDealValues = { salePrice: number | null; saleChildPrice: number | null; isFeatured: boolean };
/** A website departure row's sale/«Онцлох» before and after a change, and its regular fares. */
export type DepartureDealRow = { id: string; date: string; before: DepartureDealValues; after: DepartureDealValues; regularAdult: number | null; regularChild: number | null };
export type DepartureDealChange = { slug: string | null; rows: DepartureDealRow[] };

function dealValues(row: { sale_price: number | null; sale_child_price: number | null; is_featured: boolean | null }): DepartureDealValues {
  return { salePrice: row.sale_price ?? null, saleChildPrice: row.sale_child_price ?? null, isFeatured: row.is_featured === true };
}

/**
 * Sets ONE departure date's sale fares and/or «Онцлох» straight on the website's departure row
 * (departureDeals.ts). A field left undefined keeps its value; null clears it. Returns every row it
 * changed with the values before and after, read in the same statement, so the assistant can undo it.
 */
export async function changeDepartureDeal(
  sourceTripId: string,
  date: string,
  patch: { salePrice?: number | null; saleChildPrice?: number | null; isFeatured?: boolean },
): Promise<DepartureDealChange> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { slug: null, rows: [] };
  const fare = (value: number | null | undefined) => (value === undefined ? undefined : value === null ? null : Math.round(value));
  const salePrice = fare(patch.salePrice);
  const saleChildPrice = fare(patch.saleChildPrice);
  const result = await bookingPool().query<{
    id: string; date: string; slug: string | null; regular_adult: number | null; regular_child: number | null;
    sale_price: number | null; sale_child_price: number | null; is_featured: boolean | null;
    after_sale_price: number | null; after_sale_child_price: number | null; after_is_featured: boolean | null;
  }>(
    `WITH target AS (
       SELECT d.id, to_char((d."startDate" + interval '8 hours')::date, 'YYYY-MM-DD') AS date, t.slug,
              COALESCE(d.price, t.price) AS regular_adult, COALESCE(d."childPrice", t."childPrice") AS regular_child,
              d."salePrice" AS sale_price, d."saleChildPrice" AS sale_child_price, d."isFeatured" AS is_featured
         FROM "Departure" d JOIN "Trip" t ON d."tripId"=t.id
        WHERE t."sourceTripId"=$1
          AND (d."startDate" + interval '8 hours')::date = $2::date
          AND d.status NOT IN ('CANCELLED','DEPARTED')
        FOR UPDATE OF d
     ), changed AS (
       UPDATE "Departure" d SET
         "salePrice"=CASE WHEN $3::boolean THEN $4::double precision ELSE d."salePrice" END,
         "saleChildPrice"=CASE WHEN $5::boolean THEN $6::double precision ELSE d."saleChildPrice" END,
         "isFeatured"=CASE WHEN $7::boolean THEN $8::boolean ELSE d."isFeatured" END
         FROM target WHERE d.id=target.id
       RETURNING d.id, d."salePrice" AS after_sale_price, d."saleChildPrice" AS after_sale_child_price, d."isFeatured" AS after_is_featured
     )
     SELECT target.*, changed.after_sale_price, changed.after_sale_child_price, changed.after_is_featured
       FROM target JOIN changed ON changed.id=target.id`,
    [sourceTripId, date,
      salePrice !== undefined, salePrice ?? null,
      saleChildPrice !== undefined, saleChildPrice ?? null,
      patch.isFeatured !== undefined, patch.isFeatured ?? false],
  );
  const rows = result.rows.map((row) => ({
    id: String(row.id),
    date: String(row.date),
    before: dealValues(row),
    after: dealValues({ sale_price: row.after_sale_price, sale_child_price: row.after_sale_child_price, is_featured: row.after_is_featured }),
    regularAdult: row.regular_adult ?? null,
    regularChild: row.regular_child ?? null,
  }));
  return { slug: result.rows[0]?.slug ? String(result.rows[0].slug) : null, rows };
}

/** Every upcoming live departure date of a trip with its regular fares and sale/«Онцлох» (the admin's date rows). */
export async function readTripDepartureDeals(sourceTripId: string): Promise<Array<Omit<DepartureDealRow, "after" | "id">>> {
  const result = await bookingPool().query<{ date: string; regular_adult: number | null; regular_child: number | null; sale_price: number | null; sale_child_price: number | null; is_featured: boolean | null }>(
    `SELECT DISTINCT ON ((d."startDate" + interval '8 hours')::date)
            to_char((d."startDate" + interval '8 hours')::date, 'YYYY-MM-DD') AS date,
            COALESCE(d.price, t.price) AS regular_adult, COALESCE(d."childPrice", t."childPrice") AS regular_child,
            d."salePrice" AS sale_price, d."saleChildPrice" AS sale_child_price, d."isFeatured" AS is_featured
       FROM "Departure" d JOIN "Trip" t ON d."tripId"=t.id
      WHERE t."sourceTripId"=$1 AND d.status NOT IN ('CANCELLED','DEPARTED')
        AND (d."startDate" + interval '8 hours')::date >= (now() + interval '8 hours')::date
      ORDER BY (d."startDate" + interval '8 hours')::date, d.id`,
    [sourceTripId],
  );
  return result.rows.map((row) => ({ date: String(row.date), before: dealValues(row), regularAdult: row.regular_adult ?? null, regularChild: row.regular_child ?? null }));
}

/** One live departure date's regular fares and current sale/«Онцлох», or null when the website has no such date. */
export async function readDepartureDeal(sourceTripId: string, date: string): Promise<Omit<DepartureDealRow, "after"> | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const result = await bookingPool().query<{ id: string; date: string; regular_adult: number | null; regular_child: number | null; sale_price: number | null; sale_child_price: number | null; is_featured: boolean | null }>(
    `SELECT d.id, to_char((d."startDate" + interval '8 hours')::date, 'YYYY-MM-DD') AS date,
            COALESCE(d.price, t.price) AS regular_adult, COALESCE(d."childPrice", t."childPrice") AS regular_child,
            d."salePrice" AS sale_price, d."saleChildPrice" AS sale_child_price, d."isFeatured" AS is_featured
       FROM "Departure" d JOIN "Trip" t ON d."tripId"=t.id
      WHERE t."sourceTripId"=$1 AND (d."startDate" + interval '8 hours')::date = $2::date
        AND d.status NOT IN ('CANCELLED','DEPARTED')
      ORDER BY d."startDate", d.id LIMIT 1`,
    [sourceTripId, date],
  );
  const row = result.rows[0];
  return row ? { id: String(row.id), date: String(row.date), before: dealValues(row), regularAdult: row.regular_adult ?? null, regularChild: row.regular_child ?? null } : null;
}

/**
 * Puts the sale/«Онцлох» of departure rows back to what an assistant change found, but only while
 * every row still holds what that change wrote: a date edited since is left alone and reported.
 */
export async function restoreDepartureDeals(rows: DepartureDealRow[]): Promise<{ restored: number; changedSince: string[] }> {
  if (!rows.length) return { restored: 0, changedSince: [] };
  const client = await bookingPool().connect();
  const same = (a: DepartureDealValues, b: DepartureDealValues) =>
    a.salePrice === b.salePrice && a.saleChildPrice === b.saleChildPrice && a.isFeatured === b.isFeatured;
  try {
    await client.query("BEGIN");
    const current = await client.query<{ id: string; sale_price: number | null; sale_child_price: number | null; is_featured: boolean | null }>(
      `SELECT id, "salePrice" AS sale_price, "saleChildPrice" AS sale_child_price, "isFeatured" AS is_featured FROM "Departure" WHERE id=ANY($1::text[]) FOR UPDATE`,
      [rows.map((row) => row.id)]);
    const now = new Map(current.rows.map((row) => [String(row.id), dealValues(row)]));
    if (rows.every((row) => now.has(row.id) && same(now.get(row.id)!, row.before))) {
      await client.query("ROLLBACK");
      return { restored: 0, changedSince: [] };
    }
    const changedSince = rows.filter((row) => !now.has(row.id) || !same(now.get(row.id)!, row.after)).map((row) => row.id);
    if (changedSince.length) {
      await client.query("ROLLBACK");
      return { restored: 0, changedSince };
    }
    for (const row of rows) {
      await client.query(`UPDATE "Departure" SET "salePrice"=$2,"saleChildPrice"=$3,"isFeatured"=$4 WHERE id=$1`,
        [row.id, row.before.salePrice, row.before.saleChildPrice, row.before.isFeatured]);
    }
    await client.query("COMMIT");
    return { restored: rows.length, changedSince: [] };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Puts departure rows back to the status and seat count recorded before an assistant change,
 * but only while every row still has the status that change gave it: a date staff (or the
 * website) changed since is left alone and reported, never overwritten.
 */
export async function restoreDepartureRows(rows: DepartureStateRow[]): Promise<{ restored: number; changedSince: string[] }> {
  if (!rows.length) return { restored: 0, changedSince: [] };
  const client = await bookingPool().connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{ id: string; status: string; seats_left: number | null }>(
      `SELECT id, status::text AS status, "seatsLeft" AS seats_left FROM "Departure" WHERE id=ANY($1::text[]) FOR UPDATE`, [rows.map((row) => row.id)]);
    const now = new Map(current.rows.map((row) => [String(row.id), { status: String(row.status), seatsLeft: row.seats_left ?? null }]));
    // Every row already back where it was (a rollback run a second time): nothing to write.
    if (rows.every((row) => now.get(row.id)?.status === row.status && now.get(row.id)?.seatsLeft === row.seatsLeft)) {
      await client.query("ROLLBACK");
      return { restored: 0, changedSince: [] };
    }
    // A row gone, or with a status or seat count other than the change left, was edited since.
    const changedSince = rows.filter((row) => {
      const live = now.get(row.id);
      return !live || live.status !== row.after_status || live.seatsLeft !== row.after_seats_left;
    }).map((row) => row.id);
    if (changedSince.length) {
      await client.query("ROLLBACK");
      return { restored: 0, changedSince };
    }
    for (const row of rows) {
      await client.query(`UPDATE "Departure" SET status=$2::"DepartureStatus","seatsLeft"=$3 WHERE id=$1`, [row.id, row.status, row.seatsLeft]);
    }
    const trips = await client.query<{ source: string | null }>(`SELECT DISTINCT t."sourceTripId" AS source FROM "Departure" d JOIN "Trip" t ON d."tripId"=t.id WHERE d.id=ANY($1::text[])`, [rows.map((row) => row.id)]);
    await client.query("COMMIT");
    await resendTripPriceRows(trips.rows.map((row) => String(row.source || "")));
    return { restored: rows.length, changedSince: [] };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Nightly: every trip whose website prices differ from what a sync would write today is queued to be sent again. */
export async function queueDriftedWebsitePrices(now = new Date()): Promise<string[]> {
  if (isSecondaryBrand() || !process.env.BOOKING_DATABASE_URL) return [];
  await ensureConnectedTripSchema();
  // With the website's sold-out dates applied, as a sync reads them: the «from» price is the cheapest date on sale.
  const trips = await withWebsiteDepartureAvailability(await withNeonClient(async db => (await db.query(
    `SELECT * FROM travel_trip_entries WHERE status IN ('active','sold_out','paused')`)).rows as TravelTrip[]) || []);
  const ids = trips.map(trip => trip.id);
  const sites = (await bookingPool().query<WebsitePrices & { source: string }>(
    `SELECT "sourceTripId" AS source, price, "childPrice", "infantPrice" FROM "Trip" WHERE "sourceTripId"=ANY($1::text[])`, [ids])).rows;
  const dates = (await bookingPool().query<WebsiteDatePrices & { source: string }>(
    `SELECT t."sourceTripId" AS source, d."startDate"::text AS "startDate", d.price, d."childPrice", d."infantPrice", d.status::text AS status
       FROM "Departure" d JOIN "Trip" t ON t.id = d."tripId"
      WHERE t."sourceTripId"=ANY($1::text[]) AND d."startDate" >= CURRENT_DATE - INTERVAL '2 days'`, [ids])).rows;
  const drifted = trips.filter(trip => {
    const site = sites.find(row => row.source === trip.id);
    if (!site) return false;
    try { return websitePricesDiffer(trip, site, dates.filter(row => row.source === trip.id), now); }
    catch (error) {
      logWarn("website_price_check_failed", { tripId: trip.id, error: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
      return false;
    }
  }).map(trip => trip.id);
  if (drifted.length) {
    await queryNeon(`UPDATE trip_website_sync SET revision=revision+1, updated_at=NOW(), last_error=NULL WHERE trip_id=ANY($1::text[])`, [drifted]);
  }
  return drifted;
}

export async function flushWebsiteSync(tripId?: string, limit = 5) {
  // Only the primary brand writes the website (brand.ts); a secondary leaves its queue alone.
  if (isSecondaryBrand() && !inBrandAdminMode()) return { processed: 0 };
  // A deployment without the optional website connection keeps its durable
  // events pending until configured; it must not turn them all into errors.
  if (!process.env.BOOKING_DATABASE_URL) return { processed: 0 };
  await ensureConnectedTripSchema();
  let processed = 0;
  const visited = new Set<string>();
  const changedSlugs: string[] = [];
  const deadline = Date.now() + 40000;
  for (let i = 0; i < limit; i++) {
    if (Date.now() >= deadline) break;
    const attempted = await withNeonClient(async sourceDb => {
      await sourceDb.query("BEGIN");
      let job: { trip_id: string; revision: string } | undefined;
      try {
        const candidate = (await sourceDb.query(`SELECT trip_id FROM trip_website_sync
          WHERE revision > synced_revision AND ($1::text IS NULL OR trip_id=$1)
            AND NOT(trip_id=ANY($2::text[]))
          ORDER BY updated_at,trip_id LIMIT 1`, [tripId || null, [...visited]])).rows[0];
        if (!candidate) { await sourceDb.query("COMMIT"); return null; }
        // One attempt per trip per batch: a busy or failing oldest trip must
        // leave the remaining budget available to unrelated queued changes.
        visited.add(candidate.trip_id);
        // Match the canonical save lock order before locking the delivery row.
        const locked = (await sourceDb.query("SELECT pg_try_advisory_xact_lock(hashtext($1)) AS locked", [candidate.trip_id])).rows[0]?.locked;
        if (!locked) { await sourceDb.query("ROLLBACK"); return false; }
        job = (await sourceDb.query(`SELECT * FROM trip_website_sync
          WHERE trip_id=$1 AND revision>synced_revision FOR UPDATE SKIP LOCKED`, [candidate.trip_id])).rows[0];
        if (!job) { await sourceDb.query("COMMIT"); return false; }
        const sourceTripId = job.trip_id;
        const source = (await sourceDb.query(`SELECT * FROM travel_trip_entries WHERE id=$1`, [job.trip_id])).rows[0] as TravelTrip | undefined;
        const sharedDatabase = sameDatabase(getEnv().neonDatabaseUrl, process.env.BOOKING_DATABASE_URL);
        const target = sharedDatabase ? sourceDb : await bookingPool().connect();
        let linked: { id: string; slug: string; contentConflict: boolean } | undefined;
        try {
          await websiteProjectionTransaction(target, sharedDatabase, async client => {
            if (source) {
              const p = (await sourceDb.query(`SELECT data FROM poster_trips WHERE id=$1`, [source.extra.poster_trip_id])).rows[0];
              if (!p) throw new Error("Connected poster is missing");
              linked = await upsertWebsiteTrip(client, source, await materializePoster(p.data));
            } else {
              await client.query(`UPDATE "Trip" SET "isPublished"=false,"updatedAt"=NOW() WHERE "sourceTripId"=$1`, [sourceTripId]);
            }
          });
        } finally { if (!sharedDatabase) target.release(); }
        await sourceDb.query(`UPDATE trip_website_sync SET synced_revision=$2,synced_at=NOW(),last_error=NULL,
          website_trip_id=$3,website_slug=$4,content_conflict=$5 WHERE trip_id=$1`,
          [job.trip_id,job.revision,linked?.id || null,linked?.slug || null,linked?.contentConflict || false]);
        await sourceDb.query("COMMIT");
        if (linked?.slug) changedSlugs.push(linked.slug);
        return true;
      } catch (error) {
        await sourceDb.query("ROLLBACK");
        // Rollback releases the row/advisory locks. Another save or worker may
        // already have replaced or delivered this revision before we log its failure.
        if (job) await queryNeon(`UPDATE trip_website_sync SET attempts=attempts+1,last_error=$2,updated_at=NOW()
          WHERE trip_id=$1 AND revision=$3 AND revision>synced_revision`,
          [job.trip_id, error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/\S+/g, "[database]").slice(0, 300) : "Website sync failed", job.revision]);
        return false;
      }
    });
    if (attempted === null) break;
    if (attempted) processed++;
  }
  await notifyWebsiteTripsChanged(changedSlugs);
  // A trip changed: the corporate catalogue PDF is rebuilt now, not hours later on GitHub's schedule (catalogue/send.ts).
  if (processed > 0) await (await import("./catalogue/send")).requestCatalogueRefreshSoon().catch(() => undefined);
  // Its pictures for customers are drawn now, not while the first customer waits (tripCards/warm.ts).
  if (processed > 0) (await import("./tripCards/warm")).warmTripCardsSoon([...visited], { bothBrands: true });
  return { processed };
}

/**
 * The website caches trip pages for up to five minutes and only its own saves
 * refresh them. After a projection writes its rows, ask it to refresh those
 * pages so a chatbot edit is public as soon as the bot starts quoting it.
 * Production only (or an explicit WEBSITE_REVALIDATE_URL): a local or test run
 * must never touch the live site. Failure is logged, never thrown — the rows
 * are already correct and the cache still expires on its own.
 * WEBSITE_REVALIDATE_EXTRA_URLS (comma-separated) names sister brands' sites that show the same
 * trips (brand.ts): each is asked too, with the same secret.
 */
export async function notifyWebsiteTripsChanged(slugs: string[]) {
  const unique = [...new Set(slugs.filter(Boolean))];
  const explicit = process.env.WEBSITE_REVALIDATE_URL?.trim();
  if (!unique.length || (!explicit && process.env.VERCEL_ENV !== "production")) return;
  // Its own secret only: the admin password must never travel to another service.
  const secret = process.env.WEBSITE_TRIP_SYNC_SECRET?.trim();
  if (!secret) {
    logWarn("website_revalidate.skipped", { reason: "WEBSITE_TRIP_SYNC_SECRET is not set", slugs: unique.length });
    return;
  }
  const sites = [explicit || BOOKING_WEBSITE_URL, ...(process.env.WEBSITE_REVALIDATE_EXTRA_URLS || "").split(",")]
    .map((site) => site.trim().replace(/\/$/, ""))
    .filter((site, index, all) => /^https?:\/\//.test(site) && all.indexOf(site) === index);
  await Promise.all(sites.map(async (site) => {
    try {
      const response = await fetch(`${site}/api/internal/trip-changed`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-trip-sync-secret": secret },
        body: JSON.stringify({ slugs: unique }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) logWarn("website_revalidate.failed", { status: response.status, slugs: unique.length });
    } catch (error) {
      logWarn("website_revalidate.failed", { message: error instanceof Error ? error.message.slice(0, 200) : String(error) });
    }
  }));
}

export async function websiteSyncStatus() {
  const result = await queryNeon<WebsiteSyncRow>(`SELECT s.trip_id,t.route_name AS trip_name,t.status AS trip_status,
      s.revision=s.synced_revision AS synced,s.last_error,s.attempts,s.updated_at,
      s.website_trip_id,s.website_slug,s.synced_at,s.content_conflict,
      CASE WHEN jsonb_typeof(t.extra->'shared_conflicts')='array'
        THEN jsonb_array_length(t.extra->'shared_conflicts') ELSE 0 END AS shared_conflict_count
    FROM trip_website_sync s
    LEFT JOIN travel_trip_entries t ON t.id=s.trip_id
    WHERE t.id IS NOT NULL OR s.last_error IS NOT NULL OR s.revision > s.synced_revision OR s.content_conflict
    ORDER BY (s.revision > s.synced_revision) DESC,s.content_conflict DESC,s.updated_at DESC`);
  if (!result) throw new Error("Website sync status unavailable");
  return result.rows;
}
/** Live trips whose website dates are closed for no readable price (websiteClosedDates.ts). */
export async function websiteClosedForNoPriceIssues() {
  if (!process.env.BOOKING_DATABASE_URL) return [];
  const { CLOSED_FOR_NO_PRICE_SQL, closedForNoPriceIssues } = await import("./websiteClosedDates");
  const result = await bookingPool().query<{ title: string; closed: number; upcoming: number }>(CLOSED_FOR_NO_PRICE_SQL);
  return closedForNoPriceIssues(result.rows);
}
export async function closeBookingPool() { await pool?.end(); pool = undefined; }
