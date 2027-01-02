import {
  sendImageCarousel,
  sendImageMessage,
  sendTextMessage,
  sendTypingOn,
} from "./messenger";
import { sendTextMessage as sendIgTextMessage, sendTypingOn as sendInstagramTypingOn } from "./instagram";
import { isStaffTakeoverSendBlocked } from "./takeoverGuard";
import { appendMessage } from "./conversation";
import { sendFbFileAttachment, sendFbFileByUrl } from "./fbAttachmentUpload";
import { storeSenderName } from "./pause";
import { listTrips } from "./travelOps";
import {
  extractTripBrochureAttachmentId,
  extractTripPhotosForReply,
  extractTripPhotosForUserMessage,
  MAX_TRIP_PHOTOS,
} from "./welcomeFlow";
import {
  getTripBrochureAsset,
  getTripWebsiteLink,
  isPosterLinkedTrip,
  phoneticLatinText,
  resolveTripFromUserMessage,
  withoutHiddenTrips,
} from "./travelFastPathsSearch";
import type { TravelTrip } from "./travelTypes";
import { hasPaymentClaimIntent } from "./reply";
import { normText } from "./travelTextNorm";
import { asksAboutOwnBooking } from "./messageNeed";
import { getEnv } from "./env";
import {
  classifyError,
  hashIdentifier,
  logError,
  logInfo,
  logWarn,
  recordCounter,
  recordHistogram,
} from "./observability";
import type { Platform } from "./webhookDedup";
import { getReplyMediaPolicy, limitReplyPhotos, recordReplyMediaDelivery } from "./replyMediaPolicy";
import {
  isFrustratedHandoffRequest as detectFrustratedHandoffRequest,
  isHandoffRequest as detectHandoffRequest,
} from "./handoffDetection";
import { humanChips } from "./humanButton";
import { GRAPH_API_BASE } from "./metaGraph";
import { isSharedTripPost } from "./sharedTripPost";

const FALLBACK_SEND_ERROR_MESSAGE = "Уучлаарай, мессеж илгээхэд алдаа гарлаа.";
const MAX_PHOTO_ONLY_PHOTOS = MAX_TRIP_PHOTOS;

