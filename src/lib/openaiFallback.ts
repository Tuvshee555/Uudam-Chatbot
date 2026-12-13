/* eslint-disable @typescript-eslint/no-explicit-any */
import { aiErrorCode, aiFailureKind, reportAiOutage, type AiFailureKind } from "./aiHealth";
import { aiEnvironment, recordAiUsage } from "./aiUsage";
import { fixMojibake } from "./encoding";
import { getEnv } from "./env";
import {
  classifyError,
  logError,
  logInfo,
  logWarn,
  recordCounter,
} from "./observability";
import { fetchWithRetry, UpstreamHttpError } from "./resilience";
import { askClaudeChatParts, claudeEnabled, openaiBackupAllowed } from "./anthropicChat";
import type { OpenAIPart, OpenAIResult } from "./openaiProvider";

const OPENAI_API_BASE = "https://api.openai.com/v1/chat/completions";
const env = getEnv();

/**
 * OpenAI chat completion adapter for text and rendered image parts.
 *
 * The historical type names come from the old provider wrapper, but this
 * function intentionally calls OpenAI only.
 */
let promptCacheRefused = false;
/** "24h" unless switched off (OPENAI_PROMPT_CACHE_RETENTION=off) or refused by the provider in this process. */
function promptCacheRetention(): string | null {
  const configured = (process.env.OPENAI_PROMPT_CACHE_RETENTION || "24h").trim().toLowerCase();
  return promptCacheRefused || configured === "off" || configured === "none" ? null : configured;
}

