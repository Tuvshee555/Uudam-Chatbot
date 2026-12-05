/**
 * The questions a new trip's card needs answered by the admin before it is saved, asked at once in one dialog — the way
 * the owner wants the assistant to work ("ask like Claude", 2026-12-05).
 *
 * Why: a New Year file with no departure date, a header saying 9 days over an 8-day program, a child price with no age
 * and no infant price was turned straight into a card. The gaps sat on it as small notes, and Claude had to ask the
 * owner the four questions itself. Now the reader's card comes with the same four: the dates, which length is right,
 * the child's age band and the infant fare, and whether to publish or keep a draft. Each answer is sent back to that
 * card as a revision; the publish choice is the card's own save button, pressed for him.
 *
 * Only what the file cannot answer is asked; nothing is asked when the card has it. Pure: no model, no network.
 */
import type { AskDialogOption, AskDialogQuestion } from "./assistantBrain";
import { checkDuration, departureDays, itineraryOf } from "./tripReview";
import { itineraryEndsInUlaanbaatar, itineraryStartsInUlaanbaatar } from "./tripItineraryBoundaries";
import { isTransitDay } from "./tripTransitDays";

/** The dialog question whose answer is the card's save (publish or draft), never sent to the reviser. */
export const SAVE_QUESTION_ID = "save";
export type SaveChoice = "publish" | "draft";

type Row = Record<string, unknown>;
type ProposalLike = { actions?: Array<{ action?: string; trip_id?: string; fields?: Row }> };

const record = (value: unknown): Row => (value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {});
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const isNewTrip = (action: { action?: string; trip_id?: string }) => String(action.action || "").toLowerCase() === "upsert" && !action.trip_id;

function ymd(date: Date): string {
  return date.toISOString().slice(0, 10);
}
const short = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
const addDays = (day: string, count: number) => ymd(new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000));

/** Every departure day the card already holds: its dates and its price rows' dates. */
function cardDays(fields: Row, now: Date): string[] {
  const fromDates = departureDays(fields.departure_dates, now).days;
  const fromRows = list(record(fields.extra).price_groups).flatMap((group) => departureDays(record(group).dates, now).days);
  return [...new Set([...fromDates, ...fromRows])];
}

/** The trip's door-to-door length in days, as the card states it (or its program's day count). */
function tripLength(fields: Row): number {
  // A program from Ulaanbaatar back to Ulaanbaatar is the whole trip: its day count beats a header's slip.
  const days = itineraryOf(fields);
  if (days.length && (itineraryStartsInUlaanbaatar(days[0]) || isTransitDay(days[0])) && (itineraryEndsInUlaanbaatar(days[days.length - 1]) || isTransitDay(days[days.length - 1]))) return days.length;
  const stated = Number(/(\d+)\s*өдөр/iu.exec(text(fields.duration_text))?.[1]);
  return Number.isFinite(stated) && stated > 0 ? stated : itineraryOf(fields).length;
}

/** The New Year departures to offer: Dec 27–30 of the coming year-end. Only for a trip that names New Year. */
function newYearDays(now: Date): string[] {
  const year = now.getUTCMonth() === 11 && now.getUTCDate() > 30 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
  return [27, 28, 29, 30].map((day) => `${year}-12-${String(day).padStart(2, "0")}`).filter((day) => day >= ymd(now));
}

function datesQuestion(name: string, fields: Row, now: Date): AskDialogQuestion {
  const length = tripLength(fields);
  const newYear = /шинэ\s*жил/iu.test(`${name} ${text(fields.notes)}`);
  const offered: AskDialogOption[] = newYear
    ? newYearDays(now).map((day, index) => ({
      label: short(day),
      description: length > 1 ? `${short(day)}-нд Улаанбаатараас гарч ${short(addDays(day, length - 1))}-нд ирнэ (${length} өдөр).` : `${short(day)}-нд гарна.`,
      ...(index === 0 ? { recommended: true } : {}),
      answer: `Гарах өдөр: ${short(day)}.`,
    }))
    : [];
  return {
    id: "dates",
    header: "Огноо",
    text: `«${name}» файлд гарах өдөр бичигдээгүй. Улаанбаатараас хэдэнд гарах вэ?`,
    options: [...offered, {
      label: "Одоохондоо тодорхойгүй",
      description: "Огноогүй тул ноорог болж хадгалагдана; огноо тодорсны дараа нэмнэ.",
      answer: "Гарах өдөр одоохондоо тодорхойгүй — огноо нэмэхгүй.",
    }],
    custom_label: "Гарах өдөр",
    custom_placeholder: "ж: 12/27, 1/3",
  };
}

