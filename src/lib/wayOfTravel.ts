/**
 * Questions about HOW a trip travels, each read before the rules that look for a trip of a kind (chats of 2026-12-26..29):
 * - «газрааруу нислэгүү» asks which of the two the trip in hand is; it was read as a wish for a trip that combines both.
 * - «вагон нь нийтийн үү», «нислэг нь МИАТ уу» ask a detail the trip's data may not hold; the fare card was sent again,
 *   or another trip that happens to carry the airline's name.
 * - «Шэ…д нэгдээд танай группт ороод явах»: joining the group on the way is a consultant's to arrange.
 * Rules only, no model.
 */
const LAND = String.raw`(?:газр(?:аар|ын)|газараар|автобус|галт\s*тэр[эг]|вагон|gazr?a+r|a[vw]tobus|galt\s*ter[eg]|[vw]agon)\p{L}*`;
const FLIGHT = String.raw`(?:нисл[эе]г|онгоц|nisl[ei]g|ongo[tc]s?)\p{L}*`;
/** «уу», «үү», «юм уу», run into the word or beside it. */
const ASKED = String.raw`(?:(?<=[уүu]{2})|\s*(?:юм\s*|yum\s*)?(?:уу|үү|юу|юү|uu|vv|yu))(?!\p{L})`;
const EITHER = new RegExp(`(?<!\\p{L})(?:${LAND}${ASKED}[^\\n]{0,20}?(?<!\\p{L})${FLIGHT}|${FLIGHT}${ASKED}[^\\n]{0,20}?(?<!\\p{L})${LAND})${ASKED}`, "iu");

/** «Газраар уу, нислэгээр үү»: which of the two, never a trip that is both. */
export const asksLandOrFlight = (text: string): boolean => EITHER.test(text) && !/хосолсон|hosolson/iu.test(text);

/** «Нислэгтэй», «нислэгтэй нь байна уу» and nothing else: whether the trip in hand flies. «Шууд нислэгтэй» asks for such trips. */
export const asksIfByFlight = (text: string): boolean =>
  /^\s*(?:энэ\s+|ene\s+)?(?:нисл[эе]гт[эе]й|nisl[ei]gt[ei]i)(?:\s+(?:нь|ni|аялал|a[iy]a?l\p{L}*))?(?:\s*(?:юу|yu|уу|uu|(?:байна|бна|байгаа|baina|bna|baigaa|bgaa?)\s*(?:уу|юу|uu|yu)|бну|bnu+))?\s*[?.!]*\s*$/iu.test(text);

const TRAIN = /(?<!\p{L})(?:вагон|галт\s*тэр[эг]|тасалгаа|купе|күпе|[vwb]agon|galt\s*ter[eg]|kupe|tasalgaa)\p{L}*/iu;
const TRAIN_CLASS: RegExp[] = [/нийтийн|ni+ti+n/iu, /к[уү]пе|kupe/iu, /зөөлөн|zo+lon|zuulun/iu, /хатуу|hatuu/iu, /унтлаг|untlag/iu];
const AIRLINE: RegExp[] = [/миат|miat/iu, /хүннү|hunnu|hvnnv/iu, /аэро\s*монгол|aero\s*mongol/iu, /изинис|eznis/iu, /эйр\s*чайна|air\s*china/iu];
const QUESTION = /[?？]|(?:уу+|үү+|юу|юү|вэ|бэ|uu+|vv|yu|we|ve)\s*$/iu;

/** The train class or the airline the message asks about, or null when it asks about neither. */
function detailAsked(text: string): RegExp[] | null {
  if (!QUESTION.test(text.trim()) || text.trim().split(/\s+/u).length > 7) return null;
  const classes = TRAIN.test(text) ? TRAIN_CLASS.filter((kind) => kind.test(text)) : [];
  if (classes.length) return classes;
  const airlines = new RegExp(`(?<!\\p{L})${FLIGHT}`, "iu").test(text) ? AIRLINE.filter((name) => name.test(text)) : [];
  return airlines.length ? airlines : null;
}

/** A train class or an airline is asked of this trip and nothing the trip says names it: no data, no answer. */
export function travelDetailUnknown(text: string, trip: { route_name: string; notes?: string | null; extra?: unknown }): boolean {
  const asked = detailAsked(text);
  if (!asked) return false;
  const known = `${trip.route_name} ${trip.notes ?? ""} ${JSON.stringify(trip.extra ?? {})}`;
  return !asked.some((detail) => detail.test(known));
}

/** The same question of a trip that does name it. */
export const asksTravelDetail = (text: string): boolean => detailAsked(text) !== null;

/** «… нэгдээд», «… negdeed»: joining the group somewhere on the way. «Нэгдүгээр», «нэгдэх өдөр» are numbers. */
const JOINS = /(?<!\p{L})(?:нэгд(?:ээд|эж|вэл|мээр|ье|эхээр|эх(?=\s+(?:бол|юм|гэс|уу|үү)))|negd(?:eed|ej|vel|wel|meer|eheer|eh(?=\s+(?:bol|yum|ges|uu))))(?!\p{L})/iu;
export const asksToJoinThere = (text: string): boolean => JOINS.test(text) && /груп|баг|аял|явах|очоод|grup|group|a[iy]a?l|ya[vw]ah/iu.test(text);

const ALONE = String.raw`(?:ганцаараа|gan[ct]?[sz]?aaraa)`;
/**
 * «өөр ганцаараа эмэгтэй хүн бгаа болов уу», «өрөөний хань олдох уу»: who else travels, to share a room. Nobody but a
 * consultant knows; it was answered with what the fare includes (live 2026-12-29).
 */
const COMPANION = new RegExp([
  String.raw`(?<!\p{L})(?:өөр|бас|uur|oor|bas)\s+(?:\p{L}+\s+){0,2}?${ALONE}\s+(?:\p{L}+\s+){0,3}?(?:хүн|хүмүүс|эмэгтэй|эрэгтэй|hun|humuus|emegtei|eregtei)`,
  String.raw`${ALONE}\s+(?:\p{L}+\s+){0,2}?(?:эмэгтэй|эрэгтэй|хүмүүс|emegtei|eregtei|humuus)\s+(?:\p{L}+\s+)?(?:бий|бай|бга|бгаа|бн|bii|bai|bga|bn)`,
  String.raw`(?:өрөө(?:ний|нд)|[ouө]r[ouө]+(?:nii|nd))\s*(?:хань|хамтрагч|найз|hani?|hamtragch|naiz)(?!\p{L})`,
].join("|"), "iu");
export const asksForCompanion = (text: string): boolean => COMPANION.test(text);

/** «Ганцаараа явж болох уу»: a question about going alone, not about everything the fare covers. */
export const asksAboutGoingAlone = (text: string): boolean => new RegExp(ALONE, "iu").test(text);
