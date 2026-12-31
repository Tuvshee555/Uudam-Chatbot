/**
 * A comment that asks for something («үнэ?», «info», «+») on a Facebook or Instagram post is answered in the person's inbox
 * (Meta's private reply: one per comment, within 7 days). Both come through the Ursgal hub, whose app has the permissions the
 * UUDAM app never had (docs/ursgal-hub-instagram.md). Fixed words only, never the model.
 *
 * When the post itself names one open trip, the message carries that trip's page, and the trip becomes the customer's
 * selected trip: «vne» written next is about it, as after an ad (adReferral.ts).
 *
 * The words that count and the texts are the admin's («Коммент автомат хариу»). An empty private message switches it off.
 */
import { publishedTripWebsiteLink } from "./bookingWebsite";
import { getBrand } from "./brand";
import { setClarificationState } from "./clarificationState";
import { appendMessage } from "./conversation";
import { appsecretProofFor } from "./env";
import { tripFromAdText, tripsFromAdText } from "./adReferral";
import { replyToInstagramComment, sendPrivateReply as sendInstagramPrivateReply } from "./instagram";
import { metaRefusalReason, sendPrivateReply as sendFacebookPrivateReply } from "./messenger";
import { GRAPH_API_BASE } from "./metaGraph";
import { queryNeon } from "./neonDb";
import { hashIdentifier, logInfo, logWarn, recordCounter } from "./observability";
import { UpstreamHttpError } from "./resilience";
import { assertBotMaySend, isStaffTakeoverSendBlocked } from "./takeoverGuard";
import { readableTripName } from "./tripNameText";
import { setTripSelection } from "./tripSelectionState";
import type { TravelTrip } from "./travelTypes";

export type PostComment = {
  platform: "facebook" | "instagram";
  /** The Page or the Instagram account the post belongs to. */
  accountId: string;
  commentId: string;
  /** The post (Facebook) or the media (Instagram) it was written under. */
  postId: string;
  fromId: string;
  fromName: string;
  text: string;
};

const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? value as Record<string, unknown> : {});

/** New comments by other people in one webhook entry. Likes, posts, edits and our own replies are not comments to answer. */
export function commentsIn(object: string | undefined, entry: { id?: unknown; changes?: unknown }): PostComment[] {
  const accountId = text(entry.id);
  const found: PostComment[] = [];
  for (const raw of Array.isArray(entry.changes) ? entry.changes : []) {
    const change = record(raw);
    const value = record(change.value);
    const from = record(value.from);
    const facebook = object === "page" && change.field === "feed" && value.item === "comment" && value.verb === "add";
    const instagram = object === "instagram" && change.field === "comments";
    if (!facebook && !instagram) continue;
    const comment: PostComment = {
      platform: facebook ? "facebook" : "instagram", accountId,
      commentId: text(facebook ? value.comment_id : value.id),
      postId: text(facebook ? value.post_id : record(value.media).id),
      fromId: text(from.id), fromName: text(facebook ? from.name : from.username),
      text: text(facebook ? value.message : value.text),
    };
    if (comment.commentId && comment.fromId && comment.fromId !== accountId && comment.text) found.push(comment);
  }
  return found;
}

/** One answer for one person under one post, however many times they ask there. */
export const commentClaimKey = (comment: PostComment) => `comment:${comment.platform}:${comment.fromId}:${comment.postId || comment.commentId}`;

/** The private message: the post's own trip with its page, or the admin's text. */
export function commentPrivateText(configured: string, trip: TravelTrip | null): string {
  const link = trip ? publishedTripWebsiteLink(trip) : null;
  if (!trip || !link) return configured.trim();
  return `Сайн байна уу? Сэтгэгдэл бичсэнд баярлалаа 😊\n\n${readableTripName(trip.route_name)}\nХөтөлбөр, үнэ, гарах өдөр: ${link}\n\nХэдүүлээ, хэзээ явахаар төлөвлөж байна вэ?`;
}

async function postText(comment: PostComment, token: string): Promise<string> {
  if (!comment.postId) return "";
  const field = comment.platform === "facebook" ? "message" : "caption";
  const params = new URLSearchParams({ fields: field, access_token: token });
  const proof = appsecretProofFor(token);
  if (proof) params.set("appsecret_proof", proof);
  try {
    const response = await fetch(`${GRAPH_API_BASE}/${encodeURIComponent(comment.postId)}?${params}`, { signal: AbortSignal.timeout(4000) });
    if (!response.ok) return "";
    return text((await response.json() as Record<string, unknown>)[field]).slice(0, 2000);
  } catch {
    return "";
  }
}

