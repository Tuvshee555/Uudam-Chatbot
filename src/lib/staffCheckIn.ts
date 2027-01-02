/**
 * A text staff send by hand to many customers («did you choose your trip?», «our chat is busy, call us») is a nudge, not
 * a take-over. Switching the bot off for it left every customer who then said yes unanswered (owner, 2026-12-18). A
 * message is one when the same words (numbers and punctuation aside) went to at least two other customers and it speaks
 * of no booking; anything else a consultant writes still takes the conversation over.
 * A link alone answers one customer, however long its address, so links do not count towards the length.
 * «Захиалгат галт тэрэг» (a charter train) is an offer, not a booking, and the picture sent with the text is part of it: an
 * offer sent to 17 people on 2026-12-31 silenced the bot for every one of them.
 */
import { logWarn } from "./observability";

const MIN_LETTERS = 60;
const OTHER_CUSTOMERS = 2;
/** A repeated text about money or papers is a consultant handling a booking. */
const BOOKING_WORDS = /данс|гэрээ|паспорт|урьдчилгаа|төлбөр|захиалг(?!ат(?!ай))|гүйлгээ|хуулга|(?<!\p{L})qr(?!\p{L})/iu;
/** A picture sent this close to a check-in is part of it. */
const SAME_SENDING_MS = 2 * 60 * 1000;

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

type ChatLine = { text: string; at: number; /** Written by the customer. */ customer?: boolean };

/**
 * Is this staff message a check-in, or the picture that went with one among `lines`? A picture or a voice note sent after
 * the customer answered the check-in is a consultant's own reply.
 */
export async function isCheckInLine(senderId: string, line: ChatLine, lines: ChatLine[]): Promise<boolean> {
  if (line.text.trim()) return isStaffCheckIn(senderId, line.text);
  for (const other of lines) {
    if (other.customer || lines.some((said) => said.customer && said.at > Math.min(other.at, line.at) && said.at < Math.max(other.at, line.at))) continue;
    if (other.text.trim() && Math.abs(other.at - line.at) <= SAME_SENDING_MS && await isStaffCheckIn(senderId, other.text)) return true;
  }
  return false;
}

/** What staff and the customer wrote, newest first. */
export async function chatLines(senderId: string): Promise<ChatLine[]> {
  const { queryNeon } = await import("./neonDb");
  const rows = (await queryNeon<{ text: string; at: string; role: string }>(
    "SELECT text, created_at AS at, role FROM travel_conversations WHERE sender_id=$1 AND role IN ('staff','user') ORDER BY created_at DESC LIMIT 200", [senderId],
  ).catch(() => null))?.rows ?? [];
  return rows.map((row) => ({ text: String(row.text ?? ""), at: Date.parse(String(row.at)), customer: row.role === "user" }));
}

/**
 * Was this chat taken from the bot by nothing but a check-in? The first two people a text goes to cannot be told from a
 * personal reply until the third gets it, so they are given back when they next write. Any other staff message keeps it.
 */
export async function heldByCheckInOnly(senderId: string): Promise<boolean> {
  const lines = await chatLines(senderId);
  const staff = lines.filter((line) => !line.customer);
  if (!staff.some((line) => line.text.trim())) return false;
  for (const line of staff) if (!(await isCheckInLine(senderId, line, lines))) return false;
  return true;
}
