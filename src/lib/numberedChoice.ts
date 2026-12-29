/**
 * "2", "2.", "2)", "2-р", "2. <trip name, cut off>..." — the customer picking an
 * option from a numbered list. Deliberately NOT "2 том хүн 2 хүүхэд" or
 * "1 сард": a number followed by words is a passenger count or a month, and
 * reading it as "option 2" answered with the wrong trip (replayed from real
 * 2026-09-15 / 09-16 chats).
 */
export function parseNumberedChoice(text: string): { index: number; namePrefix: string } | null {
  const ordinal = /^\s*(\d{1,2})\s*-?\s*(?:р|дугаар|дахь|dahi)(?:\s+(?:нь|аялал|маршрут|хувилбар|сонголт|marshrut|ni))?\s*[.!?]?\s*$/iu.exec(text);
  if (ordinal) return { index: Number(ordinal[1]) - 1, namePrefix: "" };
  const numbered = /^\s*(\d{1,2})\s*(?:[.)]\s*([\s\S]*))?$/u.exec(text);
  // «2.6-2.12 -ны аялал» is two dates, not row 2 of a list: a dotted date closed by another date, a day word or a head count.
  if (!numbered || /^\s*\d{1,2}\.\d{1,2}\s*(?:[-–—]|\s*(?:ны|ний|нд|nd|nii|д|d|өдөр|өдрийн|udur|odor)(?!\p{L})|\s+\d{1,2}\s*(?:том|хүн|tom|hun)|\s*(?:яв|гар|ирэ|буц|yav|yvaa?d|gar|irh|ireh|buts))/u.test(text)) return null;
  const namePrefix = (numbered[2] || "").replace(/(?:\.\.\.|…)\s*$/u, "").trim();
  return { index: Number(numbered[1]) - 1, namePrefix };
}
