/**
 * The optional "ask the coach" box: one click, one model call, a short spoken answer to something the card does not
 * cover ("the customer says a friend paid less", "what do I say about the weather?").
 *
 * The model sees only the card's facts (callFactsText) and is told to say "not in the system, check with a
 * consultant" for anything else. Amounts and days in the answer are then checked against those facts; one that is not
 * on the card is flagged on screen. Never called by a lookup: only by the button, behind the daily AI budget.
 */
import { aiBudgetMessage, aiBudgetState } from "../aiUsage";
import { claudeEnabled } from "../anthropicChat";
import { askOpenAIChatParts } from "../openaiFallback";

export const COACH_SOURCE = "call_assist.coach";
export const MAX_QUESTION_CHARS = 500;
const MAX_OUTPUT_TOKENS = 400;

export const COACH_SYSTEM = [
  "Чи Монголын аялал жуулчлалын компанийн утсаар ярьж буй зөвлөхийн туслах.",
  "Зөвлөх үйлчлүүлэгчтэй ярьж байх үедээ чамаас юу хэлэхээ асууна. Хариуг шууд хэлж болохоор, ярианы хэлээр, 1-3 богино өгүүлбэрээр бич.",
  "ЗӨВХӨН доорх ФАКТ хэсэгт байгаа мэдээллийг ашигла. Үнэ, огноо, суудал, виз, төлбөрийн нөхцөл зэргийг өөрөө бүү зохио.",
  "ФАКТ-д байхгүй зүйлийг асуувал «Системд мэдээлэл алга, зөвлөхөөс лавлаад хэлье» гэж хэл.",
  "Хөнгөлөлт амлаж болохгүй. Төлбөр орсон гэж баталгаажуулж болохгүй (зөвлөх шалгана).",
  "Өөр сонголт санал болгохдоо зөвхөн ФАКТ-д жагссан аялал, өдрийг ашигла.",
  "Markdown, од, жагсаалт ашиглахгүй. Зөвхөн хэлэх үгээ бич.",
].join("\n");

export function coachPrompt(facts: string, question: string): string {
  return `ФАКТ:\n${facts}\n\nҮЙЛЧЛҮҮЛЭГЧ / ЗӨВЛӨХИЙН АСУУЛТ:\n${question.trim()}`;
}

const amounts = (text: string): number[] => [...text.matchAll(/(?<![\d,.])(\d{1,3}(?:,\d{3})+|\d{5,})(?![\d,])/g)].map((match) => Number(match[1].replace(/,/g, "")));
const days = (text: string): string[] => [...text.matchAll(/(\d{1,2})\s*сарын\s*(\d{1,2})/gu)].map((match) => `${Number(match[1])}/${Number(match[2])}`);

/** Amounts and days in the answer that the card's facts never state. */
export function ungroundedClaims(answer: string, facts: string): string[] {
  const knownAmounts = new Set(amounts(facts));
  const knownDays = new Set(days(facts));
  return [
    ...amounts(answer).filter((amount) => !knownAmounts.has(amount)).map((amount) => `${amount.toLocaleString("en-US")}₮`),
    ...days(answer).filter((day) => !knownDays.has(day)).map((day) => day.replace("/", " сарын ")),
  ];
}

export type CoachOutcome = { ok: true; answer: string; warning: string | null } | { ok: false; error: string };

export async function askCallCoach(input: { facts: string; question: string }): Promise<CoachOutcome> {
  const question = input.question.trim().slice(0, MAX_QUESTION_CHARS);
  if (!question) return { ok: false, error: "Асуултаа бичнэ үү." };
  if (!claudeEnabled() && !process.env.OPENAI_API_KEY?.trim()) return { ok: false, error: "AI тохируулаагүй байна (ANTHROPIC_API_KEY эсвэл OPENAI_API_KEY)." };
  const budget = await aiBudgetState();
  if (budget.exceeded) return { ok: false, error: aiBudgetMessage(budget) };
  let failure = "";
  const result = await askOpenAIChatParts([{ text: coachPrompt(input.facts, question) }], {
    source: COACH_SOURCE,
    systemText: COACH_SYSTEM,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    timeoutMs: 25_000,
    maxRetries: 0,
    onFailure: (reason) => { failure = reason.kind; },
  });
  if (!result) return { ok: false, error: failure === "quota" || failure === "billing" ? "AI-ийн цэнэг дууссан байна. Админд мэдэгдээрэй." : "AI одоогоор хариулсангүй. Дахин оролдоно уу." };
  const answer = result.text.trim();
  if (!answer || answer === "REFER") return { ok: true, answer: "Системд мэдээлэл алга — зөвлөхөөс лавлаад хэлье.", warning: null };
  const stray = ungroundedClaims(answer, input.facts);
  return { ok: true, answer, warning: stray.length ? `Картад байхгүй тоо/өдөр байна: ${stray.join(", ")}. Хэлэхээсээ өмнө шалгаарай.` : null };
}
