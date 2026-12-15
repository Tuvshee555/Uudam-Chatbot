/**
 * A question the staff saved an answer to (admin: Settings → «Түгээмэл асуулт»), asked in the same words: the bot
 * sends their answer word for word. No model reads it, so it costs nothing and cannot be reworded or held back.
 *
 * Why (2026-12-13): Facebook puts suggested questions as buttons on a page and its ads, so one sentence arrives letter
 * for letter from many customers. One arrived nine times in three days and was met with silence each time, while staff
 * kept typing the same answer by hand.
 *
 * Only a whole-message match counts. The same question in other words goes the ordinary way, where the saved answers
 * are part of what the model reads.
 */
import type { FAQItem } from "./businessData";

/** «Үнэ хэд вэ?» means a different thing under every trip: a saved question this short never takes a message. */
const MIN_WORDS = 4;

const comparable = (text: string) => text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function savedAnswerFor(text: string, faq: readonly FAQItem[] | undefined): string | null {
  const asked = comparable(text);
  if (!asked) return null;
  for (const item of faq || []) {
    const question = comparable(item.question || "");
    const answer = (item.answer || "").trim();
    if (answer && question === asked && question.split(" ").length >= MIN_WORDS) return answer;
  }
  return null;
}

/** Price, date, party or trip words beside the payment words: that message goes the ordinary way. */
const ALSO_ASKS = /\d|үнэ|хэд|хөтөлбөр|буудал|нислэг|хоног|(?<![a-z])(?:une|hed|hutulbur|buudal|nisleg|honog)/iu;
const LOAN_ROW = /зээл|апп|lend|pocket|storepay|zeel/iu;

/**
 * «Зээлийн апп болно биздээ», «хуваан төлөх боломжтой юу»: the staff's saved answer about paying by loan app. Asked in
 * other words than the saved question it went to the trip path, which answered with a price or a seat line (12-14).
 */
export function loanAnswerFor(text: string, signals: readonly string[], faq: readonly FAQItem[] | undefined): string | null {
  if (!signals.length || !signals.every((signal) => signal === "instalment" || signal === "app_pay") || ALSO_ASKS.test(text)) return null;
  return (faq || []).find((item) => LOAN_ROW.test(item.question || "") && (item.answer || "").trim())?.answer.trim() ?? null;
}
