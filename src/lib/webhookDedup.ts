import type { NextApiRequest } from "next";
import { randomUUID } from "node:crypto";
import type Redis from "ioredis";
import { getEnv } from "./env";
import { sharedMap, sharedSet } from "./processState";
import { withRedis } from "./redisState";
import type { SharedPost } from "./sharedPost";
import {
  hashIdentifier,
  logError,
  logInfo,
  recordCounter,
  setGauge,
} from "./observability";
import { readRawBodyLimited } from "./webhookSecurity";

const env = getEnv();
const VERIFY_TOKEN = env.verifyToken;
const VERIFY_TOKEN_NEXT = env.verifyTokenNext;

export type Platform = "facebook" | "instagram";
export type AttachmentReplyPayload = {
  reply: string;
  /** Internal, catalog-resolved screenshot identity; never read from Meta's payload. */
  tripId?: string;
  /** The trips the agency's own ad on the picture fits, when it fits several: they are listed. */
  tripIds?: string[];
  pauseAfter?: boolean;
};
export type PendingConversationPayload = {
  platform: Platform;
  senderId: string;
  text: string;
  pageId: string;
  igUserId?: string | null;
  token?: string | null;
  eventKey?: string;
  attachmentReply?: AttachmentReplyPayload;
  /** The story or post these words were typed under; opened when their turn starts (sharedPost.ts). */
  shared?: SharedPost;
  /** The same with no words typed: its attachments, for the history. `text` is then our own label. */
  sharedAlone?: Array<{ type?: string; payload?: { url?: string } }>;
  trace?: { requestId: string; correlationId: string };
};
export type PendingEnvelope = {
  payload: PendingConversationPayload;
  enqueuedAt: number;
  sequence: number;
  receipt: string;
};
export type PendingConversationHead = {
  payload: PendingConversationPayload;
  receipt: string;
};
export type EventClaimState = "acquired" | "already_completed" | "in_progress";
export type EventClaim = {
  state: EventClaimState;
  complete: () => Promise<void>;
  release: () => Promise<void>;
};

const PROCESSED_EVENT_TTL_MS = 2 * 60 * 1000;
/**
 * Events with a genuine Meta message id (`mid`) stay deduplicated for 48 hours: during the
 * app migration both subscribed apps deliver the same message with the same mid, and Meta's
 * own retries of a failed delivery can arrive hours later — the mid is globally unique, so a
 * long memory can never swallow a NEW message. Events WITHOUT a mid (button taps, postbacks)
 * keep the short window above: their key is only customer + button text, and a customer
 * legitimately tapping the same menu button again tomorrow must be answered, not skipped.
 */
const PROCESSED_MID_EVENT_TTL_MS = 48 * 60 * 60 * 1000;
export function processedEventTtlMs(key: string) {
  return key.includes(":mid:") ? PROCESSED_MID_EVENT_TTL_MS : PROCESSED_EVENT_TTL_MS;
}
const EVENT_PROCESSING_TTL_MS = Math.max(env.redisLockTtlMs * 2, 60_000);
const RECENT_TEXT_TTL_MS = 20 * 1000;
const RECENT_REPLY_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_PROCESSED_EVENTS = env.rateLimitMaxBuckets;
const MAX_RECENT_INCOMING_TEXTS = Math.max(
  1000,
  Math.floor(env.rateLimitMaxBuckets / 2),
);
const MAX_RECENT_REPLIES = Math.max(
  1000,
  Math.floor(env.rateLimitMaxBuckets / 2),
);
export const MAX_PENDING_CONVERSATIONS = env.webhookMaxPendingConversations;
export const MAX_PENDING_PER_CONVERSATION = 20;
export const MAX_INCOMING_TEXT_CHARS = 2_000;
const REDIS_CONVERSATION_UNLOCK_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;
const REDIS_CONVERSATION_REFRESH_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
end
return 0
`;
const REDIS_PENDING_ENQUEUE_LUA = `
if ARGV[3] ~= "" then
  local pending = redis.call("LRANGE", KEYS[1], 0, tonumber(ARGV[1]) - 1)
  for _, raw in ipairs(pending) do
    local item = cjson.decode(raw)
    local payload = item.payload or item
    if payload.eventKey == ARGV[3] then
      return 2
    end
  end
