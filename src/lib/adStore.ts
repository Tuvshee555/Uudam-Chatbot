/**
 * What each ad shows. Meta names the ad a customer came from (adReferral.ts) but cuts its title off and keeps the post's
 * text to itself, so most customers of a boost reached a bot that knew a place name at best. The picture prints the rest:
 * the trip, the day, the price. It is read ONCE per ad, on the first click, and kept here with a small copy of it for the
 * admin; every later click costs nothing. Which trips the words mean is decided in plain code each time (adTrips.ts),
 * so a trip added or closed later is followed. Trips staff set for an ad win over both.
 *
 * Bounded: one small-model call per new ad, at most three tries, AD_READS_PER_DAY a day across all instances.
 */
import { claudeFastModel, jsonObjectText } from "./anthropicChat";
import type { AdReferral } from "./adReferral";
import { getBrand } from "./brand";
import { queryNeon } from "./neonDb";
import { logInfo, logWarn } from "./observability";
import { askOpenAIParts } from "./openaiProvider";

export const AD_READS_PER_DAY = 25;
const MAX_TRIES = 3;
const FETCH_MS = 4_000;
const READ_MS = 7_000;
const MAX_BYTES = 6_000_000;
const THUMB_WIDTH = 260;

export type AdRecord = { adId: string; imageText: string; staffTripIds: string[] };

let tableReady: Promise<unknown> | null = null;
export function ensureAdTable(): Promise<unknown> {
  tableReady ||= queryNeon(`CREATE TABLE IF NOT EXISTS travel_ads (
    ad_id TEXT PRIMARY KEY, brand TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', post_id TEXT,
    is_video BOOLEAN NOT NULL DEFAULT false, thumb TEXT, image_text TEXT, staff_trip_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    tries INTEGER NOT NULL DEFAULT 0, tried_at TIMESTAMPTZ, read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`).catch(() => { tableReady = null; });
  return tableReady;
}

/** The ad's picture: only Facebook's own image servers are ever fetched. */
export function adPictureUrl(referral: AdReferral): string | null {
  const raw = referral.ads_context_data?.photo_url || referral.ads_context_data?.video_url;
  try {
    const url = new URL(String(raw || ""));
    return url.protocol === "https:" && /(?:^|\.)(?:fbcdn\.net|facebook\.com|fbsbx\.com|cdninstagram\.com)$/i.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

const READ_PROMPT = `This is the picture of a travel agency's ad. Copy every word and number printed on it, exactly as printed, in reading order.
Keep each trip's name, dates and prices next to each other. Do not translate, explain or add anything. If nothing is printed, answer with an empty text.
Answer as JSON: {"text": "..."}`;

async function fetchPicture(url: string): Promise<Buffer | null> {
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_MS), redirect: "error" });
  if (!response.ok || !/^image\//i.test(response.headers.get("content-type") || "")) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.length > 0 && bytes.length <= MAX_BYTES ? bytes : null;
}

const imageTool = async () => (await import("sharp")).default;

async function readWords(picture: Buffer): Promise<string | null> {
  const sharp = await imageTool();
  const image = await sharp(picture).rotate().resize({ width: 1100, height: 1400, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  const result = await askOpenAIParts([{ text: READ_PROMPT }, { inlineData: { data: image.toString("base64"), mimeType: "image/jpeg" } }], {
    openaiModel: claudeFastModel(), temperature: 0, jsonMode: true, maxOutputTokens: 1200, timeoutMs: READ_MS, maxRetries: 0, source: "ad_picture",
  });
  const parsed = JSON.parse(jsonObjectText(result.text)) as { text?: unknown };
  return typeof parsed.text === "string" ? parsed.text.replace(/\s+/g, " ").trim().slice(0, 3000) : null;
}

/** The ad's record, read from its picture the first time. Never throws; null when nothing is known about it. */
export async function adRecordFor(referral: AdReferral): Promise<AdRecord | null> {
  const adId = String(referral.ad_id || "").trim();
  if (!/^\d{5,32}$/.test(adId)) return null;
  try {
    await ensureAdTable();
    const context = referral.ads_context_data ?? {};
    const read = () => queryNeon<{ image_text: string | null; staff_trip_ids: unknown }>(
      `SELECT image_text, staff_trip_ids FROM travel_ads WHERE ad_id = $1`, [adId]);
    let row = (await read())?.rows[0];
    if (!row) {
      await queryNeon(`INSERT INTO travel_ads (ad_id, brand, title, post_id, is_video) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (ad_id) DO NOTHING`,
        [adId, getBrand().storageKey, String(context.ad_title || "").slice(0, 300), context.post_id ?? null, !context.photo_url && Boolean(context.video_url)]);
      row = (await read())?.rows[0];
    }
    if (!row) return null;
    const staffTripIds = Array.isArray(row.staff_trip_ids) ? row.staff_trip_ids.map(String) : [];
    if (row.image_text !== null) return { adId, imageText: row.image_text, staffTripIds };
    return { adId, imageText: await readOnce(adId, adPictureUrl(referral)) ?? "", staffTripIds };
  } catch (error) {
    logWarn("ad.record_failed", { message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

async function readOnce(adId: string, url: string | null): Promise<string | null> {
  if (!url) return null;
  // One reader at a time, three tries for an ad, and a daily limit that holds across every instance.
  const claim = await queryNeon(
    `UPDATE travel_ads SET tries = tries + 1, tried_at = now(), updated_at = now()
     WHERE ad_id = $1 AND image_text IS NULL AND tries < $2 AND (tried_at IS NULL OR tried_at < now() - interval '1 minute')
       AND (SELECT count(*) FROM travel_ads WHERE tried_at > now() - interval '24 hours') < $3
     RETURNING ad_id`, [adId, MAX_TRIES, AD_READS_PER_DAY]);
  if (!claim?.rows.length) return null;
  try {
    const picture = await fetchPicture(url);
    if (!picture) return null;
    const sharp = await imageTool();
    const thumb = await sharp(picture).rotate().resize({ width: THUMB_WIDTH, withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
    await queryNeon(`UPDATE travel_ads SET thumb = $2, updated_at = now() WHERE ad_id = $1`, [adId, `data:image/webp;base64,${thumb.toString("base64")}`]);
    const text = await readWords(picture);
    if (text === null) return null;
    await queryNeon(`UPDATE travel_ads SET image_text = $2, read_at = now(), updated_at = now() WHERE ad_id = $1 AND image_text IS NULL`, [adId, text]);
    logInfo("ad.picture_read", { adId, length: text.length });
    return text;
  } catch (error) {
    logWarn("ad.picture_failed", { adId, message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}
