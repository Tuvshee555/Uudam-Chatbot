import { tracedSend } from "./inboundTrace";
import { appsecretProofFor, getEnv } from "./env";
import { isMetaOutboundDisabled, logMetaOutboundSuppressed } from "./metaOutboundKillSwitch";
import { logInfo, logWarn } from "./observability";
import { recordOutboundMessage } from "./outboundMessages";
import { fetchWithRetry, UpstreamHttpError } from "./resilience";
import { offerHumanButton } from "./humanButton";
import { quickReplyTitle } from "./quickReplyTitle";
import { isReferReply } from "./reply";
import { deliverMessengerText } from "./metaTextDelivery";
import { GRAPH_API_BASE } from "./metaGraph";
import { assertBotMaySend } from "./takeoverGuard";
import { isResizableUrl, mediaUrl } from "./mediaHost";

const env = getEnv();

// Messenger commonly re-compresses oversized/tall PNG uploads. For Cloudinary
// images, serve a high-quality JPEG variant first so Meta fetches a readable
// poster-sized asset instead of an over-large PNG.
//
// The height cap only exists to bound a pathological upload; it must never
// bite a real poster. `c_limit` scales BOTH axes to fit, so a height cap that
// is too low silently narrows the poster — and narrower is exactly what makes
// Messenger's own re-compression turn poster text to mush. A 1440px cap made
// 5-slice posters unreadable; a 4096px cap still shrank a full 2160x5160
// single-page poster to 1715px wide *and* inflated it from 721KB to 2199KB,
// because resampling defeats the source JPEG's own encoding. Full-height
// passthrough is both sharper and smaller, so keep the cap well clear of any
// real poster and let width carry the quality.
const MESSENGER_IMAGE_TRANSFORM = "f_jpg,q_100,c_limit,w_2160,h_8192";

export function toMessengerImageUrl(savedUrl: string): string {
  const imageUrl = mediaUrl(savedUrl);
  if (!isResizableUrl(imageUrl)) return imageUrl;
  if (!imageUrl.includes("/image/upload/")) return imageUrl;
  const transformed = `/image/upload/${MESSENGER_IMAGE_TRANSFORM}/`;
  if (imageUrl.includes(transformed)) return imageUrl;
  return imageUrl.replace("/image/upload/", transformed);
}

export type UpstreamTraceOptions = {
  requestId?: string;
  correlationId?: string;
  source?: string;
  deliveryKey?: string;
};

export const BOT_MESSAGE_METADATA = "uudam-bot-message";


async function postToMessenger(
  endpoint: string,
  body: Record<string, unknown>,
  trace?: UpstreamTraceOptions,
  timeoutMs = env.metaApiTimeoutMs,
) {
  if (isMetaOutboundDisabled()) {
    logMetaOutboundSuppressed(trace?.source || "meta.messenger", trace);
    return;
  }
  // Last line of defence: REFER/SILENT are internal "stay quiet" signals, never
  // text for a customer, whichever reply path let one through.
  const message = body.message as { text?: unknown } | undefined;
  if (typeof message?.text === "string" && isReferReply(message.text)) {
    logInfo("meta.messenger.machine_token_blocked", { requestId: trace?.requestId, source: trace?.source || "unknown" });
    return;
  }
  // A consultant took this customer over while the reply was being composed: the bot's message
  // must not land under theirs (takeoverGuard.ts). Throws StaffTakeoverSendBlocked.
  const recipientId = (body.recipient as { id?: string } | undefined)?.id ?? "";
  if ((body.message as { metadata?: unknown } | undefined)?.metadata === BOT_MESSAGE_METADATA) {
    await assertBotMaySend(recipientId, trace);
    body = { ...body, message: offerHumanButton(body.message as object) };
  }

  const startedAt = Date.now();
  const request = fetchWithRetry(
    endpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    {
      upstream: "meta.messenger",
      timeoutMs,
      maxRetries: 0,
      retryBaseDelayMs: env.metaRetryBaseDelayMs,
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      metricPrefix: "meta_api",
    },
  );
  // Sender actions have no message bubble. Counting typing as a send also prevents
  // retry cleanup when the subsequent customer-facing message fails.
  const { response, attempts } = await (body.sender_action ? request : tracedSend(request));
  logInfo("meta.messenger.request_success", {
    requestId: trace?.requestId,
    correlationId: trace?.correlationId,
    source: trace?.source || "unknown",
    attempts,
    durationMs: Date.now() - startedAt,
  });
  // The id Meta gives this message, so the thread check knows it was the bot (outboundMessages.ts).
  const sent = await response.json().catch(() => null) as { message_id?: string; recipient_id?: string } | null;
  if (sent?.message_id) {
    await recordOutboundMessage(String(sent.message_id), String(sent.recipient_id || recipientId)).catch((error) => {
      logWarn("meta.messenger.outbound_record_failed", { requestId: trace?.requestId, message: error instanceof Error ? error.name : "unknown" });
    });
  }
}

