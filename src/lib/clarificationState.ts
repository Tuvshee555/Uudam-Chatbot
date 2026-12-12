/**
 * Short-lived "which trip did you mean?" state.
 *
 * When the bot asks a disambiguation question ("Таны асууж байгаа аялал 2-3
 * өөр хувилбартай байна: …"), the candidates it OFFERED must scope the
 * customer's next answer. Without this state the follow-up was matched
 * against the whole catalog plus recent turns — a distinctive trip name from
 * an older, unrelated turn could hijack the match and the bot would answer
 * about a trip it never offered (observed live: "шууд нислэгтэй" after a
 * two-<city>-trips clarification was answered with the <city> combo from
 * a stale turn).
 *
 * Redis-backed with in-memory fallback, mirroring photoOnlyState.ts.
 */

import { sharedMap } from "./processState";
import { withRedis } from "./redisState";

export type ClarificationState = {
  candidateTripIds: string[];
  /**
   * Trips of the same list that did not fit on screen («Өөр N сонголт бий»). Never numbered (a hidden row must not
   * shift «2»), but a DATE or month typed under the list is checked against them too: a date under a city's list
   * named only the shown trip leaving then, not the hidden one (2026-12-06).
   */
  hiddenTripIds?: string[];
  /**
   * Several rows answered at once («1 3» under the list), in the order answered, and the start of the bot's last message
   * after them. While that message is still the bot's last word the list stays open: «3» is row 3 of the numbered
   * pictures (not the 3rd date of the last answer), «эхнийх нь» is the first pick and «нөгөөх нь» the other one.
   */
  pickedTripIds?: string[];
  pickedReply?: string;
  createdAt: number;
};

/** The start of a bot message as {@link ClarificationState.pickedReply} keeps it. */
export function pickedReplyKey(reply: string): string {
  return reply.trim().slice(0, 160);
}

/** The trips picked at once just before, while their answers are still the bot's last word; else null. */
export function picksOnScreen(state: ClarificationState | null | undefined, lastReply: string | undefined): string[] | null {
  if (!state?.pickedTripIds?.length || !state.pickedReply || !lastReply) return null;
  return pickedReplyKey(lastReply) === state.pickedReply ? state.pickedTripIds : null;
}

// Hours, not minutes. This was 10 minutes, but Messenger customers routinely
// answer "which of these trips?" much later: one tapped their choice 35 minutes
// after the question, the bot had already forgotten what it offered and re-asked
// the same list. Stale state is harmless — an answer that fits none of the
// offered trips drops it (see routeFastPathText) — so a long window costs nothing.
const TTL_MS = 6 * 60 * 60 * 1000;
const REDIS_TTL_SEC = 6 * 60 * 60;
const memStore = sharedMap<string, ClarificationState>("clarification_state.mem");

function storeKey(senderId: string) {
  return `clarification_state:${senderId}`;
}

export async function getClarificationState(
  senderId: string,
): Promise<ClarificationState | null> {
  const redisResult = await withRedis("clarification_state.get", async (r) => {
    const raw = await r.get(storeKey(senderId));
    return raw ? (JSON.parse(raw) as ClarificationState) : null;
  });
  const state = redisResult ?? memStore.get(senderId) ?? null;
  if (!state) return null;
  if (Date.now() - state.createdAt > TTL_MS) {
    memStore.delete(senderId);
    return null;
  }
  return state;
}

export async function setClarificationState(
  senderId: string,
  candidateTripIds: string[],
  hiddenTripIds: string[] = [],
  picks?: { tripIds: string[]; afterReply: string },
): Promise<void> {
  // Up to ten rows: a list with numbered pictures shows that many (tripCards/listCovers.ts).
  const shown = candidateTripIds.slice(0, 10);
  const hidden = hiddenTripIds.filter((id) => !shown.includes(id)).slice(0, 16);
  const state: ClarificationState = {
    candidateTripIds: shown,
    ...(hidden.length ? { hiddenTripIds: hidden } : {}),
    ...(picks?.tripIds.length ? { pickedTripIds: picks.tripIds, pickedReply: pickedReplyKey(picks.afterReply) } : {}),
    createdAt: Date.now(),
  };
  const applied = await withRedis("clarification_state.set", async (r) => {
    await r.set(storeKey(senderId), JSON.stringify(state), "EX", REDIS_TTL_SEC);
    return true;
  });
  if (!applied) memStore.set(senderId, state);
}

export async function clearClarificationState(senderId: string): Promise<void> {
  await withRedis("clarification_state.clear", async (r) => {
    await r.del(storeKey(senderId));
  });
  memStore.delete(senderId);
}
