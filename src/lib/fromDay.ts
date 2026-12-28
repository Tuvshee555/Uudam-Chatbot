import { readableSpelling } from "./customerSpelling";

/**
 * «1/5-с», «1/5-s», «1 сарын 5-с»: "from the 5th" typed short. The date rules know only the whole ending («1/5-аас»), so
 * the short one got silence (Instagram, 2026-12-27). It is written out before anything reads the message.
 */
const SHORT_FROM_DAY = /(?<![\d./-])((?:\d{1,2}\s*\/\s*|\d{1,2}\s*(?:-?\s*[рr])?\s*(?:сарын|sari{1,2}n)\s*)(?:3[01]|[12]\d|0?[1-9]))\s?-?\s?[сs](?![\p{L}\p{N}/-])/giu;

/** «bn uu», «бн уу», «bn u»: «bnu» in two words. The rules know the one word; «1.4 bn uu» got silence where «1.4 bnu» lists that day. */
const LATIN_IS_THERE = /(?<![\p{L}\p{N}])bn\s+u{1,2}(?![\p{L}\p{N}])/giu;
const CYRILLIC_IS_THERE = /(?<![\p{L}\p{N}])бн\s+у{1,2}(?![\p{L}\p{N}])/giu;

export const fromDayWrittenOut = (text: string): string => text.replace(SHORT_FROM_DAY, "$1-аас");
/** The customer's short spellings, written the way the rules read them. */
export const shortWordsWrittenOut = (text: string): string => fromDayWrittenOut(readableSpelling(text)).replace(LATIN_IS_THERE, "bnu").replace(CYRILLIC_IS_THERE, "бну");
/** The conversation so far with the customer's own messages read the same way as the one just sent. */
export const readableHistory = <T extends { role: string; text: string }>(history: T[]): T[] =>
  history.map((message) => message.role === "user" ? { ...message, text: shortWordsWrittenOut(message.text) } : message);
