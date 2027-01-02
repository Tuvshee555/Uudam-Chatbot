import { didYouMeanPlace } from "../../lib/placeDidYouMean";
import type { NextApiRequest, NextApiResponse } from "next";
import { waitUntil } from "@vercel/functions";
import { hubPageToken, isUrsgalHubDelivery, primeUrsgalHubToken, ursgalHubConfig, ursgalHubDeliveryProblem } from "../../lib/ursgalHub";
import { askOpenAI } from "../../lib/openaiProvider";
import { askOpenAIChatParts } from "../../lib/openaiFallback";
import { matchFlow, findTriggeredFlow, getFlowState, setFlowState, clearFlowState, newRuntimeState, runFlowFrom, resumeFlowWithInput, type FlowRule, type FlowDoc, type FlowEffects, type FlowRuntimeState, type RunOutcome, } from "../../lib/flowEngine";
import { BOT_MESSAGE_METADATA, IMAGES_MESSAGE_TIMEOUT_MS, sendImageMessage, sendQuickReplies } from "../../lib/messenger";
import { recordOutboundMessage } from "../../lib/outboundMessages";
import { readableHistory, shortWordsWrittenOut } from "../../lib/fromDay";
import { finishHubDelivery, verifyInstagramEcho } from "../../lib/instagramHub";
import { withInfantAskButton } from "../../lib/infantFareAsk";
import { sendQuickReplies as sendIgQuickReplies } from "../../lib/instagram";
import { rateLimitAsync } from "../../lib/rateLimit";
import { getClarificationState, picksOnScreen, setClarificationState } from "../../lib/clarificationState";
import { getRecentTripIds, getTripSelection, setTripSelection } from "../../lib/tripSelectionState";
import { narrowCardDatesToScope } from "../../lib/cardDateWindow";
import { groundedTripIds, tripsNamedIn, ungroundedTripInReply, type GroundingContext } from "../../lib/tripGrounding";
import { isLikelyCatalogMaintenanceText } from "../../lib/customerTextClassification";
import { readBusinessData } from "../../lib/businessData";
import { AFTER_CATALOGUE, appendMessage, buildPromptParts, getHistory, hasAskedForPhone } from "../../lib/conversation";
import { queryNeon } from "../../lib/neonDb";
import { dbRemoveFailedAttemptRows } from "../../lib/travelSessionDb";
import { buildContextualUserText, isLikelyContextDependentText } from "../../lib/contextualText";
import {
  isBareNumber,
  firstFacebookMessageGreetingPolicy,
  isGetStartedPostback,
  isGetStartedText,
  isKnownGreetingPhrase,
  isThanksOnly,
  isWithinGetStartedQuietWindow,
  MID_CONVERSATION_GREETING_REPLY,
  THANKS_REPLY,
} from "../../lib/greetingPhrases";
import { BOOKING_WEBSITE_URL } from "../../lib/bookingWebsite";
import { adultCountAnswer, childAgeAnswer, dayOfOfferedDate, mayNameADay, optionChosenByNumber, partyCountAnswer } from "../../lib/selectionAnswer";
import { programOfferAccepted } from "../../lib/programOffer";
import { otherPlacesOfferAccepted } from "../../lib/otherPlacesOffer";
import { scheduleSweepsFromTraffic } from "../../lib/trafficSweep";
import { loanAnswerFor, savedAnswerFor } from "../../lib/savedAnswers";
import { isTripChoiceQuestion, listMultiPick, MULTI_PICK_LIMIT_REPLY, notOnListLine, parseNumberedChoice, routeFastPathText, type FastPathRoute } from "../../lib/fastPathRouting";
import { tripUnderstandingEnabled, understandTripMessage } from "../../lib/tripUnderstanding";
import { asksCommercialTerm, classifyMessageNeed, extractNeedConstraints, isSocialMessage } from "../../lib/messageNeed";
import { dispatchNeed, needModelMode } from "../../lib/needDispatch";
import { understandingModel } from "../../lib/tripUnderstandingModel";
import { buildTripAnswerRuntime } from "../../lib/tripAnswerRuntime";
import { soldOutNamedReply } from "../../lib/soldOutNamed";
import { buildEndedTripReply } from "../../lib/endedTrip";
import { isSharedTripPost } from "../../lib/sharedTripPost";
import { judgeDateMiss } from "../../lib/dateMiss";
import { tripsWithAskedStars, unanswerableForList } from "../../lib/listCompleteness";
import { decideTripAnswer, type TripAnswerDecision } from "../../lib/tripAnswerDecision";
import { verifyTripReply } from "../../lib/tripReplyVerification";
import { presentAssistantReply, replyPreferences } from "../../lib/chatbotReplyPolicy";
import { displayedClarificationTrips, numberedTripRows } from "../../lib/clarificationOptions";
import { recordPrimaryReplyDelivery, recordReplyPresentation } from "../../lib/chatbotReplyTelemetry";
import { getReplyMediaPolicy, limitReplyPhotos, recordReplyMediaDelivery } from "../../lib/replyMediaPolicy";
import type { TripSelection } from "../../lib/tripRequest";
import type { TravelLead, TravelTrip } from "../../lib/travelTypes";
import { stripTripNamesForIntent } from "../../lib/customerTurn";
import { buildCatalogListingReply, listingAnswersDespitePlace, withEndedTripNotice } from "../../lib/catalogListing";
import { fixMojibake } from "../../lib/encoding";
import { scheduleDriveAutoSync } from "../../lib/googleDriveSync";
import { getCustomerMemoryText, scheduleCustomerMemoryUpdate } from "../../lib/conversationMemory";
import { replyModel } from "../../lib/modelConfig";

// A Messenger message holds 2,000 characters; 1,000 tokens is longer than any reply the rules allow.
const REPLY_MAX_OUTPUT_TOKENS = 1_000;
import { ensureTravelSchema } from "../../lib/travelSchema";
import { analyzeBeforeReply, buildTripIndexLines, shouldAnalyzeBeforeReply } from "../../lib/replyReasoning";
import { buildContactReply, contactSettingsOf, isAddressRequest, isPhoneRequest, isRepeatOfLastReply } from "../../lib/contactReplies";
import { needsAPerson, returnsToTheBot } from "../../lib/returningCustomer";
import { detectStaffTakeover, fetchThreadMessages, heldByMetaTextOnly, markStaffReply, takeoverRisk, type TakeoverCheck } from "../../lib/staffTakeover";
import { chatLines, heldByCheckInOnly, isCheckInLine } from "../../lib/staffCheckIn";
import { DEAD_LINK_REPLY, linkOnly } from "../../lib/linkOnly";
import { isStaffTakeoverSendBlocked } from "../../lib/takeoverGuard";
import { classifyEcho, echoEnforcementEnabled, recordEchoEvent, verifyHumanEcho, type EchoVerdict } from "../../lib/echoObserver";
import { asksForTripInfo, isWhichTripQuestion, AI_OUTAGE_HANDOFF_REPLY, BANK_ACCOUNT_REQUEST_REPLY, enforcePaymentNeverSelfConfirmed, enforceWebsiteForPayment, extractButtons, guardInventedBookingTerms, guardInventedCommercialClaims, guardUnverifiedDates, guardUnverifiedPrices, hasBankAccountRequest, hasPaymentClaimIntent, isReferReply, PAYMENT_VERIFICATION_DEFERRAL_REPLY, reconcilePhotoAttachmentReply, rewriteRepeatedGenericClarifier, sanitizeAssistantReply, shouldSilenceNoDataReply, stripRepeatedGreeting, whichTripClarifyReply } from "../../lib/reply";
import { findWrongTripReference } from "../../lib/tripConsistency";
import { autoHandoffSender, markGetStarted, pauseBookedCustomer, pauseBot, pauseReason, trackSender } from "../../lib/pause";
import { BOOKED_STATUS_HEADING, bookedFollowupReply, bookedStatusTurn, followupLeadLine, isBookingStatusQuestion } from "../../lib/bookedFollowup";
import { inboundStatus, newInboundOutcome, noteInbound, traceInbound, type InboundOutcome } from "../../lib/inboundTrace";
import { latestCustomerLead, recordLeadFollowup } from "../../lib/travelLeadsDb";
import { waitingCustomerAsks } from "../../lib/waitingCustomer";
import { buildScopedNotScheduledReply } from "../../lib/dateNotScheduled";
import { conversationLeadContext } from "../../lib/leadContext";
import { commercialFactsText } from "../../lib/commercialFacts";
import { mayNegateTrip, ruleOutNegatedTrips } from "../../lib/negatedTrip";
import { pickReferral, rememberAdReferral } from "../../lib/adReferral";
import { adGreetingFor, numberWithoutList, openedTripIds, WHERE_TO_REPLY } from "../../lib/adContext";
import { dbAppendAdminMessage, dbClaimGoodbye, dbClaimQuickInfo, dbReleaseQuickInfo, dbGetRecentAdminMessages, dbPauseSender, getBotControl, getTravelBotSettings, isPagePaused, listTrips, } from "../../lib/travelOps";
import { dbAppendStaffMessages, dbClearPause, dbHasRecentStaffMessage } from "../../lib/travelDb";
import { quickReplyWords } from "../../lib/quickReplyTitle";
import { asksFareOnDay, hasDepartureDateAvailabilityIntent, requestedDepartureScope, requestedReturnScope, requestsDateWindow } from "../../lib/travelDates";
import { AMBIGUOUS_REPLY_MARKER, appendLeadCaptureCta, buildAmbiguousPassengerTotalReply, buildAmbiguousTripReply, buildArchivedTripNotice, buildBudgetReply, buildClarificationButtons, buildCompareReply, comparedListRows, buildDiscountReply, buildPriceObjectionReply, buildProgramOrStructuredReply, buildSeatsReply, buildSmartButtons, buildStandalonePriceLookupReply, buildBarePriceOrBudgetReply, isBarePriceMessage, buildStructuredTripReply, buildDateQuestionReply, buildGroupSizeReply, largeGroupSize, hasBudgetIntent, hasCompareIntent, hasDiscountIntent, hasSeatsIntent, hasStandalonePriceLookupIntent, hasProgramIntent, isGenericTripRequest, isStructuredTripQuestion, resolveTripFromUserMessage, sanitizeTripForCustomers, buildSoldOutPrecedenceReply, withoutHiddenTrips, } from "../../lib/travelFastPaths";
import { buildHandoffReplyWithContact, claimSeasonSend, extractTripPhotosForReply, getActiveSeason, GREETING_BUTTONS, hasTripPhotoIntent, isFirstMessage, isGreetingButton, matchSeasonByText, resolveGoodbyeContactText, resolveGoodbyeEnabled, resolveGreetingConfig, resolveSeasons, sampleWelcomePhotos, } from "../../lib/welcomeFlow";
import { handlePhotoOnlyMode } from "../../lib/webhookPhotoOnly";
import { recordRowPictures, sendTripCardsForReply, sendTripListCards, startTripCards, tripCardsEnabled } from "../../lib/tripCards/send";
import { storedCoverVersionsInTime } from "../../lib/tripCards/covers";
import { warmTripCardsSoon } from "../../lib/tripCards/warm";
import { fetchAhead, listPageUrls } from "../../lib/tripCards/listPages";
import { blocksAsCardList, chooseTripListLayout, departuresByTripName, listAsCards, listCardPick, mayShowCards, shortListOnScreen, tripListPicturesEnabled, type ListCover } from "../../lib/tripCards/listCovers";
import { withTripListLayout } from "../../lib/travelFastPathsPricing";
import {
  scheduleAttachmentDocumentPipeline,
  handleAttachmentOnlyMessage, receiveSharedPost,
} from "../../lib/webhookAttachments";
import { ensureDurableLead } from "../../lib/durableLead";
import { logInboundMessage } from "../../lib/travelMessages";
import { getCollectState } from "../../lib/bookingCollect";
import { continueBookingCollect, startBookingCollect, type BookingCollectContext } from "../../lib/bookingCollectFlow";
import { getEnv, pageTokenForRecipient } from "../../lib/env";
import { isMetaOutboundDisabled } from "../../lib/metaOutboundKillSwitch";
import { beginRequestTrace, classifyError, finishRequestTrace, hashIdentifier, logError, logInfo, logWarn, recordCounter, } from "../../lib/observability";
import { matchMetaSignature, parseWebhookJson, PayloadTooLargeError, } from "../../lib/webhookSecurity";
import {
  type Platform,
  type AttachmentReplyPayload,
  type PendingConversationPayload,
  type PendingConversationHead,
  RetryableWebhookError,
  isRetryableWebhookError,
  verifyToken,
  readRawBody,
  buildEventKey,
  markEventProcessed,
  runEventWithClaim,
  markRecentIncomingText,
  updateConcurrencyGauges,
  hasConversationLockConsistent,
  acquireConversationLockConsistent,
  releaseConversationLockConsistent,
  refreshConversationLockConsistent,
  withConversationLockHeartbeat,
  enqueuePendingConversationConsistent,
  peekPendingConversationConsistent,
  acknowledgePendingConversationConsistent,
  getLastReplyConsistent,
  setLastReplyConsistent,
  addActiveConversation,
  deleteActiveConversation,
  getActiveConversationCount,
  getPendingConversationCount,
  MAX_INCOMING_TEXT_CHARS,
  getWebhookRuntimeDiagnostics as getWebhookRuntimeDiagnosticsInternal,
  resetWebhookStateForTests as resetWebhookStateForTestsInternal,
} from "../../lib/webhookDedup";
import { rememberInstagramProfile } from "../../lib/profilePhotos";
import { rememberSenderName } from "../../lib/senderNames";
import { answerComment, commentClaimKey, commentsIn } from "../../lib/commentReplies";
import { sendWithCallButtons } from "../../lib/callButtons";
import { ensureInstagramMenu } from "../../lib/instagramMenu";
import { openSharedPost, sharedPostIn, withoutSharedPosts } from "../../lib/sharedPost";
import { sendPlatformMessage, recordImageMessage, recordFileMessage, sendPhotoAlbum, sendTripMediaForReply, sendTypingIndicator, isQuickInfoKeyword, isHandoffRequest, isContactOperatorTap, isBookingIntent, customerPhoneIn, isPhoneOnlyMessage, isCommentTriggerMatch } from "../../lib/webhookMedia";
import { sendFbFileAttachment, sendFbFileByUrl } from "../../lib/fbAttachmentUpload";
import { buildTripWeatherReply, isWeatherTurn } from "../../lib/tripWeather";
import { placeWeatherAnswer } from "../../lib/placeWeather";
import { catalogueFollowupLabel, handleCatalogueTurn, handleTesterPairingTurn, noteBlockedCatalogueRequest } from "../../lib/webhookCatalogue";
import { planReplyQuestion } from "../../lib/replyQuestion";
const env = getEnv();
const PAGE_TOKENS = new Map(env.facebookPages.map((p) => [p.pageId, p.token]));
const FALLBACK_TOKEN = env.tokenPage;
/** The token to answer this customer with: the roster token, or the new app's for a listed
 * tester while the Meta-app migration sends META_NEXT_SEND=testers (env.ts). */
const pageTokenFor = (pageId: string, senderId: string) => pageTokenForRecipient(pageId, senderId) ?? FALLBACK_TOKEN;
const META_APP_SECRET = env.metaAppSecret;

export function answerPlanHasCustomerEvidence(tripId: string, context: GroundingContext): boolean {
  return groundedTripIds(context).has(tripId);
}

export const config = {
  api: {
    bodyParser: false,
  },
  // The AI path is reasoning + answer (+ retries) — well past default function
  // limits. Without this, a mid-processing kill silently drops the reply.
  maxDuration: 60,
};
export { buildEventKey, markEventProcessed, markRecentIncomingText };
export function getWebhookRuntimeDiagnostics() {
  return getWebhookRuntimeDiagnosticsInternal();
}
/** When each customer last got the AI-outage notice: told once per outage, not on every message. */
const outageNoticeSentAt = new Map<string, number>();
const OUTAGE_NOTICE_INTERVAL_MS = 30 * 60_000;

export function resetWebhookStateForTests() {
  resetWebhookStateForTestsInternal();
  outageNoticeSentAt.clear();
}

// Implementation moved to contextualText.ts so the demo endpoint shares the
// exact same reference-resolution behavior (it previously diverged silently).
export { isLikelyContextDependentText, buildContextualUserText };

/** One row's sub-turn of several picks at once (listMultiPick, fastPathRouting.ts). */
type MultiPickTurn = {
  /** The conversation as it was before the customer's message: the list is the bot's last word in every sub-turn. */
  history: Awaited<ReturnType<typeof getHistory>>;
  /**
   * The latest moment (epoch ms) a picture send of this row may start, so it ends inside the invocation; 0 = no
   * pictures for this row (its set is not drawn yet: the link alone goes).
   */
  picturesBy: number;
};

/**
 * One customer turn. A consultant who answers while the bot is still composing takes over at
 * once (their echo pauses the customer); the bot's reply is then refused at send time
 * (takeoverGuard.ts) and the turn ends here, quietly: no retry, no error, nothing sent. The
 * customer's message stays in the history; the consultant already has it in their inbox.
 */
async function handleMessage(...args: Parameters<typeof handleMessageTurn>) {
  try {
    return await handleMessageTurn(...args);
  } catch (error) {
    if (!isStaffTakeoverSendBlocked(error)) throw error;
    const [platform, senderId, text, pageId, , , trace, , attachmentReply, pick] = args;
    noteInbound((outcome) => { outcome.silent = "staff_takeover_mid_reply"; });
    // A pick's sub-turn never stores its bare number: the customer's own words were stored once by the outer turn.
    if (!attachmentReply && !pick) {
      const last = (await getHistory(senderId).catch(() => [])).at(-1);
      if (!(last?.role === "user" && last.text === text)) await appendMessage(senderId, "user", text).catch(() => {});
    }
    logInfo("webhook.staff_takeover_mid_reply", { requestId: trace?.requestId, correlationId: trace?.correlationId,
      platform, pageId, senderHash: hashIdentifier(senderId), pauseReason: error.reason });
    recordCounter("webhook.staff_takeover_mid_reply_total", 1, { platform, reason: error.reason });
  }
}

