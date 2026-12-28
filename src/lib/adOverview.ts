/**
 * Which ad, boost or reel people came from, for the admin: the list of ads with the people each one brought, and the
 * ad one customer came from. Meta reports the ad on the first event (adReferral.ts); what it shows is in travel_ads
 * (adStore.ts). Read-only, except the trips staff choose for an ad.
 */
import { getBrand } from "./brand";
import { adDestination, adTitle, type AdRow, type AdSource } from "./adOverviewTypes";
import { tripsOfAd } from "./adContext";
import { EARLIER_TRIP_SQL } from "./adReferral";
import { ensureAdTable } from "./adStore";
import { queryNeon } from "./neonDb";
import type { TravelTrip } from "./travelTypes";

const MAX_ADS = 40;
const AD_ID = /^\d{5,32}$/;

type Row = { ad_id: string; people: string; phones: string; last_at: Date | string; title: string | null; post_id: string | null; is_video: boolean | null; thumb: string | null;
  image_text: string | null; staff_trip_ids: unknown; earlier_trip_id: string | null };

const ids = (value: unknown): string[] => Array.isArray(value) ? value.map(String) : [];

/** Every ad that brought someone in the last `days`, most people first, with the trips the bot answers about. */
export async function listAds(days: number, trips: TravelTrip[], now = new Date()): Promise<AdRow[]> {
  await ensureAdTable();
  const result = await queryNeon<Row>(
    `WITH came AS (
       SELECT r.sender_id, r.referral->>'ad_id' AS ad_id, min(r.created_at) AS first_at, max(r.created_at) AS last_at,
              (array_agg(r.referral->'ads_context_data' ORDER BY r.id DESC))[1] AS shown
       FROM travel_ad_referrals r JOIN travel_senders s ON s.sender_id = r.sender_id AND s.brand = $1
       WHERE r.created_at > now() - make_interval(days => $2) AND r.referral->>'ad_id' IS NOT NULL AND r.sender_id NOT LIKE 'demo:%'
       GROUP BY 1, 2), earlier AS (${EARLIER_TRIP_SQL})
     SELECT c.ad_id, count(*) AS people, max(c.last_at) AS last_at,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM travel_leads l WHERE l.sender_id = c.sender_id AND l.contact_phone <> '' AND l.created_at >= c.first_at)) AS phones,
            max(COALESCE(NULLIF(a.title, ''), c.shown->>'ad_title')) AS title, max(COALESCE(a.post_id, c.shown->>'post_id')) AS post_id,
            bool_or(COALESCE(a.is_video, c.shown->>'photo_url' IS NULL AND c.shown->>'video_url' IS NOT NULL)) AS is_video,
            max(a.thumb) AS thumb, max(a.image_text) AS image_text, COALESCE((array_agg(a.staff_trip_ids))[1], '[]'::jsonb) AS staff_trip_ids,
            max(e.trip_id) AS earlier_trip_id
     FROM came c LEFT JOIN travel_ads a ON a.ad_id = c.ad_id LEFT JOIN earlier e ON e.ad_id = c.ad_id
     GROUP BY c.ad_id ORDER BY count(*) DESC, max(c.last_at) DESC LIMIT ${MAX_ADS}`, [getBrand().storageKey, days]);
  if (!result) throw new Error("ads_unavailable");
  return result.rows.map((row) => {
    const title = (row.title || "").replace(/\s+/g, " ").trim();
    const sold = tripsOfAd({ title, imageText: row.image_text || "", staffTripIds: ids(row.staff_trip_ids), earlierTripId: row.earlier_trip_id, trips, now });
    return { adId: row.ad_id, title: adTitle(title, row.image_text), link: adDestination(row.post_id), isVideo: Boolean(row.is_video), thumb: row.thumb, people: Number(row.people), phones: Number(row.phones),
      lastAt: new Date(row.last_at).toISOString(), trips: sold.trips.map((trip) => ({ id: trip.id, name: trip.route_name })), by: sold.by, priceDiffers: sold.priceDiffers };
  });
}

/** Staff say which trips an ad sells ([] = back to what its picture says). False for an ad nobody came from. */
export async function setAdTrips(adId: string, tripIds: string[]): Promise<boolean> {
  if (!AD_ID.test(adId)) return false;
  await ensureAdTable();
  const saved = await queryNeon(
    `INSERT INTO travel_ads (ad_id, brand, title, post_id, staff_trip_ids)
     SELECT $1, $2, COALESCE(r.referral->'ads_context_data'->>'ad_title', ''), r.referral->'ads_context_data'->>'post_id', $3::jsonb
     FROM travel_ad_referrals r JOIN travel_senders s ON s.sender_id = r.sender_id AND s.brand = $2
     WHERE r.referral->>'ad_id' = $1 ORDER BY r.id DESC LIMIT 1
     ON CONFLICT (ad_id) DO UPDATE SET staff_trip_ids = EXCLUDED.staff_trip_ids, updated_at = now() RETURNING ad_id`,
    [adId, getBrand().storageKey, JSON.stringify(tripIds)]);
  return Boolean(saved?.rows.length);
}

/** The ads one customer opened the chat from, newest first; [] when they wrote by themselves. Never throws. */
export async function adsOfSender(senderId: string): Promise<AdSource[]> {
  try {
    await ensureAdTable();
    const result = await queryNeon<{ ad_id: string; title: string | null; post_id: string | null; is_video: boolean | null; thumb: string | null; image_text: string | null; at: Date | string }>(
      `SELECT r.referral->>'ad_id' AS ad_id, max(r.created_at) AS at, max(COALESCE(NULLIF(a.title, ''), r.referral->'ads_context_data'->>'ad_title')) AS title,
              max(COALESCE(a.post_id, r.referral->'ads_context_data'->>'post_id')) AS post_id, bool_or(a.is_video) AS is_video, max(a.thumb) AS thumb, max(a.image_text) AS image_text
       FROM travel_ad_referrals r LEFT JOIN travel_ads a ON a.ad_id = r.referral->>'ad_id'
       WHERE r.sender_id = $1 AND r.referral->>'ad_id' IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 3`, [senderId]);
    return (result?.rows ?? []).map((row) => ({ adId: row.ad_id, title: adTitle(row.title, row.image_text), link: adDestination(row.post_id),
      isVideo: Boolean(row.is_video), thumb: row.thumb, at: new Date(row.at).toISOString() }));
  } catch {
    return [];
  }
}
