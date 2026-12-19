import { askOpenAIChatParts } from "./openaiFallback";
import { understandingModelName } from "./modelConfig";
import type { AskJson } from "./tripUnderstanding";
import { scheduleUnderstandingShadow } from "./understandingShadow";

const UNDERSTANDING_TIMEOUT_MS = 8_000;

/** The model call behind tripUnderstanding.ts — JSON only, deterministic. */
export function understandingModel(trace?: { requestId?: string; correlationId?: string }, options: { compare?: boolean } = {}): AskJson {
  return async (systemText, userText) => {
    const result = await askOpenAIChatParts([{ text: userText }], {
      systemText,
      jsonMode: true,
      temperature: 0,
      maxOutputTokens: 600,
      timeoutMs: UNDERSTANDING_TIMEOUT_MS,
      model: understandingModelName(),
      source: "trip_understanding",
      // On Claude the date and catalogue head (the same all day) is cached; the conversation follows it.
      // For an hour: customers write 5 to 60 minutes apart, so the five-minute cache was paid for again on
      // more than half the messages (measured 2026-12-13).
      cacheBefore: "\nConversation so far:",
      cacheTtl: "1h",
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
    });
    // A cheaper model reads the same prompt silently, after this answer is in hand (understandingShadow.ts).
    if (options.compare && result?.text) scheduleUnderstandingShadow({ system: systemText, user: userText, primary: result.text });
    return result?.text ?? null;
  };
}