function durationQuestion(fields: Row): AskDialogQuestion | null {
  const check = checkDuration(fields);
  if (check.kind !== "mismatch") return null;
  const days = itineraryOf(fields);
  const program = days.filter((day) => !isTransitDay(day));
  // A program that runs from Ulaanbaatar back to Ulaanbaatar is the whole trip: its own count is right and the header's
  // number is the slip (the 2026-12-05 file). A program that skips its free days ("3 of 8 written") keeps the file's length.
  const whole = itineraryStartsInUlaanbaatar(days[0]) && itineraryEndsInUlaanbaatar(days[days.length - 1])
    || (days.length > 0 && isTransitDay(days[0]) && isTransitDay(days[days.length - 1]));
  const byProgram: AskDialogOption = {
    label: `${check.byProgram} (хөтөлбөрөөр)`,
    description: `Өдөр тутмын хөтөлбөрт ${days.length} өдөр бичигдсэн; толгойн «${check.written}» алдаа.`,
    answer: `Хугацаа: ${check.byProgram} (хөтөлбөрөөр).`,
  };
  const byFile: AskDialogOption = {
    label: `${check.written} (файлаар)`,
    description: `Файлын толгойд бичсэнээр; хөтөлбөрт ${program.length} өдөр байгаа тул дутуу өдрийг «Өөр» дээр бичнэ үү.`,
    answer: `Хугацаа: ${check.written} (файлаар).`,
  };
  return {
    id: "duration",
    header: "Хугацаа",
    text: `Файлд «${check.written}» гэж бичсэн ч хөтөлбөрт ${days.length} өдөр байна. Аль нь зөв бэ?`,
    options: whole ? [{ ...byProgram, recommended: true }, byFile] : [{ ...byFile, recommended: true }, byProgram],
  };
}

const positive = (value: unknown) => typeof value === "number" && value > 0;

/** True when the card holds an adult fare anywhere: the trip's own price or a price row's. */
function hasAdultFare(fields: Row): boolean {
  if (positive(fields.adult_price) || positive(fields.price)) return true;
  return list(record(fields.extra).price_groups).some((group) => {
    const row = record(group);
    return positive(row.adult_price) || positive(row.price) || positive(record(row.adult_price_range).min)
      || list(row.passenger_prices).some((tier) => positive(record(tier).price) && !/хүүхэд|нярай|child|infant/iu.test(text(record(tier).label)));
  });
}

/**
 * A file with no fare at all (a program sheet, 2026-12-05 Shanghai): the card was offered for publishing with «үнэ
 * оруулаагүй» as a small note and the dialog asked only dates and the infant fare. The fares are asked first, in one
 * answer: adult, child with its ages, infant.
 */
function priceQuestion(name: string): AskDialogQuestion {
  return {
    id: "price",
    header: "Үнэ",
    text: `«${name}» файлд үнэ бичигдээгүй. Том хүн, хүүхдийн үнэ хэд вэ?`,
    options: [{
      label: "Одоохондоо тодорхойгүй",
      description: "Үнэгүй тул сайтад үнэ гарахгүй, бот үнийн асуултыг ажилтанд шилжүүлнэ; үнэ тодорсны дараа нэмнэ.",
      answer: "Үнэ одоохондоо тодорхойгүй — үнэ оруулахгүй.",
    }],
    custom_label: "Том хүн, хүүхэд, нярай",
    custom_placeholder: "ж: том хүн 2,590,000₮, хүүхэд 2-11 нас 2,290,000₮",
  };
}

const AGE_DIGIT = /\d/;
const NO_BED = /ор\s*эзлэх(?:гүй)?|оргүй|ор\s*авахгүй/iu;

