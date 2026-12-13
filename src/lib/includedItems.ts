import { phoneticLatinText } from "./travelTextNorm";

/**
 * «Халуун рашаан орсон уу?» asks about one thing. It used to get the trip's whole included and excluded list (860
 * characters, 2026-12-12: "feels like reading a book"). When words of the question stand in some lines of those
 * lists, only these lines answer it; when none does, the whole list stays.
 */

/** Words of an inclusion question that name no item. */
const NOT_AN_ITEM = /^(?:аял|аялал|хот|орс|ороо|орох|орж|багт|үнэ|үний|нийт|байг|байн|байх|юу|ямар|хүн|хүмүүс|тоо|бүх|бас|мөн|энэ|тэр|манай|танай|нэмэ|төлбөр|төлө|зардал|хамт|дотор|дээр|доор|гэсэн|гэж|бол|хөтөлбөр|маршрут|өдөр|шөнө|хоног|хятад|монгол)/u;

/** Things a trip may include, by sound («рашаан», «rashaan»): words that also stand in some trips' names. */
const FEATURE = /^(?:halun|rasa|sinjilge|masaj|park|can|soping|hudalda|kino|muze|guur|gur|vis|viz|datgal|daatgal|tasalbar|hotoc|hutuc|hotel|budal|buudal|hol|hool|ogloni|oroin|udiin|cai|zog|nisleg|nislegi|tiket|bilet|avtobus|galt|tereg)/u;
const INCLUSION_FILLER = /^(?:orson|orsn|orsin|ordog|oroh|orohu|orno|bagts?an|bagcan|bagtsn|bagtdag|bagtah|uned|unde|unede|undee|une|n|ni|bas|ene|eniig|en|u|uu|yu|yum|yumu|be|ve|we|uldeg|hamt|busad|too|toloh|tolboriig|tolbor)$/u;
const INCLUSION_VERB = /^(?:orson|orsn|orsin|ordog|oroh|orno|bagtsan|bagcan|bagtdag|bagtah)/u;

/**
 * «Халуун рашаан орсон уу», «halun rashaan orson uu»: only a thing and "is it included". Asked about the trip in play;
 * never a move to another trip whose NAME holds the same words (2026-12-12). With a place in it, it is not this.
 */
export function asksOnlyIfFeatureIncluded(text: string): boolean {
  const words = phoneticLatinText(text).split(" ").filter(Boolean);
  return words.some((word) => INCLUSION_VERB.test(word)) && words.some((word) => FEATURE.test(word))
    && words.every((word) => FEATURE.test(word) || INCLUSION_FILLER.test(word));
}

export function linesAboutTheAskedItem(included: string[], excluded: string[], question: string): { included: string[]; excluded: string[] } {
  const stems = (question.toLowerCase().match(/\p{L}+/gu) || []).filter((word) => word.length >= 5 && !NOT_AN_ITEM.test(word))
    .map((word) => word.slice(0, Math.max(4, word.length - 2)));
  // Typed in Latin letters («halun rashaan»): compared by sound.
  const sounds = (question.toLowerCase().match(/[a-z]{5,}/gu) || []).map((word) => phoneticLatinText(word)).filter((word) => word.length >= 4 && FEATURE.test(word))
    .map((word) => word.slice(0, Math.max(4, word.length - 1)));
  const about = (item: string) => (item.toLowerCase().match(/\p{L}+/gu) || []).some((word) => stems.some((stem) => word.startsWith(stem))
    || sounds.some((sound) => phoneticLatinText(word).startsWith(sound)));
  const lines = { included: included.filter(about), excluded: excluded.filter(about) };
  return lines.included.length + lines.excluded.length ? lines : { included, excluded };
}
