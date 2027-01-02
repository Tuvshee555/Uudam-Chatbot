/**
 * A customer who taps "Send message" on a boosted post starts a chat with no
 * words about the trip ("1", "vne"). Meta tells us which ad it was (a `referral`
 * on the first event); the trip is whatever the ad's own title or post text names.
 * Without this the bot had to guess — and once quoted Hainan to a Beijing-ad customer.
 */
import type { TravelTrip } from "./travelTypes";
import { resolveTripFromUserMessage } from "./travelFastPathsSearch";
import { setTripSelection } from "./tripSelectionState";
import { clearClarificationState, setClarificationState } from "./clarificationState";
import { queryNeon } from "./neonDb";
import { logInfo, logWarn } from "./observability";
import { tripsForWebsiteReference } from "./bookingWebsite";
import { GRAPH_API_BASE } from "./metaGraph";
import { adRecordFor } from "./adStore";
import { setAdContext, tripsOfAd } from "./adContext";

export type AdReferral = {
  source?: string;
  type?: string;
  ref?: string;
  ad_id?: string;
  ads_context_data?: { ad_title?: string; post_id?: string; photo_url?: string; video_url?: string; product_id?: string };
};

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The referral Meta attaches to an event, wherever it put it (message, postback or the event itself). */
export function pickReferral(event: unknown): AdReferral | null {
  if (!isObject(event)) return null;
  const message = isObject(event.message) ? event.message : null;
  const postback = isObject(event.postback) ? event.postback : null;
  const found = [event.referral, message?.referral, postback?.referral].find(isObject);
  return found ? found as AdReferral : null;
}

/** Everything in the referral that can name a trip. */
function referralText(referral: AdReferral, postText: string): string {
  // A website ref is an exact identity, not ad copy. Unknown or old slugs
  // must not turn into destination words and select a different trip.
  return [referral.ads_context_data?.ad_title, postText]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0).join(" \n");
}

/**
 * The website's "chat with staff" button opens m.me/<page>?ref=<trip slug>, so the ref IS the
 * trip: its website slug (or id). Exact, unlike reading an ad's words.
 */
export function tripFromRef(ref: unknown, trips: TravelTrip[]): TravelTrip | null {
  const matches = tripsForWebsiteReference(ref, trips);
  return matches.length === 1 ? matches[0] : null;
}

/**
 * The one trip the ad is about, or null. Only a single clear match counts: a post that
 * could be several trips must not pick one for the customer.
 */
export function tripFromAdText(text: string, trips: TravelTrip[]): TravelTrip | null {
  const bookable = trips.filter((trip) => trip.status === "active");
  if (!text.trim() || !bookable.length) return null;
  const resolution = resolveTripFromUserMessage(text, bookable, { allowLooseFallback: false });
  return resolution.status === "verified" && resolution.trip ? resolution.trip : null;
}

/**
 * The trips an ad's destination covers when it is no single trip («ӨВЛӨӨС ЗУН РУУ — <ISLAND>, <CITY>»: every trip
 * there). Never one of them chosen; they become the chat's not-yet-shown list (clarificationState hiddenTripIds),
 * so a first «үнэ?» or «tell me more about your ad» lists them instead of going silent (live 12-03 .. 12-06).
 */
export function tripsFromAdText(text: string, trips: TravelTrip[]): TravelTrip[] {
  const bookable = trips.filter((trip) => trip.status === "active");
  if (!text.trim() || !bookable.length) return [];
  const resolution = resolveTripFromUserMessage(text, bookable, { allowLooseFallback: false });
  return resolution.status === "ambiguous" ? resolution.candidates : [];
}

