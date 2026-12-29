import { buildTripAnswerPlan, type TripAnswerPlan } from "./tripAnswerPlan";
import { parseNumberedChoice } from "./numberedChoice";
import { buildTripRequest, mergeTripSelection } from "./tripRequest";
import { buildTripWeatherReply, fetchTripWeather } from "./tripWeather";

/**
 * A trip picked from the bot's own list after one long message of questions («1. … 2. … 5. Урьдчилгаа хэд вэ?», live 12-29):
 * one of them had no answer in the data, so the pick itself got silence. The trip is sent and the questions go to staff.
 */
function answerThePick(input: Parameters<typeof buildTripAnswerPlan>[0], plan: TripAnswerPlan | null): TripAnswerPlan | null {
  const asked = input.route.requestText;
  if (plan?.status !== "handoff" || !asked || asked === input.text || plan.request.topics.length < 3 || !parseNumberedChoice(input.text)) return plan;
  const picked = buildTripAnswerPlan({ ...input, route: { ...input.route, requestText: `${input.text} үнэ хэд вэ` } });
  if (!picked || picked.status === "handoff" || picked.staffLine) return plan;
  const staffLine = "Бусад асуултыг тань аяллын зөвлөхөд дамжууллаа.";
  return { ...picked, reply: `${picked.reply}\n\n${staffLine}`, staffLine, staffNotes: [`Асуусан нь: ${asked.replace(/\s+/gu, " ").slice(0, 400)}`] };
}

/** Only weather needs an external read; prices and selections remain deterministic. */
export async function buildTripAnswerRuntime(
  input: Parameters<typeof buildTripAnswerPlan>[0],
  weatherSource: typeof fetchTripWeather = fetchTripWeather,
) {
  const trip = input.trips.find((candidate) => candidate.id === input.route.chosenTripId);
  if (!trip || input.route.scopedClarify?.length || input.route.informationalAlternatives) return null;
  const requestText = input.route.requestText || input.text;
  const request = buildTripRequest(requestText, input.trips, input.route.understanding, input.now);
  if (!request.topics.includes("weather")) return answerThePick(input, buildTripAnswerPlan(input));
  const date = mergeTripSelection(trip.id, request, input.route.selection || null).date || undefined;
  try {
    const weather = await buildTripWeatherReply(requestText, [trip], (id) => weatherSource(id, date), trip.id);
    return buildTripAnswerPlan({ ...input, weatherReply: weather.kind === "answer" ? weather.reply : undefined });
  } catch {
    // An unavailable external fact still produces a terminal plan; it must not
    // become a new opportunity for a fallback path to guess the answer.
    return buildTripAnswerPlan({ ...input, weatherReply: undefined });
  }
}
