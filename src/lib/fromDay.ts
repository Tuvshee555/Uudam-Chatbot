/**
 * «1/5-с», «1/5-s», «1 сарын 5-с»: "from the 5th" typed short. The date rules know only the whole ending («1/5-аас»), so
 * the short one got silence (Instagram, 2026-12-27). It is written out before anything reads the message.
 */
const SHORT_FROM_DAY = /(?<![\d./-])((?:\d{1,2}\s*\/\s*|\d{1,2}\s*(?:-?\s*[рr])?\s*(?:сарын|sari{1,2}n)\s*)(?:3[01]|[12]\d|0?[1-9]))\s?-?\s?[сs](?![\p{L}\p{N}/-])/giu;

export const fromDayWrittenOut = (text: string): string => text.replace(SHORT_FROM_DAY, "$1-аас");