async function handleMessageTurn(
  platform: Platform,
  senderId: string,
  text: string,
  pageId: string,
  igUserId?: string | null,
  token?: string | null,
  /** `invokedAt`: when this invocation started (epoch ms); a drained queue message shares its 60 s. */
  trace?: { requestId: string; correlationId: string; source: string; deliveryKey?: string; invokedAt?: number },
  ensureLockHealthy?: () => Promise<void> | void,
  attachmentReply?: AttachmentReplyPayload,
  /**
   * Set only for one row of several picked at once («4, 7» under a numbered list): this turn answers «4» exactly as
   * a single pick of 4, on the conversation as it was before the message (history snapshot, the open list). The
   * outer turn already checked the sender, the pause and the consultant thread, and stored the customer's words.
   */
  pick?: MultiPickTurn,
) {
  // Under a pick sub-turn the bare number is never stored as the customer's message (the outer turn stored theirs).
  // A message whose spelling alone was written out for the rules (customerSpelling.ts) is stored as the customer typed it.
  let typedText: string | null = null;
  const storeCustomerText = () => pick ? Promise.resolve(null) : appendMessage(senderId, "user", typedText ?? text);
  const assertLockHealthy = async () => {
    if (ensureLockHealthy) await ensureLockHealthy();
  };
  // When a database IS configured but unavailable, fail closed: a 503 makes
  // Meta redeliver and the dedup/queue machinery retries cleanly. The old
  // fail-open behavior answered with zero history and zero memory — the bot
  // greeted mid-conversation customers like strangers and permanently lost
  // their message from history, with no error anywhere. (With no DB configured
  // at all — tests, local dev — the bot still runs stateless by design.)
  const dbReady = await ensureTravelSchema();
  if (!dbReady && env.neonDatabaseUrl) {
    throw new RetryableWebhookError("db_unavailable:context_load");
  }
  // 40 msgs / 10 min: an engaged customer asking many quick questions is a
  // GOOD outcome — the old 20 cap (1 per 30s) throttled real buyers.
  const limit = pick ? { allowed: true } : await rateLimitAsync(
    `${platform === "facebook" ? "fb" : "ig"}:${senderId}`,
    40,
    10 * 60 * 1000,
  );
  if (!limit.allowed) {
    recordCounter("abuse.webhook_sender_rate_limited_total", 1, { platform });
    const waitMsg = "Түр хүлээнэ үү, дараа оролдоно уу.";
    await assertLockHealthy();
    const delivered = await sendPlatformMessage(
      platform,
      senderId,
      waitMsg,
      token,
      pageId,
      igUserId,
      trace,
      { allowFallback: false },
    );
    if (!delivered) {
      throw new RetryableWebhookError("delivery_failed:rate_limited");
    }
    return;
  }
  if (text.length > MAX_INCOMING_TEXT_CHARS) {
    recordCounter("abuse.webhook_text_too_long_total", 1, { platform });
    await assertLockHealthy();
    const delivered = await sendPlatformMessage(
      platform,
      senderId,
      "Асуултаа арай богино бичээд дахин илгээнэ үү.",
      token,
      pageId,
      igUserId,
      trace,
      { allowFallback: false },
    );
    if (!delivered) {
      throw new RetryableWebhookError("delivery_failed:text_too_long");
    }
    return;
  }
  const turnStartedAt = Date.now();
  // Every picture send must START early enough to finish (Meta's 30 s) inside the invocation's 60 s, counted from
  // when the invocation began: a message drained from the queue may start its turn tens of seconds in.
  const picturesBy = (trace?.invokedAt ?? turnStartedAt) + 60_000 - IMAGES_MESSAGE_TIMEOUT_MS - 2_000;
  const {
    msg_count: senderMsgCount,
    prev_msg_at: prevMsgAt,
    get_started_at: getStartedAt,
  } = attachmentReply || pick ? { msg_count: 2, prev_msg_at: null, get_started_at: null } : await trackSender(senderId, platform);
  // "hi" typed right after tapping Get Started: Meta's automated response has
  // just greeted this customer, so the bot stays quiet instead of stacking a
  // second greeting. The message is still saved for the admin inbox, and the
  // next real question is answered normally.
  if (isKnownGreetingPhrase(text) && isWithinGetStartedQuietWindow(getStartedAt)) {
    try {
      await storeCustomerText();
    } catch { /* non-critical */ }
    noteInbound((outcome) => { outcome.silent = "greeting_after_get_started"; });
    logInfo("webhook.greeting_after_get_started_skipped", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      senderHash: hashIdentifier(senderId),
    });
    return;
  }
  // Started now so the Meta round trip overlaps the pause lookups below.
  const staffThread = platform === "facebook" && token && !pick
    ? fetchThreadMessages({ token, senderId, timeoutMs: 4000 })
    : Promise.resolve(null);
  // Not awaited when a pause or other early exit returns first; it must never reject unhandled.
  staffThread.catch(() => {});
  if (await isPagePaused(pageId)) {
    if (!attachmentReply) await storeCustomerText();
    // A catalogue request is not dropped while the page is paused: staff see it as a lead.
    if (!attachmentReply) await noteBlockedCatalogueRequest({ platform, senderId, text, reason: "page_paused" });
    noteInbound((outcome) => { outcome.silent = "page_paused"; });
    logInfo("webhook.page_pause_active", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      pageId,
      senderHash: hashIdentifier(senderId),
    });
    return;
  }
  // A message from a customer staff own is kept on their lead, which goes back to unread in the
  // Leads tab: it used to be stored where nobody looked.
  const recordPausedFollowup = async (label?: string): Promise<TravelLead | null> => {
    const line = followupLeadLine(text, undefined, label ?? catalogueFollowupLabel(text));
    const lead = await latestCustomerLead(senderId).catch(() => null);
    const details = { platform, senderId, customerMessage: text, kind: lead?.kind || "handoff" as const, context: line };
    if (lead) {
      if (!await recordLeadFollowup(lead.id, line).catch(() => false)) return null;
    } else {
      const created = await ensureDurableLead(details).catch(() => null);
      if (!created?.lead) return null;
    }
    return lead || await latestCustomerLead(senderId).catch(() => null);
  };
  let activePause = await pauseReason(senderId);
  if (activePause === "operator_reply") {
    const metaOnly = await heldByMetaTextOnly(senderId) || (!needsAPerson(text) && await heldByCheckInOnly(senderId));
    if (metaOnly) await dbClearPause(senderId);
    // Two days without a staff message and a new trip question (owner, 2026-12-29): the bot answers it.
    const back = metaOnly || (platform === "facebook" && Boolean(token) && !attachmentReply && !pick && await returnsToTheBot({ senderId, text, pageId, thread: staffThread }));
    if (back) activePause = null;
    if (back) logInfo(metaOnly ? "webhook.false_takeover_released" : "webhook.returning_customer", { requestId: trace?.requestId, correlationId: trace?.correlationId, platform, senderHash: hashIdentifier(senderId) });
  }
  // The bot's own marker after a booking request ("booked_customer") does not silence it on
  // Facebook: a customer waiting for a consultant keeps getting help, and the thread check below
  // stops the bot as soon as a consultant replies. Instagram has no thread check, so there the
  // marker still hands the conversation to staff (status reply below).
  // So does a customer who asked for a person and still asks about a trip (waitingCustomer.ts).
  const waitingForConsultant = platform === "facebook" && Boolean(token) && (activePause === "booked_customer"
    || (activePause === "handoff" && !attachmentReply && await waitingCustomerAsks({ senderId, text })));
  // A human's pause (a consultant took over, a manual pause, the customer asked for a person):
  // the bot stays out.
  if (activePause && !waitingForConsultant && (activePause !== "booked_customer" || attachmentReply)) {
    if (!attachmentReply) await storeCustomerText();
    const followup = !attachmentReply && !isSocialMessage(text) ? await recordPausedFollowup() : null;
    noteInbound((outcome) => { outcome.silent = `paused:${activePause}`; });
    logInfo("webhook.sender_paused", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      senderHash: hashIdentifier(senderId),
      pauseReason: activePause,
      followupRecorded: Boolean(followup),
    });
    return;
  }
  // Staff replies do not reach this webhook as echoes, so the thread is read: a consultant who
  // wrote here in the last 3 days owns the conversation (staffTakeover.ts tells the bot's own
  // messages, a consultant on the phone or on a computer, and Meta's automations apart).
  if (platform === "facebook" && token && !pick) {
    const lookup = (await staffThread) ?? { status: "unverified" as const, reason: "api_error" as const };
    const takeover: TakeoverCheck = await detectStaffTakeover({ lookup, pageId, senderId })
      .catch(() => ({ status: "unverified" as const, reason: "api_error" as const }));
    // Consultant replies are known from this thread read (echoes, once the new Meta app delivers
    // them, are observe-only until their app ids are proven — echoObserver.ts). Stored as role
    // 'staff' for the admin inbox — AI and human replies stay tellable apart there; the model and
    // routing never read 'staff' rows.
    if (takeover.status === "checked" && takeover.staffMessages.length > 0) {
      await dbAppendStaffMessages(senderId, takeover.staffMessages).catch(() => {});
    }
    if (takeover.status === "checked" && takeover.staff) {
      const staffAt = takeover.staff.at;
      if (!attachmentReply) await storeCustomerText();
      // The consultant owns the conversation until «Ботод буцаах» (no duration: travelSessionDb.ts).
      await pauseBot(senderId, undefined, "operator_reply").catch(() => {});
      await markStaffReply(senderId, staffAt, takeover.staff.origin).catch(() => {});
      if (!attachmentReply && !isSocialMessage(text)) await recordPausedFollowup();
      noteInbound((outcome) => { outcome.silent = "staff_takeover"; });
      logInfo("webhook.staff_takeover_detected", {
        requestId: trace?.requestId,
        correlationId: trace?.correlationId,
        platform,
        pageId,
        senderHash: hashIdentifier(senderId),
        staffReplyAt: staffAt.toISOString(),
        origin: takeover.staff.origin,
      });
      recordCounter("webhook.staff_takeover_detected_total", 1, { platform, origin: takeover.staff.origin });
      return;
    }
    // The thread could not be read: never taken as "no consultant". Where a consultant may own
    // the conversation the message waits for staff (visible on the lead in the Leads tab); any
    // other customer is answered as usual, so one failed lookup does not silence the bot.
    if (takeover.status === "unverified") {
      const risk = await takeoverRisk(senderId);
      logWarn("webhook.staff_takeover_unverified", {
        requestId: trace?.requestId, correlationId: trace?.correlationId, platform, pageId,
        senderHash: hashIdentifier(senderId), reason: takeover.reason, risk: risk ?? "none",
      });
      recordCounter("webhook.staff_takeover_unverified_total", 1, { reason: takeover.reason, held: String(Boolean(risk)) });
      if (risk) {
        if (!attachmentReply) await storeCustomerText();
        await recordPausedFollowup("Бот хариулаагүй — ажилтны хариуг шалгаж чадсангүй");
        noteInbound((outcome) => { outcome.silent = `takeover_unverified:${takeover.reason}`; });
        return;
      }
    }
  }
  await assertLockHealthy();
  // Read history and pre-routing identity evidence together.
  const replyStartedAt = Date.now();
  // How long the checks above took (sender, pause, the Messenger thread): the customer waits for them too.
  logInfo("webhook.checks_done", { requestId: trace?.requestId, correlationId: trace?.correlationId, platform, checksMs: replyStartedAt - turnStartedAt });
  const [savedHistory, customerMemory, groundingPending, groundingSelection, groundingRecent, groundingOpened] = await Promise.all([
    pick ? pick.history : getHistory(senderId),
    getCustomerMemoryText(senderId),
    getClarificationState(senderId),
    getTripSelection(senderId),
    getRecentTripIds(senderId),
    openedTripIds(senderId, text),
  ]);
  const history = readableHistory(savedHistory);
  // "1" under a bulleted hotel / package / date question is that option, not a number with no list.
  // "тийм" under a programme offer (sent until 2026-12-22) is the «Хөтөлбөр үзэх» button (programOffer.ts).
  // Right after several rows were answered at once, a bare «3» is row 3 of the numbered pictures still on screen, not
  // the 3rd date under the last answer (review 12-11: it was read as that date).
  const rowAfterPicks = /^\s*\d{1,2}\s*[.!?]*\s*$/u.test(text) && Number(text.trim().replace(/\D/gu, "")) >= 1
    && Number(text.trim().replace(/\D/gu, "")) <= (groundingPending?.candidateTripIds.length ?? 0)
    && Boolean(picksOnScreen(groundingPending, history.findLast((message) => message.role === "assistant")?.text));
  const listedDepartures = !rowAfterPicks && mayNameADay(text) ? departuresByTripName(withoutHiddenTrips(await listTrips({ limit: 5000 }))) : undefined;
  if (!rowAfterPicks) {
    const answered = programOfferAccepted(history, text) ?? otherPlacesOfferAccepted(history, text) ?? adultCountAnswer(history, text) ?? childAgeAnswer(history, text) ?? optionChosenByNumber(history, text) ?? dayOfOfferedDate(history, text, listedDepartures) ?? partyCountAnswer(history, text);
    const spelled = answered ?? shortWordsWrittenOut(text);
    if (!answered && spelled !== text) typedText = text;
    text = spelled;
  }
  // "<place> биш / хэрэггүй / орохгүй / -гүй / -аас бусад" rules that place out: only the rest is matched,
  // and the trips it names are left out of this turn's catalogue (negatedTrip.ts).
  const excludedTripIds = new Set<string>();
  // The need gate reads the customer's own words: "<place> хэрэггүй" is part of a custom-route ask.
  const textBeforeNegation = text;
  if (mayNegateTrip(text)) {
    const active = withoutHiddenTrips(await listTrips({ limit: 5000 })).filter((trip) => trip.status === "active").map(sanitizeTripForCustomers);
    const corrected = ruleOutNegatedTrips(text, active);
    for (const id of corrected.excludedTripIds) excludedTripIds.add(id);
    if (corrected.text !== text) typedText = null;
    text = corrected.text;
  }
  const contextualUserText = buildContextualUserText(history, text);  const sessionId = `${platform}:${pageId}:${senderId}`;
  // What the customer needs, read from their own words before any catalogue lookup (messageNeed.ts).
  const lastBotReply = history.findLast((message) => message.role === "assistant")?.text ?? null;
  const hasTripContext = Boolean(groundingSelection?.tripId) || Boolean(groundingPending?.candidateTripIds?.length);
  const needHit = attachmentReply ? null : classifyMessageNeed(textBeforeNegation, { lastBotReply, hasTripContext });
  // Non-blocking: the memory merge continues after the response via waitUntil.
  // It used to be awaited inline while holding the conversation lock, which
  // serialized a long model call behind every reply.
  const rememberTurn = (source: string) =>
    scheduleCustomerMemoryUpdate({
      senderId,
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      source,
    });
  /**
   * Shared tail of every deterministic fast-path reply: deliver (retryable on
   * failure), optionally send follow-up media, persist history + last-reply
   * state, schedule the memory merge, bump the counter. The fast paths below
   * were six copy-pasted versions of this block.
   */
  const captureLead = async (
    input: Omit<Parameters<typeof ensureDurableLead>[0], "platform" | "senderId" | "customerMessage"> & { customerMessage?: string },
  ) => {
    const details = { platform, senderId, customerMessage: typedText ?? text, ...input };
    return ensureDurableLead(details);
  };
  let pauseAfterContactCapture = false;
  let factualScope: TravelTrip[] | null = null;
  let existingCustomer: boolean | undefined;
  // The exit check every reply passes (tripGrounding.ts): named trips must be supported by
  // trip this conversation points to — the customer's words, an open list, the selected trip, an
  // earlier turn. Freeze that evidence before routing: a newly selected model ID cannot
  // authorize its own answer. Unavailable grounding must remain retryable.
  let groundingTrips: TravelTrip[] | null = null;
  const getGroundingTrips = async (): Promise<TravelTrip[]> => {
    try {
      groundingTrips ||= withoutHiddenTrips(await listTrips({ limit: 5000 })).map(sanitizeTripForCustomers);
      return groundingTrips;
    } catch (cause) {
      const error = new RetryableWebhookError("grounding_unavailable");
      error.cause = cause;
      throw error;
    }
  };
  const findUngroundedTrip = async (reply: string, catalogTripIds?: string[]): Promise<TravelTrip | null> =>
    ungroundedTripInReply(reply, {
      customerText: text, history, pendingTripIds: [...(groundingPending?.candidateTripIds || []), ...(groundingPending?.hiddenTripIds || [])],
      selectionTripId: groundingSelection?.tripId || null, recentTripIds: groundingRecent, openedTripIds: groundingOpened, catalogTripIds, trips: await getGroundingTrips(),
      ruledOutTripIds: [...excludedTripIds],
    });
  let currentSelection: TripSelection | null = null;
  // What the next-question hook reads at both exits (replyQuestion.ts); staff-owned customers get none.
  const questionContext = () => ({ senderId, platform, customerText: text, history, trips: getGroundingTrips,
    staffOwned: waitingForConsultant || pauseAfterContactCapture,
    isExistingCustomer: async () => (existingCustomer ??= await dbHasRecentStaffMessage(senderId)) });
  /** A text that lists several trips goes out as their cards where it can (tripCards/listCovers.ts). */
  const cardsInstead = (reply: string, trips: TravelTrip[]) =>
    mayShowCards({ platform, token, staffOwned: waitingForConsultant || pauseAfterContactCapture }) ? blocksAsCardList(reply, trips) : null;
  const deliverFastPathReply = async (input: {
    reply: string;
    failTag: string;
    rememberSource: string;
    counter?: string;
    buttons?: string[];
    /** May return the trip page link it sent as its own message. */
    afterDeliver?: () => Promise<string | void>;
    decision?: TripAnswerDecision;
    catalogTripIds?: string[];
    verifyConfiguredFacts?: boolean;
    /** Trips outside the open catalogue whose own facts the reply quotes (an ended trip's last date). */
    verifyAlsoWith?: TravelTrip[];
    /** A trip list's cards: they go out instead of its text, which is stored (tripCards/listCovers.ts). */
    listCovers?: ListCover[];
    /** Its own message after everything else, the trip pages included (otherPlacesOffer.ts). */
    closingQuestion?: string;
    /** Our phone numbers in the reply become buttons under it (callButtons.ts). */
    callButtons?: boolean;
  }) => {
    const presented = input.decision?.reply ?? presentAssistantReply({ reply: input.reply, userText: text,
      hasPriorReply: history.some((message) => message.role === "assistant"),
      phoneAlreadyRequested: Boolean(customerPhoneIn(text)) || hasAskedForPhone(history) || history.some((message) => message.role === "user" && Boolean(customerPhoneIn(message.text))),
    });
    const catalogScope = input.verifyConfiguredFacts ? await getGroundingTrips()
      : input.catalogTripIds ? (await getGroundingTrips()).filter(trip => input.catalogTripIds!.includes(trip.id)) : factualScope;
    const verificationScope = input.verifyAlsoWith?.length ? [...(catalogScope || []), ...input.verifyAlsoWith] : catalogScope;
    let reply = verificationScope && !input.decision
      ? verifyTripReply({ reply: presented, trips: verificationScope, selection: currentSelection })
      : presented;
    const missingData = input.decision ? input.decision.outcome === "handoff" : isReferReply(reply) || shouldSilenceNoDataReply(reply);
    // Compact fact answers may omit the trip title. Authorize the plan's ID
    // against evidence frozen before routing, not the newly written selection.
    const ungroundedPlan = !missingData && input.decision && !answerPlanHasCustomerEvidence(input.decision.plan.tripId, {
      customerText: text, history, pendingTripIds: [...(groundingPending?.candidateTripIds || []), ...(groundingPending?.hiddenTripIds || [])],
      selectionTripId: groundingSelection?.tripId || null, recentTripIds: groundingRecent, openedTripIds: groundingOpened, catalogTripIds: input.catalogTripIds,
      trips: await getGroundingTrips(), ruledOutTripIds: [...excludedTripIds],
    });
    const ungroundedTrip = missingData ? null : await findUngroundedTrip(reply, input.catalogTripIds);
    const noDataReply = missingData || Boolean(ungroundedTrip) || Boolean(ungroundedPlan);
    if (reply !== presented) recordCounter("webhook.factual_reply_rejected_total", 1, { path: input.failTag });
    if (ungroundedTrip) {
      logInfo("webhook.ungrounded_trip_reply_suppressed", { requestId: trace?.requestId, correlationId: trace?.correlationId,
        platform, senderHash: hashIdentifier(senderId), failTag: input.failTag, tripId: ungroundedTrip.id });
      recordCounter("webhook.ungrounded_trip_reply_suppressed_total", 1, { path: input.failTag });
    }
    if (noDataReply) {
      noteInbound((outcome) => { outcome.silent = `no_data:${input.failTag}`; });
      logInfo("webhook.no_data_reply_suppressed", {
        requestId: trace?.requestId,
        correlationId: trace?.correlationId,
        platform,
        senderHash: hashIdentifier(senderId),
        failTag: input.failTag,
      });
      recordCounter("webhook.no_data_reply_suppressed_total", 1, { platform });
      await captureLead({
        kind: "handoff",
        context: `Бот мэдээлэлгүй fast-path хариуг зөвлөхөд шилжүүлж, хэрэглэгчид хариу илгээсэнгүй: ${input.failTag}${input.decision?.missingFacts.length ? ` [${input.decision.missingFacts.join(", ")}]` : ""}${ungroundedTrip ? ` (харилцаанд дурдагдаагүй аялал: ${ungroundedTrip.route_name})` : ""}${ungroundedPlan ? ` [plan.trip=${input.decision!.plan.tripId}]` : ""}`,
      });
      // The bot doesn't know the answer, so it says NOTHING to the customer (owner's
      // rule: an unknown answer is met with silence, never a "passed to a
      // consultant" notice). Staff got the lead above. The bot is NOT paused: one
      // unknown answer used to silence every later message for an hour, and until
      // someone opened the Leads tab no human came — real customers asked answerable
      // questions into that silence and left (2026-10-26..29). A staff reply in
      // the thread still pauses the bot (staff takeover check above).
      if (input.counter) recordCounter(input.counter, 1, { platform });
      return false;
    }
    noteInbound((outcome) => { outcome.route = input.failTag; });
    // A trip answer that asks nothing gets the next question (replyQuestion.ts).
    // A reply that ends on its own closing question gets no second one.
    const asked = input.closingQuestion ? { reply }
      : await planReplyQuestion({ ...questionContext(), failTag: input.failTag, reply, decisionOutcome: input.decision?.outcome });
    // A trip list goes out as one short line and each trip's page, numbered, in one album (else as swipeable cards). Its
    // checked text is what is stored, without the party-and-phone line: the list turn asks one thing, which trip.
    const listCards = input.listCovers && platform === "facebook" && token && !withInfantAskButton(reply).length ? listAsCards(reply, input.listCovers) : null;
    if (!listCards) reply = asked.reply;
    recordReplyPresentation({ reply, userText: text, path: "webhook_code", latencyMs: Date.now() - replyStartedAt });
    if (!pick || pick.picturesBy > 0) startTripCards({ platform, tripId: input.decision?.plan.tripId, failTag: input.failTag });
    await assertLockHealthy();
    let delivered = input.callButtons && token ? await sendWithCallButtons({ platform, senderId, text: reply, token, igUserId,
      trace: { requestId: trace?.requestId, correlationId: trace?.correlationId, source: `api.webhook.${input.failTag}_call` } })
      .catch((error) => {
        if (isStaffTakeoverSendBlocked(error)) throw error;
        logWarn("webhook.call_buttons_failed", { requestId: trace?.requestId, platform, classification: classifyError(error), message: error instanceof Error ? error.message : String(error) });
        return false;
      }) : false;
    let cardPictures: string[] = [];
    // Looked up while the short line is on its way.
    const pages = listCards ? listPageUrls(input.listCovers!, picturesBy).then(fetchAhead) : null;
    if (listCards && await sendPlatformMessage(platform, senderId, listCards.intro, token, pageId, igUserId, trace, { allowFallback: false })) {
      cardPictures = await sendTripListCards({ senderId, token: token!, cards: listCards.cards, pages: await pages, trace });
      delivered = cardPictures.length > 0;
      if (!delivered) reply = asked.reply;
    }
    // A fare whose infant price is not given leads with «Нярайн үнэ тодруулах» (infantFareAsk.ts).
    const buttons = withInfantAskButton(reply, input.buttons || []).slice(0, replyPreferences(text).full ? 10 : 3);
    if (delivered) {
      // The cards went: the list's text is only stored.
    } else if (token && buttons.length > 0) {
      try {
        if (platform === "facebook") {
          await sendQuickReplies(senderId, reply, buttons, token, {
            requestId: trace?.requestId,
            correlationId: trace?.correlationId,
            deliveryKey: trace?.deliveryKey,
            source: `api.webhook.${input.failTag}_buttons`,
          });
        } else {
          await sendIgQuickReplies(igUserId || "", senderId, reply, buttons, token, {
            requestId: trace?.requestId,
            correlationId: trace?.correlationId,
            deliveryKey: trace?.deliveryKey,
            source: `api.webhook.${input.failTag}_buttons`,
          });
        }
        recordCounter("webhook.fast_path_buttons_sent_total", 1, {
          platform,
          buttonCount: String(buttons.length),
        });
        delivered = true;
      } catch {
        delivered = await sendPlatformMessage(
          platform,
          senderId,
          reply,
          token,
          pageId,
          igUserId,
          trace,
          { allowFallback: false },
        );
      }
    } else {
      delivered = await sendPlatformMessage(
        platform,
        senderId,
        reply,
        token,
        pageId,
        igUserId,
        trace,
        { allowFallback: false },
      );
    }
    recordPrimaryReplyDelivery({ path: "webhook_code", accepted: delivered, latencyMs: Date.now() - replyStartedAt });
    if (!delivered) {
      throw new RetryableWebhookError(`delivery_failed:${input.failTag}`);
    }
    // Recorded BEFORE afterDeliver (which sends any PDF/photo and logs it via
    // recordFileMessage/recordImageMessage with blank text): this text is
    // what actually reaches Messenger first. Logging it after afterDeliver
    // used to put a blank placeholder row ahead of the real caption in
    // travel_conversations, which reads backwards in the admin inbox even
    // though customers received the messages in the right order.
    let replyRowId: number | null = null;
    try {
      replyRowId = await appendMessage(senderId, "assistant", reply);
      await setLastReplyConsistent(sessionId, reply);
    } catch (error) {
      logWarn("webhook.reply_state_persist_failed", {
        requestId: trace?.requestId,
        correlationId: trace?.correlationId,
        platform,
        senderHash: hashIdentifier(senderId),
        classification: classifyError(error),
      });
    }
    // «Аль аялал вэ?» asked under a numbered list is about that list: a number typed next picks from it. Reading the
    // message as "no trip meant" had dropped the list, and «2» got silence (live 12-11).
    if (isWhichTripQuestion(input.reply) && groundingPending?.candidateTripIds.length && lastBotReply && isTripChoiceQuestion(lastBotReply)) {
      await setClarificationState(senderId, groundingPending.candidateTripIds, groundingPending.hiddenTripIds ?? []);
    }
    await recordRowPictures(replyRowId, cardPictures);
    const linkSent = input.afterDeliver ? await input.afterDeliver() : undefined;
    await sendTripCardsForReply({ platform, igUserId, senderId, reply: linkSent ? `${reply}\n${linkSent}` : reply, token, trips: getGroundingTrips, replyRowId, buttons, trace,
      asked: getReplyMediaPolicy(text, reply).allowed || asksForTripInfo(text), picked: Boolean(pick) || parseNumberedChoice(text) !== null,
      firstAsk: { ...questionContext(), failTag: input.failTag, planTripId: input.decision?.plan.tripId }, notAfter: pick?.picturesBy });
    if (input.closingQuestion && await sendPlatformMessage(platform, senderId, input.closingQuestion, token, pageId, igUserId, trace, { allowFallback: false })) {
      await appendMessage(senderId, "assistant", input.closingQuestion).catch(() => null);
    }
    await rememberTurn(noDataReply ? `${input.rememberSource}_handoff` : input.rememberSource);
    if (pauseAfterContactCapture) await pauseBookedCustomer(senderId);
    if (input.counter) recordCounter(input.counter, 1, { platform });
    return true;
  };

  // Staff pairing a test device for the catalogue ("Тестер холбох"): the message is exactly a one-time code.
  // After the paused-page / paused-sender / staff-takeover checks above, before any routing below.
  if (!attachmentReply && await handleTesterPairingTurn({ platform, senderId, pageId, text, deliver: deliverFastPathReply, trace })) return;

  // Facebook: a customer waiting for a consultant after a booking request, and no consultant
  // reply in the thread. A status question gets the lead's real status (deterministic, never a
  // confirmation or a call time) and pings staff; every other message is answered as usual —
  // it used to get silence for three days — and is added to the lead for staff to read.
  if (waitingForConsultant && !attachmentReply) {
    if (isBookingStatusQuestion(text)) {
      await storeCustomerText();
      const lead = await recordPausedFollowup("Захиалгын төлөв асуусан");
      const reply = lead ? bookedStatusTurn(lead, history.findLast((message) => message.role === "assistant")?.text) : null;
      if (!reply) noteInbound((outcome) => { outcome.silent = lead ? "booked_status_repeat" : "booked_status_unrecorded"; });
      logInfo("webhook.booked_followup", {
        requestId: trace?.requestId, correlationId: trace?.correlationId, platform, senderHash: hashIdentifier(senderId),
        outcome: reply ? "status_reply" : lead ? "repeat_recorded" : "not_recorded", leadStatus: lead?.lead_status || null,
      });
      if (reply) {
        await deliverFastPathReply({ reply, failTag: "booked_followup", rememberSource: "api.webhook.booked_followup",
          counter: "webhook.booked_followup_total" });
      }
      return;
    }
    if (!isSocialMessage(text)) await recordPausedFollowup("Хүлээж байхдаа асуусан (бот хариулсан)");
  }

  // Instagram (no thread check there): the bot's own pause after a booking gives one status reply
  // from the lead record, then silence while the customer keeps writing (each message still
  // reopens the lead for staff). Never a confirmation or a call time (bookedFollowup.ts).
  if (activePause === "booked_customer" && !waitingForConsultant) {
    await storeCustomerText();
    const lead = isSocialMessage(text) ? null : await recordPausedFollowup();
    const alreadyTold = Boolean(history.findLast((message) => message.role === "assistant")?.text.startsWith(BOOKED_STATUS_HEADING));
    const reply = lead && !alreadyTold ? bookedFollowupReply(lead) : null;
    if (!reply) noteInbound((outcome) => { outcome.silent = lead ? "booked_followup_already_told" : "booked_followup_thanks_or_unrecorded"; });
    logInfo("webhook.booked_followup", {
      requestId: trace?.requestId, correlationId: trace?.correlationId, platform, senderHash: hashIdentifier(senderId),
      outcome: reply ? "status_reply" : lead ? "recorded_only" : "not_recorded", leadStatus: lead?.lead_status || null,
    });
    if (reply) {
      await deliverFastPathReply({ reply, failTag: "booked_followup", rememberSource: "api.webhook.booked_followup",
        counter: "webhook.booked_followup_total" });
    }
    return;
  }

  // Photo-only mode: send photos only when we have a real trip signal.
  // Stay silent on greetings, unrelated text, or unknown requests. Full
  // behavior lives in webhookPhotoOnly.ts (extracted for the 2,000-line cap).
  const botSettings = await getTravelBotSettings();
  const botControl = await getBotControl();
  if (attachmentReply?.tripIds) {
    const fits = (await getGroundingTrips()).filter((trip) => trip.status === "active" && attachmentReply.tripIds!.includes(trip.id));
    const reply = fits.length > 1 ? buildAmbiguousTripReply(fits) : "REFER", shown = displayedClarificationTrips(reply, fits);
    await deliverFastPathReply({ reply, failTag: "attachment_trips", rememberSource: "api.webhook.attachment_trips", catalogTripIds: fits.map((trip) => trip.id),
      buttons: buildClarificationButtons(shown), afterDeliver: () => setClarificationState(senderId, shown.map((trip) => trip.id), fits.map((trip) => trip.id)) });
    return;
  }
  if (attachmentReply) {
    // The vision pipeline has already matched this customer-supplied poster.
    // Reload its canonical ID before it can become grounding evidence.
    const trip = attachmentReply.tripId
      ? (await getGroundingTrips()).find(candidate => candidate.id === attachmentReply.tripId) : null;
    let reply = attachmentReply.reply;
    if (attachmentReply.tripId) {
      if (!trip || trip.status !== "active") reply = "REFER";
      else {
        text = trip.route_name;
        factualScope = [trip];
        currentSelection = groundingSelection?.tripId === trip.id ? groundingSelection
          : { tripId: trip.id, date: null, hotel: null, package: null, passengers: [] };
        reply = `${trip.route_name}${currentSelection.date ? "" : "\nАль өдөр явах вэ?"}`;
      }
    }
    await deliverFastPathReply({ reply, failTag: "attachment_reply", rememberSource: "api.webhook.attachment_reply",
      afterDeliver: async () => {
        if (trip && currentSelection) await setTripSelection(senderId, currentSelection);
        if (attachmentReply.pauseAfter) await pauseBookedCustomer(senderId);
      } });
    return;
  }
  // Reengagement copy is editable text, so verify it through the same boundary
  // before answering the current question. A withheld message hands off once.
  const INACTIVITY_MS = 30 * 60 * 1000;
  if (platform === "facebook" && token && senderMsgCount > 1 && prevMsgAt
    && Date.now() - new Date(prevMsgAt).getTime() >= INACTIVITY_MS
    && resolveGoodbyeEnabled(botSettings.extra) && await dbClaimGoodbye(senderId)) {
    const delivered = await deliverFastPathReply({
      reply: resolveGoodbyeContactText(botSettings.extra), verifyConfiguredFacts: true,
      failTag: "inactivity_goodbye", rememberSource: "api.webhook.inactivity_goodbye",
    });
    if (!delivered) {
      await storeCustomerText();
      return;
    }
    recordCounter("webhook.reengagement_contact_sent_total", 1, { platform });
  }
  if (botControl.photo_only && platform === "facebook" && token) {
    await noteBlockedCatalogueRequest({ platform, senderId, text, reason: "photo_only" });
    await handlePhotoOnlyMode({
      platform,
      senderId,
      pageId,
      token,
      text,
      contextualUserText,
      trace,
      rememberTurn,
      deliverReply: async (reply, tag) => { await deliverFastPathReply({ reply, failTag: tag, rememberSource: `api.webhook.${tag}` }); },
    });
    return;
  }

  // Not waited for: the answer does not depend on it, and Meta takes up to a second to accept it.
  void sendTypingIndicator(platform, senderId, token, pageId, trace);
  void logInboundMessage({ platform, senderId, text });

  // ── Greeting button tap handler ─────────────────────────────────────────────
  const seasonsEnabledForGreeting = (botSettings.extra as Record<string, unknown>)?.seasons_enabled !== false;
  const activeSeasonForGreeting = seasonsEnabledForGreeting ? getActiveSeason(resolveSeasons(botSettings.extra)) : null;
  const seasonButtonLabel = activeSeasonForGreeting ? `${activeSeasonForGreeting.name} аяллууд` : null;
  const isSeasonButton = seasonButtonLabel && text.trim() === seasonButtonLabel;
  const isAllTripsButton = text.trim() === GREETING_BUTTONS.ALL_TRIPS;
  const isSeeAllButton = text.trim() === GREETING_BUTTONS.SEE_ALL;

  if (platform === "facebook" && token && (isGreetingButton(text) || isSeasonButton)) {
    try {
      const allTrips = withoutHiddenTrips(await listTrips({ limit: 5000 }));
      if (isAllTripsButton || isSeeAllButton) {
        const greeting = resolveGreetingConfig(botSettings.extra);
        let album: string[] = [];
        if (greeting.defaultPhotoUrls.length > 0) album = greeting.defaultPhotoUrls.slice(0, 10);
        else if (greeting.usePhotoUrls && greeting.photoUrls.length > 0) album = greeting.photoUrls.slice(0, 10);
        else album = sampleWelcomePhotos(allTrips);
        await sendPhotoAlbum(senderId, album, token, trace);
      }
      if (isSeasonButton || isSeeAllButton) {
        if (activeSeasonForGreeting && activeSeasonForGreeting.photoUrls.length > 0) {
          await sendPhotoAlbum(senderId, activeSeasonForGreeting.photoUrls.slice(0, 10), token, trace);
        }
      }
      recordCounter("webhook.greeting_button_total", 1, { platform, button: text });
    } catch (error) {
      logWarn("webhook.greeting_button_failed", {
        requestId: trace?.requestId,
        platform,
        senderHash: hashIdentifier(senderId),
        classification: classifyError(error),
      });
    }
    return;
  }

  // ── First-message greeting ──────────────────────────────────────────────────
  // Facebook can already send an admin-configured page greeting before the bot
  // sees the first DM. Consume our one-time welcome slot, but do not stack a
  // second greeting bubble on top of Facebook's. A bare first "hi" stays quiet;
  // a first message with an actual question continues below and gets answered.
  const greeting = resolveGreetingConfig(botSettings.extra);
  const firstGreetingPolicy = firstFacebookMessageGreetingPolicy(text);
  if (
    platform === "facebook" &&
    token &&
    greeting.enabled &&
    senderMsgCount === 1 &&
    firstGreetingPolicy.suppressBotWelcome &&
    (await isFirstMessage(senderId))
  ) {
    logInfo("webhook.first_message_welcome_suppressed", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      senderHash: hashIdentifier(senderId),
      answerCustomerMessage: firstGreetingPolicy.answerCustomerMessage,
    });
    recordCounter("webhook.first_message_welcome_suppressed_total", 1, {
      platform,
      answerCustomerMessage: String(firstGreetingPolicy.answerCustomerMessage),
    });
    if (!firstGreetingPolicy.answerCustomerMessage) {
      await storeCustomerText().catch(() => {});
      return;
    }
  }

  // ── Mid-conversation bare greeting ─────────────────────────────────────────
  // A bare greeting after the first Facebook turn, or anywhere Instagram still
  // needs the bot to greet, gets a deterministic friendly reply instead of the
  // model. Without this it falls through to the model, which — when the
  // previous turn was a multi-trip clarification — re-emits that clarification's
  // price list on "hi" ~50% of the time (found 2026-07-22). A greeting asks
  // nothing and must never re-serve a stale trip. Any attachment riding along
  // with the text is still processed by scheduleAttachmentDocumentPipeline.
  // Only a link to somebody else's page: one line a day, never the model (linkOnly.ts).
  const link = linkOnly(text);
  if (link) {
    await storeCustomerText().catch(() => {});
    if (link === "staff") {
      await deliverFastPathReply({ reply: "REFER", failTag: "customer_link", rememberSource: "api.webhook.customer_link" });
      return;
    }
    if (!(await rateLimitAsync(`dead_link:${senderId}`, 1, 24 * 60 * 60 * 1000)).allowed) {
      noteInbound((outcome) => { outcome.silent = "dead_link"; });
      return;
    }
    await deliverFastPathReply({ reply: DEAD_LINK_REPLY, failTag: "dead_link", rememberSource: "api.webhook.dead_link" });
    return;
  }
  if (isKnownGreetingPhrase(text)) {
    await storeCustomerText().catch(() => {});
    const advertised = await adGreetingFor(senderId, async () => withoutHiddenTrips(await listTrips({ limit: 5000 })));
    await deliverFastPathReply({
      // From an ad that sells one trip: that trip is offered. A new customer's first «Сайн уу» also gets the website
      // (owner, 2026-12-16); later greetings stay one line.
      ...(advertised ? { catalogTripIds: [advertised.tripId] } : {}),
      reply: advertised ? advertised.reply : senderMsgCount === 1
        ? `Бүх аялал, үнэ, хөтөлбөр: ${BOOKING_WEBSITE_URL}\n${MID_CONVERSATION_GREETING_REPLY}`
        : MID_CONVERSATION_GREETING_REPLY,
      failTag: "greeting_fast_path",
      rememberSource: "api.webhook.greeting_fast_path",
      counter: "webhook.greeting_fast_path_total",
    });
    return;
  }

  // ── Bare number ("5", "55") ────────────────────────────────────────────────
  // A number on its own answers a numbered list the customer was just shown, or a
  // booking question. Outside those it means nothing: the model read "5" as "5
  // million" and offered a budget search. Stay silent unless one is pending.
  if (isBareNumber(text)) {
    const [pendingClarification, pendingBooking] = await Promise.all([
      getClarificationState(senderId),
      getCollectState(senderId),
    ]);
    const earlier = !pendingClarification && !(pendingBooking && pendingBooking.step !== "done")
      ? await numberWithoutList(senderId, text, senderMsgCount === 1) : "known";
    if (earlier === "ask") {
      await storeCustomerText().catch(() => {});
      await deliverFastPathReply({ reply: WHERE_TO_REPLY, failTag: "first_number", rememberSource: "api.webhook.first_number" });
      return;
    }
    if (earlier === "none") {
      await storeCustomerText().catch(() => {});
      logInfo("webhook.bare_number_silent", {
        requestId: trace?.requestId,
        correlationId: trace?.correlationId,
        platform,
        senderHash: hashIdentifier(senderId),
      });
      recordCounter("webhook.bare_number_silent_total", 1, { platform });
      // A number without an open numbered list or booking question contains no
      // usable customer evidence. Keep it away from the model (which previously
      // treated values such as "1" as a trip/menu choice), but do not silently
      // lose the customer: the owner's no-data rule requires a durable staff
      // handoff whenever the bot cannot answer.
      await deliverFastPathReply({
        reply: "REFER",
        failTag: "bare_number_without_context",
        rememberSource: "api.webhook.bare_number_without_context",
        counter: "webhook.bare_number_handoff_total",
      });
      return;
    }
  }

  // ── Emoji / punctuation only ("😊", "????") ────────────────────────────────
  // No words, nothing to look up. The model read a lone "😊" as interest in a trip
  // from the customer's memory and asked about it (2026-10-21). An emoji gets nothing;
  // question marks mean the customer is waiting, so staff get a lead (no reply).
  if (!/[\p{L}\p{N}]/u.test(text)) {
    if (/[?？]/.test(text)) {
      await deliverFastPathReply({
        reply: "REFER",
        failTag: "punctuation_only",
        rememberSource: "api.webhook.punctuation_only",
        counter: "webhook.punctuation_only_total",
      });
    } else {
      await storeCustomerText().catch(() => {});
      recordCounter("webhook.emoji_only_silent_total", 1, { platform });
    }
    return;
  }

  // ── Bare thank-you ─────────────────────────────────────────────────────────
  // "Баярлалаа" asks nothing. It used to borrow the previous turns' trips and
  // come back as a list of <city> trips. Answer it deterministically (also keeps
  // working when the model is down). Anything beyond thanks goes on as usual.
  if (isThanksOnly(text)) {
    await storeCustomerText().catch(() => {});
    await deliverFastPathReply({
      reply: THANKS_REPLY,
      failTag: "thanks_fast_path",
      rememberSource: "api.webhook.thanks_fast_path",
      counter: "webhook.thanks_fast_path_total",
    });
    return;
  }

  // ── Seasonal album on keyword match ────────────────────────────────────────
  const seasonsEnabledGlobal = (botSettings.extra as Record<string, unknown>)?.seasons_enabled !== false;
  if (platform === "facebook" && token && seasonsEnabledGlobal) {
    const matchedSeason = matchSeasonByText(text, resolveSeasons(botSettings.extra));
    if (matchedSeason && (await claimSeasonSend(senderId, matchedSeason.id))) {
      await sendPhotoAlbum(senderId, matchedSeason.photoUrls.slice(0, 10), token, trace);
      recordCounter("webhook.season_album_sent_total", 1, {
        platform,
        season: matchedSeason.name,
      });
    }
  }
  // The trip this conversation selected (or just offered) and the customer's last
  // messages, for every lead written from here on (booking flow, a typed phone).
  const conversationLeadNote = async () => {
    const trips = (await listTrips({ limit: 5000 })).map(sanitizeTripForCustomers);
    const selectedTrip = groundingSelection ? trips.find((trip) => trip.id === groundingSelection.tripId && trip.status === "active") || null : null;
    const shownTrips = (groundingPending?.candidateTripIds || []).map((id) => trips.find((trip) => trip.id === id)).filter((trip): trip is TravelTrip => Boolean(trip));
    return { selectedTrip, context: conversationLeadContext({ history, currentText: text, selectedTrip, shownTrips }) };
  };
  // Booking collector (name + phone before handoff). Answers are validated in
  // bookingCollect.ts; a message that is not an answer drops the flow and is
  // answered normally below.
  const bookingCtx: BookingCollectContext = {
    platform,
    senderId,
    text,
    contextualUserText,
    send: (message, tag) => deliverFastPathReply({ reply: message, failTag: tag, rememberSource: `api.webhook.${tag}` }),
    sendRecordsHistory: true,
    trace,
    conversation: async () => {
      const lead = await conversationLeadNote();
      return { selectedTripName: lead.selectedTrip?.route_name || "", context: lead.context };
    },
  };
  if (botSettings.handoff_enabled && (await continueBookingCollect(bookingCtx))) return;
  let flowAiPromptOverride: string | undefined;
  let flowWithheld = false;
  const flowDocs: FlowDoc[] = Array.isArray(botSettings.extra?.flowDocs)
    ? (botSettings.extra.flowDocs as FlowDoc[])
    : [];
  function buildFlowEffects(): FlowEffects {
    return {
      sendText: async (msg: string) => {
        if (flowWithheld) return;
        flowWithheld = !(await deliverFastPathReply({ reply: msg, verifyConfiguredFacts: true,
          failTag: "flow_message", rememberSource: "api.webhook.flow_message" }));
      },
      sendImage: token && platform === "facebook"
        ? async (url: string) => {
            if (flowWithheld) return;
            await sendImageMessage(senderId, url, token, {
              requestId: trace?.requestId,
              correlationId: trace?.correlationId,
              source: "api.webhook.flow_image",
            });
            await recordImageMessage(senderId, [url]);
          }
        : undefined,
      sendQuickReplies: token && platform === "facebook"
        ? async (msg: string, labels: string[]) => {
            if (flowWithheld) return;
            flowWithheld = !(await deliverFastPathReply({ reply: msg, buttons: labels, verifyConfiguredFacts: true,
              failTag: "flow_quick", rememberSource: "api.webhook.flow_quick" }));
          }
        : undefined,
      captureLead: async (state: FlowRuntimeState) => {
        if (flowWithheld) return;
        await ensureDurableLead({
          kind: "booking", platform, senderId,
          customerMessage: state.fields.message || text,
          contactPhone: state.fields.phone || "",
          context: JSON.stringify(state.fields),
        });
      },
    };
  }
  async function persistFlowOutcome(
    doc: FlowDoc,
    state: FlowRuntimeState,
    outcome: RunOutcome,
  ): Promise<{ handedToAi: boolean; systemPromptOverride?: string }> {
    if (flowWithheld) {
      await clearFlowState(senderId, platform);
      return { handedToAi: false };
    }
    if (outcome.status === "waiting_input") {
      await setFlowState(senderId, platform, state);
      return { handedToAi: false };
    }
    await clearFlowState(senderId, platform);
    if (outcome.status === "handoff_to_ai") {
      return { handedToAi: true, systemPromptOverride: outcome.systemPromptOverride };
    }
    if (pauseAfterContactCapture) await pauseBookedCustomer(senderId);
    return { handedToAi: false };
  }
  if (flowDocs.length > 0) {
    const activeState = await getFlowState(senderId, platform);
    if (activeState) {
      const doc = flowDocs.find((d) => d.id === activeState.flowId && d.enabled);
      if (doc) {
        recordCounter("webhook.flow_graph_resumed_total", 1, { platform });
        await storeCustomerText().catch(() => {});
        const outcome = await resumeFlowWithInput(doc, activeState, text, buildFlowEffects());
        const { handedToAi } = await persistFlowOutcome(doc, activeState, outcome);
        if (!handedToAi) return;
      } else {
        await clearFlowState(senderId, platform);
      }
    }
  }
  // The customer asked for a person: lead, confirmation, bot paused. Shared by the keyword check,
  // the need dispatcher and the understanding step's reading further down.
  const handOffToStaff = async (recordMessage: boolean, source: string, context?: string) => {
    await captureLead({ kind: "handoff", ...(context ? { context } : {}) });
    if (recordMessage) await storeCustomerText();
    const handoffConfirmation =
      botSettings.handoff_reply ||
      "Таны хүсэлтийг хүлээн авлаа. Манай ажилтан удахгүй тантай холбогдоно.";
    // One bubble: confirmation + consultant numbers, with a button to call.
    const handoffMsg = token ? buildHandoffReplyWithContact(handoffConfirmation, botSettings.extra) : handoffConfirmation;
    await deliverFastPathReply({ reply: handoffMsg, failTag: "handoff", rememberSource: "api.webhook.handoff", callButtons: true });
    await autoHandoffSender(senderId);
    const pauseMs = botSettings.handoff_pause_minutes > 0 ? botSettings.handoff_pause_minutes * 60_000 : undefined;
    await pauseBot(senderId, pauseMs, "handoff");
    recordCounter("webhook.handoff_requested_total", 1, { platform, source });
    logInfo("webhook.handoff_requested", {
      requestId: trace?.requestId, correlationId: trace?.correlationId, platform, source,
      senderHash: hashIdentifier(senderId), pauseMinutes: botSettings.handoff_pause_minutes,
    });
  };
  const performHandoff = (context?: string) => handOffToStaff(true, "dispatch", context);
  // Corporate catalogue, trip-code replies ("A01, 25 хүн, 1-р сар") and group quotations: webhookCatalogue.ts.
  // One PDF + one short text, or a staff lead; a specific-trip question is left to the flow below.
  // A thank-you, a payment-terms question, a booking already made or a complaint is never a catalogue
  // request, even when it says "компани / хамт олон" (need gate, messageNeed.ts).
  const catalogueMayAnswer = (!needHit || needHit.need === "business_group") && !asksCommercialTerm(text);
  if (catalogueMayAnswer && await handleCatalogueTurn({ platform, senderId, pageId, token, text, trace, history, getTrips: getGroundingTrips, deliver: deliverFastPathReply, captureLead,
    hasTripContext, groupNeed: needHit?.need === "business_group" })) {
    // A group the catalogue answered is still a classified need (the observe/enforce comparison counts it).
    if (needHit) logInfo("webhook.need_classified", { requestId: trace?.requestId, correlationId: trace?.correlationId, platform,
      senderHash: hashIdentifier(senderId), need: needHit.need, source: "rule", signals: needHit.signals, handledBy: "catalogue" });
    return;
  }
  if (
    isContactOperatorTap(text) ||
    (botSettings.handoff_enabled && isHandoffRequest(text, botSettings.handoff_keywords))
  ) {
    await handOffToStaff(true, "keywords");
    return;
  }
  const contactReply = buildContactReply(text, contactSettingsOf(botSettings.extra));
  if (contactReply || isPhoneRequest(text) || isAddressRequest(text)) {
    await assertLockHealthy();
    // The phone/address button tapped again within two minutes: it was just answered.
    // Three taps sent the same numbers three times in one minute (2026-10-18).
    const previousReply = await getLastReplyConsistent(sessionId);
    if (contactReply && isRepeatOfLastReply(previousReply, contactReply)) {
      try { await storeCustomerText(); } catch { /* non-critical */ }
      return;
    }
    await storeCustomerText();
    await deliverFastPathReply({ reply: contactReply || "REFER", failTag: "contact_reply", rememberSource: "api.webhook.contact_reply", callButtons: true });
    return;
  }
  // Once per customer, ever: a second "Мэдээлэл" goes on to the normal answer
  // ("Аль аялал вэ?") instead of the same company intro again.
  if (
    botSettings.quick_info_reply &&
    isQuickInfoKeyword(text, botSettings.quick_info_keywords) &&
    (await dbClaimQuickInfo(senderId, botSettings.quick_info_reply))
  ) {
    await storeCustomerText();
    let delivered = false;
    try {
      delivered = await deliverFastPathReply({ reply: botSettings.quick_info_reply, verifyConfiguredFacts: true,
        failTag: "quick_info_keyword", rememberSource: "api.webhook.quick_info" });
    } finally {
      // Withheld or failed: the customer has not had it yet, so a retry may still send it.
      if (!delivered) await dbReleaseQuickInfo(senderId).catch(() => {});
    }
    return;
  }
  // ── Phone-number lead capture ───────────────────────────────────────────────
  // The AI's #1 rule asks the customer for a phone number; this is where the
  // answer is actually caught. Any message containing a Mongolian mobile
  // number creates a lead in the Leads tab (once per open lead). A phone-only
  // message gets a deterministic thank-you; a phone bundled with a question
  // falls through so the AI answers the question too.
  // A shared post of ours carries the company's own phone numbers, never the customer's (sharedTripPost.ts).
  const detectedPhone = customerPhoneIn(text);
  if (detectedPhone) {
    const note = (await conversationLeadNote().catch(() => null))?.context;
    const captured = await captureLead({
      kind: "booking", contactPhone: detectedPhone, context: note ? `Чатад утасны дугаараа үлдээсэн.\n${note}` : "Чатад утасны дугаараа үлдээсэн.",
    });
    if (captured.created) recordCounter("webhook.phone_lead_captured_total", 1, { platform });
    if (isPhoneOnlyMessage(text)) {
      await storeCustomerText();
      await deliverFastPathReply({
        reply: "Баярлалаа! Дугаарыг тань авлаа 😊",
        failTag: "phone_capture_confirmation", rememberSource: "api.webhook.phone_capture_confirmation",
      });
      await pauseBookedCustomer(senderId);
      return;
    }
    pauseAfterContactCapture = true;
  }
  if (flowDocs.length > 0) {
    const triggered = findTriggeredFlow(text, flowDocs);
    if (triggered) {
      recordCounter("webhook.flow_graph_triggered_total", 1, { platform });
      await storeCustomerText().catch(() => {});
      const state = newRuntimeState(triggered.doc.id, triggered.startNodeId);
      const outcome = await runFlowFrom(
        triggered.doc,
        triggered.startNodeId,
        state,
        buildFlowEffects(),
      );
      const { handedToAi, systemPromptOverride } = await persistFlowOutcome(
        triggered.doc,
        state,
        outcome,
      );
      if (!handedToAi) return;
      flowAiPromptOverride = systemPromptOverride;
    }
  }
  const flowRules = Array.isArray(botSettings.extra?.flows)
    ? (botSettings.extra.flows as FlowRule[])
    : [];
  if (flowRules.length > 0) {
    const matchedRule = matchFlow(text, flowRules);
    if (matchedRule) {
      recordCounter("webhook.flow_rule_matched_total", 1, { platform });
      await storeCustomerText();
      await deliverFastPathReply({ reply: matchedRule.reply, buttons: matchedRule.buttons, verifyConfiguredFacts: true,
        failTag: "flow_rule", rememberSource: "api.webhook.flow_rule" });
      return;
    }
  }
  scheduleDriveAutoSync({ source: "api.webhook" });
  // The catalog is focused on the trips this message is about inside
  // buildPromptParts (aiTripContext.ts) — shared with the demo endpoint.
  const { systemPrompt: fileSystemPrompt, business, pinnedButtonLabels, knowledge } = await readBusinessData();
  await assertLockHealthy();
  const lastReply = await getLastReplyConsistent(sessionId);
  // Phone already given this conversation (current message or history). Every
  // fast-path answer appends the phone ask unless this is true, and the AI
  // prompt switches to "never ask again". Computed here (before the fast paths)
  // so the deterministic replies capture leads the same way the AI path does.
  const phoneCollected =
    Boolean(detectedPhone) ||
    history.some(
      (message) => message.role === "user" && customerPhoneIn(message.text),
    );
  const phoneAlreadyRequested = phoneCollected || hasAskedForPhone(history);
  // A payment claim or a bank-account ask is answered by its own branch below, never by the booking collector.
  const customerWantsToBook =
    botSettings.handoff_enabled && isBookingIntent(text) && !hasPaymentClaimIntent(text) && !hasBankAccountRequest(text)
    // A shared post of ours says "ЗАХИАЛГА" to every reader; it is not this customer asking to book.
    && !isSharedTripPost(text);
  let cachedTrips: Awaited<ReturnType<typeof listTrips>> | null = null;
  const getTrips = async () => {
    if (cachedTrips) return cachedTrips;
    const visible = await getGroundingTrips();
    cachedTrips = excludedTripIds.size ? visible.filter((trip) => !excludedTripIds.has(trip.id)) : visible;
    return cachedTrips;
  };
  // The need gate (needDispatch.ts): thanks, an organisation or group, barter / contract, a ticket-only wish,
  // a booking already made. Decided from the customer's own words, before the booking collector and before
  // any trip is looked up; no model call.
  const dispatchFor = (hit: NonNullable<typeof needHit>, source: "rule" | "model") => dispatchNeed({
    hit, source, text, senderId, platform, lastBotReply, trace, trips: getTrips, configuredFacts: commercialFactsText([], knowledge),
    selectedTripId: groundingSelection?.tripId ?? null, hasTripContext,
    // A complaint about a service already received goes to a person the same way (when hand-off is on).
    handoff: botSettings.handoff_enabled ? performHandoff : undefined,
    deliver: (input) => deliverFastPathReply(input), captureLead: (input) => captureLead(input),
  });
  // A question staff saved an answer to, in the same words (a Facebook question button): their answer, word for word,
  // before the need gate and before any model (savedAnswers.ts).
  const savedAnswer = !pick && !attachmentReply ? savedAnswerFor(textBeforeNegation, knowledge.faq)
    ?? (needHit?.need === "commercial_policy" ? loanAnswerFor(textBeforeNegation, needHit.signals, knowledge.faq) : null) : null;
  if (savedAnswer) {
    await storeCustomerText();
    await deliverFastPathReply({ reply: savedAnswer, failTag: "saved_answer", rememberSource: "api.webhook.saved_answer", counter: "webhook.saved_answer_total" });
    return;
  }
  if (needHit && (await dispatchFor(needHit, "rule"))) return;
  // A group staff already hold (an open business-group lead from the last day): the customer's next messages
  // ("шууд X руу, өөр юу ч үзэхгүй", a head count, a month) belong on that lead, not to a trip answer
  // (owner 2026-11-11: the bot does not know group terms, so it stays quiet). needDispatch appends it.
  if (!needHit && (await dispatchFor({ need: "business_group", signals: ["inquiry_answer"], constraints: {} }, "rule"))) return;
  if (customerWantsToBook && (await startBookingCollect(bookingCtx))) return;
  // Several rows picked at once under the numbered list («4, 7», «2 ба 5 нь»): each row is answered in list order
  // exactly as a single pick of that number is today (its text, link and pictures), one sub-turn per row on the
  // conversation as it was. After it the selected trip is the LAST one answered (the one at the bottom of the chat), so
  // a follow-up «үнэ хэд вэ» is about that trip and names it; the list stays open with the picks remembered
  // (clarificationState pickedTripIds), so «3» is row 3 of the pictures, «эхнийх нь» the first pick and «нөгөөх нь»
  // the other one. More than MULTI_PICK_MAX rows: one short line asks for at most three, and the list stays open.
  const multi = !pick && !attachmentReply ? listMultiPick(text, history, groundingPending) : null;
  if (multi && groundingPending) {
    await storeCustomerText();
    const listed = groundingPending.candidateTripIds;
    const hidden = groundingPending.hiddenTripIds ?? [];
    if ("tooMany" in multi) {
      await setClarificationState(senderId, listed, hidden);
      const catalogue = await getTrips();
      const shown = listed.map((id) => catalogue.find((trip) => trip.id === id)).filter((trip): trip is TravelTrip => Boolean(trip));
      await deliverFastPathReply({ reply: MULTI_PICK_LIMIT_REPLY, failTag: "multi_pick_limit", rememberSource: "api.webhook.multi_pick_limit",
        counter: "webhook.multi_pick_limit_total", buttons: buildClarificationButtons(shown) });
      return;
    }
    logInfo("webhook.multi_pick", { requestId: trace?.requestId, correlationId: trace?.correlationId, platform,
      senderHash: hashIdentifier(senderId), picks: multi.positions.length });
    if (multi.missing?.length) await deliverFastPathReply({ reply: notOnListLine(multi.missing, listed.length), failTag: "multi_pick_missing",
      rememberSource: "api.webhook.multi_pick_missing" });
    recordCounter("webhook.multi_pick_total", 1, { picks: String(multi.positions.length) });
    // Nothing is drawn while the customer waits for the next row's text: a trip whose picture set is not stored yet
    // gets its link only (its set is drawn after the response, for next time).
    const pickedIds = multi.positions.map((position) => listed[position - 1]).filter(Boolean);
    const storedSets = platform === "facebook" && token && tripCardsEnabled()
      ? await storedCoverVersionsInTime(pickedIds) : new Map<string, string>();
    const unstored = pickedIds.filter((id) => !storedSets.has(id));
    if (unstored.length && platform === "facebook" && token) warmTripCardsSoon(unstored, { debounce: true });
    const answered: string[] = [];
    for (const [index, position] of multi.positions.entries()) {
      // The previous row's pick closed the list (chose()): each row is read under the list as it was.
      await setClarificationState(senderId, listed, hidden);
      const tripId = listed[position - 1];
      try {
        await handleMessageTurn(platform, senderId, String(position), pageId, igUserId, token, trace, ensureLockHealthy, undefined,
          { history, picturesBy: storedSets.has(tripId) ? picturesBy : 0 });
        if (tripId) answered.push(tripId);
      } catch (error) {
        // The first row failing is retried (or ends quietly on a consultant's takeover) as a single pick does; a later
        // one only stops the rest, so a redelivery never repeats row one and the customer's words are not stored twice.
        if (index === 0) throw error;
        logWarn("webhook.multi_pick_partial", { requestId: trace?.requestId, correlationId: trace?.correlationId, platform,
          senderHash: hashIdentifier(senderId), answered: index, picks: multi.positions.length,
          reason: isStaffTakeoverSendBlocked(error) ? "staff_takeover" : classifyError(error) });
        break;
      }
    }
    // The list stays open under the answers, with the picks remembered while their answers are the bot's last word.
    const afterReply = (await getHistory(senderId).catch(() => [])).findLast((message) => message.role === "assistant")?.text;
    if (answered.length >= 2 && afterReply) await setClarificationState(senderId, listed, hidden, { tripIds: answered, afterReply });
    return;
  }
  await storeCustomerText();
  // Only fetched on the miss path (nothing in the active catalogue matched),
  // so a normal message never pays for this extra query.
  let cachedArchivedTrips: Promise<TravelTrip[]> | undefined;
  const getArchivedTrips = () => {
    // A hidden trip is not announced as "ended, will come back" either.
    return cachedArchivedTrips ??= listTrips({ status: "archived", limit: 500 }).then(withoutHiddenTrips);
  };
  // Stateful routing for the deterministic matchers: answers to a
  // clarification we just asked resolve against the OFFERED candidates first;
  // otherwise current-message-first priorities apply. See fastPathRouting.ts
  // for the live wrong-trip bug this prevents.
  let routedCache: FastPathRoute | null = null;
  const getRouted = async (): Promise<FastPathRoute> => {
    if (routedCache !== null) return routedCache;
    routedCache = await routeFastPathText({
      senderId,
      text,
      contextualUserText,
      history,
      trips: await getTrips(),
      understand: tripUnderstandingEnabled()
        ? async (pendingTripIds, selection, recentTripIds) =>
            understandTripMessage({ text, history, trips: await getTrips(), pendingTripIds, selection, recentTripIds, ask: understandingModel(trace, { compare: true }) })
        : undefined,
      getEndedTrips: getArchivedTrips,
    });
    currentSelection = routedCache.selection || null;
    factualScope = routedCache.chosenTripId
      ? (await getTrips()).filter((trip) => trip.id === routedCache?.chosenTripId)
      : routedCache.scopedClarify || routedCache.understanding?.trips || [];
    return routedCache;
  };
  const getFastPathText = async (): Promise<string> => (await getRouted()).matchText;
  /** Delivers "this trip is full / paused, these are open"; false = there was nothing to say. */
  const deliverSoldOutNamed = async (soldOutReply: string | null): Promise<boolean> => {
    if (!soldOutReply) return false;
    const named = tripsNamedIn(soldOutReply, await getTrips());
    // The open trips it lists are what the customer picks from next ("2-р сарын", "1"), in the order shown, the
    // unavailable trip of the first line last (fastPathRouting.ts isTripChoiceQuestion).
    const firstLine = soldOutReply.split("\n")[0];
    const offered = [...named].sort((a, b) => Number(firstLine.includes(a.route_name)) - Number(firstLine.includes(b.route_name))
      || soldOutReply.indexOf(a.route_name) - soldOutReply.indexOf(b.route_name));
    if (offered.length > 1) await setClarificationState(senderId, offered.map((trip) => trip.id));
    await deliverFastPathReply({
      reply: appendLeadCaptureCta(enforceWebsiteForPayment(sanitizeAssistantReply(soldOutReply)), phoneAlreadyRequested),
      failTag: "sold_out_named",
      catalogTripIds: named.map(trip => trip.id),
      rememberSource: "api.webhook.sold_out_named",
      counter: "webhook.sold_out_named_total",
    });
    return true;
  };
  /**
   * A trip whose dates have ended (endedTrip.ts): that trip first and that its dates are over (in the time asked),
   * the group line, then the open trips of the same direction, which become the list the next answer picks from.
   * Staff get the lead: a group or a new date is theirs to arrange.
   */
  const deliverEndedTrip = async (ended: TravelTrip, askText: string): Promise<void> => {
    const built = buildEndedTripReply({ trip: ended, catalogue: await getTrips(), askText, now: new Date() });
    await captureLead({ kind: "handoff", contactPhone: detectedPhone || "",
      context: `Хэрэглэгч гарах өдрүүд нь дууссан «${ended.route_name}» аяллыг асуусан. 10+ хүний групп эсвэл шинэ огноо сонирхож магадгүй — зөвлөх холбогдоно уу.` });
    if (built.alternativeIds.length) await setClarificationState(senderId, built.alternativeIds);
    await deliverFastPathReply({
      reply: appendLeadCaptureCta(enforceWebsiteForPayment(sanitizeAssistantReply(built.reply)), phoneAlreadyRequested),
      failTag: "ended_trip",
      catalogTripIds: built.alternativeIds,
      verifyAlsoWith: [ended],
      rememberSource: "api.webhook.ended_trip",
      counter: "webhook.ended_trip_total",
    });
  };
  // What is being ASKED: the customer's words with trip names removed. A tapped
  // "…шууд нислэгтэй аялал" button is a choice of trip, not a flight question.
  const intentText = stripTripNamesForIntent(text, await getTrips());
  const wantsDateAvailability =
    (hasDepartureDateAvailabilityIntent(intentText) && !hasProgramIntent(intentText))
    // "11/1-ээс 11/6 аяллын хөтөлбөр илгээнэ үү": a programme ask over a date window that
    // names no trip has no programme to send — list the trips leaving in that window (a
    // "which trip?" the customer can pick from) instead of silence (2026-10-16).
    || (hasProgramIntent(intentText) && (requestsDateWindow(intentText) || requestedDepartureScope(intentText)?.kind === "dates")
      && resolveTripFromUserMessage(text, await getTrips(), { allowLooseFallback: false }).status === "not_found")
    // «1 sariin 3nd yavbal tom hun hed ve» with no trip in hand: that day's trips, each with its fare (12-25: silence).
    || (!hasTripContext && asksFareOnDay(intentText));

  // Staff/catalog maintenance notes are not customer questions. They often
  // contain dates, "суудал дүүрсэн", and duration numbers; answering those as
  // prices or availability is exactly how a "5 шөнө" row turns into a bogus
  // "5 сая" conversation. Save the inbound text for the inbox, record a lead,
  // and stay quiet to the customer.
  if (isLikelyCatalogMaintenanceText(text)) {
    await captureLead({
      kind: "handoff", contactPhone: detectedPhone || "",
      context: "Дотоод каталог/status тэмдэглэл шиг харагдсан тул бот автоматаар хариулаагүй.",
    });
    logInfo("webhook.catalog_note_suppressed", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      senderHash: hashIdentifier(senderId),
    });
    recordCounter("webhook.catalog_note_suppressed_total", 1, { platform });
    await rememberTurn("api.webhook.catalog_note_suppressed");
    return;
  }

  // A payment/booking confirmation claim ("5 сая шилжүүлсэн") must be
  // acknowledged BEFORE any trip/date/price fast-path runs below — those are
  // blind text/number matchers and were hijacking real payment claims into an
  // unrelated trip reply (a bare number like "5" or "8" in "5 сая" / "8 сая"
  // matched a trip alias containing "5 өдөр" or August month availability,
  // so a customer saying they just paid got a random trip listing instead of
  // any acknowledgment).
  // A request for the bank account ("за дансаа") is the same buy signal:
  // staff send the account, the bot only says so.
  const asksBankAccount = hasBankAccountRequest(text);
  if (hasPaymentClaimIntent(text) || asksBankAccount) {
    // The deferral reply PROMISES the customer a consultant will check and
    // get back to them — that promise is only real if staff actually see
    // it in the Leads tab. A payment claim is the strongest buy signal there is;
    // without this lead, a paying customer would wait on a follow-up nobody
    // knew to make.
    await captureLead({
      kind: "handoff", contactPhone: detectedPhone || "",
      context: asksBankAccount
        ? "Хэрэглэгч төлбөрийн дансны мэдээлэл асуусан — зөвлөх албан ёсоор илгээнэ үү."
        : "Төлбөр шилжүүлсэн гэж мэдэгдсэн — зөвлөх шалгаж баталгаажуулна уу.",
    });
    await deliverFastPathReply({
      reply: asksBankAccount
        ? BANK_ACCOUNT_REQUEST_REPLY
        : enforceWebsiteForPayment(sanitizeAssistantReply(PAYMENT_VERIFICATION_DEFERRAL_REPLY)),
      failTag: "payment_claim_deferred",
      rememberSource: "api.webhook.payment_claim_deferred",
      counter: "webhook.payment_claim_deferred_total",
    });
    await pauseBookedCustomer(senderId).catch(() => {});
    return;
  }

  // Generic price objections must run before route matching. Otherwise a
  // plain complaint can match a trip note that happens to contain "unetei".
  {
    const objectionReply = buildPriceObjectionReply(text);
    if (objectionReply) {
      await deliverFastPathReply({
        reply: enforceWebsiteForPayment(sanitizeAssistantReply(objectionReply)),
        failTag: "price_objection_fast_path",
        rememberSource: "api.webhook.price_objection_fast_path",
        counter: "webhook.price_objection_fast_path_total",
      });
      return;
    }
  }

  // The understanding step read a request for a person in a spelling the keyword list lacks
  // ("Хүнтэй ярьмаар байна" went silent, dev evaluation 2026-11-02). Only a short message that
  // names no trip: a long message with a question in it is answered as a question.
  {
    const routed = await getRouted();
    if (botSettings.handoff_enabled && routed.understanding?.intent === "human" && !routed.chosenTripId
      && !routed.scopedClarify?.length && text.trim().split(/\s+/).length <= 8) {
      await handOffToStaff(false, "understanding");
      return;
    }
  }
  // The one understanding call may also name a non-trip need. Logged always; it acts only with NEED_MODEL=enforce
  // and only when the rules above named none (tripUnderstanding.ts validates it against the customer's own words).
  {
    const modelNeed = (await getRouted()).understanding?.need;
    if (modelNeed && needModelMode() !== "off") {
      logInfo("webhook.need_observed", { requestId: trace?.requestId, correlationId: trace?.correlationId, platform, senderHash: hashIdentifier(senderId),
        need: modelNeed.need, source: "model", agreesWithRule: modelNeed.need === (needHit?.need ?? null), mode: needModelMode() });
      if (needModelMode() === "enforce" && !needHit
        && (await dispatchFor({ need: modelNeed.need, signals: ["model"], constraints: extractNeedConstraints(text) }, "model"))) return;
    }
  }
  // The customer means a trip whose dates have ended: answered about that trip (endedTrip.ts).
  {
    const routed = await getRouted();
    if (routed.endedTrip) {
      await deliverEndedTrip(routed.endedTrip, routed.requestText || text);
      return;
    }
  }
  if ((await getRouted()).unsupportedRequest) {
    await deliverFastPathReply({ reply: "REFER", failTag: "unsupported_request",
      rememberSource: "api.webhook.unsupported_request" });
    return;
  }

  // «3 нд яваад хэдэнд ирэх үү»: the return date of the chosen trip's departure (returnDate.ts).
  {
    const returned = (await getRouted()).returnDate;
    if (returned) {
      await deliverFastPathReply({ reply: sanitizeAssistantReply(returned.reply), failTag: "return_date", catalogTripIds: [returned.tripId],
        rememberSource: "api.webhook.return_date", counter: "webhook.return_date_total" });
      return;
    }
    const { ready, staffNote } = await getRouted();
    if (ready) {
      if (staffNote) await captureLead({ kind: "handoff", contactPhone: detectedPhone || "", context: staffNote });
      await deliverFastPathReply({ reply: sanitizeAssistantReply(ready.reply), failTag: ready.tag, catalogTripIds: ready.tripIds,
        rememberSource: `api.webhook.${ready.tag}`, counter: "webhook.ready_reply_total" });
      return;
    }
  }

  // "That date doesn't suit me": the nearest other departures of the same kind (dateRejection.ts). Staff hear
  // about it either way; a customer a consultant already works with is sold no other dates (dateMiss.ts rule).
  {
    const alternatives = (await getRouted()).dateAlternatives;
    if (alternatives) {
      const existing = (existingCustomer ??= await dbHasRecentStaffMessage(senderId).catch(() => false));
      // "REFER": nothing else to offer (every other departure of that kind was already shown): staff only.
      const nothingToOffer = alternatives.reply === "REFER";
      await captureLead({ kind: "handoff", contactPhone: detectedPhone || "", context: existing
        ? "Зөвлөхтэй өмнө нь харилцсан хэрэглэгч санал болгосон огноо тохирохгүй гэсэн; бот өөр огноо санал болгоогүй, зөвлөх хариулна уу."
        : nothingToOffer
          ? "Хэрэглэгч санал болгосон огноо тохирохгүй гэсэн; санал болгох өөр гарах өдөр байхгүй тул бот хариулсангүй, зөвлөх хариулна уу."
          : "Хэрэглэгч санал болгосон огноо тохирохгүй гэсэн; бот ойр гарах өөр өдрүүдийг хэлсэн." });
      await deliverFastPathReply({
        reply: existing || nothingToOffer ? "REFER" : sanitizeAssistantReply(alternatives.reply),
        failTag: existing ? "existing_customer_date_rejection" : nothingToOffer ? "date_alternatives_none" : "date_alternatives",
        catalogTripIds: existing || nothingToOffer ? undefined : alternatives.tripIds,
        rememberSource: "api.webhook.date_alternatives",
        counter: "webhook.date_alternatives_total",
      });
      return;
    }
  }

  // A weather question about a place several trips share, or a full trip's place, is answered as weather (placeWeather.ts).
  if (isWeatherTurn(intentText, history)) {
    const place = await placeWeatherAnswer({ routed: await getRouted(), trips: await getTrips(), text, askedText: intentText });
    if (place) {
      await deliverFastPathReply({ reply: sanitizeAssistantReply(place.reply), failTag: "weather_place", catalogTripIds: place.candidates.map((trip) => trip.id),
        rememberSource: "api.webhook.weather_place", counter: "webhook.weather_fast_path_total" });
      return;
    }
  }
  // The customer named a trip that is sold out or paused: say so (soldOutNamed.ts) before an answer
  // plan prices it as open or a list of its siblings stands in for it.
  if (await deliverSoldOutNamed(soldOutNamedReply({ routed: await getRouted(), text, trips: await getTrips() }))) return;
  // Our own post of an open trip, shared into the chat (sharedTripPost.ts): that trip's card. The post's selling
  // words are not the customer's questions: read as a month listing ("11-р сарын 19") or booking terms
  // ("ЗАХИАЛГА"), the shared post got silence (live 2026-11-22).
  {
    const routed = await getRouted();
    if (routed.sharedPost && routed.chosenTripId) {
      const card = buildStructuredTripReply(await getFastPathText(), await getTrips());
      if (card && !card.includes(AMBIGUOUS_REPLY_MARKER)) {
        const safeCard = appendLeadCaptureCta(enforceWebsiteForPayment(sanitizeAssistantReply(card)), phoneAlreadyRequested);
        await deliverFastPathReply({ reply: safeCard, failTag: "shared_post", rememberSource: "api.webhook.shared_post",
          counter: "webhook.shared_post_total", buttons: buildSmartButtons(safeCard, await getTrips()) || undefined });
        return;
      }
    }
  }

  // Compare questions intentionally mention multiple destinations/products.
  // Answer them as comparisons before scoped clarification narrows the message
  // to one destination family and asks the wrong follow-up.
  {
    const route = await getRouted();
    const plan = await buildTripAnswerRuntime({ text, trips: await getTrips(), route });
    if (plan) {
      let decision = decideTripAnswer(plan, { userText: text,
        hasPriorReply: history.some((message) => message.role === "assistant"),
        phoneAlreadyRequested,
      });
      // A preference the data cannot answer (villa/resort) goes to staff with the answer. The
      // reply says so only once the lead is written.
      if (decision.outcome !== "handoff" && plan.staffLine && plan.staffNotes?.length) {
        const notes = plan.staffNotes.join("\n");
        // An open lead from the last hours is not duplicated: the note goes onto it instead.
        const written = await captureLead({ kind: "handoff", contactPhone: detectedPhone || "", context: notes })
          .then(async (result) => {
            if (result.created) return true;
            const open = await latestCustomerLead(senderId);
            return open ? recordLeadFollowup(open.id, notes) : false;
          }).catch(() => false);
        if (!written) decision = { ...decision, reply: decision.reply.split("\n").filter((line) => line !== plan.staffLine).join("\n").replace(/\n{3,}/g, "\n\n").trim() };
      }
      const reply = decision.reply;
      currentSelection = plan.selection;
      if (decision.outcome !== "handoff") await setTripSelection(senderId, plan.selection);
      logInfo("webhook.trip_answer_decision", {
        requestId: trace?.requestId, correlationId: trace?.correlationId, platform,
        senderHash: hashIdentifier(senderId), outcome: decision.outcome, tripId: plan.tripId,
        evidenceSource: route.understanding?.evidence?.source || "deterministic",
        catalogFingerprint: hashIdentifier(JSON.stringify(factualScope || [])),
        requestedTopics: plan.request.topics, missingFacts: decision.missingFacts,
      });
      recordCounter("webhook.answer_plan_total", 1, { status: decision.outcome });
      if (plan.missingTopics.length) recordCounter("webhook.answer_plan_missing_topics_total", plan.missingTopics.length, {});
      await deliverFastPathReply({
        reply, decision, failTag: "answer_plan", rememberSource: "api.webhook.answer_plan",
        buttons: decision.outcome === "clarify" ? undefined : buildSmartButtons(reply, factualScope || []) || undefined,
        afterDeliver: async () => {
          if (platform !== "facebook" || !token) return;
          const mediaPolicy = getReplyMediaPolicy(intentText, reply);
          if (!mediaPolicy.allowed) return;
          if (plan.brochureUrl) {
            recordReplyMediaDelivery("pdf", "attempted");
            const sent = await sendFbFileByUrl(senderId, plan.brochureUrl, token);
            recordReplyMediaDelivery("pdf", sent ? "sent" : "failed");
            if (sent) await recordFileMessage(senderId, plan.brochureUrl);
          }
          await sendPhotoAlbum(senderId, limitReplyPhotos(plan.mediaUrls, mediaPolicy.photoLimit), token, trace);
        },
      });
      return;
    }
  }
  if (hasCompareIntent(intentText)) {
    const trips = await getTrips();
    const rows = comparedListRows(intentText, history.flatMap((message) => message.role === "assistant" ? [message.text] : []), trips);
    const compareReply = rows && rows.length < 2 ? null : buildCompareReply(await getFastPathText(), trips, rows);
    if (compareReply) {
      await deliverFastPathReply({
        reply: appendLeadCaptureCta(
          enforceWebsiteForPayment(sanitizeAssistantReply(compareReply)),
          phoneAlreadyRequested,
        ),
        failTag: "compare_fast_path",
        catalogTripIds: tripsNamedIn(compareReply, trips).map(trip => trip.id),
        rememberSource: "api.webhook.compare_fast_path",
        counter: "webhook.compare_fast_path_total",
      });
      return;
    }
  }

  // A date or month none of the trips in scope departs in: their real
  // departures answer it (this was a silent hand-off). Staff still hear about
  // the date the customer wanted, in case another one can be arranged.
  {
    const routed = await getRouted();
    const catalogueNow = await getTrips();
    // «12/30 гараад 1/6 нд ирэх» under a destination's list: leave then AND be back by then, among that destination's
    // trips only. The nearest departures of any length were listed, and trips of other destinations (review 12-11).
    if (routed.unavailableDateWithinScope && routed.scopedClarify?.length && requestedReturnScope(intentText)) {
      const scoped = routed.scopedClarify;
      const backBy = buildDateQuestionReply(intentText, await getFastPathText(), scoped);
      if (backBy) {
        const safe = backBy === "REFER" ? backBy : appendLeadCaptureCta(enforceWebsiteForPayment(sanitizeAssistantReply(backBy)), phoneAlreadyRequested);
        const cards = cardsInstead(safe, scoped);
        const numbered = cards ? null : numberedTripRows(safe, scoped);
        const listedTrips = cards?.displayed ?? numbered?.displayed ?? (safe.includes(AMBIGUOUS_REPLY_MARKER) ? displayedClarificationTrips(safe, scoped) : []);
        if (listedTrips.length >= 2) await setClarificationState(senderId, listedTrips.map((trip) => trip.id));
        await deliverFastPathReply({
          reply: cards?.reply ?? numbered?.reply ?? safe,
          listCovers: cards?.covers,
          failTag: "date_availability_reply",
          catalogTripIds: scoped.map((trip) => trip.id),
          rememberSource: "api.webhook.date_fast_path",
          buttons: listedTrips.length >= 2 ? buildClarificationButtons(listedTrips) : undefined,
        });
        return;
      }
    }
    const notScheduledReply = routed.unavailableDateWithinScope && routed.scopedClarify?.length
      ? buildScopedNotScheduledReply(routed.scopedClarify, routed.requestText || intentText, new Date(), catalogueNow) : null;
    if (notScheduledReply && routed.scopedClarify) {
      // Not "no trip then" for a departure that exists and is closed, and no alternatives sold to a
      // customer a consultant is already working with (dateMiss.ts).
      const miss = await judgeDateMiss({ text, scope: routed.scopedClarify, trips: await getTrips(), loadArchived: getArchivedTrips,
        isExistingCustomer: async () => (existingCustomer ??= await dbHasRecentStaffMessage(senderId).catch(() => false)) });
      if (miss) {
        await captureLead({ kind: "handoff", contactPhone: detectedPhone || "", context: miss.context });
        await deliverFastPathReply({
          reply: miss.kind === "closed" ? miss.reply : "REFER",
          failTag: miss.kind === "closed" ? "departure_closed" : "existing_customer_date_miss",
          catalogTripIds: miss.kind === "closed" ? miss.tripIds : undefined,
          rememberSource: `api.webhook.${miss.kind === "closed" ? "departure_closed" : "existing_customer_date_miss"}`,
          counter: "webhook.date_miss_total",
        });
        return;
      }
      await captureLead({ kind: "handoff", contactPhone: detectedPhone || "",
        context: "Хэрэглэгчийн асуусан огноонд гарах аялал хуваарьт алга; бот бусад гарах өдрүүдийг хэлсэн." });
      // The reply lists trips by distance from the asked date: "1" / "эхнийх" under it means the first one SHOWN,
      // not the first in catalogue order (found by review), so the pending list follows the displayed order.
      // The shown rows include other trips leaving around the asked date (dateAlternatives.ts similarTripsAround).
      const shownInOrder = displayedClarificationTrips(notScheduledReply, [...routed.scopedClarify,
        ...catalogueNow.filter((trip) => !routed.scopedClarify!.some((scoped) => scoped.id === trip.id))]);
      if (shownInOrder.length) await setClarificationState(senderId, shownInOrder.map(trip => trip.id));
      await deliverFastPathReply({
        reply: notScheduledReply,
        failTag: "date_not_scheduled",
        catalogTripIds: [...new Set([...routed.scopedClarify.map(trip => trip.id), ...shownInOrder.map(trip => trip.id)])],
        rememberSource: "api.webhook.date_not_scheduled",
        counter: "webhook.date_not_scheduled_total",
      });
      return;
    }
  }

  // The customer's answer fits SEVERAL of the trips we just offered ("шууд
  // нислэгтэй" when both options are direct flights) — re-ask scoped to
  // exactly those, like a human agent would. Letting a matcher rescore the
  // names would confidently pick one, which is a guess, not an answer.
  {
    const routed = await getRouted();
    if (routed.scopedClarify && routed.scopedClarify.length > 0 && !wantsDateAvailability) {
      // A list answers "which trip?", not a question none of these trips can answer (listCompleteness.ts).
      const unanswerable = unanswerableForList({ text: routed.requestText || text, trips: await getTrips(), understanding: routed.understanding });
      const starred = tripsWithAskedStars(routed.requestText || text, unanswerable, routed.scopedClarify);
      if (starred) Object.assign(routed, { scopedClarify: starred.trips, scopedClarifyNote: routed.scopedClarifyNote || starred.note });
      else if (unanswerable.length) {
        await deliverFastPathReply({ reply: "REFER", failTag: `scoped_clarify_unanswerable:${unanswerable.join(",")}`,
          rememberSource: "api.webhook.scoped_clarify_unanswerable", counter: "webhook.scoped_clarify_unanswerable_total" });
        return;
      }
      if (routed.staffNote) await captureLead({ kind: "handoff", contactPhone: detectedPhone || "", context: routed.staffNote });
      const totalReply = buildAmbiguousPassengerTotalReply(await getFastPathText(), routed.scopedClarify);
      const group = largeGroupSize(await getFastPathText());
      if (group) await captureLead({ kind: "handoff", contactPhone: detectedPhone || "",
        context: `${group} хүний групп аялал сонирхож байна (жагсаалтаас аяллаа сонгоогүй) — группийн үнийг тооцож холбогдоно уу.` });
      const scoped = routed.scopedClarify;
      // A plain «which trip?» list may go out short, with each trip's numbered page after it (listCovers.ts).
      // Under the short list a party's totals are not the answer either: its numbered rows stay (listCovers.ts).
      const previousReply = history.findLast((message) => message.role === "assistant")?.text;
      const laidOut = !routed.informationalAlternatives && (!totalReply || shortListOnScreen(previousReply)) ? await chooseTripListLayout({
        trips: scoped, platform, token, staffOwned: waitingForConsultant || pauseAfterContactCapture,
        pendingIds: groundingPending?.candidateTripIds, previousReply, customerText: text,
        build: (layout) => buildAmbiguousTripReply(scoped, routed.scopedClarifyNote || undefined,
          { ...(routed.scopedClarifyNote ? { askToChoose: true } : {}), customerText: routed.requestText || text, layout, firstId: routed.leadTripId }),
      }) : null;
      const list = laidOut && (!totalReply || laidOut.kept) ? laidOut : null;
      const clarifyBody = list ? list.body : routed.scopedClarifyNote
        ? totalReply
          ? `${routed.scopedClarifyNote}\n${totalReply}`
          : buildAmbiguousTripReply(
              routed.scopedClarify,
              routed.scopedClarifyNote,
              { askToChoose: !routed.informationalAlternatives, customerText: routed.requestText || text },
            )
        : totalReply || buildAmbiguousTripReply(routed.scopedClarify, undefined, { customerText: routed.requestText || text, firstId: routed.leadTripId });
      // The ONE ordered list: clarification state, buttons and picture numbers all follow it.
      const displayed = list ? list.displayed : displayedClarificationTrips(clarifyBody, routed.scopedClarify);
      if (!routed.informationalAlternatives && displayed.length) {
        await setClarificationState(senderId, displayed.map(trip => trip.id), routed.scopedClarify.map(trip => trip.id));
      }
      await deliverFastPathReply({
        reply: enforceWebsiteForPayment(sanitizeAssistantReply(clarifyBody)),
        failTag: "scoped_clarify",
        catalogTripIds: routed.scopedClarify.map(trip => trip.id),
        rememberSource: "api.webhook.scoped_clarify",
        counter: "webhook.scoped_clarify_total",
        buttons: routed.informationalAlternatives
          ? undefined
          : buildClarificationButtons(displayed),
        listCovers: list?.covers ?? undefined,
        closingQuestion: routed.closingQuestion,
      });
      return;
    }
    // "далайтай нь" is a kind of trip the catalogue lists (sea, direct flight, a month),
    // not an unknown place: the model's place reading must not silence that list.
    const categoryListing = routed.notInCatalog ? buildCatalogListingReply(intentText, await getTrips()) : null;
    if (routed.notInCatalog && !listingAnswersDespitePlace(categoryListing, routed.notInCatalog, intentText, await getTrips())) {
      // A place no trip goes to is a question the bot cannot answer: silence and a staff
      // lead, never "Уучлаарай, «<газар>» чиглэлийн аялал манайд байхгүй" (owner's rule;
      // the place reading is a guess — ordinary words were read as destinations).
      await deliverFastPathReply({
        reply: "REFER",
        failTag: "not_in_catalog",
        rememberSource: "api.webhook.not_in_catalog",
        counter: "webhook.not_in_catalog_total",
      });
      return;
    }
  }
  // Weather: answered from the booking website's own report (same text as
  // the trip page). Before the structured-question gate on purpose — "<хот>
  // хүйтэн байна уу" reads as structured and would otherwise go silent.
  if (isWeatherTurn(intentText, history)) {
    const weather = await buildTripWeatherReply(await getFastPathText(), await getTrips(), undefined, (await getRouted()).chosenTripId, intentText);
    if (weather.kind === "clarify") await setClarificationState(senderId, weather.candidates.map((t) => t.id));
    await deliverFastPathReply({
      reply: sanitizeAssistantReply(weather.reply),
      failTag: "weather_fast_path",
      catalogTripIds: weather.kind === "clarify" ? weather.candidates.map(trip => trip.id) : undefined,
      rememberSource: "api.webhook.weather_fast_path",
      counter: "webhook.weather_fast_path_total",
      buttons: weather.kind === "clarify" ? buildClarificationButtons(weather.candidates) : undefined,
    });
    return;
  }
  // The customer named a trip that is sold out: say so (and offer the same
  // destination's open trips) instead of quoting a near-name sibling's price.
  if (await deliverSoldOutNamed(buildSoldOutPrecedenceReply(text, await getTrips()))) return;
  // A question about the catalog ("шууд нислэгтэй аялал байна уу", "бүх
  // аяллын хуваарь") when neither the message nor the context names a trip:
  // list it from the DB instead of a silent no-data handoff.
  {
    let listing = buildCatalogListingReply(intentText, await getTrips());
    // «<Улс> 1 сард аялал»: the routing found the country's trips (countryAsk.ts), so its name is no unknown place.
    if (listing?.unknownPlace && (await getRouted()).scopedClarify?.length) listing = null;
    if (listing?.unknownPlace) listing = withEndedTripNotice(listing, intentText, await getArchivedTrips());
    if (listing && (
      listing.authoritative === true ||
      resolveTripFromUserMessage(await getFastPathText(), await getTrips(), { allowLooseFallback: false }).status === "not_found"
    )) {
      // A plain list may go out short instead, with each trip's numbered page after it (listCovers.ts). One
      // listing is used whole: its text, rows, clarification state and buttons.
      let catalogCovers: ListCover[] | undefined;
      const previousReply = history.findLast((message) => message.role === "assistant")?.text;
      if (listing.listed.length >= 2 && !listing.unknownPlace && platform === "facebook"
        && ((token && tripListPicturesEnabled()) || shortListOnScreen(previousReply))) {
        const cards = listing;
        const compact = buildCatalogListingReply(intentText, await getTrips(), undefined, { layout: "compact" });
        if (compact && compact.listed.length >= 2 && compact.reply !== cards.reply) {
          const plan = await chooseTripListLayout({
            trips: compact.listed, platform, token, staffOwned: waitingForConsultant || pauseAfterContactCapture,
            pendingIds: groundingPending?.candidateTripIds, previousReply, customerText: text,
            build: (layout) => layout === "compact" ? compact.reply : cards.reply,
          });
          if (plan.kept) { listing = { ...compact, reply: plan.body }; catalogCovers = plan.covers ?? undefined; }
          else if (plan.body === compact.reply && plan.displayed.map((trip) => trip.id).join() === compact.listed.map((trip) => trip.id).join()) {
            listing = compact;
            catalogCovers = plan.covers ?? undefined;
          }
        }
      }
      // The list is a "which trip?" question: a following "Хөтөлбөр үзэх"
      // must re-ask it, not take the first trip listed.
      if (listing.listed.length > 0) {
        await setClarificationState(senderId, listing.listed.map((trip) => trip.id), (listing.pool ?? []).map((trip) => trip.id));
      }
      factualScope = listing.listed;
      await deliverFastPathReply({
        reply: enforceWebsiteForPayment(sanitizeAssistantReply(listing.reply)),
        failTag: "catalog_listing",
        catalogTripIds: listing.listed.map(trip => trip.id),
        rememberSource: "api.webhook.catalog_listing",
        counter: "webhook.catalog_listing_total",
        buttons: buildClarificationButtons(listing.listed),
        listCovers: catalogCovers,
      });
      return;
    }
  }
  if (isGenericTripRequest(text)
    && resolveTripFromUserMessage(await getFastPathText(), await getTrips(), { allowLooseFallback: false }).status === "not_found") {
    await deliverFastPathReply({ reply: whichTripClarifyReply(text, lastBotReply), failTag: "generic_trip_request",
      rememberSource: "api.webhook.generic_trip_request", counter: "webhook.generic_trip_request_total" });
    return;
  }
  // Broad structured questions ("<хот> аялал хэд вэ?") should clarify from
  // the DB when several active trips match. Do not send these to the model and
  // risk a silent REFER.
  {
    const fastPathText = await getFastPathText();
    if (isStructuredTripQuestion(intentText)) {
      const archivedNotice = buildArchivedTripNotice(
        fastPathText,
        await getArchivedTrips(),
        await getTrips(),
      );
      if (archivedNotice) {
        await deliverEndedTrip(archivedNotice.trip, text);
        return;
      }
      const resolution = resolveTripFromUserMessage(fastPathText, await getTrips(), {
        allowLooseFallback: false,
      });
      if (
        resolution.status === "ambiguous" &&
        resolution.candidates.length > 1 &&
        !wantsDateAvailability
      ) {
        // The list about to be shown must be exactly what the NEXT turn's
        // numbered/named answer is checked against. Without this, two real
        // customers typed "2. <the option's own name, copied verbatim>" and
        // got silence: nothing had remembered the list had ever been offered
        // (found replaying 2026-10-08..11 chats).
        const totalReply = buildAmbiguousPassengerTotalReply(fastPathText, resolution.candidates);
        const previousReply = history.findLast((message) => message.role === "assistant")?.text;
        const laidOut = totalReply && !shortListOnScreen(previousReply) ? null : await chooseTripListLayout({
          trips: resolution.candidates, platform, token, staffOwned: waitingForConsultant || pauseAfterContactCapture,
          pendingIds: groundingPending?.candidateTripIds, previousReply, customerText: text,
          build: (layout) => buildAmbiguousTripReply(resolution.candidates, undefined, { customerText: text, layout }),
        });
        const list = laidOut && (!totalReply || laidOut.kept) ? laidOut : null;
        const clarifyReply = list ? list.body : totalReply!;
        const displayed = list ? list.displayed : displayedClarificationTrips(clarifyReply, resolution.candidates);
        await setClarificationState(senderId, displayed.map(trip => trip.id), resolution.candidates.map(trip => trip.id));
        await deliverFastPathReply({
          reply: enforceWebsiteForPayment(
            sanitizeAssistantReply(clarifyReply),
          ),
          failTag: "structured_clarify",
          catalogTripIds: resolution.candidates.map(trip => trip.id),
          rememberSource: "api.webhook.structured_clarify",
          counter: "webhook.structured_clarify_total",
          buttons: buildClarificationButtons(displayed),
          listCovers: list?.covers ?? undefined,
        });
        return;
      }
      if (
        resolution.status === "not_found" &&
        !hasDepartureDateAvailabilityIntent(intentText) &&
        !hasCompareIntent(intentText) &&
        !hasBudgetIntent(intentText) &&
        !hasDiscountIntent(intentText) &&
        !hasSeatsIntent(intentText) &&
        // "991000 гэсэн үнэтэй аялал байна лээ": a quoted price names no trip by word, but the
        // bare-price path below finds the trip sold at it.
        !isBarePriceMessage(text)
      ) {
        // No destination named at all ("Үнэ", "Хөтөлбөр", "Хэд хоногийн аялал
        // хэдэн төг вээ"): ask which trip. Handing this to staff and pausing
        // the bot was the most common way a real customer got no answer.
        if (isGenericTripRequest(text)) {
          await deliverFastPathReply({
            reply: whichTripClarifyReply(text, lastBotReply),
            failTag: "generic_trip_request",
            rememberSource: "api.webhook.generic_trip_request",
            counter: "webhook.generic_trip_request_total",
          });
          return;
        }
        await deliverFastPathReply({
          reply: "REFER",
          failTag: "structured_trip_not_found",
          rememberSource: "api.webhook.structured_trip_not_found",
          counter: "webhook.structured_trip_not_found_total",
        });
        return;
      }
    }
  }
  if (wantsDateAvailability) {
    const trips = await getTrips();
    const routed = await getRouted();
    const dateAvailabilityReply = routed.unavailableDateWithinScope ? "REFER"
      : buildDateQuestionReply(intentText, await getFastPathText(), routed.scopedClarify || trips);
    if (dateAvailabilityReply) {
      const bookingNudge = customerWantsToBook
        ? " Захиалгаа баталгаажуулах бол нэр, утасны дугаараа үлдээгээрэй."
        : "";
      const safeDateReply = appendLeadCaptureCta(
        enforceWebsiteForPayment(
          sanitizeAssistantReply(fixMojibake(`${dateAvailabilityReply}${bookingNudge}`)),
        ),
        phoneAlreadyRequested,
      );
      // A numbered list of trips («12/20 гараад 25 нд ирэх»: the closest trips) is a «which trip?» question: «1» picks row 1.
      const cards = cardsInstead(safeDateReply, routed.scopedClarify || trips);
      const numbered = cards ? null : numberedTripRows(safeDateReply, routed.scopedClarify || trips);
      const listedTrips = cards?.displayed ?? numbered?.displayed ?? (safeDateReply.includes(AMBIGUOUS_REPLY_MARKER) ? displayedClarificationTrips(safeDateReply, routed.scopedClarify || trips) : []);
      if (listedTrips.length >= 2) await setClarificationState(senderId, listedTrips.map((trip) => trip.id));
      await deliverFastPathReply({
        reply: cards?.reply ?? numbered?.reply ?? safeDateReply,
        listCovers: cards?.covers,
        failTag: "date_availability_reply",
        catalogTripIds: tripsNamedIn(dateAvailabilityReply, routed.scopedClarify || trips).map(trip => trip.id),
        rememberSource: "api.webhook.date_fast_path",
        buttons: listedTrips.length >= 2 ? buildClarificationButtons(listedTrips) : buildSmartButtons(safeDateReply, trips) || undefined,
      });
      return;
    }
  }
  {
    const groupReply = buildGroupSizeReply(await getFastPathText(), await getTrips());
    if (groupReply) {
      await deliverFastPathReply({
        reply: appendLeadCaptureCta(sanitizeAssistantReply(groupReply), phoneAlreadyRequested),
        failTag: "group_size",
        rememberSource: "api.webhook.group_size",
        counter: "webhook.group_size_total",
        buttons: buildSmartButtons(groupReply, await getTrips()) || undefined,
      });
      return;
    }
  }
  if (hasSeatsIntent(intentText)) {
    const trips = await getTrips();
    const seatsReply = buildSeatsReply(await getFastPathText(), trips);
    if (seatsReply) {
      await deliverFastPathReply({
        reply: appendLeadCaptureCta(
          enforceWebsiteForPayment(sanitizeAssistantReply(seatsReply)),
          phoneAlreadyRequested,
        ),
        failTag: "seats_fast_path",
        rememberSource: "api.webhook.seats_fast_path",
        counter: "webhook.seats_fast_path_total",
        buttons: buildSmartButtons(seatsReply, trips) || undefined,
      });
      return;
    }
  }
  if (hasBudgetIntent(intentText)) {
    const trips = await getTrips();
    const budgetReply = buildBudgetReply(await getFastPathText(), trips);
    if (budgetReply) {
      await deliverFastPathReply({
        reply: appendLeadCaptureCta(
          enforceWebsiteForPayment(sanitizeAssistantReply(budgetReply)),
          phoneAlreadyRequested,
        ),
        failTag: "budget_fast_path",
        catalogTripIds: tripsNamedIn(budgetReply, trips).map(trip => trip.id),
        rememberSource: "api.webhook.budget_fast_path",
        counter: "webhook.budget_fast_path_total",
        buttons: buildSmartButtons(budgetReply, trips) || undefined,
      });
      return;
    }
  }
  if (hasDiscountIntent(intentText)) {
    const trips = await getTrips();
    const discountReply = buildDiscountReply(await getFastPathText(), trips);
    if (discountReply) {
      await deliverFastPathReply({
        reply: appendLeadCaptureCta(
          enforceWebsiteForPayment(sanitizeAssistantReply(discountReply)),
          phoneAlreadyRequested,
        ),
        failTag: "discount_fast_path",
        catalogTripIds: tripsNamedIn(discountReply, trips).map(trip => trip.id),
        rememberSource: "api.webhook.discount_fast_path",
        counter: "webhook.discount_fast_path_total",
        buttons: buildSmartButtons(discountReply, trips) || undefined,
      });
      return;
    }
  }
  // A message that is only a price, pasted from an advert ("4,990,000", "5.89 сая"):
  // answer with the trips that have exactly that price. No exact match changes
  // nothing — it carries on to the other paths rather than being handed to staff.
  if (isBarePriceMessage(text)) {
    const trips = await getTrips();
    const barePriceReply = buildBarePriceOrBudgetReply(text, trips);
    if (barePriceReply) {
      await deliverFastPathReply({
        reply: appendLeadCaptureCta(
          enforceWebsiteForPayment(sanitizeAssistantReply(barePriceReply)),
          phoneAlreadyRequested,
        ),
        failTag: "bare_price_fast_path",
        catalogTripIds: tripsNamedIn(barePriceReply, trips).map(trip => trip.id),
        rememberSource: "api.webhook.bare_price_fast_path",
        counter: "webhook.bare_price_fast_path_total",
        buttons: buildSmartButtons(barePriceReply, trips) || undefined,
      });
      return;
    }
  }
  // Fast path: standalone price lookup ("1,111,111 гэсэн аялал аль вэ?").
  // Deterministic on purpose: a customer quoting a price and asking which
  // trip it is must never get a DIFFERENT trip's price stated back as if it
  // matched. When no trip's price matches, hand off rather than let the
  // model improvise a nearby-priced trip.
  if (hasStandalonePriceLookupIntent(intentText)) {
    const trips = await getTrips();
    const priceLookupReply = buildStandalonePriceLookupReply(await getFastPathText(), trips);
    await deliverFastPathReply({
      reply: priceLookupReply
        ? appendLeadCaptureCta(
            enforceWebsiteForPayment(sanitizeAssistantReply(priceLookupReply)),
            phoneAlreadyRequested,
          )
        : "REFER",
      failTag: "price_lookup_fast_path",
      catalogTripIds: priceLookupReply ? tripsNamedIn(priceLookupReply, trips).map(trip => trip.id) : undefined,
      rememberSource: "api.webhook.price_lookup_fast_path",
      counter: "webhook.price_lookup_fast_path_total",
      buttons: priceLookupReply ? (buildSmartButtons(priceLookupReply, trips) || undefined) : undefined,
    });
    return;
  }
  {
    const trips = await getTrips();
    const programFastPathText = await getFastPathText();
    // buildProgramOrStructuredReply already falls back to the structured
    // (price/date/duration) answer whenever the program path's only answer
    // would be pure "no photos" silence — covers every compound "zurag + X"
    // phrasing, not just ones containing hasPriceIntent's specific keyword
    // set (a bare "хэд төгрөг" price ask used to still fall through here).
    const programReply = buildProgramOrStructuredReply(programFastPathText, trips);
    if (programReply) {
      // A "which of these tours did you mean?" reply carries no media on
      // purpose. Inferring from its text would pick one of the trip names it
      // lists and attach that tour's poster — asking which tour while already
      // sending one tour's prices as an image.
      const inferredMediaUrls = programReply.brochure
        ? []
        : programReply.mediaUrls.length > 0
        ? programReply.mediaUrls
        : programReply.reply.includes(AMBIGUOUS_REPLY_MARKER)
          ? []
          : extractTripPhotosForReply(programReply.reply, trips, { userText: programFastPathText });
      const safeProgramReply = appendLeadCaptureCta(
        enforceWebsiteForPayment(
          sanitizeAssistantReply(
            reconcilePhotoAttachmentReply(programReply.reply, inferredMediaUrls.length > 0),
          ),
        ),
        phoneAlreadyRequested,
      );
      const programResolution = programReply.reply.includes(AMBIGUOUS_REPLY_MARKER)
        ? resolveTripFromUserMessage(programFastPathText, trips, { allowLooseFallback: false })
        : null;
      // Same reasoning as structured_clarify/structured_trip_fast_path below:
      // whatever list is actually shown must be what the next numbered/named
      // answer is checked against.
      if (programResolution?.status === "ambiguous") {
        await setClarificationState(senderId, displayedClarificationTrips(programReply.reply, programResolution.candidates).map((trip) => trip.id), programResolution.candidates.map((trip) => trip.id));
      }
      const programButtons =
        programResolution?.status === "ambiguous"
          ? buildClarificationButtons(displayedClarificationTrips(programReply.reply, programResolution.candidates))
          : buildSmartButtons(safeProgramReply, trips) || undefined;
      await deliverFastPathReply({
        reply: safeProgramReply,
        failTag: "program_fast_path",
        catalogTripIds: programResolution?.status === "ambiguous" ? programResolution.candidates.map(trip => trip.id) : undefined,
        rememberSource: "api.webhook.program_fast_path",
        counter: "webhook.program_fast_path_total",
        buttons: programButtons,
        afterDeliver: async () => {
          if (platform !== "facebook" || !token) return;
          const mediaPolicy = getReplyMediaPolicy(programFastPathText, safeProgramReply);
          if (!mediaPolicy.allowed) return;
          // The reply literally says "PDF хөтөлбөрийг хавсаргалаа", so the
          // brochure the program builder already resolved must be the one
          // sent. This used to fall through to sendTripMediaForReply, which
          // re-derives the brochure from the reply TEXT — so a reply about
          // the wrong trip attached that wrong trip's PDF, or (when the text
          // matched nothing) promised a PDF and sent nothing at all.
          if (programReply.brochure) {
            try {
              const sent =
                programReply.brochure.type === "id"
                  ? await sendFbFileAttachment(senderId, programReply.brochure.value, token)
                  : await sendFbFileByUrl(senderId, programReply.brochure.value, token);
              if (sent) {
                await recordFileMessage(senderId, programReply.brochure.value);
                recordCounter("webhook.program_pdf_sent_total", 1, { platform });
              } else {
                logWarn("webhook.program_pdf_send_failed", {
                  requestId: trace?.requestId,
                  correlationId: trace?.correlationId,
                  platform,
                  senderHash: hashIdentifier(senderId),
                  sourceType: programReply.brochure.type,
                });
              }
            } catch (error) {
              logWarn("webhook.program_pdf_send_failed", {
                requestId: trace?.requestId,
                correlationId: trace?.correlationId,
                platform,
                senderHash: hashIdentifier(senderId),
                sourceType: programReply.brochure.type,
                classification: classifyError(error),
              });
            }
            return;
          }
          if (programReply.mediaUrls.length > 0) {
            await sendPhotoAlbum(senderId, limitReplyPhotos(programReply.mediaUrls, mediaPolicy.photoLimit), token, trace);
          } else if (programReply.trip) {
            return await sendTripMediaForReply(
              platform,
              senderId,
              safeProgramReply,
              programFastPathText,
              token,
              pageId,
              igUserId,
              trace ? { ...trace, source: "api.webhook.program_trip_media" } : undefined,
            );
          }
        },
      });
      return;
    }
    // The active catalogue has nothing to say — check whether the customer
    // actually named a tour that expired (every departure date passed) rather
    // than one we've simply never heard of, so they get told why, not silence.
    const archivedNotice = buildArchivedTripNotice(
      programFastPathText,
      await getArchivedTrips(),
      await getTrips(),
    );
    if (archivedNotice) {
      await deliverEndedTrip(archivedNotice.trip, text);
      return;
    }
    const structuredText = await getFastPathText();
    let structuredTripReply = buildStructuredTripReply(structuredText, trips);
    const structuredResolution = structuredTripReply?.includes(AMBIGUOUS_REPLY_MARKER)
      ? resolveTripFromUserMessage(structuredText, trips, {
          allowLooseFallback: false,
        })
      : null;
    // The same list may go out short, with each trip's numbered page after it (tripCards/listCovers.ts).
    const structuredList = structuredResolution?.status === "ambiguous" ? await chooseTripListLayout({
      trips: structuredResolution.candidates, platform, token, staffOwned: waitingForConsultant || pauseAfterContactCapture,
      pendingIds: groundingPending?.candidateTripIds, previousReply: history.findLast((message) => message.role === "assistant")?.text, customerText: text,
      build: (layout) => withTripListLayout(layout, () => buildStructuredTripReply(structuredText, trips)) || "REFER",
    }) : null;
    if (structuredList) structuredTripReply = structuredList.body;
    // The window the customer already asked for narrows the card's dates (cardDateWindow.ts).
    if (structuredTripReply && !structuredTripReply.includes(AMBIGUOUS_REPLY_MARKER)) {
      const windowed = await getTripSelection(senderId);
      const windowedTrip = windowed?.dateScope ? trips.find((candidate) => candidate.id === windowed.tripId && structuredTripReply!.includes(candidate.route_name)) : undefined;
      if (windowed && windowedTrip) structuredTripReply = narrowCardDatesToScope(structuredTripReply, windowedTrip, windowed.dateScope, new Date());
    }
    if (structuredTripReply) {
      const safeStructuredReply = appendLeadCaptureCta(
        enforceWebsiteForPayment(sanitizeAssistantReply(structuredTripReply)),
        phoneAlreadyRequested,
      );
      // This is the list the customer actually sees — remember it so a
      // numbered or named answer on the next turn resolves against it, the
      // same fix as structured_clarify and program_fast_path above (found
      // replaying 2026-10-08..11 chats: two customers answered a list from
      // this exact block and got silence).
      if (structuredResolution?.status === "ambiguous") {
        await setClarificationState(senderId, (structuredList?.displayed ?? []).map((trip) => trip.id), structuredResolution.candidates.map((trip) => trip.id));
      } else if (structuredTripReply.includes(AMBIGUOUS_REPLY_MARKER)) {
        // A numbered list the words did not name («12/20 гараад 25 нд ирэх»: the closest trips): «1» picks its row 1.
        const listedTrips = displayedClarificationTrips(structuredTripReply, trips);
        if (listedTrips.length >= 2) await setClarificationState(senderId, listedTrips.map((trip) => trip.id));
      }
      // A "which trip?" list is checked line by line against the trips it names.
      // Checking it against only the routed trip rejected every other line, and
      // a park name got silence because a second trip also visits that park.
      if (structuredTripReply.includes(AMBIGUOUS_REPLY_MARKER) && factualScope) {
        const listed = structuredTripReply;
        factualScope = [...new Set([...factualScope, ...trips.filter((trip) => listed.includes(trip.route_name))])];
      }
      await deliverFastPathReply({
        reply: safeStructuredReply,
        failTag: "structured_trip_fast_path",
        rememberSource: "api.webhook.trip_fast_path",
        counter: "webhook.trip_fast_path_total",
        buttons: structuredTripReply.includes(AMBIGUOUS_REPLY_MARKER)
          ? structuredResolution?.status === "ambiguous"
            ? buildClarificationButtons(structuredList?.displayed ?? [])
            : undefined
          : buildSmartButtons(safeStructuredReply, trips) || undefined,
        listCovers: structuredList?.covers ?? undefined,
        afterDeliver: async () => {
          if (hasTripPhotoIntent(intentText)) {
            return await sendTripMediaForReply(
              platform,
              senderId,
              safeStructuredReply,
              await getFastPathText(),
              token,
              pageId,
              igUserId,
              trace,
            );
          }
        },
      });
      return;
    }
  }
  // Pre-answer reasoning: a small model call analyzes intent, vague references,
  // memory facts, and what's already been explained BEFORE the reply is written.
  // Best-effort — null on any failure and the reply proceeds exactly as before.
  const reasoningTrips = await getTrips().catch(() => []);
  const reasoning = shouldAnalyzeBeforeReply(text)
    ? await analyzeBeforeReply({
        customerMemory,
        history,
        userText: text,
        tripIndexLines: buildTripIndexLines(reasoningTrips),
        requestId: trace?.requestId,
        correlationId: trace?.correlationId,
        source: "api.webhook.reasoning",
      })
    : null;
  // Deterministic relevance hint: the same matcher the fast paths trust points
  // the model at the most likely trip(s). A hint, not a filter — the full
  // Context stays in the prompt so the model can never be starved of the
  // right trip by a bad match.
  const relevantTripNames = (() => {
    const understood = (routedCache as FastPathRoute | null)?.understanding;
    if (understood) return understood.trips.slice(0, 4).map((trip) => trip.route_name);
    const source = reasoningTrips.length > 0 ? reasoningTrips : [];
    if (source.length === 0) return [] as string[];
    const direct = resolveTripFromUserMessage(text, source, { allowLooseFallback: false });
    if (direct.status === "verified") return [direct.trip.route_name];
    if (direct.status === "ambiguous") {
      return direct.candidates.slice(0, 4).map((trip) => trip.route_name);
    }
    if (contextualUserText !== text) {
      const contextual = resolveTripFromUserMessage(contextualUserText, source, {
        allowLooseFallback: false,
      });
      if (contextual.status === "verified") return [contextual.trip.route_name];
      if (contextual.status === "ambiguous") {
        return contextual.candidates.slice(0, 4).map((trip) => trip.route_name);
      }
    }
    return [] as string[];
  })();
  // "Mimic Myself" toggle: off by default, adds nothing to the prompt when
  // disabled — toneExamples stays undefined and buildPromptParts is a no-op
  // for this option, preserving today's behavior exactly.
  const mimicMyselfEnabled =
    (botSettings.extra as Record<string, unknown> | undefined)?.mimic_myself_enabled === true;
  const toneExamples = mimicMyselfEnabled
    ? await dbGetRecentAdminMessages(8).catch(() => [])
    : undefined;
  const promptParts = buildPromptParts({
    systemPrompt: flowAiPromptOverride
      ? `${fileSystemPrompt}\n\n${flowAiPromptOverride}`
      : fileSystemPrompt,
    business: business || {},
    history,
    customerMemory,
    reasoning: reasoning || undefined,
    previousAssistantReply: lastReply?.text || undefined,
    relevantTripNames,
    toneExamples,
    userText: text,
    pinnedButtonLabels,
    phoneCollected,
    phoneRequested: phoneAlreadyRequested,
  });
  let aiReply: string;
  // True when OpenAI failed. Missing-data REFER stays silent customer-side,
  // while a real AI outage gets a visible temporary-issue handoff.
  let aiOutage = false;
  try {
    // OpenAI is the primary model for customer replies (owner's call — more
    // reliable in practice).
    const result = await askOpenAI(promptParts.user, {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      source: "api.webhook",
      systemInstruction: promptParts.system,
      openaiModel: replyModel(),
      preferOpenAI: true,
      // Replies average a few dozen tokens; the cap only stops a runaway generation's cost.
      maxOutputTokens: REPLY_MAX_OUTPUT_TOKENS,
      cacheBefore: AFTER_CATALOGUE, cacheTtl: "1h",
    });
    aiReply = result.text;
  } catch (error) {
    // OpenAI down/overloaded must not mean a customer gets a bare apology.
    // Retry the same prompt with the configured reply model before giving up.
    let fallbackText = "";
    let fallbackError = "";
    try {
      const fallback = await askOpenAIChatParts([{ text: promptParts.user }], {
        source: "api.webhook.reply_fallback",
        timeoutMs: 20_000,
        requestId: trace?.requestId,
        correlationId: trace?.correlationId,
        model: replyModel(),
        systemText: promptParts.system,
        maxOutputTokens: REPLY_MAX_OUTPUT_TOKENS,
        cacheBefore: AFTER_CATALOGUE, cacheTtl: "1h",
      });
      fallbackText = fallback?.text?.trim() || "";
      if (!fallbackText) fallbackError = "retry returned no text";
    } catch (retryError) {
      // fall through to the apology below
      fallbackError = retryError instanceof Error ? retryError.message : String(retryError);
    }
    logWarn("webhook.ai_fallback_reply", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      senderHash: hashIdentifier(senderId),
      classification: classifyError(error),
      message: error instanceof Error ? error.message : String(error),
      openaiFallbackUsed: Boolean(fallbackText),
      fallbackError: fallbackError || undefined,
    });
    if (fallbackText) {
      aiReply = fallbackText;
    } else {
      // Both models are down. Route to the REFER path so a lead is created for
      // the Leads tab — never a fake customer-facing answer.
      aiOutage = true;
      aiReply = "REFER";
    }
  }
  // Bot has no data for this question (REFER, or legacy SILENT). Create/alert
  // a staff handoff, pause the bot for this customer (never let it keep
  // guessing on the next message), and tell the customer a human is taking
  // over — same acknowledgement whether the cause was missing data or an AI
  // outage.
  const guardCandidateTrips = factualScope || reasoningTrips.filter((trip) => relevantTripNames.includes(trip.route_name));
  aiReply = guardInventedBookingTerms(aiReply, promptParts.user, guardCandidateTrips);
  // A discount, group price, barter or contract the data does not hold is never stated (reply.ts).
  aiReply = guardInventedCommercialClaims(aiReply, commercialFactsText(guardCandidateTrips, knowledge));
  if ((isReferReply(aiReply) || shouldSilenceNoDataReply(aiReply)) && isGenericTripRequest(text)) {
    // "Aylaluud", "Medeelel avay": no destination named, so the model had
    // nothing to look up and said REFER. Ask which trip rather than paging staff.
    // The question needs no model, so it is asked during an AI outage too (on 10-05/06
    // an empty OpenAI balance silenced dozens of "Medeelel" / "Асуулт асуух" openers).
    await deliverFastPathReply({
      reply: whichTripClarifyReply(text, lastBotReply),
      failTag: "generic_trip_request_ai",
      rememberSource: "api.webhook.generic_trip_request_ai",
      counter: "webhook.generic_trip_request_total",
    });
    return;
  }
  // Before silence: a place typed another way than the data has it is asked about (placeDidYouMean.ts).
  const meant = isReferReply(aiReply) || shouldSilenceNoDataReply(aiReply) ? didYouMeanPlace(text, await getTrips()) : null;
  if (meant) {
    const reply = buildAmbiguousTripReply(meant.trips, `Та «${meant.place}» чиглэлийг асууж байна уу?`);
    await deliverFastPathReply({
      reply,
      catalogTripIds: meant.trips.map((trip) => trip.id),
      failTag: "place_did_you_mean",
      rememberSource: "api.webhook.place_did_you_mean",
      counter: "webhook.place_did_you_mean_total",
    });
    // «2» is row 2 as SHOWN (soonest first), never the second trip found: live 12-18 it answered about another trip.
    if (meant.trips.length > 1) await setClarificationState(senderId, displayedClarificationTrips(reply, meant.trips).map((trip) => trip.id), meant.trips.map((trip) => trip.id));
    return;
  }
  if (isReferReply(aiReply)) {
    logInfo("webhook.ai_refer", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      senderHash: hashIdentifier(senderId),
      reason: aiOutage ? "ai_outage" : "no_data",
    });
    recordCounter("webhook.ai_refer_total", 1, {
      platform,
      reason: aiOutage ? "ai_outage" : "no_data",
    });
    await captureLead({
      kind: "handoff", contactPhone: detectedPhone || "",
      context: aiOutage ? "AI түр саатсан тул зөвлөхөд шилжүүлэв." : "Бот мэдээлэлгүй асуулт тул зөвлөхөд шилжүүлэв.",
    });
    // An AI outage is never unexplained silence (owner, 2026-10-30): once the lead above is
    // saved, the customer is told in one short line, at most once until the bot replies again.
    // The bot is not paused, so the customer is answered normally as soon as the AI recovers.
    if (aiOutage) {
      // History covers other instances; the in-process note covers a reply not yet in history.
      const alreadyTold = history.slice(-4).some((message) => message.role === "assistant" && message.text.includes("систем түр саатаж"))
        || Date.now() - (outageNoticeSentAt.get(senderId) ?? 0) < OUTAGE_NOTICE_INTERVAL_MS;
      if (!alreadyTold) {
        outageNoticeSentAt.set(senderId, Date.now());
        await deliverFastPathReply({
          reply: AI_OUTAGE_HANDOFF_REPLY,
          failTag: "ai_outage_notice",
          rememberSource: "api.webhook.ai_outage_notice",
          counter: "webhook.ai_outage_notice_total",
        });
      }
      logWarn("webhook.ai_outage_customer_notified", {
        requestId: trace?.requestId, correlationId: trace?.correlationId, platform,
        senderHash: hashIdentifier(senderId), alreadyTold,
      });
      return;
    }
    // Missing data (owner's rule): the customer gets NO message. Staff got the lead; the
    // customer's message is already in history for whoever picks it up.
    // Logged as a warning so a "the bot ignored me" complaint can be traced to
    // this in the error log instead of guessed at.
    noteInbound((outcome) => { outcome.silent = aiOutage ? "ai_outage" : "ai_refer"; });
    logWarn(aiOutage ? "webhook.ai_outage_customer_silenced" : "webhook.ai_refer_customer_silenced", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      senderHash: hashIdentifier(senderId),
    });
    recordCounter(aiOutage ? "webhook.ai_outage_silenced_total" : "webhook.ai_refer_silenced_total", 1, { platform });
    return;
  }
  const fixedReply = fixMojibake(aiReply);
  const { text: replyWithoutButtons, buttons: aiButtons } = extractButtons(fixedReply);
  const recentAssistantReplies = history
    .filter((message) => message.role === "assistant")
    .map((message) => message.text)
    .slice(-3);
  const rewrittenReply = rewriteRepeatedGenericClarifier({
    userText: text,
    replyText: stripRepeatedGreeting(
      sanitizeAssistantReply(replyWithoutButtons),
      history.some((message) => message.role === "assistant"),
    ),
    recentAssistantReplies,
  });
  // Price guard: every ₮ figure in the reply must be a real, quotable price on
  // one of the trips this turn actually resolved to. Catches a base fare
  // quoted for a departure priced differently, or any invented amount,
  // regardless of which path (AI or fast path) produced it.
  const guardedReply = guardUnverifiedDates(
    guardUnverifiedPrices(
      enforcePaymentNeverSelfConfirmed(text, enforceWebsiteForPayment(rewrittenReply)),
      guardCandidateTrips,
    ),
    guardCandidateTrips,
    text,
  );
  const safeReply = verifyTripReply({ reply: presentAssistantReply({ reply: guardedReply, userText: text,
    hasPriorReply: history.some((message) => message.role === "assistant"), phoneAlreadyRequested,
  }), trips: guardCandidateTrips, selection: currentSelection });
  // Wrong-trip guard: the customer clearly asked about trip A but the model
  // answered with a DIFFERENT destination's price. Route to the same silent
  // handoff as a no-data reply rather than send a confident wrong answer.
  const wrongTripLeak = findWrongTripReference({
    replyText: safeReply,
    relevantTripNames,
    catalog: reasoningTrips,
  });
  // The price/date/fact guards above can turn a reply into REFER after the
  // model's own REFER was already handled, so check the token again here: four
  // customers were sent the bare word "REFER" (2026-10-06..07).
  // A refusal the guards silence counts too: "Can you tell me more about your ad?" got
  // "Уучлаарай, энэ талаар мэдээлэл өгөх боломжгүй…" (2026-10-18) instead of "which trip?".
  if ((isReferReply(safeReply) || shouldSilenceNoDataReply(safeReply)) && isGenericTripRequest(text)) {
    await deliverFastPathReply({
      reply: whichTripClarifyReply(text, lastBotReply),
      failTag: "generic_trip_request_guarded",
      rememberSource: "api.webhook.generic_trip_request_guarded",
      counter: "webhook.generic_trip_request_total",
    });
    return;
  }
  const aiUngroundedTrip = isReferReply(safeReply) || shouldSilenceNoDataReply(safeReply) ? null : await findUngroundedTrip(safeReply);
  if (isReferReply(safeReply) || shouldSilenceNoDataReply(safeReply) || wrongTripLeak || aiUngroundedTrip) {
    if (aiUngroundedTrip) {
      logInfo("webhook.ai_ungrounded_trip_reply_suppressed", { requestId: trace?.requestId, correlationId: trace?.correlationId,
        platform, senderHash: hashIdentifier(senderId), tripId: aiUngroundedTrip.id });
      recordCounter("webhook.ungrounded_trip_reply_suppressed_total", 1, { path: "ai" });
    }
    if (wrongTripLeak) {
      logInfo("webhook.ai_wrong_trip_reply_suppressed", {
        requestId: trace?.requestId,
        correlationId: trace?.correlationId,
        platform,
        senderHash: hashIdentifier(senderId),
        askedTrips: wrongTripLeak.relevantTripNames.join(" | "),
        offendingTrip: wrongTripLeak.offendingTripName,
      });
      recordCounter("webhook.ai_wrong_trip_reply_suppressed_total", 1, { platform });
    } else {
      logInfo("webhook.ai_no_data_reply_suppressed", {
        requestId: trace?.requestId,
        correlationId: trace?.correlationId,
        platform,
        senderHash: hashIdentifier(senderId),
      });
      recordCounter("webhook.ai_no_data_reply_suppressed_total", 1, { platform });
    }
    await captureLead({
      kind: "handoff", contactPhone: detectedPhone || "",
      context: wrongTripLeak
        ? `AI өөр аяллын (${wrongTripLeak.offendingTripName}) хариу өгөх гэсэн тул хэрэглэгчид илгээлгүй зөвлөхөд шилжүүлэв.`
        : "AI мэдээлэлгүй өгүүлбэр бичсэн тул зөвлөхөд шилжүүлж, хэрэглэгчид хариу илгээсэнгүй.",
    });
    // Silent: a reply the guards suppressed (no data / another trip's facts) is
    // never replaced by a notice to the customer. The lead is above; no pause,
    // so the customer's next, answerable question is still answered.
    noteInbound((outcome) => { outcome.silent = "ai_no_data"; });
    logWarn("webhook.ai_no_data_customer_silenced", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      senderHash: hashIdentifier(senderId),
      reason: wrongTripLeak ? "wrong_trip" : "no_data",
    });
    return;
  }
  recordReplyPresentation({ reply: safeReply, userText: text, path: "webhook_ai", latencyMs: Date.now() - replyStartedAt });
  let replyButtons: string[] = [...aiButtons];
  if (platform === "facebook") {
    try {
      // Reuse the catalog already loaded this request instead of re-querying the
      // whole trip table from the DB just to build buttons.
      const tripsForButtons = await getTrips();
      const smartButtons = buildSmartButtons(safeReply, tripsForButtons);
      if (smartButtons) {
        for (const b of smartButtons) {
          if (!replyButtons.some((x) => x.toLowerCase() === b.toLowerCase())) {
            replyButtons.push(b);
          }
        }
      }
    } catch {
    }
  }
  replyButtons = withInfantAskButton(safeReply, replyButtons).slice(0, replyPreferences(text).full ? 10 : 3);
  await assertLockHealthy();
  let delivered: boolean;
  if (token && replyButtons.length > 0) {
    try {
      if (platform === "facebook") {
        await sendQuickReplies(senderId, safeReply, replyButtons, token, {
          requestId: trace?.requestId,
          correlationId: trace?.correlationId,
          deliveryKey: trace?.deliveryKey,
          source: "api.webhook.reply_buttons",
        });
      } else {
        await sendIgQuickReplies(igUserId || "", senderId, safeReply, replyButtons, token, {
          requestId: trace?.requestId,
          correlationId: trace?.correlationId,
          deliveryKey: trace?.deliveryKey,
          source: "api.webhook.reply_buttons",
        });
      }
      recordCounter("webhook.reply_buttons_sent_total", 1, {
        platform,
        buttonCount: String(replyButtons.length),
      });
      delivered = true;
    } catch {
      delivered = await sendPlatformMessage(
        platform, senderId, safeReply, token, pageId, igUserId, trace, { allowFallback: false },
      );
    }
  } else {
    delivered = await sendPlatformMessage(
      platform, senderId, safeReply, token, pageId, igUserId, trace, { allowFallback: false },
    );
  }
  recordPrimaryReplyDelivery({ path: "webhook_ai", accepted: delivered, latencyMs: Date.now() - replyStartedAt });
  if (!delivered) {
    throw new RetryableWebhookError("delivery_failed:assistant_reply");
  }
  let replyRowId: number | null = null;
  try {
    replyRowId = await appendMessage(senderId, "assistant", safeReply);
    await setLastReplyConsistent(sessionId, safeReply);
  } catch (error) {
    logWarn("webhook.reply_state_persist_failed", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      platform,
      senderHash: hashIdentifier(senderId),
      classification: classifyError(error),
    });
  }
  await rememberTurn("api.webhook.reply");
  const linkSent = await sendTripMediaForReply(
    platform,
    senderId,
    safeReply,
    text,
    token,
    pageId,
    igUserId,
    trace,
  );
  await sendTripCardsForReply({ platform, igUserId, senderId, reply: linkSent ? `${safeReply}\n${linkSent}` : safeReply, token, trips: getTrips, replyRowId, buttons: replyButtons, trace,
    asked: getReplyMediaPolicy(text, safeReply).allowed || asksForTripInfo(text), firstAsk: { ...questionContext(), failTag: "model_reply" }, notAfter: pick?.picturesBy });
  if (pauseAfterContactCapture) await pauseBookedCustomer(senderId);
}
/** One persisted record of what happened to a customer message (inboundTrace.ts). */
function logInboundOutcome(message: PendingConversationPayload, outcome: InboundOutcome, failure?: { reason: string; attempt: number }) {
  const fields = {
    requestId: message.trace?.requestId, correlationId: message.trace?.correlationId,
    platform: message.platform, pageId: message.pageId, senderHash: hashIdentifier(message.senderId),
    eventKeyHash: hashIdentifier(message.eventKey || ""), kind: message.attachmentReply ? "attachment_result" : "text",
    status: failure ? "failed" : inboundStatus(outcome), stored: outcome.stored, sent: outcome.sent,
    sendFailed: outcome.sendFailed, silent: outcome.silent, route: outcome.route, ...failure,
  };
  if (failure) logWarn("webhook.inbound_outcome", fields);
  else logInfo("webhook.inbound_outcome", fields);
}

