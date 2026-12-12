/**
 * When the next follow-up or get-started message can go out (followUp.ts, getStartedNudge.ts), kept on
 * the shared notepad. Customers' "seen" receipts reach the webhook all day; with this note they can
 * still set off a message that is due, and otherwise leave the database asleep.
 */
import { getBrand } from "./brand";
import { notePrefix, notes, notesConfigured } from "./sharedNotes";
import { getTravelBotSettings } from "./travelDb";

const key = () => `${notePrefix()}${getBrand().key}:nudge-due`;

/** A customer was just armed. An earlier time already noted stays: the sweep notes the next one. */
export async function noteNudgeArmed(delayMinutes: (extra: Record<string, unknown>) => number): Promise<void> {
  if (!notesConfigured()) return;
  const extra = ((await getTravelBotSettings().catch(() => null))?.extra ?? {}) as Record<string, unknown>;
  await notes([["SET", key(), Date.now() + delayMinutes(extra) * 60_000, "NX"]]);
}

/** True when a sweep is worth running; also when the notepad cannot say. */
export async function nudgeIsDue(now = Date.now()): Promise<boolean> {
  const read = await notes([["GET", key()]]);
  if (!read) return true;
  if (read[0] == null) return false;
  const due = Number(read[0]);
  return !Number.isFinite(due) || due <= now;
}

export async function clearNudgeDue(): Promise<void> {
  await notes([["DEL", key()]]);
}

export async function setNudgeDue(at: number): Promise<void> {
  await notes([["SET", key(), Math.round(at)]]);
}
