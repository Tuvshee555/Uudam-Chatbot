/**
 * «👤 Хүнтэй холбогдох» under the bot's answers (owner, 2026-12-20: the same item in the ≡ menu was found by nobody).
 *
 * Messenger shows only the LAST message's quick replies, and an answer may be followed by a link and a picture. So the
 * button is added where every message of a customer's turn leaves (messenger.ts, instagram.ts), and comes first: the row
 * scrolls sideways, and behind trip names it would be off the screen. A tap is a hand-off request (contactLabels.ts):
 * staff get a lead, the customer gets the consultants' numbers, the bot steps back.
 */
import { HUMAN_REQUEST_LABEL, isContactOperatorTap } from "./contactLabels";
import { currentInbound } from "./inboundTrace";

/** At most 20 characters, Messenger's limit for a title. */
export const HUMAN_CHIP = { title: `👤 ${HUMAN_REQUEST_LABEL}`, payload: HUMAN_REQUEST_LABEL };

/** Answers after which a person already has the conversation, or that close it. */
const WITHOUT_BUTTON = new Set(["handoff", "booked_followup", "phone_capture_confirmation", "payment_claim_deferred", "ai_outage_notice",
  "thanks_fast_path", "inactivity_goodbye"]);

/** The button while a customer's message is being answered; nothing outside a turn (scheduled messages choose for themselves). */
export function humanChips(): Array<typeof HUMAN_CHIP> {
  const turn = currentInbound();
  return turn && !WITHOUT_BUTTON.has(turn.route ?? "") ? [HUMAN_CHIP] : [];
}

type QuickReply = { content_type?: string; title?: string; payload?: string };
type OutgoingMessage = { text?: unknown; attachment?: { type?: string }; attachments?: unknown; quick_replies?: QuickReply[] };

/**
 * The message with the button first. Cards and albums get it only beside chips of their own: Meta sometimes refuses chips
 * there, and the sender's second try goes without any (tripCards/send.ts).
 */
export function offerHumanButton<T extends object>(message: T): T {
  const { text, attachment, quick_replies: chips = [] } = message as OutgoingMessage;
  const plain = typeof text === "string" || attachment?.type === "image";
  const [human] = humanChips();
  if (!human || (!plain && !chips.length) || chips.some((chip) => isContactOperatorTap(chip.payload ?? ""))) return message;
  return { ...message, quick_replies: [{ content_type: "text", ...human }, ...chips] };
}