export async function askOpenAIChatParts(
  parts: OpenAIPart[],
  options?: {
    source?: string;
    jsonMode?: boolean;
    timeoutMs?: number;
    temperature?: number;
    maxOutputTokens?: number;
    requestId?: string;
    correlationId?: string;
    /** Override model for this call (e.g. gpt-4o for file parsing). */
    model?: string;
    /** Rules/persona sent as an OpenAI system message. */
    systemText?: string;
    /** OpenAI image detail for every image part; "low" costs about a third (judging small previews). */
    imageDetail?: "low" | "high" | "auto";
    /** Internal recursion guard for the lower-cost alternate model. */
    alternateModelAttempted?: boolean;
    /** Internal: the provider refused the prompt-cache parameters once; this retry goes without them. */
    withoutPromptCache?: boolean;
    /** A reply cut off by maxOutputTokens is intended (a one-token liveness probe), not a failure. */
    truncationExpected?: boolean;
    /** Attempts beyond the first for retryable failures; the env default when omitted. */
    maxRetries?: number;
    /**
     * Told why the call failed (billing, key, rate limit, provider) when it returns null, so a
     * caller that turns null into an error can say the real cause instead of "request failed".
     */
    onFailure?: (failure: { kind: AiFailureKind; code?: string; message: string }) => void;
    /** On Claude: the text where the changing part of the prompt starts; the head before it is cached. */
    cacheBefore?: string;
    /** On Claude: how long that head stays cached. Five minutes (default) for bursts, an hour for customer chat. */
    cacheTtl?: "5m" | "1h";
    /** On Claude: the first text part is the same on every call of a burst (the file reader's guide): cached. */
    cacheFirstPart?: boolean;
    /** Internal: Claude already failed this call; OpenAI is the backup (no second hand-off). */
    openaiBackup?: boolean;
  },
): Promise<OpenAIResult | null> {
  // AI_PROVIDER=anthropic: Claude answers (anthropicChat.ts); OpenAI only as the backup while its key exists.
  if (claudeEnabled() && !options?.openaiBackup && !options?.alternateModelAttempted && !options?.withoutPromptCache) {
    const viaClaude = await askClaudeChatParts(parts, {
      ...options,
      model: options?.model || process.env.OPENAI_MODEL || "gpt-4o-mini",
    });
    if (viaClaude || !openaiBackupAllowed()) return viaClaude;
    logWarn("ai.openai_backup", { source: options?.source || "unknown" });
    return askOpenAIChatParts(parts, { ...options, openaiBackup: true });
  }
  const key = env.openaiApiKey;
  if (!key) return null;
  if (
    parts.some(
      (part) =>
        "inlineData" in part && part.inlineData.mimeType === "application/pdf",
    )
  ) {
    return null;
  }

  const model = options?.model || process.env.OPENAI_MODEL || "gpt-4o-mini";
  const source = options?.source || "unknown";
  const startedAt = Date.now();

  // Convert compatibility parts to OpenAI content blocks. Text stays text; rendered
  // image binaries become data-URL image_url blocks.
  const content: any[] = parts.map((part) => {
    if ("inlineData" in part) {
      return {
        type: "image_url",
        image_url: {
          url: `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`,
          ...(options?.imageDetail ? { detail: options.imageDetail } : {}),
        },
      };
    }
    return { type: "text", text: part.text };
  });

  const messages: Array<Record<string, unknown>> = [];
  if (options?.systemText?.trim()) {
    messages.push({ role: "system", content: options.systemText });
  }
  messages.push({ role: "user", content });

  const requestBody: Record<string, unknown> = {
    model,
    messages,
    temperature:
      typeof options?.temperature === "number" ? options.temperature : 0,
  };
  if (options?.jsonMode) {
    requestBody.response_format = { type: "json_object" };
  }
  if (typeof options?.maxOutputTokens === "number") {
    requestBody.max_completion_tokens = Math.trunc(options.maxOutputTokens);
  }
  // Cost (2026-11-12): every call re-sends the same rules and catalogue. Cached input is billed at a
  // quarter of the price, but the default cache lives only minutes and the bot's messages arrive
  // further apart (34-52% of input was cached). 24 h retention keeps the shared prefix cached all day;
  // the key routes calls of one kind to the same cache. Changes nothing in what the model reads or writes.
  const retention = options?.withoutPromptCache ? null : promptCacheRetention();
  if (retention) {
    requestBody.prompt_cache_retention = retention;
    requestBody.prompt_cache_key = ("uudam:" + source.split(".").slice(0, 2).join(".") + ":" + model).slice(0, 64);
  }

  try {
    const { response } = await fetchWithRetry(
      OPENAI_API_BASE,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      },
      {
        upstream: "openai.chat",
        timeoutMs: options?.timeoutMs ?? env.openaiTimeoutMs,
        maxRetries: options?.maxRetries ?? env.openaiMaxRetries,
        retryBaseDelayMs: env.openaiRetryBaseDelayMs,
        // gpt-4o's 30k tokens/min fits two ~15k-token reply prompts. A 429 there
        // goes straight to gpt-4o-mini (its own, larger limit) below instead of
        // burning seconds retrying a window that is already full.
        retryableStatusCodes:
          model !== "gpt-4o-mini" && !options?.alternateModelAttempted
            ? [408, 425, 500, 502, 503, 504]
            : undefined,
        requestId: options?.requestId,
        correlationId: options?.correlationId,
        metricPrefix: "openai",
      },
    );

    const data = await response.json();
    const completion =
      typeof data?.choices?.[0]?.message?.content === "string"
        ? data.choices[0].message.content.trim()
        : "";
    const finishReason = data?.choices?.[0]?.finish_reason ?? null;
    // An empty completion used to be swapped for a customer-facing apology with
    // no trace anywhere — the bot looked broken and nothing recorded why.
    if (!completion) {
      logWarn("openai.empty_completion", {
        source,
        model,
        finishReason,
        refusal: data?.choices?.[0]?.message?.refusal ?? null,
      });
    } else if ((finishReason === "length" && !options?.truncationExpected) || finishReason === "content_filter") {
      logWarn("openai.incomplete_completion", { source, model, finishReason });
    }
    // Nothing came back: that is "no answer" (silence + staff lead), never an apology to the customer.
    const raw = completion || "REFER";

    const usage = data?.usage ?? {};
    recordCounter("openai.fallback_success_total", 1, { model, source });
    recordAiUsage({ model, source, usage: { prompt_tokens: usage.prompt_tokens ?? 0, completion_tokens: usage.completion_tokens ?? 0,
      cached_tokens: usage.prompt_tokens_details?.cached_tokens ?? 0 } });
    logInfo("openai.fallback_success", {
      source,
      model,
      durationMs: Date.now() - startedAt,
      usage: {
        prompt_tokens: usage.prompt_tokens ?? 0,
        completion_tokens: usage.completion_tokens ?? 0,
        total_tokens: usage.total_tokens ?? 0,
      },
    });

    return {
      text: fixMojibake(raw),
      usage: {
        prompt_tokens: usage.prompt_tokens ?? 0,
        completion_tokens: usage.completion_tokens ?? 0,
        total_tokens: usage.total_tokens ?? 0,
      },
    };
  } catch (error) {
    // A 400 on a request that carried the cache parameters: the provider may have stopped accepting
    // them. Say so once and repeat the call without them (a 400 for any other reason fails again at once).
    if (retention && error instanceof UpstreamHttpError && error.status === 400) {
      if (/prompt_cache/i.test(error.bodySnippet || "")) promptCacheRefused = true;
      logWarn("openai.prompt_cache_retry_without", { source, model, refused: promptCacheRefused });
      return askOpenAIChatParts(parts, { ...options, withoutPromptCache: true });
    }
    const classification = classifyError(error);
    const failureKind = aiFailureKind(error);
    recordCounter("openai.fallback_failures_total", 1, {
      model,
      source,
      category: classification.category,
    });
    if (
      classification.category === "rate_limited" &&
      failureKind !== "credits_exhausted" &&
      model !== "gpt-4o-mini" &&
      !options?.alternateModelAttempted
    ) {
      logInfo("openai.falling_back_to_model", {
        source,
        model,
        fallbackModel: "gpt-4o-mini",
      });
      const alternate = await askOpenAIChatParts(parts, {
        ...options,
        model: "gpt-4o-mini",
        alternateModelAttempted: true,
      });
      if (alternate) return alternate;
    }
    logError("openai.fallback_failed", {
      source,
      model,
      failure_kind: failureKind,
      // The provider's own code ("insufficient_quota"): the exact cause, not just "returned 429".
      error_code: aiErrorCode(error),
      environment: aiEnvironment(),
      message: error instanceof Error ? error.message : String(error),
    });
    void reportAiOutage(failureKind);
    options?.onFailure?.({
      kind: failureKind,
      code: aiErrorCode(error),
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
