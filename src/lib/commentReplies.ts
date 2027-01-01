/**
 * A comment that asks for something («үнэ?», «info», «+») on a Facebook or Instagram post is answered in the person's inbox
 * (Meta's private reply: one per comment, within 7 days). Both come through the Ursgal hub, whose app has the permissions the
 * UUDAM app never had (docs/ursgal-hub-instagram.md). Fixed words only, never the model.
 *
 * When the post is about one open trip (its words, or the ad made from it: postTrips.ts), the message carries that trip's
 * price, next days, page and a call button, and the trip becomes the customer's selected trip: «vne» written next is about
 * it, as after an ad. A post about a few trips gets them as a numbered list.
 *
 * The words that count and the texts are the admin's («Коммент автомат хариу»). An empty private message switches it off.
 */
import { setAdContext } from "./adContext";
import { publishedTripWebsiteLink } from "./bookingWebsite";
import { getBrand } from "./brand";
import { displayedClarificationTrips } from "./clarificationOptions";
import { callButton, MAX_BUTTON_TEXT } from "./callButtons";
import { setClarificationState } from "./clarificationState";
import { companyPhonesIn } from "./companyPhones";
import { appendMessage } from "./conversation";
import { replyToInstagramComment, sendPrivateReply as sendInstagramPrivateReply } from "./instagram";
import { metaRefusalReason, sendPrivateReply as sendFacebookPrivateReply, type TemplateButton } from "./messenger";
import { queryNeon } from "./neonDb";
import { hashIdentifier, logInfo, logWarn, recordCounter } from "./observability";
import { readPost, tripsOfPost } from "./postTrips";
import { UpstreamHttpError } from "./resilience";
import { assertBotMaySend, isStaffTakeoverSendBlocked } from "./takeoverGuard";
import { readableTripName } from "./tripNameText";
import { buildAmbiguousTripReply } from "./travelFastPathsPricing";
import { setTripSelection } from "./tripSelectionState";
import type { TravelTrip } from "./travelTypes";

export type PostComment = {
  platform: "facebook" | "instagram";
  /** The Page or the Instagram account the post belongs to. */
  accountId: string;
  commentId: string;
  /** The post (Facebook) or the media (Instagram) it was written under. */
  postId: string;
  /** The ad it was written under, when Meta says so. */
  adId?: string;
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
      ...(text(record(value.media).ad_id) ? { adId: text(record(value.media).ad_id) } : {}),
      fromId: text(from.id), fromName: text(facebook ? from.name : from.username),
      text: text(facebook ? value.message : value.text),
    };
    if (comment.commentId && comment.fromId && comment.fromId !== accountId && comment.text) found.push(comment);
  }
  return found;
}

/** One answer for one person under one post, however many times they ask there. */
export const commentClaimKey = (comment: PostComment) => `comment:${comment.platform}:${comment.fromId}:${comment.postId || comment.commentId}`;

const HELLO = "Сайн байна уу? Сэтгэгдэл бичсэнд баярлалаа 😊";
/** More trips than this is no answer to «үнэ?»: the admin's own text asks which one. */
const MAX_LISTED = 5;

export type CommentAnswer = {
  text: string;
  buttons: TemplateButton[];
  /** The same answer with the page's address in it, for when Meta refuses the buttons, and for the chat history. */
  plain: string;
  /** The trips the answer numbers, in its order. */
  listed: TravelTrip[];
};

