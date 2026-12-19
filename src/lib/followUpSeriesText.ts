/**
 * The wording of the follow-up series (followUpSeries.ts), in one place with no imports. The owner may reword these.
 * Keep each short, plain and factless (no trip name, price or date), with at most one emoji and no list or button:
 * they should read as a person wrote them. `{hi}` is the greeting, `{phone}` the first contact number.
 */

/** Opens message 1 when the bot's own next question (nextQuestion.ts) follows on the next line. No emoji: the question carries one. */
export const SERIES_QUESTION_LEADS: readonly string[] = [
  "{hi}, мэдээллийг үзэж амжсан уу?",
  "{hi}. Аяллын мэдээллийг үзсэн үү?",
  "{hi}, илгээсэн мэдээлэл хэрэг болсон уу?",
];

/** Message 1 after an answer that left no question of its own to ask. */
export const SERIES_GENERIC: readonly string[] = [
  "{hi}, илгээсэн мэдээллийг үзэж амжсан уу? Асуух зүйл байвал бичээрэй.",
  "{hi}. Аяллын мэдээлэл таалагдсан уу? Өөр асуух зүйл байвал чөлөөтэй бичээрэй.",
  "{hi}, мэдээллийг үзсэн үү? Тодруулах зүйл байвал бичээрэй 😊",
];

/** Message 1 after a consultant sent a link. */
export const SERIES_AFTER_LINK: readonly string[] = [
  "{hi}, илгээсэн холбоосоор аяллын мэдээллийг үзэж амжсан уу? Асуух зүйл байвал бичээрэй.",
  "{hi}. Дээр илгээсэн аяллын мэдээллийг үзсэн үү? Тодруулах зүйл байвал бичээрэй.",
  "{hi}, илгээсэн аяллаас сонирхсон нь байна уу? Асуух зүйл байвал бичээрэй 😊",
];

/**
 * Message 1 after a consultant's «we are busy, call us» or pasted check-in stood in for an answer: the customer's question
 * was never answered. If they write it again, the bot answers.
 */
export const SERIES_AFTER_NO_ANSWER: readonly string[] = [
  "{hi}, чатаар хариулж амжаагүйд уучлаарай. Асуултаа дахин бичвэл хариулъя, эсвэл дугаараа үлдээвэл манай зөвлөх залгана.",
  "{hi}. Түрүүн завгүй байж хариулж чадаагүйд уучлаарай. Та асуултаа дахин бичээрэй, эсвэл дугаараа үлдээвэл бид залгая 🙏",
];

/** Message 1 after the bot's own «which trip?» went unanswered: no trip information has been sent yet. */
export const SERIES_ASK_AGAIN: readonly string[] = [
  "{hi}, та аль чиглэлд, хэзээ аялахаар төлөвлөж байгаагаа бичээрэй, тохирох аяллуудыг илгээе.",
  "{hi}. Та ямар аялал сонирхож байгаа вэ? Чиглэл, сараа бичвэл тохирох аяллуудыг илгээнэ 😊",
];

/** Message 1 after the bot sent a list of trips and nobody picked one: about that list, not «which direction?» again. */
export const SERIES_AFTER_LIST: readonly string[] = [
  "{hi}, илгээсэн аяллуудаас сонирхсон нь байна уу? Нэр эсвэл дугаарыг нь бичвэл дэлгэрэнгүйг илгээе 😊",
  "{hi}. Дээрх аяллуудаас аль нь таалагдсан бэ? Нэр эсвэл дугаарыг нь бичээрэй, дэлгэрэнгүйг нь илгээнэ.",
];

/** Message 1 after the bot answered and a consultant then asked the customer something of their own («when? how many of you?»). */
export const SERIES_AFTER_STAFF_QUESTION: readonly string[] = [
  "{hi}, дээрх асуултад хариулбал танд тохирох мэдээллийг илгээе. Эсвэл дугаараа үлдээвэл бид залгая 🙏",
  "{hi}. Дээрх асуултын хариуг бичвэл тохирох мэдээллийг илгээнэ, эсвэл дугаараа үлдээвэл манай зөвлөх залгана.",
];

/** Message 2: the phone. */
export const SERIES_PHONE: readonly string[] = [
  "Утсаар ярих нь амар бол дугаараа үлдээгээрэй, манай зөвлөх залгаад дэлгэрэнгүй тайлбарлаж өгнө. Эсвэл {phone} дугаарт залгаарай.",
  "{hi}, дэлгэрэнгүйг утсаар тайлбарлаж өгч болно. Дугаараа үлдээвэл манай зөвлөх залгана, эсвэл та {phone} дугаарт залгаарай.",
  "Асуух зүйл байвал {phone} дугаарт залгаарай. Дугаараа үлдээвэл бид өөрсдөө залгая 🙏",
];
/** Message 2 when no contact number is set. */
export const SERIES_PHONE_NO_NUMBER: readonly string[] = [
  "Утсаар ярих нь амар бол дугаараа үлдээгээрэй, манай зөвлөх залгаад дэлгэрэнгүй тайлбарлаж өгнө.",
  "{hi}, дэлгэрэнгүйг утсаар тайлбарлаж өгч болно. Дугаараа үлдээвэл манай зөвлөх залгана.",
];

/** Message 3, the last one. */
export const SERIES_FINAL: readonly string[] = [
  "{hi}. Та аяллаа сонгосон уу? Асуух зүйл байвал бичээрэй, эсвэл {phone} дугаарт залгаарай.",
  "{hi}, аяллаа сонгож амжсан уу? Туслах зүйл байвал бичээрэй. Манай утас: {phone}",
  "{hi}. Та аль аяллаар явахаа шийдсэн үү? Дэлгэрэнгүй мэдээлэл авах бол дугаараа үлдээх эсвэл {phone} дугаарт холбогдоорой.",
];
export const SERIES_FINAL_NO_NUMBER: readonly string[] = [
  "{hi}. Та аяллаа сонгосон уу? Асуух зүйл байвал бичээрэй.",
  "{hi}, аяллаа сонгож амжсан уу? Туслах зүйл байвал бичээрэй.",
];

/** The greeting for the hour in Ulaanbaatar; every other wording keeps the plain one. */
export function seriesGreeting(ulaanbaatarHour: number, plain: boolean): string {
  if (plain) return "Сайн байна уу";
  if (ulaanbaatarHour < 12) return "Өглөөний мэнд";
  if (ulaanbaatarHour < 18) return "Өдрийн мэнд";
  return "Оройн мэнд";
}