function graphMessagesEndpoint(token: string, edge: "messages" | "message_attachments" = "messages") {
  const params = new URLSearchParams({ access_token: token });
  // The proof is only valid with the secret of the app that issued the token — during the
  // app migration the old and new page tokens belong to different apps (env.ts maps them).
  const proof = appsecretProofFor(token);
  if (proof) params.set("appsecret_proof", proof);
  return `${GRAPH_API_BASE}/me/${edge}?${params.toString()}`;
}

function graphCommentEndpoint(commentId: string, token: string) {
  const params = new URLSearchParams({ access_token: token });
  const proof = appsecretProofFor(token);
  if (proof) params.set("appsecret_proof", proof);
  return `${GRAPH_API_BASE}/${commentId}/comments?${params.toString()}`;
}

export async function sendTextMessage(
  recipientId: string,
  text: string,
  token: string,
  trace?: UpstreamTraceOptions,
) {
  if (isReferReply(text) || isMetaOutboundDisabled()) {
    // Keep the transport's existing sentinel/kill-switch boundary before splitting.
    await postToMessenger(graphMessagesEndpoint(token), { recipient: { id: recipientId }, message: { text } }, trace);
    return;
  }
  await deliverMessengerText(recipientId, text, async part => postToMessenger(
    graphMessagesEndpoint(token),
    {
      messaging_type: "RESPONSE",
      recipient: { id: recipientId },
      message: { text: part, metadata: BOT_MESSAGE_METADATA },
    },
    trace,
  ), trace?.deliveryKey);
}

export async function replyToComment(
  commentId: string,
  message: string,
  token: string,
  trace?: UpstreamTraceOptions,
) {
  await postToMessenger(
    graphCommentEndpoint(commentId, token),
    { message },
    trace,
  );
}

/** A private message to the person who wrote this comment: Meta allows one per comment, within 7 days. */
export async function sendPrivateReply(commentId: string, text: string, token: string, trace?: UpstreamTraceOptions, buttons: TemplateButton[] = []) {
  await postToMessenger(graphMessagesEndpoint(token),
    { messaging_type: "RESPONSE", recipient: { comment_id: commentId }, message: { ...textWithButtons(text, buttons), metadata: BOT_MESSAGE_METADATA } }, trace);
}

export type TemplateButton = { type: "phone_number"; title: string; payload: string } | { type: "web_url"; title: string; url: string };

/** The text, as a button template when it has buttons. */
export const textWithButtons = (text: string, buttons: TemplateButton[]) => (buttons.length
  ? { attachment: { type: "template", payload: { template_type: "button", text, buttons } } } : { text });

/** One message with up to three buttons under its text (button template). */
export async function sendButtons(recipientId: string, text: string, buttons: TemplateButton[], token: string, trace?: UpstreamTraceOptions) {
  await postToMessenger(graphMessagesEndpoint(token), {
    messaging_type: "RESPONSE",
    recipient: { id: recipientId },
    message: { attachment: { type: "template", payload: { template_type: "button", text, buttons } }, metadata: BOT_MESSAGE_METADATA },
  }, trace);
}

