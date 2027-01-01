import { tracedSend } from "./inboundTrace";
import { appsecretProofFor, getEnv } from "./env";
import { isMetaOutboundDisabled, logMetaOutboundSuppressed } from "./metaOutboundKillSwitch";
import { logInfo, logWarn } from "./observability";
import { fetchWithRetry } from "./resilience";
import { BOT_MESSAGE_METADATA, IMAGES_MESSAGE_TIMEOUT_MS, quickReplyTitle, textWithButtons, type TemplateButton, type UpstreamTraceOptions } from "./messenger";
import { midForms } from "./instagramMid";
import { offerHumanButton } from "./humanButton";
import { GRAPH_API_BASE } from "./metaGraph";
import { recordOutboundMessage } from "./outboundMessages";
import { assertBotMaySend } from "./takeoverGuard";

const env = getEnv();

function graphMessagesEndpoint(igUserId: string, token: string) {
  const params = new URLSearchParams({ access_token: token });
  // env.ts: the issuing app's proof (two apps during the migration; the hub's own proof for the
  // token it lends for the Instagram account connected there).
  const proof = appsecretProofFor(token);
  if (proof) params.set("appsecret_proof", proof);
  return `${GRAPH_API_BASE}/${igUserId}/messages?${params.toString()}`;
}

async function postToInstagram(igUserId: string, recipientId: string, message: Record<string, unknown>, token: string, trace?: UpstreamTraceOptions,
  options: { commentId?: string; timeoutMs?: number; from?: "me" } = {}) {
  if (isMetaOutboundDisabled()) {
    logMetaOutboundSuppressed(trace?.source || "meta.instagram", trace);
    return;
  }
  // A consultant answered while the reply was being composed (takeoverGuard.ts), as in messenger.ts.
  await assertBotMaySend(recipientId, trace);

  // Quick replies are for plain text only on Instagram (Meta's quick-replies page).
  const text = typeof message.text === "string";
  const outgoing = { ...message, metadata: BOT_MESSAGE_METADATA };
  const startedAt = Date.now();
  const { response, attempts } = await tracedSend(fetchWithRetry(
    graphMessagesEndpoint(options.from ?? igUserId, token),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_type: "RESPONSE",
        recipient: options.commentId ? { comment_id: options.commentId } : { id: recipientId },
        message: text ? offerHumanButton(outgoing) : outgoing,
      }),
    },
    {
      upstream: "meta.instagram",
      timeoutMs: options.timeoutMs ?? env.metaApiTimeoutMs,
      maxRetries: 0,
      retryBaseDelayMs: env.metaRetryBaseDelayMs,
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      metricPrefix: "meta_api",
    },
  ));

  logInfo("meta.instagram.request_success", {
    requestId: trace?.requestId,
    correlationId: trace?.correlationId,
    source: trace?.source || "unknown",
    attempts,
    durationMs: Date.now() - startedAt,
  });
  // Instagram's echo comes back without our metadata: this id is what tells the bot's own message from a consultant's.
  const sent = await response.json().catch(() => null) as { message_id?: string } | null;
  if (sent?.message_id) {
    await Promise.all(midForms(String(sent.message_id)).map((mid) => recordOutboundMessage(mid, recipientId))).catch((error) => {
      logWarn("meta.instagram.outbound_record_failed", { requestId: trace?.requestId, message: error instanceof Error ? error.name : "unknown" });
    });
  }
}

export async function sendTextMessage(
  igUserId: string,
  recipientId: string,
  text: string,
  token: string,
  trace?: UpstreamTraceOptions,
) {
  await postToInstagram(igUserId, recipientId, { text }, token, trace);
}

/**
 * Send inline quick-reply buttons after a text message. Instagram Messaging
 * supports the same quick_replies field as Messenger — same endpoint shape,
 * IG-scoped sender id instead of "me".
 */
