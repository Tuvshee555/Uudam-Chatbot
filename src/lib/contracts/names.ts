/**
 * A passport prints names and register numbers in Latin letters; the contract is written in Cyrillic. Going back has
 * more than one answer (U is У, Ү or Ө), so nothing here is silent: every guess comes with its alternatives, and staff
 * confirm it against the passport photo.
 */
import { toTitleCase } from "./form";

/** How passports spell each Cyrillic letter. */
const LATIN: Record<string, string[]> = {
  а: ["a"], б: ["b"], в: ["v", "w"], г: ["g"], д: ["d"], е: ["ye", "e"], ё: ["yo"], ж: ["j", "zh"], з: ["z"], и: ["i"], й: ["i", "y", ""], к: ["k"], л: ["l"], м: ["m"],
  н: ["n"], о: ["o"], ө: ["u", "o", "oe"], п: ["p"], р: ["r"], с: ["s"], т: ["t"], у: ["u"], ү: ["u"], ф: ["f"], х: ["kh", "h"], ц: ["ts", "c"], ч: ["ch"], ш: ["sh"], щ: ["sh"],
  ъ: ["i", ""], ы: ["y", "ii", "i"], ь: ["i", ""], э: ["e"], ю: ["yu", "u"], я: ["ya", "ia"],
};
/** A long vowel after ю, я or ё is one sound: passports print «Оюун» as OYUN. */
const SILENT_AFTER: Record<string, string> = { ю: "уү", я: "а", ё: "о" };
const isCyrillic = (value: string) => /[А-Яа-яЁёӨөҮү]/u.test(value);
const latinLetters = (value: string) => value.toLowerCase().replace(/ö/g, "o").replace(/ü/g, "u").replace(/[^a-z]/g, "");

/** A Cyrillic spelling really is this Latin name: each of its letters can be what the passport printed. */
export function spellsLatin(cyrillic: string, latin: string): boolean {
  const letters = [...cyrillic.toLowerCase()].filter((char) => char in LATIN);
  const target = latinLetters(latin);
  if (!letters.length || !target) return false;
  let reached = new Set([0]);
  for (const [index, letter] of letters.entries()) {
    const next = new Set<number>();
    const spellings = SILENT_AFTER[letters[index - 1]]?.includes(letter) ? [...LATIN[letter], ""] : LATIN[letter];
    for (const at of reached) for (const spelling of spellings) if (target.startsWith(spelling, at)) next.add(at + spelling.length);
    if (!next.size) return false;
    reached = next;
  }
  return reached.has(target.length);
}