export async function sendTypingOn(
  recipientId: string,
  token: string,
  trace?: UpstreamTraceOptions,
) {
  await postToMessenger(
    graphMessagesEndpoint(token),
    {
      recipient: { id: recipientId },
      sender_action: "typing_on",
    },
    trace,
  );
}

export { quickReplyTitle };

/** A tappable chip: its short title, and the text the tap sends («3» -> «3. <trip>»). A plain text is both. */
export type Chip = string | { title: string; payload: string };

function quickRepliesOf(chips: Chip[]) {
  return chips.slice(0, 11).map((chip) => {
    const { title, payload } = typeof chip === "string" ? { title: chip, payload: chip } : chip;
    return { content_type: "text", title: quickReplyTitle(title), payload: payload.slice(0, 1000) };
  });
}

/**
 * Send inline quick-reply buttons after a text message.
 * Buttons appear as tappable chips below the message in Messenger.
 */
export async function sendQuickReplies(
  recipientId: string,
  text: string,
  labels: Chip[],
  token: string,
  trace?: UpstreamTraceOptions,
) {
  const quickReplies = quickRepliesOf(labels);
  if (isReferReply(text) || isMetaOutboundDisabled()) {
    await postToMessenger(graphMessagesEndpoint(token), { recipient: { id: recipientId }, message: { text } }, trace);
    return;
  }
  await deliverMessengerText(recipientId, text, async (part, last) => postToMessenger(
    graphMessagesEndpoint(token),
    {
      messaging_type: "RESPONSE",
      recipient: { id: recipientId },
      message: { text: part, ...(last ? { quick_replies: quickReplies } : {}), metadata: BOT_MESSAGE_METADATA },
    },
    trace,
  ), trace?.deliveryKey);
}

/** Meta's limit for one message of cards. */
export const MAX_CAROUSEL_CARDS = 10;

export type CarouselCard = {
  imageUrl: string;
  title?: string;
  subtitle?: string;
  /** Opened when the picture is tapped. */
  link?: string;
  /** Comes back as a postback carrying `payload`. */
  button?: { title: string; payload: string };
};

/**
 * One swipeable row of cards (generic template): a square picture each, with an optional title, a line under it and a
 * button. Standard pages_messaging permission. Picture addresses must be public HTTPS.
 */
export async function sendImageCarousel(
  recipientId: string,
  cards: CarouselCard[],
  token: string,
  trace?: UpstreamTraceOptions,
  chips: Chip[] = [],
) {
  const elements = cards.slice(0, MAX_CAROUSEL_CARDS).map((card) => ({
    title: (card.title || " ").slice(0, 80),
    ...(card.subtitle ? { subtitle: card.subtitle.slice(0, 80) } : {}),
    image_url: toMessengerImageUrl(card.imageUrl),
    ...(card.link ? { default_action: { type: "web_url", url: card.link, webview_height_ratio: "full" } } : {}),
    ...(card.button ? { buttons: [{ type: "postback", title: card.button.title.slice(0, 20), payload: card.button.payload.slice(0, 1000) }] } : {}),
  }));
  await postToMessenger(
    graphMessagesEndpoint(token),
    {
      messaging_type: "RESPONSE",
      recipient: { id: recipientId },
      message: {
        attachment: {
          type: "template",
          payload: {
            template_type: "generic",
            image_aspect_ratio: "square",
            elements,
          },
        },
        ...(chips.length ? { quick_replies: quickRepliesOf(chips) } : {}),
        metadata: BOT_MESSAGE_METADATA,
      },
    },
    trace,
    Math.max(IMAGES_MESSAGE_TIMEOUT_MS, env.metaApiTimeoutMs),
  );
}

/**
 * Send an image to a Messenger recipient via the attachment API.
 * No extra Meta approval needed — standard pages_messaging permission covers this.
 * imageUrl must be a publicly accessible HTTPS URL.
 */
/** Meta's limit for one message with several pictures. */
export const MAX_IMAGES_PER_MESSAGE = 30;

/**
 * Meta downloads every picture before it answers: one took 2-5 s live (2026-12-03). Giving up early would lose the message
 * id, and the thread check would then read the bot's own pictures as a consultant's message (staffTakeover.ts).
 */
