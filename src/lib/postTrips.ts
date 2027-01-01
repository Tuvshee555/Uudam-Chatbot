/**
 * Which trips one of our own posts, reels or stories is about: what its words name, what staff set for the ad made from it,
 * what its picture prints. Shared by a comment under a post (commentReplies.ts) and a post or story a customer sends us
 * (sharedPost.ts). A picture is read only when the words say nothing, once per post, inside the ads' own daily limit
 * (adStore.ts), so a busy post costs one small read in its life.
 */
import { advertisedTrip, earlierTripOf, tripFromAdText, tripsFromAdText } from "./adReferral";
import { tripsOfAd } from "./adContext";
import { adRecordFor, ensureAdTable } from "./adStore";
import { appsecretProofFor } from "./env";
import { GRAPH_API_BASE } from "./metaGraph";
import { queryNeon } from "./neonDb";
import type { TravelTrip } from "./travelTypes";

export type PostContent = { words: string; pictureUrl: string };

const said = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** The post's words and picture, or null when Meta does not show it to us: somebody else's post, or one that is gone. */
export async function readPost(platform: "facebook" | "instagram", postId: string, token: string): Promise<PostContent | null> {
  if (!postId || !token) return null;
  const params = new URLSearchParams({ fields: platform === "facebook" ? "message,full_picture" : "caption,media_type,media_url,thumbnail_url", access_token: token });
  const proof = appsecretProofFor(token);
  if (proof) params.set("appsecret_proof", proof);
  try {
    const response = await fetch(`${GRAPH_API_BASE}/${encodeURIComponent(postId)}?${params}`, { signal: AbortSignal.timeout(4000) });
    if (!response.ok) return null;
    const post = await response.json() as Record<string, unknown>;
    return { words: said(post.message ?? post.caption).slice(0, 2000),
      pictureUrl: said(post.full_picture) || said(post.thumbnail_url) || (post.media_type === "VIDEO" ? "" : said(post.media_url)) };
  } catch {
    return null;
  }
}

type KnownAd = { ad_id: string; title: string; image_text: string | null; staff_trip_ids: unknown };

/** One trip, several, or none. Never throws. */
export async function tripsOfPost(input: { ids: string[]; adId?: string; content: PostContent; trips: TravelTrip[] }): Promise<TravelTrip[]> {
  const { content, trips } = input;
  // Facebook writes a post as <page>_<post>; the ad made from it knows the second part.
  const ids = [...new Set(input.ids.flatMap((id) => [id, id.split("_").at(-1) ?? ""]).filter(Boolean))];
  const named = tripFromAdText(content.words, trips);
  try {
    await ensureAdTable();
    const known = (await queryNeon<KnownAd>(
      `SELECT ad_id, title, image_text, staff_trip_ids FROM travel_ads WHERE ad_id = $1 OR post_id = ANY($2::text[]) OR ad_id = ANY($2::text[])
       ORDER BY (ad_id = $1) DESC, jsonb_array_length(staff_trip_ids) DESC, (COALESCE(image_text, '') <> '') DESC, updated_at DESC LIMIT 1`,
      [input.adId ?? "", ids]))?.rows[0];
    const sell = (ad: { title: string; imageText: string; staffTripIds: string[] }, earlierTripId: string | null) =>
      tripsOfAd({ title: [ad.title, content.words].filter(Boolean).join(" \n"), imageText: ad.imageText, staffTripIds: ad.staffTripIds, earlierTripId, trips });
    let sold = sell({ title: known?.title ?? "", imageText: known?.image_text ?? "", staffTripIds: Array.isArray(known?.staff_trip_ids) ? known.staff_trip_ids.map(String) : [] },
      known ? await earlierTripOf(known.ad_id) : null);
    const numericId = ids.find((id) => /^\d{5,32}$/.test(id));
    if (!named && !sold.trips.length && !known?.image_text && content.pictureUrl && numericId) {
      const record = await adRecordFor({ ad_id: known?.ad_id ?? numericId, ads_context_data: { ad_title: content.words.slice(0, 300), post_id: numericId, photo_url: content.pictureUrl } });
      if (record) sold = sell({ title: "", imageText: record.imageText, staffTripIds: record.staffTripIds }, null);
    }
    const one = advertisedTrip(named, sold);
    if (one) return [one];
    if (sold.trips.length) return sold.trips;
  } catch {
    if (named) return [named];
  }
  return tripsFromAdText(content.words, trips);
}