end
if redis.call("LLEN", KEYS[1]) >= tonumber(ARGV[1]) then
  return 0
end
redis.call("RPUSH", KEYS[1], ARGV[2])
redis.call("PERSIST", KEYS[1])
return 1
`;
const REDIS_PENDING_ACK_LUA = `
if redis.call("LINDEX", KEYS[1], 0) == ARGV[1] then
  redis.call("LPOP", KEYS[1])
  return 1
end
return 0
`;
const processedEvents = sharedMap<string, number>("webhook_dedup.processed_events");
const processingEvents = sharedMap<string, number>("webhook_dedup.processing_events");
const activeConversations = sharedSet<string>("webhook_dedup.active_conversations");
const recentIncomingTexts = sharedMap<string, number>("webhook_dedup.recent_incoming_texts");
const recentReplies = sharedMap<string, { text: string; timestamp: number }>(
  "webhook_dedup.recent_replies",
);
const pendingConversations = sharedMap<string, PendingEnvelope[]>(
  "webhook_dedup.pending_conversations",
);
let pendingConversationMessageCount = 0;
let pendingSequence = 0;
export class RetryableWebhookError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetryableWebhookError";
  }
}
export function isRetryableWebhookError(error: unknown) {
  return error instanceof RetryableWebhookError;
}
export function asRetryableWebhookError(error: unknown, reason: string) {
  if (isRetryableWebhookError(error)) return error;
  return new RetryableWebhookError(reason);
}
function recordConsistencyDegraded(
  domain: "replay" | "conversation",
  operation: string,
) {
  recordCounter("webhook.consistency_degraded_total", 1, { domain, operation });
  logError("webhook.consistency_degraded", { domain, operation });
}
export function verifyToken(token: unknown) {
  if (typeof token !== "string" || !token) return false;
  // Either app may (re)subscribe during the migration; each has its own verify token.
  return (Boolean(VERIFY_TOKEN) && token === VERIFY_TOKEN)
    || (Boolean(VERIFY_TOKEN_NEXT) && token === VERIFY_TOKEN_NEXT);
}
export async function readRawBody(req: NextApiRequest): Promise<Buffer> {
  const contentLengthHeader = req.headers["content-length"];
  const contentLengthRaw = Array.isArray(contentLengthHeader)
    ? contentLengthHeader[0]
    : contentLengthHeader;
  return readRawBodyLimited(req, env.webhookMaxBodyBytes, contentLengthRaw);
}
function pruneProcessedEvents() {
  const now = Date.now();
  for (const [key, timestamp] of processedEvents.entries()) {
    if (now - timestamp > processedEventTtlMs(key)) {
      processedEvents.delete(key);
    }
  }
  for (const [key, timestamp] of recentIncomingTexts.entries()) {
    if (now - timestamp > RECENT_TEXT_TTL_MS) {
      recentIncomingTexts.delete(key);
    }
  }
  for (const [key, value] of recentReplies.entries()) {
    if (now - value.timestamp > RECENT_REPLY_TTL_MS) {
      recentReplies.delete(key);
    }
  }
  if (processedEvents.size > MAX_PROCESSED_EVENTS) {
    const overflow = processedEvents.size - MAX_PROCESSED_EVENTS;
    const oldest = Array.from(processedEvents.entries())
      .sort((a, b) => a[1] - b[1])
      .slice(0, overflow);
    for (const [key] of oldest) {
      processedEvents.delete(key);
    }
  }
  for (const [key, timestamp] of processingEvents.entries()) {
    if (now - timestamp > EVENT_PROCESSING_TTL_MS) {
      processingEvents.delete(key);
    }
  }
  if (recentIncomingTexts.size > MAX_RECENT_INCOMING_TEXTS) {
    const overflow = recentIncomingTexts.size - MAX_RECENT_INCOMING_TEXTS;
    const oldest = Array.from(recentIncomingTexts.entries())
      .sort((a, b) => a[1] - b[1])
      .slice(0, overflow);
    for (const [key] of oldest) {
      recentIncomingTexts.delete(key);
    }
  }
  if (recentReplies.size > MAX_RECENT_REPLIES) {
    const overflow = recentReplies.size - MAX_RECENT_REPLIES;
    const oldest = Array.from(recentReplies.entries())
      .sort((a, b) => a[1].timestamp - b[1].timestamp)
      .slice(0, overflow);
    for (const [key] of oldest) {
      recentReplies.delete(key);
    }
  }
}
export function buildEventKey(
  platform: Platform,
  senderId: string,
  event: { timestamp?: number; message?: { mid?: string; text?: string;
    attachments?: Array<{ id?: string; payload?: { url?: string; attachment_id?: string } }> } },
) {
  const mid = event.message?.mid?.trim();
  if (mid) return `${platform}:mid:${mid}`;
  const normalizedText = (event.message?.text || "").trim().toLowerCase();
  const attachments = event.message?.attachments || [];
  if (attachments.length) {
    const identity = attachments.map((attachment) =>
      attachment.payload?.attachment_id || attachment.id || attachment.payload?.url || "",
    ).join("|");
    return `${platform}:fallback:${senderId}:${hashIdentifier(`${normalizedText}|${identity}|${event.timestamp || ""}`)}`;
  }
  return `${platform}:fallback:${senderId}:${hashIdentifier(normalizedText)}`;
}
function processedEventRedisKey(key: string) {
  return `webhook:processed_event:${key}`;
}
function processingEventRedisKey(key: string) {
  return `webhook:processing_event:${key}`;
}
function recentReplyRedisKey(sessionId: string) {
  return `webhook:recent_reply:${sessionId}`;
}
function conversationLockRedisKey(conversationKey: string) {
  return `webhook:conversation_lock:${conversationKey}`;
}
function conversationPendingRedisKey(conversationKey: string) {
  return `webhook:conversation_pending:${conversationKey}`;
}
export function markEventProcessed(key: string) {
  pruneProcessedEvents();
  if (processedEvents.has(key)) return false;
  processedEvents.set(key, Date.now());
  return true;
}
/** Redis answered too late or not at all: the same step once more. Only for steps that are safe to repeat. */
async function withRedisTwice<T>(operation: string, task: (redis: Redis, retry: boolean) => Promise<T>): Promise<T | null> {
  const first = await withRedis(operation, (redis) => task(redis, false), { urgent: true });
  if (first !== null) return first;
  await new Promise((resolve) => setTimeout(resolve, 150));
  return withRedis(operation, (redis) => task(redis, true), { urgent: true });
}
export async function claimEventForProcessingConsistent(key: string): Promise<EventClaim> {
  if (env.redisReplayEnabled) {
    // Made before the first try: a claim that timed out here may have been stored all the same. Facebook's redelivery
    // then met our own claim, was skipped as a duplicate and the customer got silence (28 messages, 12-19 .. 12-23).
    const claimToken = `${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
    const redisClaim = await withRedisTwice("webhook.event_claim", async (redis, retry) => {
      const completed = await redis.exists(processedEventRedisKey(key));
      if (completed > 0) {
        return { state: "already_completed" as EventClaimState };
      }
      const acquired = await redis.set(
        processingEventRedisKey(key),
        claimToken,
        "PX",
        EVENT_PROCESSING_TTL_MS,
        "NX",
      );
      if (acquired !== "OK" && !(retry && (await redis.get(processingEventRedisKey(key))) === claimToken)) {
        return { state: "in_progress" as EventClaimState };
      }
      // The first delivery may have completed between the two calls above: it drops its processing key, so this
      // redelivery got it, was queued behind the answer and answered a second time (Magnai, 2026-12-12).
      if ((await redis.exists(processedEventRedisKey(key))) > 0) {
        await redis.eval(REDIS_CONVERSATION_UNLOCK_LUA, 1, processingEventRedisKey(key), claimToken);
        return { state: "already_completed" as EventClaimState };
      }
      return {
        state: "acquired" as EventClaimState,
        token: claimToken,
      };
    });
    if (!redisClaim) {
      // Whatever was stored is ours and nobody will answer for it: the redelivery must be free to.
      await withRedis("webhook.event_claim_undo", (redis) => redis.eval(REDIS_CONVERSATION_UNLOCK_LUA, 1, processingEventRedisKey(key), claimToken), { urgent: true });
      recordCounter("webhook.redis_fallback_total", 1, {
        operation: "event_claim",
      });
      recordConsistencyDegraded("replay", "event_claim");
      throw new RetryableWebhookError("redis_replay_unavailable:event_claim");
    }
    if (redisClaim.state !== "acquired") {
      return {
        state: redisClaim.state,
        complete: async () => {},
        release: async () => {},
      };
    }
    const token = redisClaim.token;
    if (!token) {
      throw new RetryableWebhookError("redis_replay_unavailable:event_claim_token");
    }
    return {
      state: "acquired",
      complete: async () => {
        const completed = await withRedisTwice("webhook.event_complete", async (redis) => {
          const pipeline = redis.pipeline();
          pipeline.set(
            processedEventRedisKey(key),
            String(Date.now()),
            "PX",
            processedEventTtlMs(key),
          );
          pipeline.eval(
            REDIS_CONVERSATION_UNLOCK_LUA,
            1,
            processingEventRedisKey(key),
            token,
          );
          const results = await pipeline.exec();
          if (!results || results.some(([error]) => error)) {
            throw new RetryableWebhookError("redis_replay_unavailable:event_complete");
          }
          return true;
        });
        if (!completed) {
          recordCounter("webhook.redis_fallback_total", 1, {
            operation: "event_complete",
          });
          recordConsistencyDegraded("replay", "event_complete");
          throw new RetryableWebhookError("redis_replay_unavailable:event_complete");
        }
      },
      release: async () => {
        const released = await withRedisTwice("webhook.event_release", async (redis) => {
          const result = await redis.eval(
            REDIS_CONVERSATION_UNLOCK_LUA,
            1,
            processingEventRedisKey(key),
            token,
          );
          return Number(result) >= 0;
        });
        if (!released) {
          recordCounter("webhook.redis_fallback_total", 1, {
            operation: "event_release",
          });
          recordConsistencyDegraded("replay", "event_release");
          throw new RetryableWebhookError("redis_replay_unavailable:event_release");
        }
      },
    };
  }
  pruneProcessedEvents();
  if (processedEvents.has(key)) {
    return {
      state: "already_completed",
      complete: async () => {},
      release: async () => {},
    };
  }
  const existing = processingEvents.get(key);
  if (typeof existing === "number" && Date.now() - existing <= EVENT_PROCESSING_TTL_MS) {
    return {
      state: "in_progress",
      complete: async () => {},
      release: async () => {},
    };
  }
  processingEvents.set(key, Date.now());
  return {
    state: "acquired",
    complete: async () => {
      processingEvents.delete(key);
      markEventProcessed(key);
    },
    release: async () => {
      processingEvents.delete(key);
    },
  };
}
export async function runEventWithClaim(
  key: string,
  tags: { platform: string; eventType: "dm" | "feed" },
  task: (complete: () => Promise<void>) => Promise<void>,
  onAlreadyCompleted?: () => Promise<void>,
) {
  const claim = await claimEventForProcessingConsistent(key);
  if (claim.state !== "acquired") {
    // Persisted (observability allowlist): a redelivery skipped here is why a message can be
    // received and not processed again.
    logInfo("webhook.inbound_duplicate", { eventKeyHash: hashIdentifier(key), state: claim.state, platform: tags.platform, eventType: tags.eventType });
  }
  if (claim.state === "already_completed") {
    recordCounter("webhook.duplicate_event_skipped_total", 1, {
      platform: tags.platform,
      event_type: tags.eventType,
      reason: "already_completed",
    });
    if (onAlreadyCompleted) {
      try {
        await onAlreadyCompleted();
      } catch (error) {
        throw asRetryableWebhookError(error, "event_recovery_failed");
      }
    }
    return;
  }
  if (claim.state === "in_progress") {
    recordCounter("webhook.duplicate_event_skipped_total", 1, {
      platform: tags.platform,
      event_type: tags.eventType,
      reason: "in_progress",
    });
    return;
  }
  let completed = false;
  let completion: Promise<void> | null = null;
  const complete = () => {
    if (!completion) {
      completion = (async () => {
        await claim.complete();
        completed = true;
        recordCounter("webhook.event_completed_total", 1, {
          platform: tags.platform,
          event_type: tags.eventType,
        });
      })();
    }
    return completion;
  };
  try {
    await task(complete);
    await complete();
  } catch (error) {
    // An in-flight checkpoint must settle before deciding whether to release.
    // TS's closure analysis narrows `completion` to `null` here (it cannot
    // see that `complete`, called via `task` above, may have reassigned it)
    // — the cast reflects the real runtime type, not a type-safety bypass.
    const inFlight = completion as Promise<void> | null;
    if (inFlight) await inFlight.catch(() => {});
    if (!completed) {
      try {
        await claim.release();
      } catch (releaseError) {
        throw asRetryableWebhookError(releaseError, "event_claim_release_failed");
      }
    }
    throw asRetryableWebhookError(error, "event_processing_failed");
  }
}
function normalizeText(text: string) {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}
export function markRecentIncomingText(
  platform: Platform,
  senderId: string,
  text: string,
) {
  pruneProcessedEvents();
  const key = `${platform}:${senderId}:${hashIdentifier(normalizeText(text))}`;
  if (recentIncomingTexts.has(key)) return false;
  recentIncomingTexts.set(key, Date.now());
  return true;
}
export function updateConcurrencyGauges() {
  setGauge("webhook.active_conversations", activeConversations.size);
  setGauge("webhook.pending_conversations", pendingConversations.size);
  setGauge("webhook.pending_messages", pendingConversationMessageCount);
}
function enqueuePendingConversation(
  conversationKey: string,
  payload: PendingConversationPayload,
) {
  const queue = pendingConversations.get(conversationKey) || [];
  if (payload.eventKey && queue.some((head) => head.payload.eventKey === payload.eventKey)) {
    return;
  }
  if (pendingConversationMessageCount >= MAX_PENDING_CONVERSATIONS) {
    throw new RetryableWebhookError("pending_overflow:global");
  }
  if (queue.length >= MAX_PENDING_PER_CONVERSATION) {
    throw new RetryableWebhookError("pending_overflow:conversation");
  }
  queue.push({
    payload: { ...payload, token: null, trace: payload.trace && { ...payload.trace } },
    enqueuedAt: Date.now(),
    sequence: ++pendingSequence,
    receipt: randomUUID(),
  });
  pendingConversations.set(conversationKey, queue);
  pendingConversationMessageCount += 1;
  recordCounter("webhook.pending_enqueued_total", 1, {
    mode: queue.length > 1 ? "append" : "new",
  });
  updateConcurrencyGauges();
}
export async function hasConversationLockConsistent(conversationKey: string) {
  if (activeConversations.has(conversationKey)) return true;
  if (env.redisConversationEnabled) {
    const redisBusy = await withRedisTwice("webhook.conversation_lock_exists", async (redis) => {
      const exists = await redis.exists(conversationLockRedisKey(conversationKey));
      return exists > 0;
    });
    if (typeof redisBusy === "boolean") return redisBusy;
    recordCounter("webhook.redis_fallback_total", 1, {
      operation: "conversation_lock_exists",
    });
    recordConsistencyDegraded("conversation", "conversation_lock_exists");
    throw new RetryableWebhookError(
      "redis_conversation_unavailable:conversation_lock_exists",
    );
  }
  return activeConversations.has(conversationKey);
}
export async function acquireConversationLockConsistent(conversationKey: string) {
  if (!env.redisConversationEnabled) return null;
  const lockToken = `${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
  const acquired = await withRedisTwice("webhook.conversation_lock_acquire", async (redis, retry) => {
    const result = await redis.set(
      conversationLockRedisKey(conversationKey),
      lockToken,
      "PX",
      env.redisLockTtlMs,
      "NX",
    );
    // The first try may have been stored and only answered late: then the lock is already ours.
    return result === "OK" || (retry && (await redis.get(conversationLockRedisKey(conversationKey))) === lockToken);
  });
  if (acquired === true) return lockToken;
  if (acquired === false) return "";
  recordCounter("webhook.redis_fallback_total", 1, {
    operation: "conversation_lock_acquire",
  });
  recordConsistencyDegraded("conversation", "conversation_lock_acquire");
  throw new RetryableWebhookError(
    "redis_conversation_unavailable:conversation_lock_acquire",
  );
}
export async function releaseConversationLockConsistent(
  conversationKey: string,
  lockToken: string | null,
) {
  if (!lockToken || !env.redisConversationEnabled) return;
  const released = await withRedisTwice("webhook.conversation_lock_release", async (redis) => {
    const result = await redis.eval(
      REDIS_CONVERSATION_UNLOCK_LUA,
      1,
      conversationLockRedisKey(conversationKey),
      lockToken,
    );
    return Number(result) > 0;
  });
  if (released === null) {
    recordCounter("webhook.redis_fallback_total", 1, {
      operation: "conversation_lock_release",
    });
    recordConsistencyDegraded("conversation", "conversation_lock_release");
  }
}
export async function refreshConversationLockConsistent(
  conversationKey: string,
  lockToken: string | null,
) {
  if (!lockToken || !env.redisConversationEnabled) return true;
  const refreshed = await withRedisTwice("webhook.conversation_lock_refresh", async (redis) => {
    const result = await redis.eval(
      REDIS_CONVERSATION_REFRESH_LUA,
      1,
      conversationLockRedisKey(conversationKey),
      lockToken,
      String(env.redisLockTtlMs),
    );
    return Number(result) > 0;
  });
  if (refreshed !== null) return refreshed;
  recordCounter("webhook.redis_fallback_total", 1, {
    operation: "conversation_lock_refresh",
  });
  recordConsistencyDegraded("conversation", "conversation_lock_refresh");
  throw new RetryableWebhookError(
    "redis_conversation_unavailable:conversation_lock_refresh",
  );
}
export async function withConversationLockHeartbeat<T>(
  conversationKey: string,
  lockToken: string | null,
  task: (ensureLockHealthy: () => Promise<void>) => Promise<T>,
): Promise<T> {
  if (!lockToken || !env.redisConversationEnabled) {
    return task(async () => {});
  }
  const intervalMs = Math.max(1_000, Math.floor(env.redisLockTtlMs / 3));
  let stopped = false;
  let lockLost = false;
  let heartbeatError: unknown = null;
  let heartbeatInFlight: Promise<void> | null = null;
  const heartbeat = async () => {
    if (stopped || heartbeatInFlight || lockLost || heartbeatError) return;
    heartbeatInFlight = (async () => {
      try {
        const healthy = await refreshConversationLockConsistent(
          conversationKey,
          lockToken,
        );
        if (!healthy) {
          lockLost = true;
        }
      } catch (error) {
        heartbeatError = error;
      }
    })().finally(() => {
      heartbeatInFlight = null;
    });
    await heartbeatInFlight;
  };
  const ensureLockHealthy = async () => {
    if (heartbeatError) {
      throw asRetryableWebhookError(
        heartbeatError,
        "conversation_lock_refresh_failed",
      );
    }
    if (lockLost) {
      throw new RetryableWebhookError("conversation_lock_lost");
    }
  };
  const interval = setInterval(() => {
    void heartbeat();
  }, intervalMs);
  if (typeof (interval as NodeJS.Timeout).unref === "function") {
    (interval as NodeJS.Timeout).unref();
  }
  try {
    const result = await task(ensureLockHealthy);
    await heartbeat();
    await ensureLockHealthy();
    return result;
  } finally {
    stopped = true;
    clearInterval(interval);
    if (heartbeatInFlight) {
      await heartbeatInFlight;
    }
  }
}
export async function enqueuePendingConversationConsistent(
  conversationKey: string,
  payload: PendingConversationPayload,
) {
  if (env.redisConversationEnabled) {
    // Safe to repeat: a message already queued under its event key is not queued twice (the script answers 2).
    const redisQueued = await (payload.eventKey ? withRedisTwice : withRedis)("webhook.pending_enqueue", async (redis) => {
      const key = conversationPendingRedisKey(conversationKey);
      return await redis.eval(
        REDIS_PENDING_ENQUEUE_LUA,
        1,
        key,
        String(MAX_PENDING_PER_CONVERSATION),
        JSON.stringify({ payload: { ...payload, token: null }, receipt: randomUUID() }),
        payload.eventKey || "",
      );
    });
    if (redisQueued === 2) return;
    if (redisQueued === 0) {
      throw new RetryableWebhookError("pending_overflow:conversation");
    }
    if (redisQueued === 1) {
      recordCounter("webhook.pending_enqueued_total", 1, {
        mode: "append",
        backend: "redis",
      });
      return;
    }
    recordCounter("webhook.redis_fallback_total", 1, {
      operation: "pending_enqueue",
    });
    recordConsistencyDegraded("conversation", "pending_enqueue");
    throw new RetryableWebhookError("redis_conversation_unavailable:pending_enqueue");
  }
  enqueuePendingConversation(conversationKey, payload);
}
function parsePendingPayload(raw: string): PendingConversationPayload {
  const parsed = JSON.parse(raw);
  const payload = parsed.payload ?? parsed;
  return { ...payload, token: null };
}
// Consume under the existing conversation lock; acknowledge only after processing succeeds.
export async function peekPendingConversationConsistent(
  conversationKey: string,
): Promise<PendingConversationHead | null> {
  if (env.redisConversationEnabled) {
    const head = await withRedisTwice("webhook.pending_peek", async (redis) => {
      const raw = await redis.lindex(conversationPendingRedisKey(conversationKey), 0);
      return { head: raw === null ? null : { payload: parsePendingPayload(raw), receipt: raw } };
    });
    if (head) return head.head;
    recordConsistencyDegraded("conversation", "pending_peek");
    throw new RetryableWebhookError("redis_conversation_unavailable:pending_peek");
  }
  const head = pendingConversations.get(conversationKey)?.[0];
  return head ? {
    payload: { ...head.payload, trace: head.payload.trace && { ...head.payload.trace } },
    receipt: head.receipt,
  } : null;
}
export async function acknowledgePendingConversationConsistent(
  conversationKey: string,
  expectedHead: PendingConversationHead,
): Promise<boolean> {
  if (env.redisConversationEnabled) {
    const result = await withRedisTwice("webhook.pending_ack", async (redis, retry) => {
      const acknowledged = await redis.eval(REDIS_PENDING_ACK_LUA, 1, conversationPendingRedisKey(conversationKey), expectedHead.receipt);
      // Receipts are unique: no longer at the head on the second try means the first one took it off.
      return retry && acknowledged === 0 ? 1 : acknowledged;
    });
    if (result === 0) return false;
    if (result === 1) {
      recordCounter("webhook.pending_drained_total", 1, { backend: "redis" });
      return true;
    }
    recordConsistencyDegraded("conversation", "pending_ack");
    throw new RetryableWebhookError("redis_conversation_unavailable:pending_ack");
  }
  const queue = pendingConversations.get(conversationKey);
  if (!queue?.length || queue[0].receipt !== expectedHead.receipt) return false;
  queue.shift();
  pendingConversationMessageCount = Math.max(0, pendingConversationMessageCount - 1);
  if (!queue.length) pendingConversations.delete(conversationKey);
  recordCounter("webhook.pending_drained_total", 1, { backend: "memory" });
  updateConcurrencyGauges();
  return true;
}
export async function drainPendingConversationConsistent(
  conversationKey: string,
): Promise<PendingConversationPayload | null> {
  if (env.redisConversationEnabled) {
    const redisPayload = await withRedis("webhook.pending_drain", async (redis) => {
      const key = conversationPendingRedisKey(conversationKey);
      const raw = await redis.lpop(key);
      if (!raw) return { found: false } as const;
      return {
        found: true,
        payload: parsePendingPayload(raw),
      } as const;
    });
    if (redisPayload) {
      if (redisPayload.found) {
        recordCounter("webhook.pending_drained_total", 1, { backend: "redis" });
        return redisPayload.payload;
      }
      return null;
    }
    recordCounter("webhook.redis_fallback_total", 1, {
      operation: "pending_drain",
    });
    recordConsistencyDegraded("conversation", "pending_drain");
    throw new RetryableWebhookError("redis_conversation_unavailable:pending_drain");
  }
  const queue = pendingConversations.get(conversationKey) || [];
  const envelope = queue.shift() || null;
  if (envelope) {
    pendingConversationMessageCount = Math.max(0, pendingConversationMessageCount - 1);
    if (!queue.length) pendingConversations.delete(conversationKey);
    recordCounter("webhook.pending_drained_total", 1, { backend: "memory" });
    updateConcurrencyGauges();
  }
  return envelope?.payload || null;
}
export async function getLastReplyConsistent(sessionId: string) {
  if (env.redisConversationEnabled) {
    const redisReply = await withRedis("webhook.last_reply_get", async (redis) => {
      const raw = await redis.get(recentReplyRedisKey(sessionId));
      if (!raw) return { found: false } as const;
      const parsed = JSON.parse(raw) as { text: string; timestamp: number };
      if (
        typeof parsed?.text !== "string" ||
        typeof parsed?.timestamp !== "number"
      ) {
        return { found: false } as const;
      }
      return { found: true, payload: parsed } as const;
    });
    if (redisReply) {
      return redisReply.found ? redisReply.payload : null;
    }
    recordCounter("webhook.redis_fallback_total", 1, {
      operation: "last_reply_get",
    });
    recordConsistencyDegraded("conversation", "last_reply_get");
    // The last reply only stops the bot repeating itself: a slow Redis answer here must not cost the customer's
    // message (live 2026-12-27: received, never stored, never answered). This instance's own memory is used instead.
  }
  return recentReplies.get(sessionId) || null;
}
export async function setLastReplyConsistent(sessionId: string, text: string) {
  const payload = { text, timestamp: Date.now() };
  if (env.redisConversationEnabled) {
    const redisSaved = await withRedis("webhook.last_reply_set", async (redis) => {
      await redis.set(
        recentReplyRedisKey(sessionId),
        JSON.stringify(payload),
        "PX",
        RECENT_REPLY_TTL_MS,
      );
      return true;
    });
    if (redisSaved) return;
    recordCounter("webhook.redis_fallback_total", 1, {
      operation: "last_reply_set",
    });
    recordConsistencyDegraded("conversation", "last_reply_set");
    // The reply is already sent: failing the message now would only send it twice.
  }
  recentReplies.set(sessionId, payload);
}
export function addActiveConversation(conversationKey: string) {
  activeConversations.add(conversationKey);
}
export function deleteActiveConversation(conversationKey: string) {
  activeConversations.delete(conversationKey);
}
export function getActiveConversationCount() {
  return activeConversations.size;
}
export function getPendingConversationCount() {
  return pendingConversations.size;
}
export function getWebhookRuntimeDiagnostics() {
  return {
    processedEvents: processedEvents.size,
    processingEvents: processingEvents.size,
    recentIncomingTexts: recentIncomingTexts.size,
    recentReplies: recentReplies.size,
    activeConversations: activeConversations.size,
    pendingConversations: pendingConversations.size,
    pendingMessages: pendingConversationMessageCount,
    maxPendingConversations: MAX_PENDING_CONVERSATIONS,
    maxPendingPerConversation: MAX_PENDING_PER_CONVERSATION,
    redisReplayEnabled: env.redisReplayEnabled,
    redisConversationEnabled: env.redisConversationEnabled,
  };
}
/** The settings this module read when it loaded. */
export const webhookEnvForTests = () => env;
export function resetWebhookStateForTests() {
  processedEvents.clear();
  processingEvents.clear();
  activeConversations.clear();
  recentIncomingTexts.clear();
  recentReplies.clear();
  pendingConversations.clear();
  pendingConversationMessageCount = 0;
  pendingSequence = 0;
}
