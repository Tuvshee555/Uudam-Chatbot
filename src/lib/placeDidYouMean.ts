/**
 * A place typed another way than the trip data has it: two words for one («… хот»), another Latin vowel, a doubled
 * or swapped letter. The rules and the model both missed it, so the bot was silent. It now asks («Та … чиглэлийг
 * асууж байна уу?») and lists that place's trips: a question, never a guessed answer (owner, 2026-12-18).
 * Every place comes from the trips' own destinations and aliases.
 */
import { isVerbOrFunctionWord } from "./placeLikeTokens";
import { GENERIC_ROUTE_WORDS } from "./travelTextNorm";
import type { TravelTrip } from "./travelTypes";

const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "io", ж: "j", з: "z", и: "i", й: "i", к: "k", л: "l", м: "m",
  н: "n", о: "o", ө: "o", п: "p", р: "r", с: "s", т: "t", у: "o", ү: "o", ф: "f", х: "h", ц: "c", ч: "c", ш: "s",
  щ: "s", ъ: "", ы: "i", ь: "", э: "e", ю: "io", я: "ia",
};

/** One spelling for Cyrillic and every common Latin way of typing it: о/ө/у/ү are one vowel, doubles are one. */
export function skeleton(text: string): string {
  return [...text.toLowerCase().replace(/ö/g, "o").replace(/ü/g, "o")]
    .map((char) => CYRILLIC[char] ?? char).join("")
    .replace(/kh/g, "h").replace(/sh/g, "s").replace(/ch/g, "c").replace(/zh/g, "j")
    .replace(/w/g, "v").replace(/y/g, "i").replace(/u/g, "o")
    .replace(/[^a-z]/g, "")
    .replace(/(.)\1+/g, "$1");
}

/**
 * How far apart: 1 = two neighbouring letters swapped (the likeliest typo), 2 = one letter wrong, missing or extra,
 * 0 = further than that.
 */
function slip(a: string, b: string): 0 | 1 | 2 {
  if (Math.abs(a.length - b.length) > 1) return 0;
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  if (a.length === b.length) {
    if (a[at] === b[at + 1] && a[at + 1] === b[at] && a.slice(at + 2) === b.slice(at + 2)) return 1;
    if (a.slice(at + 1) === b.slice(at + 1)) return 2;
    // The right letters in the wrong order («Ханайн»): no other place is spelled with them.
    return a.length >= 6 && [...a].sort().join("") === [...b].sort().join("") ? 2 : 0;
  }
  const [longer, shorter] = a.length > b.length ? [a, b] : [b, a];
  return longer.slice(at + 1) === shorter.slice(at) ? 2 : 0;
}

/** Words around a place that ask for nothing else: «… аялал байна уу», «… yvah». */
const FILLER = /^(?:аял\p{L}*|ayl\p{L}*|ayal\p{L}*|бн|бна|байна|байгаа|бга|уу|үү|юу|ю|руу|рүү|луу|лүү|явах|нь|сайн|bn|bna|bnu|bnuu|baina|bga|bgaa|uu|yu|yuu|ruu|yvah|yawah|yavah|nii|sain|medeelel|мэдээлэл)$/u;

const MAX_WORDS = 5;

export function didYouMeanPlace(text: string, trips: TravelTrip[]): { place: string; trips: TravelTrip[] } | null {
  const typed = text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  if (!typed.length || typed.length > MAX_WORDS) return null;

  // The trips' own destination spellings name a place first; aliases only add ways of typing it.
  const places = new Map<string, { name: string; uses: Map<string, number>; trips: Set<TravelTrip> }>();
  for (const field of ["destinations", "aliases"] as const) {
    for (const trip of trips) {
      if (trip.status !== "active") continue;
      const list = (trip.extra as Record<string, unknown> | undefined)?.[field];
      for (const value of Array.isArray(list) ? list : []) {
        const name = String(value).trim();
        const key = skeleton(name);
        if (key.length < 4 || name.split(/\s+/).length > 2) continue;
        const known = places.get(key) || { name, uses: new Map<string, number>(), trips: new Set<TravelTrip>() };
        if (field === "destinations") {
          known.uses.set(name, (known.uses.get(name) || 0) + 1);
          if ((known.uses.get(name) || 0) > (known.uses.get(known.name) || 0)) known.name = name;
        }
        known.trips.add(trip);
        places.set(key, known);
      }
    }
  }

  const filler = (word: string) => FILLER.test(word) || GENERIC_ROUTE_WORDS.has(word) || isVerbOrFunctionWord(word);
  // The longest run of words first, so a two-word town is read whole before its «хот» counts as filler.
  for (let size = Math.min(3, typed.length); size >= 1; size--) {
    for (let start = 0; start + size <= typed.length; start++) {
      if (![...typed.slice(0, start), ...typed.slice(start + size)].every(filler)) continue;
      const key = skeleton(typed.slice(start, start + size).join(""));
      if (key.length < 4) continue;
      const exact = places.get(key);
      const slips = exact || key.length < 5 ? [] : [...places]
        .map(([known, place]) => ({ place, far: known[0] === key[0] ? slip(key, known) : 0 }))
        .filter((entry) => entry.far);
      const closest = Math.min(...slips.map((entry) => entry.far));
      const near = exact ? [exact] : slips.filter((entry) => entry.far === closest).map((entry) => entry.place);
      if (!near.length) continue;
      // Spellings that share a trip are one place; two unrelated places equally close are a guess.
      const [first] = near;
      if (near.some((place) => ![...place.trips].some((trip) => first.trips.has(trip)))) return null;
      // A trip named after the place is meant before one that only passes through it.
      const found = [...new Set(near.flatMap((place) => [...place.trips]))];
      const spelled = skeleton(first.name);
      const titled = found.filter((trip) => skeleton(trip.route_name).includes(spelled));
      // Asked in the spelling the trip titles use, not a variant kept only as a destination entry.
      const inTitles = (name: string) => found.filter((trip) => trip.route_name.toLowerCase().includes(name.toLowerCase())).length;
      const place = [first.name, ...first.uses.keys()].sort((a, b) =>
        inTitles(b) - inTitles(a) || (first.uses.get(b) || 0) - (first.uses.get(a) || 0))[0];
      return { place, trips: titled.length ? titled : found };
    }
  }
  return null;
}