export async function sendPlatformMessage(
  platform: Platform,
  senderId: string,
  text: string,
  token: string | null | undefined,
  pageId: string,
  igUserId?: string | null,
  trace?: { requestId: string; correlationId: string; source: string; deliveryKey?: string },
  options?: { allowFallback?: boolean },
) {
  const startedAt = Date.now();
  const finish = (
    delivered: boolean,
    outcome: "primary_sent" | "primary_failed" | "fallback_sent" | "fallback_failed" | "missing_token",
  ) => {
    recordCounter("webhook.send.delivery_total", 1, { platform, outcome });
    recordHistogram("webhook.send.latency_ms", Date.now() - startedAt, { platform, outcome });
    return delivered;
  };
  // A failed send is logged and retried, never covered by telling the customer
  // "Уучлаарай, мессеж илгээхэд алдаа гарлаа." — callers must opt in explicitly.
  const allowFallback = options?.allowFallback ?? false;
  if (!token) {
    recordCounter("webhook.send.missing_token_total", 1, { platform });
    logError("webhook.send.missing_token", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      pageId,
      senderHash: hashIdentifier(senderId),
    });
    return finish(false, "missing_token");
  }
  recordCounter("webhook.send.attempted_total", 1, { platform });
  try {
    if (platform === "facebook") {
      await sendTextMessage(senderId, text, token, trace);
    } else {
      await sendIgTextMessage(igUserId || "", senderId, text, token, trace);
    }
    recordCounter("webhook.send.success_total", 1, { platform });
    return finish(true, "primary_sent");
  } catch (error) {
    // Not a failure: a consultant owns the conversation now. The turn ends silently (webhook.ts).
    if (isStaffTakeoverSendBlocked(error)) throw error;
    recordCounter("webhook.send.failed_total", 1, { platform });
    logError("webhook.send.primary_failed", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      pageId,
      senderHash: hashIdentifier(senderId),
      classification: classifyError(error),
      message: error instanceof Error ? error.message : String(error),
      bodySnippet:
        error && typeof error === "object" && "bodySnippet" in error
          ? String((error as { bodySnippet?: unknown }).bodySnippet || "")
          : undefined,
    });
    if (!allowFallback || text === FALLBACK_SEND_ERROR_MESSAGE) {
      return finish(false, "primary_failed");
    }
    recordCounter("webhook.send.fallback_attempted_total", 1, { platform });
    let fallbackSent = false;
    try {
      if (platform === "facebook") {
        await sendTextMessage(senderId, FALLBACK_SEND_ERROR_MESSAGE, token, trace);
      } else {
        await sendIgTextMessage(
          igUserId || "",
          senderId,
          FALLBACK_SEND_ERROR_MESSAGE,
          token,
          trace,
        );
      }
      recordCounter("webhook.send.fallback_success_total", 1, { platform });
      fallbackSent = true;
    } catch (fallbackError) {
      recordCounter("webhook.send.fallback_failed_total", 1, { platform });
      logError("webhook.send.fallback_failed", {
        requestId: trace?.requestId,
        correlationId: trace?.correlationId,
        platform,
        pageId,
        senderHash: hashIdentifier(senderId),
        classification: classifyError(fallbackError),
        message:
          fallbackError instanceof Error
            ? fallbackError.message
            : String(fallbackError),
        bodySnippet:
          fallbackError &&
          typeof fallbackError === "object" &&
          "bodySnippet" in fallbackError
            ? String(
                (fallbackError as { bodySnippet?: unknown }).bodySnippet || "",
              )
            : undefined,
      });
    }
    return finish(false, fallbackSent ? "fallback_sent" : "fallback_failed");
  }
}
function imageAttachment(url: string): { type: "image"; url: string } {
  return { type: "image", url };
}

function fileAttachment(url: string): { type: "file"; url: string } {
  return { type: "file", url };
}

export async function recordImageMessage(senderId: string, photoUrls: string[]) {
  if (photoUrls.length === 0) return;
  await appendMessage(
    senderId,
    "assistant",
    "",
    photoUrls.map(imageAttachment),
  ).catch(() => {});
}

export async function recordFileMessage(senderId: string, fileUrl: string) {
  if (!fileUrl) return;
  await appendMessage(senderId, "assistant", "", [fileAttachment(fileUrl)]).catch(() => {});
}

export function getTripPhotoUrls(trip: TravelTrip | null | undefined): string[] {
  if (!trip || !Array.isArray(trip.photo_urls)) return [];
  return trip.photo_urls
    .filter((url): url is string => typeof url === "string" && url.startsWith("https://"))
    .slice(0, MAX_PHOTO_ONLY_PHOTOS);
}

