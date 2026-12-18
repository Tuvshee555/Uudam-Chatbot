/**
 * Keeps the big fixed part of the customer prompts (reply rules + trip catalogue) in Claude's one-hour cache.
 *
 * Why (measured 2026-12-13): a free-form answer reads ~17,000 tokens that are the same for every customer. Read from
 * the cache they cost $0.0017; written anew, $0.066. Such answers come 20 minutes to 3 hours apart, so four in ten
 * found the cache expired and paid the full write. A read restarts the hour, and a call with max_tokens 0 is billed
 * as that read alone (no answer is written), so one shortly before the hour is up saves forty times its price.
 *
 * The clock is the webhook's own traffic: "seen" receipts and messages arrive all day (trafficSweep.ts). Only a text
 * that is still cached is touched: an expired one is left for the next real question to write. The text kept on the
 * notepad is the same fixed part, with no customer's words in it.
 *
 * Each bot keeps its own text warm (2026-12-18). The two bots share the notepad but not the text: the second brand's
 * catalogue carries its own prices, so its reply prompt is a different one. With one note for both, only the bot that
 * answered last was kept warm and the other paid a full write on its next answer (61% of the reply prompt was read from
 * the cache in the five days before, where one text kept warm reads about 90%).
 *
 * The database stays asleep: touches are added up on the notepad and recorded with the next real answer.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { getBrand } from "./brand";
import { logInfo, logWarn } from "./observability";
import { notePrefix, notes, notesConfigured } from "./sharedNotes";

export type WarmPrefix = Pick<Anthropic.MessageCreateParamsNonStreaming, "model" | "system" | "messages" | "thinking" | "output_config">;
/** `at`: the last call that read or wrote the text. `used`: the last one that answered a customer. */
type LastCall = { hash: string; at: number; used: number };

const MINUTE = 60_000;
/** From 35 minutes on: the touch needs a webhook call or the scheduled job to arrive inside the window, and a missed one is a full write. */
const TOUCH_AFTER_MS = 35 * MINUTE;
/** Later than this the hour may be over before the touch arrives, and it would pay for a full write. */
const TOUCH_BEFORE_MS = 57 * MINUTE;
/**
 * No question for this long: the cache is left to expire. Twelve hours carries the text from the evening's last
 * question to the morning's first one: a night of touches costs about a third of the morning's full write.
 */
const STOP_AFTER_UNUSED_MS = 12 * 60 * MINUTE;
const BODY_SECONDS = 24 * 3600;
/**
 * The reply prompt and the which-trip prompt. Until 2026-12-18 every touch of the which-trip prompt wrote the text anew
 * (6,200 tokens at twice the input price, 25 times in a week) instead of reading it: its cached head ended in a line
 * break, which the API drops at the end of a message, so the touch never matched what the real question had cached.
 * The head no longer ends in white space (anthropicChat.ts toClaudeContent), proven with a four-call probe that day.
 */
const SOURCES = ["api.webhook", "trip_understanding"];
/** Prompts whose cached head begins with the day's date (tripUnderstanding.ts «Today: …»). */
const DATED_SOURCES: ReadonlySet<string> = new Set(["trip_understanding"]);
const ulaanbaatarDay = (at: number) => new Date(at + 8 * 3600_000).toISOString().slice(0, 10);

const key = (name: string) => `${notePrefix()}ai-warm:${name}`;
/** One note per bot: each has its own text. */
const lastKey = (source: string) => key(`last:${source}:${getBrand().key}`);
const savedBodies = new Set<string>();

/** After a real call that cached `prefix` for an hour. Returns the touched tokens not yet recorded as spend. */
export async function rememberWarmPrefix(source: string, prefix: WarmPrefix, startedAt: number): Promise<number> {
  if (!notesConfigured() || !SOURCES.includes(source)) return 0;
  const body = JSON.stringify(prefix);
  const hash = createHash("sha256").update(body).digest("hex").slice(0, 32);
  const last: LastCall = { hash, at: startedAt, used: startedAt };
  const done = await notes([
    ["GETDEL", key(`unrecorded:${source}`)],
    ["SET", lastKey(source), JSON.stringify(last), "EX", 3600],
    savedBodies.has(hash) ? ["EXPIRE", key(`body:${hash}`), BODY_SECONDS] : ["SET", key(`body:${hash}`), body, "EX", BODY_SECONDS],
  ]);
  if (done) savedBodies.add(hash);
  return Number(done?.[0]) || 0;
}

export function touchIsDue(last: LastCall, now: number): boolean {
  const age = now - last.at;
  return age >= TOUCH_AFTER_MS && age <= TOUCH_BEFORE_MS && now - last.used <= STOP_AFTER_UNUSED_MS;
}

let lastLook = 0;

/** Called on webhook traffic. Never throws. Returns how many texts were touched. */
export async function touchWarmPrefixes(send: (prefix: WarmPrefix) => Promise<{ cacheRead: number; cacheWrite: number }>, now = Date.now()): Promise<number> {
  // Receipts come in bursts; one look every few minutes is enough.
  if (!notesConfigured() || now - lastLook < 3 * MINUTE) return 0;
  lastLook = now;
  let touched = 0;
  const read = await notes(SOURCES.map((source) => ["GET", lastKey(source)]));
  for (const [index, source] of SOURCES.entries()) {
    try {
      if (!read?.[index]) continue;
      const last = JSON.parse(String(read[index])) as LastCall;
      if (!touchIsDue(last, now)) continue;
      // A text that opens with today's date is dead at midnight in Ulaanbaatar: the next question writes a new one.
      if (DATED_SOURCES.has(source) && ulaanbaatarDay(now) !== ulaanbaatarDay(last.used)) continue;
      // One bot, one instance touches it.
      const claim = await notes([["SET", key(`claim:${last.hash}:${last.at}`), 1, "NX", "EX", 1800], ["GET", key(`body:${last.hash}`)]]);
      if (!claim?.[0] || !claim[1]) continue;
      const { cacheRead, cacheWrite } = await send(JSON.parse(String(claim[1])) as WarmPrefix);
      touched += 1;
      await notes([
        // A touch that wrote found nothing to keep warm: it is not repeated. The next real question starts again.
        cacheWrite ? ["DEL", lastKey(source)] : ["SET", lastKey(source), JSON.stringify({ ...last, at: now } satisfies LastCall), "EX", 3600],
        ["INCRBY", key(`unrecorded:${source}`), cacheRead + cacheWrite],
      ]);
      logInfo("ai.cache_kept_warm", { source, cacheRead, cacheWrite, ageMinutes: Math.round((now - last.at) / MINUTE) });
      if (cacheWrite) logWarn("ai.cache_touch_wrote", { source, cacheWrite });
    } catch (error) {
      logWarn("ai.cache_touch_failed", { source, message: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
    }
  }
  return touched;
}

export function resetKeepWarmForTests(): void {
  lastLook = 0;
  savedBodies.clear();
}