/** The private message: the post's own trip with its price, days and page, its few trips as a list, or the admin's text. */
export function commentAnswer(input: { platform: PostComment["platform"]; configured: string; trips: TravelTrip[]; contactPhones?: string; now?: Date }): CommentAnswer {
  const { trips, now } = input;
  const general = input.configured.trim();
  const asWritten = { text: general, buttons: [], plain: general, listed: [] };
  const [trip] = trips;
  if (trips.length > 1) {
    const list = trips.length <= MAX_LISTED ? buildAmbiguousTripReply(trips, `${HELLO}\n\nЭнэ постын аяллууд:`, { layout: trips.length > 3 ? "compact" : "cards" }, now) : "REFER";
    return list === "REFER" ? asWritten : { text: list, buttons: [], plain: list, listed: displayedClarificationTrips(list, trips) };
  }
  const link = trip ? publishedTripWebsiteLink(trip) : null;
  if (!trip || !link) return asWritten;
  // The same checked price and dates a list row prints, without its number.
  const row = buildAmbiguousTripReply([trip], "", { askToChoose: false, layout: "cards" }, now);
  const facts = row === "REFER" ? [] : row.split("\n").filter((line) => /^(?:💰|📅|Суудал)/u.test(line));
  const body = [HELLO, "", readableTripName(trip.route_name), ...facts];
  const ask = ["", "Хэдүүлээ, хэзээ явахаар төлөвлөж байна вэ?"];
  const message = [...body, ...ask].join("\n");
  const plain = [...body, `Хөтөлбөр, үнэ, гарах өдөр: ${link}`, ...ask].join("\n");
  if (message.length > MAX_BUTTON_TEXT) return { text: plain, buttons: [], plain, listed: [] };
  const [phone] = companyPhonesIn(input.contactPhones ?? "");
  return { text: message, buttons: [{ type: "web_url", title: "Хөтөлбөр, үнэ", url: link }, ...(phone ? [callButton(input.platform, phone)] : [])], plain, listed: [] };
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

/** «Activity already replied to»: Meta's own comment automation, or an earlier try of ours. */
const alreadyAnswered = (error: unknown) => metaRefusalReason(error).metaCode === 10900;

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
  /** The company's numbers, for the call button. */
  contactPhones?: string;
  trips: () => Promise<TravelTrip[]>;
  trace: { requestId: string; correlationId: string };
}): Promise<"sent" | "off" | "staff" | "refused"> {
  const { comment, token } = input;
  const tags = { ...input.trace, platform: comment.platform, commenterHash: hashIdentifier(comment.fromId), commentId: comment.commentId };
  if (!input.privateText.trim()) {
    logWarn("webhook.comment_dm_skipped_missing_settings", tags);
    return "off";
  }
  const content = await readPost(comment.platform, comment.postId, token) ?? { words: "", pictureUrl: "" };
  const trips = await input.trips().then((all) => tripsOfPost({ ids: [comment.postId], adId: comment.adId, content, trips: all })).catch(() => []);
  const answer = commentAnswer({ platform: comment.platform, configured: input.privateText, trips, contactPhones: input.contactPhones });
  const trace = { ...input.trace, source: "api.webhook.comment_dm" };
  const send = (message: string, buttons: TemplateButton[]) => (comment.platform === "facebook"
    ? sendFacebookPrivateReply(comment.commentId, message, token, trace, buttons)
    : sendInstagramPrivateReply(comment.accountId, comment.commentId, comment.fromId, message, token, trace, buttons));
  let message = answer.text;
  try {
    await assertBotMaySend(comment.fromId, trace);
    await send(answer.text, answer.buttons).catch((error) => {
      // Buttons refused: the same words with the page's address in them. Nothing has reached the person yet.
      if (!answer.buttons.length || !(error instanceof UpstreamHttpError) || error.status !== 400 || alreadyAnswered(error)) throw error;
      logWarn("webhook.comment_dm_buttons_refused", { ...tags, ...metaRefusalReason(error) });
      message = answer.plain;
      return send(answer.plain, []);
    });
  } catch (error) {
    // A consultant is already talking with this person.
    if (isStaffTakeoverSendBlocked(error)) return "staff";
    if (!(error instanceof UpstreamHttpError) || error.status >= 500 || error.status === 429) throw error;
    logWarn("webhook.comment_dm_refused", { ...tags, status: error.status, ...metaRefusalReason(error) });
    recordCounter("webhook.comment_dm_total", 1, { platform: comment.platform, outcome: "refused" });
    return "refused";
  }
  logInfo("webhook.comment_dm_sent", { ...tags, matchedTripId: trips.length === 1 ? trips[0].id : null, trips: trips.length, buttons: message === answer.text ? answer.buttons.length : 0, postTextLength: content.words.length });
  recordCounter("webhook.comment_dm_total", 1, { platform: comment.platform, outcome: "sent" });
  // The message is out: nothing below may make the event be processed again.
  await keepCommenter(comment).catch(() => {});
  if (trips.length === 1) await setTripSelection(comment.fromId, { tripId: trips[0].id, date: null, hotel: null, package: null, passengers: [] }).catch(() => {});
  else if (trips.length > 1) await setClarificationState(comment.fromId, answer.listed.map((trip) => trip.id), trips.map((trip) => trip.id)).catch(() => {});
  if (trips.length) await setAdContext(comment.fromId, { adId: comment.adId || comment.postId, tripIds: trips.map((trip) => trip.id) }).catch(() => {});
  await appendMessage(comment.fromId, "user", `[Коммент] ${comment.text}`.slice(0, 1000)).catch(() => null);
  await appendMessage(comment.fromId, "assistant", answer.plain).catch(() => null);
  // Under the comment itself only on Instagram: answering there on Facebook needs a permission our apps do not have.
  if (comment.platform === "instagram" && input.publicText.trim()) {
    await replyToInstagramComment(comment.commentId, input.publicText.trim(), token, { ...input.trace, source: "api.webhook.comment_reply" })
      .catch((error) => logWarn("webhook.comment_reply_failed", { ...tags, ...metaRefusalReason(error) }));
  }
  return "sent";
}