/**
 * Meta redelivers a message until the webhook accepts it. One that fails every time used
 * to be retried until Meta gave up — 31 deliveries of one question on 2026-10-10 — and was
 * never stored, answered or seen by staff. After a few failed attempts the message is kept
 * in the conversation, staff get a lead, and the event is accepted so the loop ends.
 */
const MAX_FAILED_ATTEMPTS = 6;

async function preserveAfterRepeatedFailures(message: PendingConversationPayload, outcome: InboundOutcome, error: unknown): Promise<boolean> {
  const reason = (error instanceof Error ? error.message : String(error)).replace(/\d{6,}/g, "#").slice(0, 120);
  const eventKeyHash = hashIdentifier(message.eventKey || "");
  const earlier = await queryNeon<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM travel_error_logs WHERE event = 'webhook.inbound_outcome'
       AND fields->>'eventKeyHash' = $1 AND fields->>'status' = 'failed' AND created_at > NOW() - INTERVAL '1 day'`,
    [eventKeyHash],
  ).catch(() => null);
  const attempt = (earlier?.rows[0]?.n ?? 0) + 1;
  logInboundOutcome(message, outcome, { reason, attempt });
  if (message.attachmentReply) return false;
  if (attempt < MAX_FAILED_ATTEMPTS) {
    // Nothing reached the customer: the redelivery writes the message again, so this
    // attempt's copy goes (a partly delivered answer keeps its history as it is).
    if (!outcome.sent) await dbRemoveFailedAttemptRows(message.senderId, outcome.userRowIds).catch(() => {});
    return false;
  }
  try {
    if (!outcome.stored) await appendMessage(message.senderId, "user", message.text);
    await ensureDurableLead({ platform: message.platform, senderId: message.senderId, customerMessage: message.text, kind: "handoff",
      context: `Бот энэ мессежийг ${attempt} удаа боловсруулж чадсангүй (${reason.split(":")[0]}); хэрэглэгчид хариу ${outcome.sent ? "дутуу" : "очоогүй"}.` });
    logWarn("webhook.inbound_preserved_after_failures", { platform: message.platform, senderHash: hashIdentifier(message.senderId),
      eventKeyHash, attempt, reason, sent: outcome.sent });
    return true;
  } catch {
    return false;
  }
}

async function processConversationWithPendingQueue(
  conversationKey: string,
  initial: PendingConversationPayload,
  lockToken: string | null,
  initialHead: PendingConversationHead | null = null,
  checkpoint?: { eventKey: string; complete: () => Promise<void> },
) {
  const invokedAt = Date.now();
  addActiveConversation(conversationKey);
  updateConcurrencyGauges();
  try {
    // The page access token is deliberately stripped before a payload is
    // persisted to the pending queue/Redis (never store a secret there), so a
    // drained message comes back with token: null. Re-derive it from pageId
    // the same way the initial handler does — it's a cheap in-memory lookup,
    // not the queued value.
    let current = { ...initial, token: initial.token ?? pageTokenFor(initial.pageId, initial.senderId) };
    let head = initialHead;
    while (current) {
      const lockHealthy = await refreshConversationLockConsistent(
        conversationKey,
        lockToken,
      );
      if (!lockHealthy) {
        recordCounter("webhook.conversation_lock_lost_total", 1);
        logWarn("webhook.conversation_lock_lost", {
          conversationKeyHash: hashIdentifier(conversationKey),
        });
        throw new RetryableWebhookError("conversation_lock_lost");
      }
      const outcome = newInboundOutcome();
      const message = current;
      try {
        await withConversationLockHeartbeat(
          conversationKey,
          lockToken,
          async (ensureLockHealthy) => traceInbound(outcome, async () => {
            let attachmentReply = message.attachmentReply;
            if (message.shared) {
              const post = await openSharedPost({ senderId: message.senderId, shared: message.shared, words: message.sharedAlone ? "" : message.text, token: message.token, trips: customerTrips });
              if (message.sharedAlone) attachmentReply = await receiveSharedPost({ ...message, attachments: message.sharedAlone }, post) ?? undefined;
              if (message.sharedAlone && !attachmentReply) return;
            }
            return handleMessage(
              message.platform,
              message.senderId,
              message.text,
              message.pageId,
              message.igUserId,
              message.token,
              {
                requestId: message.trace?.requestId || "",
                correlationId: message.trace?.correlationId || "",
                source: "api.webhook",
                deliveryKey: message.eventKey,
                invokedAt,
              },
              ensureLockHealthy,
              attachmentReply,
            );
          }),
        );
        logInboundOutcome(message, outcome);
      } catch (error) {
        if (!(await preserveAfterRepeatedFailures(message, outcome, error))) throw error;
      }
      if (head && !(await acknowledgePendingConversationConsistent(conversationKey, head))) {
        throw new RetryableWebhookError("pending_ack_mismatch");
      }
      if (checkpoint && current.eventKey === checkpoint.eventKey) await checkpoint.complete();
      const pending = await peekPendingConversationConsistent(conversationKey);
      if (!pending) break;
      current = { ...pending.payload, token: pending.payload.token ?? pageTokenFor(pending.payload.pageId, pending.payload.senderId) };
      head = pending;
      updateConcurrencyGauges();
    }
  } finally {
    deleteActiveConversation(conversationKey);
    await releaseConversationLockConsistent(conversationKey, lockToken);
    updateConcurrencyGauges();
  }
}
const customerTrips = async () => withoutHiddenTrips(await listTrips({ limit: 5000 }));
/** Answers what still waits for this conversation, unless another turn holds it and will. */
async function answerWaiting(conversationKey: string): Promise<void> {
  const lockToken = await acquireConversationLockConsistent(conversationKey);
  if (lockToken === "") return;
  let transferredLock = false;
  try {
    const pending = await peekPendingConversationConsistent(conversationKey);
    if (!pending) return;
    transferredLock = true;
    await processConversationWithPendingQueue(conversationKey, pending.payload, lockToken, pending);
  } finally {
    if (!transferredLock) await releaseConversationLockConsistent(conversationKey, lockToken);
  }
}
/** Internal document results use the same serialized and verified delivery as text. */
export async function enqueueAttachmentReply(input: {
  platform: Platform; senderId: string; pageId: string; token?: string;
  trace?: { requestId: string; correlationId: string };
}, attachmentReply: AttachmentReplyPayload) {
  const conversationKey = `${input.platform}:${input.pageId}:${input.senderId}`;
  const payload: PendingConversationPayload = { ...input, text: "[Хэрэглэгч файл илгээсэн]", attachmentReply,
    igUserId: input.platform === "instagram" ? input.pageId : undefined,
    eventKey: `attachment:${input.trace?.requestId || ""}:${hashIdentifier(attachmentReply.reply)}` };
  if (await hasConversationLockConsistent(conversationKey)) {
    await enqueuePendingConversationConsistent(conversationKey, payload);
    return;
  }
  const lockToken = await acquireConversationLockConsistent(conversationKey);
  if (lockToken === "") {
    await enqueuePendingConversationConsistent(conversationKey, payload);
    return;
  }
  let transferredLock = false;
  try {
    const pending = await peekPendingConversationConsistent(conversationKey);
    if (pending) await enqueuePendingConversationConsistent(conversationKey, payload);
    transferredLock = true;
    await processConversationWithPendingQueue(conversationKey, pending?.payload || payload, lockToken, pending);
  } finally {
    if (!transferredLock) await releaseConversationLockConsistent(conversationKey, lockToken);
  }
}
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const trace = beginRequestTrace({
    route: "api.webhook",
    method: req.method,
    url: req.url,
    headers: req.headers,
    setHeader: (name, value) => res.setHeader(name, value),
  });
  try {
    if (req.method === "GET") {
      const mode = req.query["hub.mode"];
      const token = req.query["hub.verify_token"];
      const challenge = req.query["hub.challenge"];
      if (mode === "subscribe" && verifyToken(token))
        return res.status(200).send(challenge as string);
      recordCounter("abuse.webhook_verify_failed_total", 1);
      return res.status(403).send("Verification failed");
    }
    if (req.method === "POST") {
      if (isMetaOutboundDisabled()) {
        logInfo("webhook.disabled", {
          requestId: trace.requestId,
          correlationId: trace.correlationId,
        });
        return res.status(200).json({ ok: true, botDisabled: true });
      }

      try {
        let rawBody: Buffer;
        try {
          rawBody = await readRawBody(req);
        } catch (error) {
          if (error instanceof PayloadTooLargeError) {
            recordCounter("abuse.webhook_payload_too_large_total", 1);
            return res.status(413).json({ error: "payload_too_large" });
          }
          throw error;
        }
        const signatureHeader =
          req.headers["x-hub-signature-256"] || req.headers["x-hub-signature"];
        const signature = Array.isArray(signatureHeader)
          ? signatureHeader[0]
          : signatureHeader;
        // Two apps deliver during the Meta-app migration, each signing with its own secret; which
        // one signed is recorded on every receipt, so "did the new app deliver this?" is evidence.
        // The Ursgal hub forwards UUDAM's Instagram events signed with this route's own secret
        // instead (ursgalHub.ts); it never carries Meta's signature.
        const hub = ursgalHubConfig(process.env, env.facebookPages[0]?.pageId ?? "");
        let deliveredBy: "current" | "next" | "hub" | null;
        if (isUrsgalHubDelivery(req.headers)) {
          const problem = ursgalHubDeliveryProblem(rawBody, req.headers, hub);
          if (problem) {
            logWarn("webhook.hub_delivery_refused", { requestId: trace.requestId, correlationId: trace.correlationId, problem });
            recordCounter("abuse.webhook_invalid_signature_total", 1, { source: "hub" });
            return res.status(401).json({ error: "invalid_signature" });
          }
          deliveredBy = "hub";
        } else {
          deliveredBy = matchMetaSignature(rawBody, signature, [["current", META_APP_SECRET], ["next", env.metaAppSecretNext]]);
        }
        if (!deliveredBy) {
          recordCounter("abuse.webhook_invalid_signature_total", 1);
          return res.status(401).json({ error: "invalid_signature" });
        }
        let body: unknown;
        try {
          body = parseWebhookJson(rawBody);
        } catch {
          recordCounter("abuse.webhook_invalid_json_total", 1);
          return res.status(400).json({ error: "invalid_json" });
        }
        const payload = body as {
          object?: string;
          entry?: Array<{
            id?: string;
            changes?: Array<{
              field?: string;
              value?: {
                item?: string;
                verb?: string;
                from?: { id?: string };
                message?: string;
                comment_id?: string;
              };
            }>;
            messaging?: Array<{
              sender?: { id?: string };
              recipient?: { id?: string };
              timestamp?: number;
              message?: {
                is_echo?: boolean;
                app_id?: number | string;
                mid?: string;
                text?: string;
                quick_reply?: { payload?: string };
                metadata?: string;
                sticker_id?: number | string;
                attachments?: Array<{ type?: string; id?: string; mime_type?: string;
                  payload?: { url?: string; attachment_id?: string; sticker_id?: number | string } }>;
              };
              postback?: { title?: string; payload?: string };
              referral?: Record<string, unknown>;
            }>;
            standby?: unknown[];
          }>;
        };
        logInfo("webhook.received", {
          requestId: trace.requestId,
          correlationId: trace.correlationId,
          object: payload?.object,
          entryCount: Array.isArray(payload?.entry) ? payload.entry.length : 0,
          deliveredBy,
        });
        // The hub serves UUDAM's Instagram account and the comments under its Facebook posts. The Page's
        // Messenger events (the hub's app is subscribed to them too) are already delivered by the UUDAM
        // app: acknowledged, dropped.
        const hubPageDelivery = deliveredBy === "hub" && payload.object === "page";
        if (deliveredBy === "hub" && payload.object !== "instagram"
          && !(hubPageDelivery && (payload.entry ?? []).some((entry) => commentsIn("page", entry).length > 0))) {
          logInfo("webhook.hub_event_ignored", { requestId: trace.requestId, correlationId: trace.correlationId, object: payload?.object ?? null });
          return res.status(200).json({ ok: true });
        }
        // "Seen" and delivery receipts, reactions and the Page's own feed events need nothing from the
        // database: they must not wake it (Neon bills every hour it is awake).
        let somethingToDo = false;
        const processPayload = async () => {
        if (payload.object === "page" || payload.object === "instagram") {
          for (const entry of payload.entry || []) {
            const pageId =
              typeof entry?.id === "string" ? entry.id : String(entry?.id || "");
            // A hub delivery answers with the Page token the hub lends for this Instagram account
            // (env.ts pageTokenForRecipient reads it). No token, no reply: never the UUDAM app's
            // Messenger token, which has no Instagram permission.
            if (deliveredBy === "hub" && !hubPageDelivery) {
              const lent = await primeUrsgalHubToken(pageId, hub);
              if (lent !== "ok") {
                logWarn("webhook.hub_token_unavailable", { requestId: trace.requestId, correlationId: trace.correlationId, pageId, reason: lent });
                recordCounter("webhook.hub_token_unavailable_total", 1, { reason: lent });
                continue;
              }
              waitUntil(ensureInstagramMenu(pageId, pageTokenForRecipient(pageId, "") ?? ""));
            }
            for (const comment of commentsIn(payload.object, entry)) {
              somethingToDo = true;
              // Persisted, whatever it says: it tells Meta's own comment reply from a consultant's message (instagramHub.ts).
              logInfo("webhook.comment_received", { requestId: trace.requestId, correlationId: trace.correlationId, platform: comment.platform, pageId,
                senderHash: hashIdentifier(comment.fromId), textLength: comment.text.length });
              const botSettings = await getTravelBotSettings();
              if (!isCommentTriggerMatch(comment.text, botSettings.comment_trigger_patterns)) continue;
              await runEventWithClaim(commentClaimKey(comment), { platform: comment.platform, eventType: "feed" }, async () => {
                const token = comment.platform === "instagram" ? pageTokenForRecipient(pageId, comment.fromId)
                  : deliveredBy === "hub" ? await hubPageToken(pageId, hub) : PAGE_TOKENS.get(pageId);
                if (!token) {
                  logWarn("webhook.unexpected_page", { requestId: trace.requestId, correlationId: trace.correlationId, pageId, eventType: "feed" });
                  return;
                }
                try {
                  await answerComment({ comment, token, privateText: botSettings.comment_dm_reply, publicText: botSettings.comment_public_reply,
                    contactPhones: contactSettingsOf(botSettings.extra).phones,
                    trips: async () => withoutHiddenTrips(await listTrips({ limit: 5000 })),
                    trace: { requestId: trace.requestId, correlationId: trace.correlationId } });
                } catch (error) {
                  logWarn("webhook.comment_dm_failed", { requestId: trace.requestId, correlationId: trace.correlationId, platform: comment.platform,
                    classification: classifyError(error), message: error instanceof Error ? error.message : String(error) });
                  throw new RetryableWebhookError("delivery_failed:comment_dm");
                }
              });
            }
            // The UUDAM app already delivers the Page's own messages: from the hub only its comments count.
            if (hubPageDelivery) continue;
            // Conversation routing: an app that does not own the thread gets `standby` events
            // instead of `messaging`. They are never answered (Meta: "Do not respond to standby
            // messages") — only counted, as evidence of which app owns UUDAM's conversations.
            const standbyCount = Array.isArray(entry?.standby) ? entry.standby.length : 0;
            if (standbyCount) {
              logInfo("webhook.standby_observed", { requestId: trace.requestId, pageId, deliveredBy, count: standbyCount });
              recordCounter("webhook.standby_observed_total", standbyCount, { delivered_by: deliveredBy });
            }
            const messagingEvents = Array.isArray(entry?.messaging)
              ? entry.messaging
              : [];
            for (const event of messagingEvents) {
              if (!event?.sender?.id) continue;
              if (event.message || event.postback || event.referral) somethingToDo = true;
              // Echo = the Page sent a message to a customer: this bot, a consultant (desktop
              // or phone), Meta's own automations, or another connected app. Our send metadata
              // marks the bot; Meta's inbox app id covers consultants AND Meta's automations,
              // so a human-surface echo pauses the bot only once Meta's own record of that
              // message proves a consultant sent it (echoObserver.ts verifyHumanEcho). Without
              // that proof, Meta's automated welcome greeting would re-create the 3-day false
              // silence of 2026-10-30 on every new conversation. The thread check on the next
              // customer message stays the backstop for anything the echo could not prove.
              if (event?.message?.is_echo) {
                const customerId = String(event.recipient?.id ?? "").trim();
                if (!customerId) continue;
                const echoText = String(event.message.text ?? "").trim();
                const echo = {
                  pageId,
                  deliveredBy,
                  recipientId: customerId,
                  mid: String(event.message.mid ?? ""),
                  appId: event.message.app_id === null || event.message.app_id === undefined ? "" : String(event.message.app_id),
                  metadata: String(event.message.metadata ?? ""),
                  textLength: echoText.length,
                  attachmentTypes: Array.isArray(event.message?.attachments)
                    ? event.message.attachments.map((a) => a?.type || "unknown")
                    : [],
                };
                // Instagram gives no app id, so the message itself is judged (instagramHub.ts).
                const onInstagram = payload.object === "instagram";
                const echoClass = onInstagram && classifyEcho(echo) === "unknown" ? "human" : classifyEcho(echo);
                if (echoClass !== "human" || !echoEnforcementEnabled()) {
                  // Fire-and-forget: the observation row must never delay the webhook.
                  void recordEchoEvent(echo, echoClass).catch(() => {});
                  // Our own tag proves the bot sent it: kept as the bot's even when its send timed out before Meta gave the id,
                  // or the thread check would read it as a consultant's message (tripCards/send.ts, 2026-12-03).
                  if (echo.mid && echo.metadata === BOT_MESSAGE_METADATA) await recordOutboundMessage(echo.mid, customerId).catch(() => {});
                  if (echoClass === "bot") {
                    logInfo("webhook.bot_echo_skip", {
                      requestId: trace.requestId,
                      customerHash: hashIdentifier(customerId),
                      pageId,
                    });
                  }
                  continue;
                }
                // A human-surface echo with enforcement on. Both Meta apps deliver every echo:
                // the message is verified (and acted on) once, keyed by its Meta id.
                let verdict: EchoVerdict | null = null;
                await runEventWithClaim(`facebook:echo:${echo.mid || `${customerId}:${event.timestamp ?? ""}`}`,
                  { platform: "facebook", eventType: "dm" }, async () => {
                    verdict = await (onInstagram ? verifyInstagramEcho({ pageId, customerId, mid: echo.mid, text: echoText })
                      : verifyHumanEcho({ pageId, customerId, mid: echo.mid, token: pageTokenFor(pageId, customerId) || "" }))
                      .catch((): EchoVerdict => ({ verdict: "unverified", reason: "api_error" }));
                  });
                const proven = verdict as EchoVerdict | null;
                void recordEchoEvent(echo, echoClass, proven?.verdict ?? "duplicate").catch(() => {});
                if (proven?.verdict !== "human") {
                  if (proven) {
                    logInfo("webhook.echo_not_human", { requestId: trace.requestId, customerHash: hashIdentifier(customerId),
                      pageId, appId: echo.appId || null, verdict: proven.verdict, reason: proven.reason });
                    recordCounter("webhook.echo_not_human_total", 1, { verdict: proven.verdict });
                  }
                  continue;
                }
                // A copy-pasted check-in sent to many customers is kept in the history and silences nobody.
                if (await isCheckInLine(customerId, { text: proven.text, at: proven.at.getTime() }, proven.text.trim() || !echo.attachmentTypes.every((type) => type === "image") ? [] : await chatLines(customerId))) {
                  if (echo.mid) await dbAppendStaffMessages(customerId, [{ mid: echo.mid, text: proven.text, at: proven.at }]).catch(() => {});
                  logInfo("webhook.staff_check_in", { requestId: trace.requestId, customerHash: hashIdentifier(customerId), pageId });
                  continue;
                }
                // A consultant replied: the bot stays out of this conversation until staff press
                // «Ботод буцаах» (no duration: travelSessionDb.ts), and any reply the bot is still
                // composing is stopped at send time (takeoverGuard.ts).
                // A failed pause write must be visible, or the bot keeps answering a customer
                // staff already took over with no error anywhere.
                await dbPauseSender(customerId, undefined, "operator_reply").catch((error) => {
                  logWarn("webhook.operator_echo_pause_failed", {
                    requestId: trace.requestId,
                    customerHash: hashIdentifier(customerId),
                    pageId,
                    classification: classifyError(error),
                    message: error instanceof Error ? error.message : String(error),
                  });
                });
                await markStaffReply(customerId, proven.at, proven.origin).catch(() => {});
                // The consultant's message joins the conversation history as role 'staff'
                // (the admin inbox tells human from AI); the mid keeps it stored once.
                if (echo.mid) await dbAppendStaffMessages(customerId, [{ mid: echo.mid, text: proven.text, at: proven.at }]).catch(() => {});
                logInfo("webhook.operator_echo_pause", {
                  requestId: trace.requestId,
                  customerHash: hashIdentifier(customerId),
                  pageId,
                  appId: echo.appId || null,
                  origin: proven.origin,
                  staffReplyAt: proven.at.toISOString(),
                  hasText: echoText.length > 0,
                  attachmentTypes: echo.attachmentTypes,
                });
                recordCounter("webhook.operator_echo_pause_total", 1, { origin: proven.origin });
                // "Mimic Myself" tone capture: only a PROVEN consultant message feeds the sample
                // pool — automations and unknown apps would poison the owner's voice.
                if (echoText.length >= 8) {
                  void dbAppendAdminMessage(customerId, echoText).catch(() => {});
                }
                continue;
              }
              const senderId = String(event.sender.id).trim();
              // A chat opened from a post's "Send message" button names the ad that
              // opened it; the trip it is about becomes the selected trip so a first
              // "1" or "vne" is not guessed. Never blocks or fails the reply.
              const adReferral = pickReferral(event);
              if (adReferral && senderId) {
                await rememberAdReferral({
                  senderId, platform: payload.object === "instagram" ? "instagram" : "facebook", referral: adReferral,
                  trips: withoutHiddenTrips(await listTrips({ limit: 5000 }).catch(() => [])), pageToken: pageTokenFor(pageId, senderId),
                });
              }
              // Postback taps (Get Started button, persistent menu) carry no
              // message.text — they were silently dropped, so a brand-new
              // customer tapping Get Started got nothing. Treat the button
              // title (or payload) as the customer's message.
              const postbackText =
                listCardPick(event?.postback) ?? (typeof event?.postback?.title === "string" && event.postback.title.trim()
                  ? event.postback.title.trim()
                  : typeof event?.postback?.payload === "string"
                    ? event.postback.payload.trim()
                    : "");
              // A tapped quick reply: the payload is our full label; the text is
              // Messenger's 20-character title ("1. <name cut off>...").
              const quickReplyPayload = quickReplyWords(event?.message);
              const messageText =
                quickReplyPayload ||
                (typeof event?.message?.text === "string" ? event.message.text.trim() : "");
              const text = messageText || postbackText;
              const attachments = Array.isArray(event?.message?.attachments)
                ? event.message.attachments
                : [];
              if (!senderId) continue;
              if (!text && attachments.length === 0) continue;
              if (payload.object === "page" && !PAGE_TOKENS.has(pageId)) {
                logWarn("webhook.unexpected_page", {
                  requestId: trace.requestId,
                  correlationId: trace.correlationId,
                  pageId,
                  knownPageIds: Array.from(PAGE_TOKENS.keys()),
                  senderHash: hashIdentifier(senderId),
                });
                continue;
              }
              const platform: Platform =
                payload.object === "instagram" ? "instagram" : "facebook";
              const token = pageTokenFor(pageId, senderId);
              // Persisted receipt of every delivery (redeliveries included), keyed like the
              // outcome record, so "never received" can be told from "received and lost".
              logInfo("webhook.inbound_received", {
                requestId: trace.requestId, correlationId: trace.correlationId, platform, pageId, deliveredBy,
                senderHash: hashIdentifier(senderId),
                eventKeyHash: hashIdentifier(text && !event?.message?.mid
                  ? buildEventKey(platform, senderId, { message: { text } }) : buildEventKey(platform, senderId, event)),
                kind: !text ? "attachment" : quickReplyPayload ? "quick_reply" : messageText ? "text" : "postback",
                textLength: text.length, attachmentCount: attachments.length,
              });
              // Staff see the customer's name, also for photo- or voice-only senders.
              if (platform === "facebook") rememberSenderName(senderId, pageId);
              else rememberInstagramProfile(senderId, token);
              // A reply to our story, or one of our posts sent to us: its trip is what they are asking about.
              const shared = platform === "instagram" ? sharedPostIn(event.message) : null;
              // A post with no words beside it takes its place in the chat like a typed question: words sent after it wait for its answer.
              const sharedAlone = shared && !text && !withoutSharedPosts(attachments).length ? attachments : undefined;
              // Attachment-only message (image, voice note, sticker): kept and answered, never dropped.
              if (!text && !sharedAlone) {
                const attachmentKey = buildEventKey(platform, senderId, event);
                await runEventWithClaim(
                  attachmentKey,
                  { platform, eventType: "dm" },
                  async () => {
                    await handleAttachmentOnlyMessage({
                      platform,
                      senderId,
                      pageId,
                      eventKey: attachmentKey,
                      timestamp: event.timestamp,
                      token,
                      attachments,
                      stickerId: event?.message?.sticker_id,
                      deliverReply: reply => enqueueAttachmentReply({ platform, senderId, pageId, token,
                        trace: { requestId: trace.requestId, correlationId: trace.correlationId } }, reply),
                      trace: { requestId: trace.requestId, correlationId: trace.correlationId },
                    });
                  },
                );
                continue;
              }
              // Postbacks have no mid and no message.text — key them by the
              // derived text so two DIFFERENT button taps never dedup-collide.
              const eventKey = event?.message?.mid
                ? buildEventKey(platform, senderId, event)
                : buildEventKey(platform, senderId, attachments.length ? event : { message: { text } });
              // Get Started tap: Meta's own automated response already greets
              // the customer, so the bot says nothing and waits for a real
              // message. Only the tap time is recorded (not counted as a
              // message) so the first real message still gets the welcome flow
              // and a "hi" typed right after is not greeted a second time.
              if ((!messageText && isGetStartedPostback(event?.postback)) || isGetStartedText(messageText)) {
                await runEventWithClaim(
                  eventKey,
                  { platform, eventType: "dm" },
                  async () => {
                    try {
                      await markGetStarted(senderId, platform);
                    } catch (error) {
                      logWarn("webhook.get_started_mark_failed", {
                        requestId: trace.requestId,
                        correlationId: trace.correlationId,
                        platform,
                        senderHash: hashIdentifier(senderId),
                        classification: classifyError(error),
                      });
                    }
                    logInfo("webhook.get_started_silent", {
                      requestId: trace.requestId,
                      correlationId: trace.correlationId,
                      platform,
                      senderHash: hashIdentifier(senderId),
                    });
                  },
                );
                continue;
              }
              await runEventWithClaim(
                eventKey,
                { platform, eventType: "dm" },
                async (completeEvent) => {
                  if (!token) {
                    logError("webhook.missing_page_token", {
                      requestId: trace.requestId,
                      correlationId: trace.correlationId,
                      platform,
                      pageId,
                      senderHash: hashIdentifier(senderId),
                    });
                    throw new RetryableWebhookError("missing_page_token:dm");
                  }
                  const conversationKey = `${platform}:${pageId}:${senderId}`;
                  // Images riding along with text are read in the background: the text is answered at once.
                  await scheduleAttachmentDocumentPipeline({
                    platform,
                    senderId,
                    pageId,
                    eventKey,
                    timestamp: event.timestamp,
                    token,
                    attachments: shared ? withoutSharedPosts(attachments) : attachments,
                    deliverReply: reply => enqueueAttachmentReply({ platform, senderId, pageId, token,
                      trace: { requestId: trace.requestId, correlationId: trace.correlationId } }, reply),
                    trace: { requestId: trace.requestId, correlationId: trace.correlationId },
                  });
                  const payloadForConversation: PendingConversationPayload = {
                    platform,
                    senderId,
                    text: text || "[Хэрэглэгч Instagram пост илгээсэн]",
                    pageId,
                    igUserId: platform === "instagram" ? pageId : undefined,
                    token,
                    eventKey, shared: shared ?? undefined, sharedAlone,
                    trace: { requestId: trace.requestId, correlationId: trace.correlationId },
                  };
                  const busy = await hasConversationLockConsistent(conversationKey);
                  if (busy) {
                    await enqueuePendingConversationConsistent(conversationKey, payloadForConversation);
                    return;
                  }
                  const lockToken = await acquireConversationLockConsistent(conversationKey);
                  if (lockToken === "") {
                    await enqueuePendingConversationConsistent(conversationKey, payloadForConversation);
                    return;
                  }
                  let initialPayload = payloadForConversation;
                  let transferredLock = false;
                  try {
                    const pendingBefore = await peekPendingConversationConsistent(conversationKey);
                    if (pendingBefore) {
                      await enqueuePendingConversationConsistent(conversationKey, payloadForConversation);
                      initialPayload = pendingBefore.payload;
                    }
                    transferredLock = true;
                    await processConversationWithPendingQueue(
                      conversationKey, initialPayload, lockToken, pendingBefore,
                      { eventKey, complete: completeEvent },
                    );
                  } finally {
                    if (!transferredLock) await releaseConversationLockConsistent(conversationKey, lockToken);
                  }
                },
                async () => { await answerWaiting(`${platform}:${pageId}:${senderId}`); },
              );
            }
          }
        }
        // Upkeep on customer traffic: the AI cache, trip pictures (trafficSweep.ts). Never a message to a customer.
        scheduleSweepsFromTraffic({ quiet: !somethingToDo });
        };
        if (deliveredBy === "hub") {
          // The hub waits 8 seconds for an answer, then tells Meta to retry. Answer at once and
          // finish the replies in the background (waitUntil, within maxDuration), trying again when
          // a step fails: after this answer nobody redelivers (instagramHub.ts).
          waitUntil(finishHubDelivery(processPayload, payload, { requestId: trace.requestId, correlationId: trace.correlationId }));
          return res.status(200).json({ ok: true });
        }
        await processPayload();
        return res.status(200).json({ ok: true });
      } catch (err) {
        if (isRetryableWebhookError(err)) {
          recordCounter("webhook.retryable_failure_total", 1, {
            reason: err.message.split(":")[0] || "unknown",
          });
          logWarn("webhook.retryable_error", {
            requestId: trace.requestId,
            correlationId: trace.correlationId,
            message: err.message,
          });
          res.setHeader("Retry-After", "5");
          return res.status(503).json({ error: "retryable_failure" });
        }
        logError("webhook.unhandled_error", {
          requestId: trace.requestId,
          correlationId: trace.correlationId,
          classification: classifyError(err),
          message: err instanceof Error ? err.message : String(err),
        });
        return res.status(500).json({ error: "internal_error" });
      }
    }
    return res.status(405).end();
  } finally {
    updateConcurrencyGauges();
    finishRequestTrace(trace, res.statusCode || 500, {
      activeConversationCount: getActiveConversationCount(),
      pendingConversationCount: getPendingConversationCount(),
    });
  }
}
