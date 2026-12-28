/**
 * Messenger shows at most 20 characters of a quick-reply title. The PAYLOAD
 * (up to 1000) carries the full label and is what the webhook reads back, so a
 * tapped "1. <long trip name>" arrives intact instead of as its first 20
 * characters plus "..." — which two different trips can share.
 */
export function quickReplyTitle(label: string): string {
  return label.length <= 20 ? label : `${label.slice(0, 19).trimEnd()}…`;
}

/** «custom_question_0»: the code Meta gives a question written in an ad. The question itself is the message's text. */
const META_QUESTION_CODE = /^[a-z0-9]+(?:_[a-z0-9]+)+$/i;

/** The words of a tapped quick reply: our own full label, or the question of an ad (its code was answered «Аль аялал вэ?»). */
export function quickReplyWords(message: { text?: unknown; quick_reply?: { payload?: unknown } } | null | undefined): string {
  const payload = typeof message?.quick_reply?.payload === "string" ? message.quick_reply.payload.trim() : "";
  const text = typeof message?.text === "string" ? message.text.trim() : "";
  return payload && text && META_QUESTION_CODE.test(payload) ? text : payload;
}
