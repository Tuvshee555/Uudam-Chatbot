/**
 * A customer on Instagram answers our story («үнэ?» under it) or sends us one of our posts or reels. Meta says which one;
 * the words alone do not. Its trip becomes the one they are looking at, as after an ad (adReferral.ts). A post that is not
 * ours, or names no trip, settles nothing: with no words beside it, staff get a lead (webhookAttachments.ts).
 */
import { setAdContext } from "./adContext";
import { clearClarificationState, setClarificationState } from "./clarificationState";
import { isSocialMessage } from "./messageNeed";
import { hashIdentifier, logInfo, logWarn } from "./observability";
import { readPost, tripsOfPost } from "./postTrips";
import { setTripSelection } from "./tripSelectionState";
import type { TravelTrip } from "./travelTypes";

export type SharedPost = { kind: "story" | "post" | "mention"; ids: string[]; title: string; url: string };
/** What was shared and the trips it is about. */
export type OpenedPost = { kind: SharedPost["kind"]; title: string; trips: TravelTrip[] };

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? value as Record<string, unknown> : {});
const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
const POST_KINDS = new Set(["ig_post", "ig_reel", "reel", "post", "share"]);
const STORY_KINDS = new Set(["story", "ig_story"]);
/** Words that are only emoji or a compliment: «❤️», «Гоё юм аа». */
const asksNothing = (words: string) => !/[\p{L}\p{N}?+]/u.test(words) || (!/[?？]/u.test(words) && isSocialMessage(words));

/** «…/ig_messaging_cdn/?asset_id=…»: the post's own id inside the address of its picture. */
function assetId(address: string): string {
  try { return new URL(address).searchParams.get("asset_id") ?? ""; } catch { return ""; }
}

/** The photos and files beside a shared post: a passport sent as an answer to a story is still a passport. */
export const withoutSharedPosts = <T extends { type?: string }>(attachments: T[]): T[] =>
  attachments.filter(({ type = "" }) => !POST_KINDS.has(type) && !STORY_KINDS.has(type) && type !== "story_mention");

/** The story or post a message points at; null for a plain message, a photo or a file. «story» is only an answer to a story of ours. */
export function sharedPostIn(message: unknown): SharedPost | null {
  const own = record(message);
  const story = record(record(own.reply_to).story);
  if (text(story.id) || text(story.url)) return { kind: "story", ids: [text(story.id)].filter(Boolean), title: "", url: text(story.url) };
  for (const raw of Array.isArray(own.attachments) ? own.attachments : []) {
    const attachment = record(raw);
    const type = text(attachment.type);
    const payload = record(attachment.payload);
    const url = text(payload.url);
    if (type === "story_mention") return { kind: "mention", ids: [], title: "", url };
    if (!POST_KINDS.has(type) && !STORY_KINDS.has(type)) continue;
    const ids = [payload.ig_post_media_id, payload.id, payload.reel_video_id, assetId(url)].map(text).filter(Boolean);
    return { kind: "post", ids: [...new Set(ids)], title: text(payload.title || attachment.title).slice(0, 300), url };
  }
  return null;
}

/**
 * Reads what was shared and remembers its trip. Runs inside the customer's own turn (webhook.ts), so words typed with it wait
 * for the trip. Never throws: the message itself must still be answered.
 */
export async function openSharedPost(input: { senderId: string; shared: SharedPost; words: string; token: string | null | undefined; trips: () => Promise<TravelTrip[]> }): Promise<OpenedPost> {
  const { shared } = input;
  const opened: OpenedPost = { kind: shared.kind, title: shared.title, trips: [] };
  if (shared.kind === "mention" || (input.words && asksNothing(input.words))) return opened;
  try {
    // From here on the chat is about what was shared: an earlier trip or list never answers for it, also when it names none.
    await Promise.all([setTripSelection(input.senderId, null), clearClarificationState(input.senderId), setAdContext(input.senderId, null)]);
    if (!input.token) return opened;
    let content = null;
    for (const id of shared.ids) if ((content = await readPost("instagram", id, input.token))) break;
    const readable = Boolean(content);
    // Only our own story can be answered to us. Any other post counts as ours only when Meta shows it to us.
    if (!content && shared.kind === "story" && shared.url) content = { words: shared.title, pictureUrl: shared.url };
    if (content) opened.trips = await tripsOfPost({ ids: shared.ids, content: { ...content, pictureUrl: content.pictureUrl || shared.url }, trips: await input.trips() });
    const trips = opened.trips;
    if (trips.length) {
      if (trips.length === 1) await setTripSelection(input.senderId, { tripId: trips[0].id, date: null, hotel: null, package: null, passengers: [] });
      await setAdContext(input.senderId, { adId: shared.ids[0] ?? "", tripIds: trips.map((trip) => trip.id) });
      if (trips.length > 1) await setClarificationState(input.senderId, [], trips.map((trip) => trip.id));
    }
    logInfo("webhook.shared_post", { kind: shared.kind, senderHash: hashIdentifier(input.senderId), hasId: shared.ids.length > 0, readable, hasWords: Boolean(input.words), trips: trips.length });
  } catch (error) {
    logWarn("webhook.shared_post_failed", { kind: shared.kind, message: error instanceof Error ? error.message : String(error) });
  }
  return opened;
}
