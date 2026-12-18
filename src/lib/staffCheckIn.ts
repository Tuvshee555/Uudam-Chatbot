/**
 * A text staff send by hand to many customers («did you choose your trip?», «our chat is busy, call us») is a nudge, not
 * a take-over. Switching the bot off for it left every customer who then said yes unanswered (owner, 2026-12-18). A
 * message is one when the same words (numbers and punctuation aside) went to at least two other customers and it speaks
 * of no booking; anything else a consultant writes still takes the conversation over.
 * A link alone answers one customer, however long its address, so links do not count towards the length.
 */
import { logWarn } from "./observability";

const MIN_LETTERS = 60;
const OTHER_CUSTOMERS = 2;
/** A repeated text about money or papers is a consultant handling a booking. */
const BOOKING_WORDS = /данс|гэрээ|паспорт|урьдчилгаа|төлбөр|захиалг/iu;

export const checkInKey = (text: string) => text.toLowerCase().replace(/[^\p{L}]+/gu, "");

export async function isStaffCheckIn(senderId: string, text: string): Promise<boolean> {
  const key = checkInKey(text);
  const words = checkInKey(text.replace(/https?:\/\/\S+/g, ""));
  if (words.length < MIN_LETTERS || BOOKING_WORDS.test(text)) return false;
  try {
    const { queryNeon } = await import("./neonDb");
    const sent = await queryNeon<{ who: string; said: string }>(
      `SELECT sender_id AS who, text AS said FROM travel_conversations
        WHERE role = 'staff' AND sender_id <> $1 AND sender_id NOT LIKE 'demo:%'
          AND created_at > NOW() - INTERVAL '30 days' AND length(text) >= ${MIN_LETTERS}`,
      [senderId],
    );
    return new Set((sent?.rows ?? []).filter((row) => checkInKey(row.said) === key).map((row) => row.who)).size >= OTHER_CUSTOMERS;
  } catch (error) {
    // Unreadable history: assume a person is there.
    logWarn("staff_check_in.unreadable", { message: error instanceof Error ? error.name : "unknown" });
    return false;
  }
}