export function normalizePhotoOnlyText(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isPhotoOnlyFollowup(text: string) {
  const normalized = normalizePhotoOnlyText(text);
  return [
    "again",
    "more",
    "photo",
    "photos",
    "zurag",
    "zurguud",
    "дахин",
    "дахиад",
    "дахиад зураг",
    "дахин зураг",
    "зураг",
    "зургууд",
    "өөр зураг",
    "more photo",
    "more photos",
  ].includes(normalized);
}

export function pickTripsByIds(trips: TravelTrip[], ids: string[]) {
  const byId = new Map(trips.map((trip) => [trip.id, trip] as const));
  return ids.map((id) => byId.get(id)).filter((trip): trip is TravelTrip => Boolean(trip));
}

export function pickNumberedTripChoice(text: string, trips: TravelTrip[]) {
  const normalized = normalizePhotoOnlyText(text);
  if (!/^[1-9]$/.test(normalized)) return null;
  const index = Number.parseInt(normalized, 10) - 1;
  return index >= 0 && index < trips.length ? trips[index] : null;
}

export function buildPhotoOnlyAmbiguousPrompt(trips: TravelTrip[]) {
  return [
    "Яг аль аяллын зураг үзэх вэ?",
    ...trips.slice(0, 3).map((trip, index) => `${index + 1}. ${trip.route_name}`),
  ].join("\n");
}

export async function sendPhotoAlbum(
  senderId: string,
  photoUrls: string[],
  token?: string | null,
  trace?: { requestId: string; correlationId: string },
): Promise<void> {
  if (!token || photoUrls.length === 0) return;
  const traceOpts = {
    requestId: trace?.requestId,
    correlationId: trace?.correlationId,
    source: "api.webhook.album",
  };
  const delivered: string[] = [];
  recordReplyMediaDelivery("photo", "attempted", photoUrls.length);
  try {
    await sendImageCarousel(
      senderId,
      photoUrls.map((url) => ({ imageUrl: url })),
      token,
      traceOpts,
      humanChips(),
    );
    delivered.push(...photoUrls);
  } catch {
    for (const url of photoUrls) {
      try {
        await sendImageMessage(senderId, url, token, traceOpts);
        delivered.push(url);
      } catch {
      }
    }
  }
  recordReplyMediaDelivery("photo", "sent", delivered.length);
  recordReplyMediaDelivery("photo", "failed", photoUrls.length - delivered.length);
  await recordImageMessage(senderId, delivered);
}

/** Returns the trip page link it sent as its own message, if it did: the trip's pictures follow that link too (tripCards/send.ts). */
export async function sendTripMediaForReply(
  platform: Platform,
  senderId: string,
  replyText: string,
  userText: string,
  token: string | null | undefined,
  pageId: string,
  igUserId?: string | null,
  trace?: { requestId: string; correlationId: string; source: string },
): Promise<string | void> {
  if (platform !== "facebook" || !token) {
    recordCounter("webhook.trip_media_skipped_total", 1, { platform, reason: !token ? "missing_token" : "unsupported_platform" });
    return;
  }
  const policy = getReplyMediaPolicy(userText, replyText);
  recordCounter("webhook.trip_media_policy_total", 1, { platform, reason: policy.reason });
  if (!policy.allowed) return;
  try {
    // A trip staff hid from customers never sends its photos, PDF or page link (2026-11-06).
    const tripsForPhotos = withoutHiddenTrips(await listTrips({ limit: 5000 }));
    const activeTrips = tripsForPhotos.filter((trip) => trip.status === "active");
    const mediaResolution = resolveTripFromUserMessage(userText || replyText, activeTrips, {
      allowLooseFallback: false,
    });
    const brochure = extractTripBrochureAttachmentId(replyText, tripsForPhotos, { userText });
    if (brochure) {
      // The owner's call (2026-10-02): a link to the live trip page instead of
      // the PDF file — it never goes stale, unlike a sent file. Only when the
      // resolved trip is actually published on the website; otherwise the PDF
      // is still what the customer gets rather than nothing.
      const websiteLink = mediaResolution.status === "verified" ? getTripWebsiteLink(mediaResolution.trip) : null;
      if (websiteLink) {
        recordReplyMediaDelivery("trip_link", "attempted");
        try {
          await sendTextMessage(senderId, `Дэлгэрэнгүй мэдээлэл, үнэ, зургийг эндээс харна уу 👉 ${websiteLink}`, token, {
            requestId: trace?.requestId,
            correlationId: trace?.correlationId,
            source: "api.webhook.trip_link",
          });
          recordReplyMediaDelivery("trip_link", "sent");
          await appendMessage(senderId, "assistant", `👉 ${websiteLink}`).catch(() => {});
          recordCounter("webhook.trip_link_sent_total", 1, { platform });
          logInfo("webhook.trip_link_sent", {
            requestId: trace?.requestId,
            correlationId: trace?.correlationId,
            platform,
            pageId,
            senderHash: hashIdentifier(senderId),
          });
          return websiteLink;
        } catch (error) {
          recordReplyMediaDelivery("trip_link", "failed");
          logWarn("webhook.trip_link_send_failed", {
            requestId: trace?.requestId,
            correlationId: trace?.correlationId,
            platform,
            pageId,
            senderHash: hashIdentifier(senderId),
            classification: classifyError(error),
          });
        }
      }
      recordReplyMediaDelivery("pdf", "attempted");
      const sent =
        brochure.type === "id"
          ? await sendFbFileAttachment(senderId, brochure.value, token)
          : await sendFbFileByUrl(senderId, brochure.value, token);
      if (sent) {
        recordReplyMediaDelivery("pdf", "sent");
        await recordFileMessage(senderId, brochure.value);
        recordCounter("webhook.trip_pdf_sent_total", 1, { platform });
        logInfo("webhook.trip_pdf_sent", {
          requestId: trace?.requestId,
          correlationId: trace?.correlationId,
          platform,
          pageId,
          senderHash: hashIdentifier(senderId),
          sourceType: brochure.type,
        });
        return;
      }
      recordReplyMediaDelivery("pdf", "failed");
      logWarn("webhook.trip_pdf_send_failed", {
        requestId: trace?.requestId,
        correlationId: trace?.correlationId,
        platform,
        pageId,
        senderHash: hashIdentifier(senderId),
        sourceType: brochure.type,
      });
    }
    // A poster trip's whole point is the PDF: Messenger recompresses poster
    // images until the itinerary text is unreadable, which is the complaint
    // this replaced. If the PDF is missing or its send failed, send nothing
    // and leave it for staff rather than falling back to those images.
    if (mediaResolution.status === "verified" && isPosterLinkedTrip(mediaResolution.trip)) {
      recordCounter("webhook.trip_media_skipped_total", 1, { platform, reason: "poster_pdf_unavailable_or_failed" });
      if (!getTripBrochureAsset(mediaResolution.trip)) {
        logWarn("webhook.poster_linked_trip_missing_pdf", {
          requestId: trace?.requestId,
          correlationId: trace?.correlationId,
          platform,
          pageId,
          senderHash: hashIdentifier(senderId),
          tripId: mediaResolution.trip.id,
          posterTripId: String(
            ((mediaResolution.trip.extra || {}) as Record<string, unknown>).poster_trip_id || "",
          ),
        });
      }
      return;
    }
    const inferredPhotos = extractTripPhotosForReply(replyText, tripsForPhotos, { userText });
    const tripPhotos = limitReplyPhotos(
      inferredPhotos.length > 0
        ? inferredPhotos
        : extractTripPhotosForUserMessage(userText, tripsForPhotos), policy.photoLimit);
    if (tripPhotos.length === 0) {
      recordCounter("webhook.trip_media_skipped_total", 1, { platform, reason: "no_matching_photos" });
    }
    logInfo("webhook.trip_photos_selected", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      pageId,
      senderHash: hashIdentifier(senderId),
      matchedCount: tripPhotos.length,
      selectedHosts: tripPhotos.map((url) => {
        try {
          return new URL(url).host;
        } catch {
          return "invalid_url";
        }
      }),
    });
    const deliveredPhotos: string[] = [];
    for (const url of tripPhotos) {
      recordReplyMediaDelivery("photo", "attempted");
      try {
        await sendImageMessage(senderId, url, token, {
          requestId: trace?.requestId,
          correlationId: trace?.correlationId,
          source: "api.webhook.trip_photo",
        });
        deliveredPhotos.push(url);
        recordReplyMediaDelivery("photo", "sent");
      } catch (error) {
        recordReplyMediaDelivery("photo", "failed");
        logWarn("webhook.trip_photo_send_failed", {
          requestId: trace?.requestId,
          correlationId: trace?.correlationId,
          platform,
          pageId,
          senderHash: hashIdentifier(senderId),
          photoHost:
            (() => {
              try {
                return new URL(url).host;
              } catch {
                return "invalid_url";
              }
            })(),
          classification: classifyError(error),
          message: error instanceof Error ? error.message : String(error),
          bodySnippet:
            error && typeof error === "object" && "bodySnippet" in error
              ? String((error as { bodySnippet?: unknown }).bodySnippet || "")
              : undefined,
        });
      }
    }
    if (deliveredPhotos.length > 0) {
      await recordImageMessage(senderId, deliveredPhotos);
      recordCounter("webhook.trip_photos_sent_total", 1, {
        platform,
        photoCount: String(deliveredPhotos.length),
      });
    }
  } catch (error) {
    recordCounter("webhook.trip_media_stage_failed_total", 1, { platform });
    logWarn("webhook.trip_media_stage_failed", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      pageId,
      senderHash: hashIdentifier(senderId),
      classification: classifyError(error),
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function fetchAndStoreFbName(senderId: string, token: string): Promise<void> {
  // Conversations API: page reads its OWN conversations — allowed with pages_messaging.
  // This avoids the blocked /{psid}?fields=name endpoint (needs Advanced Access).
  try {
    const pageId = getEnv().facebookPages[0]?.pageId ?? "";
    if (!pageId) return;
    const url =
      `${GRAPH_API_BASE}/${encodeURIComponent(pageId)}/conversations` +
      `?user_id=${encodeURIComponent(senderId)}&fields=participants&access_token=${encodeURIComponent(token)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return;
    const data = (await res.json()) as {
      data?: Array<{ participants?: { data?: Array<{ name?: string; id?: string }> } }>;
    };
    const participants = data.data?.[0]?.participants?.data ?? [];
    const person = participants.find(
      (p) => p.id !== pageId && typeof p.name === "string" && p.name.trim(),
    );
    if (person?.name?.trim()) {
      await storeSenderName(senderId, person.name.trim());
    }
  } catch {
    // non-critical
  }
}
/** «Typing…» on either app; it never fails the answer. */
export async function sendTypingIndicator(
  platform: "facebook" | "instagram",
  recipientId: string,
  token: string | null | undefined,
  pageId: string,
  trace?: { requestId: string; correlationId: string; source: string },
) {
  if (!token) {
    logWarn("webhook.typing.missing_token", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      pageId,
      recipientHash: hashIdentifier(recipientId),
    });
    return;
  }
  try {
    await (platform === "facebook" ? sendTypingOn : sendInstagramTypingOn)(recipientId, token, trace);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes("2018048")) return;
    logWarn("webhook.typing.failed", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      pageId,
      recipientHash: hashIdentifier(recipientId),
      classification: classifyError(error),
      message: msg,
      bodySnippet:
        error && typeof error === "object" && "bodySnippet" in error
          ? String((error as { bodySnippet?: unknown }).bodySnippet || "")
          : undefined,
    });
  }
}
export function normalizeLowerText(value: string): string {
  return value.trim().toLowerCase();
}
export function isQuickInfoKeyword(text: string, keywords: string[]): boolean {
  const normalized = normalizeLowerText(text);
  if (!normalized) return false;
  for (const keyword of keywords) {
    if (normalizeLowerText(keyword) === normalized) return true;
  }
  return false;
}
export function isHandoffRequest(text: string, keywords: string[]): boolean {
  return detectHandoffRequest(text, keywords);
}

export function isFrustratedHandoffRequest(text: string): boolean {
  return detectFrustratedHandoffRequest(text);
}
// Defined in the dependency-free leaf module so travelFastPaths.ts can offer
// this label on every quick-reply set without importing this file.
export { CONTACT_OPERATOR_LABEL, isContactOperatorTap } from "./contactLabels";
// Sent when the bot would repeat its previous reply word-for-word. Must never
// scold ("өмнө нь хэлсэн") and never fake an error.
export const DUPLICATE_REPLY_NUDGE =
  "Өөр асуух зүйл байвал бичээрэй 😊 Утасны дугаараа үлдээвэл манай аяллын зөвлөх тан руу шууд холбогдоно.";
const BOOKING_INTENT_KEYWORDS = [
  "захиал",
  "бүртгүүл",
  "суудал ав",
  "тийз ав",
  "book",
  "booking",
];

/**
 * The same keywords in phonetic space, so Latin-typed Mongolian counts too.
 *
 * Mongolians routinely type Cyrillic words in Latin letters ("zahialga hiie",
 * "burtguuleh"). Matching only the Cyrillic forms missed those outright: a
 * real customer typed "zahialga hiie" — an unambiguous buy signal — and the
 * bot re-sent the same price block it had just sent instead of starting the
 * booking flow (seen in a live conversation, 2026-09-11). phoneticLatinText
 * collapses both scripts onto one spelling, so one list covers both.
 */
const BOOKING_INTENT_KEYWORDS_PHONETIC = Array.from(
  new Set(BOOKING_INTENT_KEYWORDS.map((keyword) => phoneticLatinText(keyword))),
).filter(Boolean);

// A booking word inside a question ABOUT a booking is not a request to make one: its status, a cancellation or
// change, a refund, its terms, a payment already made, a hypothetical. "захиалгаа цуцлах боломжтой юу" and
// "миний захиалга баталгаажсан уу" were answered with "Утасны дугаараа бичнэ үү." and no lead (found 2026-11-06).
const BOOKING_CANCEL_OR_CHANGE = /цуцл|цуцал|буцаан\s+(?:ав|олго)\p{L}*|буцаалт|мөнгө\s+буцаа|өөрчил|өөрчл|хойшлуул|cancel|refund|cuclah|bucaan|bucaalt/u;
const BOOKING_STATUS = /баталгаажс|баталгаажл|баталгаажуулс|юу\s+болсон|яасан|хаана\s+явна|batalgaajs|batalgaajl/u;
const BOOKING_HYPOTHETICAL = /захиалбал|захиалвал|захиалсан\s+бол|захиалахад|zahialbal|zahialwal|zahialahad/u;
const BOOKING_TERMS_WORD = /урьдчилгаа|нөхцөл|бичиг\s*баримт|хураамж|(?<!хө)төлбөр|баталгаа|uridchilgaa|nuhtsul|tulbur/u;
const ASKING = /[?？]|(?:^|\s)(?:уу|үү|юу|юү|вэ|бэ|яаж|хэрхэн|ямар|хэд|хэзээ|uu|yu|ve|yaaj|herhen|yamar|hed)(?=\s|$)/u;

/** True when the message asks ABOUT a booking (status, cancel, refund, terms, "paid and asking", a hypothetical). */
export function isQuestionAboutBooking(text: string): boolean {
  if (hasPaymentClaimIntent(text)) return true;
  const norm = normText(text);
  if (BOOKING_CANCEL_OR_CHANGE.test(norm) || BOOKING_STATUS.test(norm) || BOOKING_HYPOTHETICAL.test(norm)) return true;
  // A booking already made, in any script or spelling: "zahialgaa tsutslah uu", "Миний захиалсан аялал хэзээ гарах вэ"
  // (both got "Утасны дугаараа бичнэ үү.", 2026-11-11). The need gate reads them as existing_booking.
  if (asksAboutOwnBooking(text)) return true;
  // "урьдчилгаа яаж захиалга өгдөг вэ": a question about how booking works, not "book it".
  return BOOKING_TERMS_WORD.test(norm) && ASKING.test(norm);
}

export function isBookingIntent(message: string): boolean {
  // «Захиалгат галт тэрэгний аялал» is a chartered train, not a booking (12-21: «Утасны дугаараа бичнэ үү»).
  // Nor is a link: «faceBOOK.com/share/…» asked for a phone number and recorded a booking (live 12-27).
  const text = message.replace(/(?:https?:\/\/|www\.)\S+/giu, " ").replace(/(?<!\p{L})(?:захиалгат|zahialgat)(?!\p{L})/giu, " ");
  const normalized = normalizeLowerText(text);
  if (!normalized) return false;
  const phonetic = phoneticLatinText(text);
  const keywordHit = BOOKING_INTENT_KEYWORDS.some((keyword) => normalized.includes(keyword))
    || (Boolean(phonetic) && BOOKING_INTENT_KEYWORDS_PHONETIC.some((keyword) => phonetic.includes(keyword)));
  return keywordHit && !isQuestionAboutBooking(text);
}
// Mongolian mobile numbers are 8 digits starting with 6, 8, or 9. A 7-prefix
// 8-digit number is an Ulaanbaatar LANDLINE (e.g. the agency's own 7713-6633),
// which must never be captured as a customer lead phone; 5 is not a mobile
// prefix either.
const MONGOLIAN_MOBILE_RE = /(?<!\d)[689]\d{7}(?!\d)/;
export function extractPhoneNumber(text: string): string {
  const compact = text.replace(/[\s\-()]/g, "");
  const match = compact.match(MONGOLIAN_MOBILE_RE);
  return match ? match[0] : "";
}
/** The customer's own phone number; a shared post of ours carries only the company's numbers (sharedTripPost.ts). */
export function customerPhoneIn(text: string): string {
  return isSharedTripPost(text) ? "" : extractPhoneNumber(text);
}
/**
 * True when the message is essentially JUST a phone number (the customer
 * answering the bot's "утасны дугаараа үлдээгээрэй" ask). Such messages get
 * a deterministic thank-you instead of an AI round-trip; a phone bundled
 * with a real question ("99119911 <хот> явмаар байна") continues to the AI.
 */
export function isPhoneOnlyMessage(text: string): boolean {
  const besideTheNumber = (said: string) => said.replace(/[\s\-()+.]/g, "").replace(MONGOLIAN_MOBILE_RE, "").replace(/[^\p{L}\p{N}]+/gu, "").length;
  // «Aan za 9911 …», «миний дугаар …»: a polite word and nothing else; «За 9911 … үнэ» still asks the price.
  return besideTheNumber(text) <= 3
    || besideTheNumber(text.replace(/(?<!\p{L})(?:аан|за+|ок|aan|za+|ok|okey|миний|minii|дугаар|dugaar|утас|utas)(?!\p{L})/giu, " ")) === 0;
}
/** Does the comment ask for something? The words are the admin's list, one per line; `/…/` is a regular expression. */
export function isCommentTriggerMatch(commentText: string, patterns: string[]): boolean {
  const normalized = normalizeLowerText(commentText);
  if (!normalized) return false;
  for (const pattern of patterns) {
    const token = normalizeLowerText(pattern);
    if (!token) continue;
    if (token.startsWith("/") && token.endsWith("/") && token.length > 2) {
      try {
        const regex = new RegExp(token.slice(1, -1), "i");
        if (regex.test(commentText)) return true;
      } catch {
      }
      continue;
    }
    // «+», «.»: the whole comment is that sign («+», «+++», «+1»), never a full stop inside a sentence.
    if (!/[\p{L}\p{N}]/u.test(token)) {
      if (normalized.includes(token) && !/\p{L}/u.test(normalized) && normalized.length <= 5) return true;
      continue;
    }
    // A short word counts only as a word of its own: «үнэ» is not in «үнэхээр гоё», «hed» not in «hedgehog».
    if (token.length <= 5 ? new RegExp(`(?<![\\p{L}\\p{N}])${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(normalized)
      : normalized.includes(token)) return true;
  }
  return false;
}