const DIGRAPHS: Array<[string, string]> = [["shch", "щ"], ["kh", "х"], ["ts", "ц"], ["ch", "ч"], ["sh", "ш"], ["zh", "ж"], ["yu", "ю"], ["ya", "я"], ["yo", "ё"], ["ye", "е"], ["ii", "ий"]];
const SINGLE: Record<string, string> = { a: "а", b: "б", c: "ц", d: "д", e: "э", f: "ф", g: "г", h: "х", i: "и", j: "ж", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", q: "к", r: "р", s: "с", t: "т", u: "у", v: "в", w: "в", x: "х", y: "й", z: "з" };

/** One word in either alphabet as a passport would print it, for telling whether two spellings are the same name (Мөнх, Мүнх, Munkh). */
export const latinKey = (word: string): string => latinLetters([...word.toLowerCase()].map((char) => LATIN[char]?.[0] ?? char).join(""));

/** Letter-by-letter Cyrillic («Дулмандакх», «Тсэцэг», «Нарантсетсэг», «Ньямаа») as the name is really written. «Батсүх» keeps its тс. */
export const tidySpelling = (name: string): string =>
  toTitleCase(name.trim().replace(/кх/giu, "х").replace(/(^|[\s-])тс/giu, "$1ц").replace(/(?:тс|ц)[еэ](?:тс|ц)[еэ]г(?!\p{L})/giu, "цэцэг").replace(/нья/giu, "ня"));

/** A first try at one Latin name when nobody has spelled it in Cyrillic: always shown for checking. */
export function toCyrillicName(latin: string): string {
  if (isCyrillic(latin)) return tidySpelling(latin);
  const words = latin.toLowerCase().replace(/ö/g, "ө").replace(/ü/g, "ү").split(/(\s+|-)/);
  return toTitleCase(words.map((word) => {
    // A word with neither a nor o is front-voweled: its u is ү (or ө, which staff correct).
    const front = !/[ao]/.test(word);
    let out = "";
    for (let at = 0; at < word.length;) {
      const pair = DIGRAPHS.find(([from]) => word.startsWith(from, at));
      if (pair) { out += pair[1]; at += pair[0].length; continue; }
      // The i closing ai, ei, oi, ui is й.
      out += word[at] === "u" && front ? "ү" : word[at] === "i" && /[aeou]/.test(word[at - 1] ?? "") ? "й" : SINGLE[word[at]] ?? word[at];
      at += 1;
    }
    return out;
  }).join("")).trim();
}

const LETTER_OPTIONS: Array<[string, string[]]> = [
  ["KH", ["Х"]], ["TS", ["Ц"]], ["CH", ["Ч"]], ["SH", ["Ш", "Щ"]], ["ZH", ["Ж"]], ["YU", ["Ю"]], ["YA", ["Я"]], ["YO", ["Ё"]], ["YE", ["Е"]],
  ["A", ["А"]], ["B", ["Б"]], ["C", ["Ц"]], ["D", ["Д"]], ["E", ["Е", "Э"]], ["F", ["Ф"]], ["G", ["Г"]], ["H", ["Х"]], ["I", ["И", "Й"]], ["J", ["Ж"]], ["K", ["К"]], ["L", ["Л"]], ["M", ["М"]],
  ["N", ["Н"]], ["O", ["О", "Ө"]], ["P", ["П"]], ["R", ["Р"]], ["S", ["С"]], ["T", ["Т"]], ["U", ["У", "Ү", "Ө"]], ["V", ["В"]], ["W", ["В"]], ["Y", ["Ы", "Й"]], ["Z", ["З"]], ["Ö", ["Ө"]], ["Ü", ["Ү"]],
];

/** Every two-letter Cyrillic reading of a register number's Latin letters, likeliest first; "Уб12345678" style. */
export function registerOptions(register: string): string[] {
  const match = register.replace(/\s+/g, "").toUpperCase().match(/^([^\d]+)(\d{8})$/);
  if (!match) return [];
  const [, letters, digits] = match;
  const write = (pair: string) => `${pair.charAt(0).toUpperCase()}${pair.slice(1).toLowerCase()}${digits}`;
  if (/^[А-ЯЁӨҮ]{2}$/u.test(letters)) return [write(letters)];
  const read = (rest: string, left: number): string[] => {
    if (!left) return rest ? [] : [""];
    return LETTER_OPTIONS.filter(([latin]) => rest.startsWith(latin)).flatMap(([latin, options]) => {
      const tails = read(rest.slice(latin.length), left - 1);
      return options.flatMap((option) => tails.map((tail) => option + tail));
    });
  };
  return [...new Set(read(letters, 2))].map(write);
}

/** The birth date a register number carries (YYMMDD, the month 20 higher from 2000), or "" when its digits are no date. */
export function birthFromRegister(register: string): string {
  const digits = register.match(/(\d{2})(\d{2})(\d{2})\d{2}$/);
  if (!digits) return "";
  const [year, month, day] = [Number(digits[1]), Number(digits[2]), Number(digits[3])];
  const late = month > 20;
  const iso = `${late ? 2000 + year : 1900 + year}-${String(late ? month - 20 : month).padStart(2, "0")}-${digits[3]}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return day && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : "";
}

/** A register number's digits are the birth date (YYMMDD, the month 20 higher from 2000) and two more. Null: nothing to compare with. */
export function registerFitsBirth(register: string, birthDate: string): boolean | null {
  const digits = register.match(/(\d{8})$/)?.[1];
  const birth = birthDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!digits || !birth) return null;
  const month = Number(birth[2]) + (Number(birth[1]) >= 2000 ? 20 : 0);
  return digits.slice(0, 2) === birth[1].slice(2) && Number(digits.slice(2, 4)) === month && digits.slice(4, 6) === birth[3];
}