async function fetchPostText(postId: string | undefined, token: string | null | undefined): Promise<string> {
  if (!postId || !token) return "";
  try {
    const response = await fetch(`${GRAPH_API_BASE}/${encodeURIComponent(postId)}?fields=message&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(2500) });
    if (!response.ok) return "";
    const body = await response.json() as { message?: unknown };
    return typeof body.message === "string" ? body.message.slice(0, 2000) : "";
  } catch {
    return "";
  }
}

/** The title fits one trip and the picture (or staff) says another: the picture's trip is the one advertised. */
export function advertisedTrip(byTitle: TravelTrip | null, sold: Pick<ReturnType<typeof tripsOfAd>, "trips" | "by">): TravelTrip | null {
  if (!byTitle || (sold.by !== "staff" && sold.by !== "picture") || sold.trips.some((own) => own.id === byTitle.id)) return byTitle;
  return sold.trips.length === 1 ? sold.trips[0] : null;
}

let tableReady: Promise<unknown> | null = null;
function ensureTable() {
  tableReady ||= queryNeon(`CREATE TABLE IF NOT EXISTS travel_ad_referrals (
    id BIGSERIAL PRIMARY KEY, sender_id TEXT NOT NULL, platform TEXT NOT NULL, referral JSONB NOT NULL,
    post_text TEXT NOT NULL DEFAULT '', matched_trip_id TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`).catch(() => { tableReady = null; });
  return tableReady;
}

/** The trip most clicks on this ad were matched to, or null. */
export const EARLIER_TRIP_SQL = `SELECT DISTINCT ON (ad_id) ad_id, trip_id FROM (
  SELECT referral->>'ad_id' AS ad_id, matched_trip_id AS trip_id, count(*) AS clicks, max(id) AS last_id
  FROM travel_ad_referrals WHERE matched_trip_id IS NOT NULL GROUP BY 1, 2) matched ORDER BY ad_id, clicks DESC, last_id DESC`;
export async function earlierTripOf(adId: string | undefined): Promise<string | null> {
  if (!adId) return null;
  await ensureTable();
  const found = await queryNeon<{ trip_id: string }>(`SELECT trip_id FROM (${EARLIER_TRIP_SQL}) known WHERE ad_id = $1`, [adId]).catch(() => null);
  return found?.rows[0]?.trip_id ?? null;
}

/**
 * Records the referral (so what Meta really sends can be read back) and, when the ad names
 * exactly one trip, makes it the customer's selected trip so a first "vne" is about it.
 * Opening a new post is fresh context: it replaces an older selection, and an
 * unresolvable post clears the older selection rather than letting (for example)
 * an old Hainan conversation answer a new Beijing-post customer.
 * Never throws: the message itself must still be answered.
 */
export async function rememberAdReferral(input: {
  senderId: string; platform: string; referral: AdReferral; trips: TravelTrip[]; pageToken?: string | null;
}): Promise<TravelTrip | null> {
  try {
    const exactRef = typeof input.referral.ref === "string" && Boolean(input.referral.ref.trim());
    const postText = exactRef ? "" : await fetchPostText(input.referral.ads_context_data?.post_id, input.pageToken);
    let trip = exactRef ? tripFromRef(input.referral.ref, input.trips)
      : tripFromAdText(referralText(input.referral, postText), input.trips);
    await setTripSelection(input.senderId, trip
      ? { tripId: trip.id, date: null, hotel: null, package: null, passengers: [] }
      : null);
    const adTrips = trip || exactRef ? [] : tripsFromAdText(referralText(input.referral, postText), input.trips);
    // A list from before the ad never answers for it.
    await (adTrips.length > 1 ? setClarificationState(input.senderId, [], adTrips.map((candidate) => candidate.id)) : clearClarificationState(input.senderId));
    // What the ad's picture prints says more than its cut-off title; it answers the messages that name no trip (adContext.ts).
    const [record, earlierTripId] = exactRef ? [null, null] : await Promise.all([adRecordFor(input.referral), earlierTripOf(input.referral.ad_id)]);
    const sold = exactRef ? null : tripsOfAd({ title: referralText(input.referral, postText), imageText: record?.imageText ?? "",
      staffTripIds: record?.staffTripIds ?? [], earlierTripId, trips: input.trips });
    const advertised = sold ? advertisedTrip(trip, sold) : trip;
    if (advertised !== trip) {
      trip = advertised;
      await setTripSelection(input.senderId, trip ? { tripId: trip.id, date: null, hotel: null, package: null, passengers: [] } : null);
    }
    await setAdContext(input.senderId, sold ? { adId: String(input.referral.ad_id ?? ""), tripIds: sold.trips.map((own) => own.id),
      title: referralText(input.referral, postText).slice(0, 300) } : null);
    logInfo("webhook.ad_referral", {
      source: input.referral.source ?? null, type: input.referral.type ?? null, adId: input.referral.ad_id ?? null,
      postId: input.referral.ads_context_data?.post_id ?? null, titleLength: input.referral.ads_context_data?.ad_title?.length ?? 0,
      postTextLength: postText.length, matchedTripId: trip?.id ?? null, adTrips: sold?.trips.length ?? 0, adReadBy: sold?.by ?? null,
    });
    await ensureTable();
    // Meta reports one click twice (the opened thread, then the first message): counted once.
    await queryNeon(`INSERT INTO travel_ad_referrals (sender_id, platform, referral, post_text, matched_trip_id)
      SELECT $1,$2,$3::jsonb,$4,$5 WHERE NOT EXISTS (SELECT 1 FROM travel_ad_referrals WHERE sender_id = $1 AND created_at > now() - interval '15 minutes'
        AND referral->>'ad_id' IS NOT DISTINCT FROM $6::text AND referral->>'ref' IS NOT DISTINCT FROM $7::text)`,
      [input.senderId, input.platform, JSON.stringify(input.referral).slice(0, 4000), postText, trip?.id ?? (sold?.trips.length === 1 ? sold.trips[0].id : null),
        input.referral.ad_id ?? null, input.referral.ref ?? null]).catch(() => null);
    return trip;
  } catch (error) {
    logWarn("webhook.ad_referral_failed", { message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}