export const IMAGES_MESSAGE_TIMEOUT_MS = 30_000;

/** Several pictures as ONE message (Send API `attachments`): Messenger shows them together as an album. */
export async function sendImagesMessage(recipientId: string, imageUrls: string[], token: string, trace?: UpstreamTraceOptions, buttons: Chip[] = []) {
  await postToMessenger(
    graphMessagesEndpoint(token),
    {
      messaging_type: "RESPONSE",
      recipient: { id: recipientId },
      message: {
        attachments: imageUrls.slice(0, MAX_IMAGES_PER_MESSAGE).map((url) => ({ type: "image", payload: { url: toMessengerImageUrl(url) } })),
        ...(buttons.length ? { quick_replies: quickRepliesOf(buttons) } : {}),
        metadata: BOT_MESSAGE_METADATA,
      },
    },
    trace,
    Math.max(IMAGES_MESSAGE_TIMEOUT_MS, env.metaApiTimeoutMs),
  );
}

/** A picture given to Meta as a file, so Meta has nothing to download. Nobody receives anything: the id it returns is sent after. */
export async function uploadImageAttachment(jpeg: ArrayBuffer, token: string, trace?: UpstreamTraceOptions): Promise<string> {
  if (isMetaOutboundDisabled()) throw new Error("meta_outbound_disabled");
  const body = new FormData();
  body.append("message", JSON.stringify({ attachment: { type: "image", payload: { is_reusable: true } } }));
  body.append("filedata", new Blob([jpeg], { type: "image/jpeg" }), "trip.jpg");
  const { response } = await fetchWithRetry(graphMessagesEndpoint(token, "message_attachments"), { method: "POST", body }, {
    upstream: "meta.messenger", timeoutMs: IMAGE_UPLOAD_TIMEOUT_MS, maxRetries: 0, retryBaseDelayMs: env.metaRetryBaseDelayMs,
    requestId: trace?.requestId, correlationId: trace?.correlationId, metricPrefix: "meta_api",
  });
  const { attachment_id: id } = await response.json() as { attachment_id?: string };
  if (!id) throw new Error("meta_attachment_id_missing");
  return id;
}
const IMAGE_UPLOAD_TIMEOUT_MS = 12_000;

/** Meta's own reason for refusing a call (code, subcode, words), for the log. Never the address, which holds the token. */
export function metaRefusalReason(error: unknown): { metaCode?: number; metaSubcode?: number; metaMessage?: string } {
  const body = error instanceof UpstreamHttpError ? error.bodySnippet : "";
  const number = (key: string) => { const found = new RegExp(`"${key}"\\s*:\\s*(\\d+)`).exec(body)?.[1]; return found ? Number(found) : undefined; };
  return { metaCode: number("code"), metaSubcode: number("error_subcode"),
    metaMessage: /"message"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(body)?.[1]?.replace(/access_token=[^&\s"]+/gu, "access_token=…").slice(0, 200) };
}

export async function sendImageMessage(
  recipientId: string,
  /** A public HTTPS address, or the id of a picture uploaded before ({@link uploadImageAttachment}). */
  image: string | { attachmentId: string },
  token: string,
  trace?: UpstreamTraceOptions,
  /** Messenger drops a message's quick replies once another message follows: the last picture carries them again. */
  buttons: string[] = [],
) {
  await postToMessenger(
    graphMessagesEndpoint(token),
    {
      messaging_type: "RESPONSE",
      recipient: { id: recipientId },
      message: {
        attachment: {
          type: "image",
          payload: typeof image === "string" ? { url: toMessengerImageUrl(image), is_reusable: true } : { attachment_id: image.attachmentId },
        },
        ...(buttons.length ? { quick_replies: quickRepliesOf(buttons) } : {}),
        metadata: BOT_MESSAGE_METADATA,
      },
    },
    trace,
    Math.max(IMAGES_MESSAGE_TIMEOUT_MS, env.metaApiTimeoutMs),
  );
}
