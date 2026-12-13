/**
 * Trip names as a customer reads them. Staff save many names in ALL CAPS («<ГАЗАР> АРЛЫН АЯЛАЛ – ШУУД НИСЛЭГТЭЙ»): on a
 * phone each one took two or three shouting lines, and a list of them read like a book (owner, 2026-12-12).
 * Only the letters' case changes, so a name still compares equal to the saved one (normText), and nothing is stored:
 * the admin keeps showing the name exactly as typed.
 */

/** Ordinary words inside names, by stem: lower case. Every other capitalised word is a name: first letter only. */
const ORDINARY_WORD = /^(?:аялал|аялл|нислэг|нисэх|хот(?:ын|ууд|оос|оор)?(?:ын)?$|арл|арал|газар$|газрын|хосолсон|шууд|дамж|хөтөлбөр|чөлөөт|шинэ$|жил|он(?:ы)?$|тусгай|орой|зоог|халуун|рашаан|эрүүл|мэнд|шинжилгээ|бүтэн|бие|өдөр|өдр|шөнө|хоног|сар(?:ын)?$|маршрут|худалдаа|хамт|олон|олны|захиалг|боломж|үнэ|чартер|амралт|далай|гариг|бүр$|болон|ба$|ий?лүү|улир|өвл|өвөл|зун|хавар|намар|галт|тэрэг|тэргээр|автобус|онгоц|сурагч|хүүхэд|гэр|бүл|(?:аас|оос|ээс|өөс|ын|ийн|ний|ны|руу|рүү|тай|тэй|той)$)/u;
/** Short forms that are written in capitals. */
const KEPT = new Set(["МИАТ", "УБ", "НӨАТ", "АНУ", "ОХУ", "БНСУ", "БНХАУ", "ХХК"]);

/** One name, in normal letters. A name without an ALL-CAPS word only gets its first letter raised. */
export function readableTripName(name: string): string {
  const calm = String(name ?? "").replace(/\p{L}+/gu, (word) => {
    if (!/^[\p{Script=Cyrillic}]{2,}$/u.test(word) || word !== word.toUpperCase() || KEPT.has(word)) return word;
    const lower = word.toLowerCase();
    return ORDINARY_WORD.test(lower) ? lower : lower[0].toUpperCase() + lower.slice(1);
  });
  return calm.replace(/^(\P{L}*)(\p{L})/u, (_, lead: string, first: string) => lead + first.toUpperCase());
}