/** The chat exists in «Чатын түүх» from here on; writing a comment is not yet writing to us, so the message count stays. */
async function keepCommenter(comment: PostComment): Promise<void> {
  await queryNeon(
    `INSERT INTO travel_senders (sender_id, platform, display_name, last_seen, msg_count, updated_at, brand)
     VALUES ($1, $2, $3, NOW(), 0, NOW(), $4)
     ON CONFLICT (sender_id) DO UPDATE SET last_seen = NOW(), updated_at = NOW(),
       display_name = CASE WHEN travel_senders.display_name = '' THEN EXCLUDED.display_name ELSE travel_senders.display_name END`,
    [comment.fromId, comment.platform, comment.platform === "instagram" && comment.fromName ? `@${comment.fromName}` : comment.fromName, getBrand().storageKey]);
}

/**
 * Sends the private reply. A refusal by Meta (4xx) is final: the comment was deleted, already answered (Meta's own comment
 * automation counts too) or older than a week. Anything else is thrown and tried again; a comment takes one private reply,
 * so a second try can never reach the person twice.
 */
export async function answerComment(input: {
  comment: PostComment;
  token: string;
  privateText: string;
  publicText: string;
  trips: () => Promise<TravelTrip[]>;
  trace: { requestId: string; correlationId: string };
}): Promise<"sent" | "off" | "staff" | "refused"> {
  const { comment, token } = input;
  const tags = { ...input.trace, platform: comment.platform, commenterHash: hashIdentifier(comment.fromId), commentId: comment.commentId };
  if (!input.privateText.trim()) {
    logWarn("webhook.comment_dm_skipped_missing_settings", tags);
    return "off";
  }
  const post = await postText(comment, token);
  const trips = post ? await input.trips().catch(() => []) : [];
  const trip = tripFromAdText(post, trips);
  const message = commentPrivateText(input.privateText, trip);
  const trace = { ...input.trace, source: "api.webhook.comment_dm" };
  try {
    await assertBotMaySend(comment.fromId, trace);
    if (comment.platform === "facebook") await sendFacebookPrivateReply(comment.commentId, message, token, trace);
    else await sendInstagramPrivateReply(comment.accountId, comment.commentId, comment.fromId, message, token, trace);
  } catch (error) {
    // A consultant is already talking with this person.
    if (isStaffTakeoverSendBlocked(error)) return "staff";
    if (!(error instanceof UpstreamHttpError) || error.status >= 500 || error.status === 429) throw error;
    logWarn("webhook.comment_dm_refused", { ...tags, status: error.status, ...metaRefusalReason(error) });
    recordCounter("webhook.comment_dm_total", 1, { platform: comment.platform, outcome: "refused" });
    return "refused";
  }
  logInfo("webhook.comment_dm_sent", { ...tags, matchedTripId: trip?.id ?? null, postTextLength: post.length });
  recordCounter("webhook.comment_dm_total", 1, { platform: comment.platform, outcome: "sent" });
  // The message is out: nothing below may make the event be processed again.
  await keepCommenter(comment).catch(() => {});
  if (trip) await setTripSelection(comment.fromId, { tripId: trip.id, date: null, hotel: null, package: null, passengers: [] }).catch(() => {});
  else {
    const several = tripsFromAdText(post, trips);
    if (several.length > 1) await setClarificationState(comment.fromId, [], several.map((candidate) => candidate.id)).catch(() => {});
  }
  await appendMessage(comment.fromId, "user", `[Коммент] ${comment.text}`.slice(0, 1000)).catch(() => null);
  await appendMessage(comment.fromId, "assistant", message).catch(() => null);
  // Under the comment itself only on Instagram: answering there on Facebook needs a permission our apps do not have.
  if (comment.platform === "instagram" && input.publicText.trim()) {
    await replyToInstagramComment(comment.commentId, input.publicText.trim(), token, { ...input.trace, source: "api.webhook.comment_reply" })
      .catch((error) => logWarn("webhook.comment_reply_failed", { ...tags, ...metaRefusalReason(error) }));
  }
  return "sent";
}