export async function sendQuickReplies(
  igUserId: string,
  recipientId: string,
  text: string,
  labels: string[],
  token: string,
  trace?: UpstreamTraceOptions,
) {
  const quickReplies = labels.slice(0, 11).map((label) => ({
    content_type: "text",
    title: quickReplyTitle(label),
    payload: label.slice(0, 1000),
  }));
  await postToInstagram(igUserId, recipientId, { text, quick_replies: quickReplies }, token, trace);
}

/** A private message to the person who wrote this comment: Meta allows one per comment, within 7 days. */
export async function sendPrivateReply(igUserId: string, commentId: string, commenterId: string, text: string, token: string, trace?: UpstreamTraceOptions,
  buttons: TemplateButton[] = []) {
  await postToInstagram(igUserId, commenterId, textWithButtons(text, buttons), token, trace, { commentId });
}

/** One message with buttons under its text. Instagram has link buttons and postbacks only, no call button. */
export async function sendButtons(igUserId: string, recipientId: string, text: string, buttons: TemplateButton[], token: string, trace?: UpstreamTraceOptions) {
  await postToInstagram(igUserId, recipientId, { attachment: { type: "template", payload: { template_type: "button", text, buttons } } }, token, trace);
}

/**
 * A picture leaves through /me/messages: the account's own address, which takes texts and cards, answers a picture with
 * «Unsupported request - method type: post» (live 2026-12-31). Meta downloads it before it answers, so it gets the same time
 * as on Messenger.
 */
export async function sendImageMessage(igUserId: string, recipientId: string, imageUrl: string, token: string, trace?: UpstreamTraceOptions) {
  await postToInstagram(igUserId, recipientId, { attachment: { type: "image", payload: { url: imageUrl } } }, token, trace,
    { timeoutMs: Math.max(IMAGES_MESSAGE_TIMEOUT_MS, env.metaApiTimeoutMs), from: "me" });
}

/** One card: a picture with a title, opening its page when tapped (generic template). */
export async function sendPictureCard(igUserId: string, recipientId: string, card: { imageUrl: string; title: string; link?: string }, token: string, trace?: UpstreamTraceOptions) {
  await postToInstagram(igUserId, recipientId, { attachment: { type: "template", payload: { template_type: "generic", elements: [{ title: card.title.slice(0, 80), image_url: card.imageUrl,
    ...(card.link ? { default_action: { type: "web_url", url: card.link }, buttons: [{ type: "web_url", url: card.link, title: "Дэлгэрэнгүй" }] } : {}) }] } } }, token, trace,
    { timeoutMs: Math.max(IMAGES_MESSAGE_TIMEOUT_MS, env.metaApiTimeoutMs) });
}

/** «Typing…» while the answer is made. Never «seen»: staff find the unread chats in the Instagram inbox by it. */
export async function sendTypingOn(recipientId: string, token: string, trace?: UpstreamTraceOptions) {
  if (isMetaOutboundDisabled()) return;
  await fetchWithRetry(graphMessagesEndpoint("me", token),
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recipient: { id: recipientId }, sender_action: "typing_on" }) },
    { upstream: "meta.instagram", timeoutMs: env.metaApiTimeoutMs, maxRetries: 0, retryBaseDelayMs: env.metaRetryBaseDelayMs,
      requestId: trace?.requestId, correlationId: trace?.correlationId, metricPrefix: "meta_api" });
}

/** The answer everyone sees, under the comment. */
export async function replyToInstagramComment(commentId: string, message: string, token: string, trace?: UpstreamTraceOptions) {
  if (isMetaOutboundDisabled()) {
    logMetaOutboundSuppressed(trace?.source || "meta.instagram", trace);
    return;
  }
  const params = new URLSearchParams({ access_token: token });
  const proof = appsecretProofFor(token);
  if (proof) params.set("appsecret_proof", proof);
  await fetchWithRetry(`${GRAPH_API_BASE}/${encodeURIComponent(commentId)}/replies?${params.toString()}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message }) },
    { upstream: "meta.instagram", timeoutMs: env.metaApiTimeoutMs, maxRetries: 0, retryBaseDelayMs: env.metaRetryBaseDelayMs,
      requestId: trace?.requestId, correlationId: trace?.correlationId, metricPrefix: "meta_api" });
}