function childQuestion(fields: Row): AskDialogQuestion | null {
  const extra = record(fields.extra);
  const ages = record(extra.age_rules);
  const childPrice = typeof fields.child_price === "number" && fields.child_price > 0 ? fields.child_price : null;
  const childAge = text(ages.child);
  const tiers = list(extra.price_groups).flatMap((group) => list(record(group).passenger_prices)).map(record);
  const childTierAged = tiers.some((tier) => !/нярай|infant/iu.test(text(tier.label)) && AGE_DIGIT.test(text(tier.age_range)));
  const childMissing = childPrice !== null && !AGE_DIGIT.test(childAge) && !childTierAged;
  const infantPriced = typeof fields.infant_price === "number"
    || list(extra.child_rules).some((rule) => /нярай|infant/iu.test(text(record(rule).label)) && typeof record(rule).price === "number")
    || tiers.some((tier) => /нярай|infant/iu.test(text(tier.label)) && typeof tier.price === "number");
  if (!childMissing && infantPriced) return null;
  const everything = JSON.stringify([childAge, tiers.map((tier) => tier.label), extra.important_notes, fields.notes]);
  const bed = NO_BED.test(everything) ? ", ор эзлэхгүй" : "";
  const price = childPrice !== null ? `${childPrice.toLocaleString("en-US")}₮` : "";
  if (childMissing) {
    return {
      id: "child",
      header: "Хүүхэд/нярай",
      text: `Хүүхдийн үнэ ${price}${bed ? " (ор эзлэхгүй)" : ""} — файлд нас бичигдээгүй${infantPriced ? "" : ", нярайн үнэ ч алга"}. Сайтад юу гэж бичих вэ?`,
      options: [
        { label: `Хүүхэд 2-11${infantPriced ? "" : ", нярай асуух"}`, recommended: true,
          description: `Хүүхэд 2-11 нас${bed}${infantPriced ? "." : "; нярайн үнэ хоосон — бот «тодруулж мэдээлэл аваарай» гэж холбогдох товч өгнө."}`,
          answer: `Хүүхэд 2-11 нас${bed} ${price}.${infantPriced ? "" : " Нярайн үнэ файлд алга — хоосон үлдээ."}`.trim() },
        { label: `Хүүхэд 3-11${infantPriced ? "" : ", нярай үнэгүй"}`,
          description: `Хүүхэд 3-11 нас${bed}${infantPriced ? "." : "; 0-2 настай нярай үнэгүй."}`,
          answer: `Хүүхэд 3-11 нас${bed} ${price}.${infantPriced ? "" : " Нярай 0-2 нас үнэгүй."}`.trim() },
        { label: "Нас бичихгүй",
          description: `Хүүхдийн мөр нас заалгүй үлдэнэ${infantPriced ? "" : "; нярайн мөр гарахгүй"}.`,
          answer: `Хүүхдийн насыг бичихгүй${infantPriced ? "" : ", нярайн үнийг хоосон"} үлдээ.` },
      ],
      custom_label: "Хүүхэд, нярай",
      custom_placeholder: "ж: хүүхэд 4-11 нас, нярай 390,000₮",
    };
  }
  return {
    id: "child",
    header: "Нярай",
    text: "Файлд нярайн үнэ алга. Сайтад юу гэж бичих вэ?",
    options: [
      { label: "Нярай асуух", recommended: true, description: "Нярайн үнэ хоосон — бот «тодруулж мэдээлэл аваарай» гэж холбогдох товч өгнө.", answer: "Нярайн үнэ файлд алга — хоосон үлдээ." },
      { label: "Нярай үнэгүй", description: "0-2 настай нярай үнэгүй явна.", answer: "Нярай 0-2 нас үнэгүй." },
    ],
    custom_label: "Нярайн үнэ",
    custom_placeholder: "ж: 390,000₮",
  };
}

const SAVE_QUESTION: AskDialogQuestion = {
  id: SAVE_QUESTION_ID,
  header: "Нийтлэх",
  text: "Хариултаар картыг засаад шууд нийтлэх үү, ноорог болгож шалгах уу?",
  options: [
    { label: "Нийтлэх", recommended: true, description: "Сайт болон чатботод шууд гарна (картад засах зүйл үлдвэл нийтлэхгүй, хэлнэ).", answer: "publish" },
    { label: "Ноорог", description: "Хадгалагдана, сайтад гарахгүй; та шалгаад нийтэлнэ.", answer: "draft" },
  ],
  no_custom: true,
};

/**
 * The dialog for a card holding ONE new trip: the questions its file left open, then publish or draft. Empty when the
 * card has every answer (or holds several trips or none).
 */
export function newTripQuestions(proposal: ProposalLike, now = new Date()): AskDialogQuestion[] {
  const created = list(proposal.actions).filter((action) => isNewTrip(action as { action?: string; trip_id?: string }));
  if (created.length !== 1) return [];
  const fields = record((created[0] as { fields?: unknown }).fields);
  const name = text(fields.route_name) || "Шинэ аялал";
  const priced = hasAdultFare(fields);
  const questions = [
    cardDays(fields, now).length ? null : datesQuestion(name, fields, now),
    durationQuestion(fields),
    // With no fare at all, the price answer carries the child and infant fares too: no separate infant question.
    priced ? null : priceQuestion(name),
    priced ? childQuestion(fields) : null,
  ].filter((question): question is AskDialogQuestion => question !== null);
  return questions.length ? [...questions, SAVE_QUESTION] : [];
}

/** The dialog's one-line opener. */
export function newTripQuestionsIntro(questions: AskDialogQuestion[]): string {
  const open = questions.filter((question) => question.id !== SAVE_QUESTION_ID).length;
  return `Хадгалахаас өмнө ${open} зүйлийг тодруулъя — файлд бичигдээгүй эсвэл зөрсөн байна. Хариулсны дараа картыг засаад сонгосноор хадгална.`;
}

/** The save choice picked in a dialog's «Нийтлэх» question, or null. */
export function saveChoiceOf(answer: string | undefined): SaveChoice | null {
  return answer === "publish" || answer === "draft" ? answer : null;
}
