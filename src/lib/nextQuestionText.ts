/**
 * The wording of the bot's next questions (nextQuestion.ts) in one place, with no imports, so any
 * module can recognise them. The owner may reword these; keep each short, factless (no trip name,
 * price or date) and ending in a question or a clear ask.
 */
export const NEXT_QUESTION_DESTINATION = "Ямар чиглэлд, хэдэн сард явах вэ? 😊";
/** The same ask when the customer already said when. */
export const NEXT_QUESTION_WHERE = "Ямар чиглэлд явах вэ? 😊";
export const NEXT_QUESTION_WHEN = "Хэдэн сард явах вэ? 😊";
export const NEXT_QUESTION_PICK = "Аль нь таалагдаж байна вэ? Дугаарыг нь бичээрэй 😊";
/** The same ask under a list without numbers (informational alternatives). */
export const NEXT_QUESTION_PICK_UNNUMBERED = "Аль нь таалагдаж байна вэ? 😊";
export const NEXT_QUESTION_DATE = "Аль өдөр нь танд тохирох вэ?";
export const NEXT_QUESTION_PARTY = "Хэдэн хүн явах вэ? Хүүхэд байвал насыг нь бичээрэй 😊";
export const NEXT_QUESTION_BUDGET = "Нэг хүний төсөв ойролцоогоор хэд вэ?";
export const NEXT_QUESTION_NEXT_STEP = "Захиалах бол утасны дугаараа бичээрэй, зөвлөх залгана 😊";
/**
 * The programme offer of the follow-up messages removed on 2026-12-22. Never sent any more; stored conversations still
 * end with it, so a "тийм" / "за" under it stays the «Хөтөлбөр үзэх» button (programOffer.ts).
 */
export const NEXT_QUESTION_PROGRAM = "Хөтөлбөрийг нь авах уу? 😊";
/**
 * The phone ask added beside a trip answer's own question (owner, 2026-11-14: "the client wants the bot to ask
 * more questions, and wants numbers most: how many are going, which direction"). With the party unknown, one line
 * asks both.
 */
export const PHONE_INVITE = "Утасны дугаараа бичээрэй, зөвлөх залгана 😊";
export const PARTY_AND_PHONE_INVITE = "Хэдэн хүн явах вэ? Утасны дугаараа бичээрэй, зөвлөх залгана 😊";
/**
 * The same asks as worded until 2026-12-12 (about 90 characters under nearly every answer: "feels like reading a
 * book" on a phone). Stored conversations still end with them, so they stay recognised.
 */
const FORMER_WORDINGS: readonly string[] = [
  "Захиалах бол утасны дугаараа үлдээгээрэй, манай аяллын зөвлөх тантай холбогдоно 😊",
  "Дэлгэрэнгүй мэдээлэл авах бол утасны дугаараа үлдээгээрэй, манай аяллын зөвлөх тантай холбогдоно 😊",
  "Хэдэн хүн явахаа бичээд утасны дугаараа үлдээгээрэй, манай аяллын зөвлөх тантай холбогдоно 😊",
  "Ямар чиглэлд, хэдэн сард аялахаар төлөвлөж байна вэ? 😊",
  "Хэдэн сард аялахаар төлөвлөж байна вэ? 😊",
  "Эдгээрээс аль нь танд илүү таалагдаж байна вэ? Дугаараар нь бичихэд болно 😊",
  "Эдгээрээс аль нь танд илүү таалагдаж байна вэ? 😊",
  "Нэг хүнд ойролцоогоор ямар төсөв төлөвлөж байна вэ?",
];
/** The line that introduces a website link. */
export const TRIP_WEB_LINE = "Зураг, хөтөлбөр:";
export const ALL_TRIPS_WEB_LINE = "Бүх аялал:";

/** The programme offer, now and as worded until 2026-12-12. */
const PROGRAM_OFFERS = [NEXT_QUESTION_PROGRAM, "Аяллын дэлгэрэнгүй хөтөлбөрийг авах уу? 😊"];

export const NEXT_QUESTION_TEXTS: readonly string[] = [NEXT_QUESTION_DESTINATION, NEXT_QUESTION_WHERE, NEXT_QUESTION_WHEN, NEXT_QUESTION_PICK,
  NEXT_QUESTION_PICK_UNNUMBERED, NEXT_QUESTION_DATE, NEXT_QUESTION_PARTY, NEXT_QUESTION_BUDGET, NEXT_QUESTION_NEXT_STEP,
  // The longer one first: withoutNextQuestion cuts a whole line, not its tail.
  ...PROGRAM_OFFERS, PARTY_AND_PHONE_INVITE, PHONE_INVITE, ...FORMER_WORDINGS];

/** The last line of a message is the programme offer (with or without its emoji). */
export function endsWithProgramOffer(text: string | null | undefined): boolean {
  const last = String(text || "").trim().split("\n").at(-1)?.trim() ?? "";
  return PROGRAM_OFFERS.some((offer) => last === offer || last === withoutEmoji(offer));
}

const withoutEmoji = (text: string) => text.replace(/\s*\p{Extended_Pictographic}️?\s*$/u, "");

/**
 * The bot's message without a next question added at its end. These are open questions ("how many
 * people?"): an "ok" under one is not its answer, so the need gate reads the answer before it.
 */
export function withoutNextQuestion(text: string): string {
  let value = (text || "").trimEnd();
  // A reply may end with two (its question, then the phone ask): both go.
  for (let round = 0; round < 2; round += 1) {
    const before = value;
    for (const question of NEXT_QUESTION_TEXTS) {
      const form = [question, withoutEmoji(question)].find((candidate) => value.endsWith(candidate));
      if (form) { value = value.slice(0, value.length - form.length).trimEnd(); break; }
    }
    if (value === before) break;
  }
  return value;
}
