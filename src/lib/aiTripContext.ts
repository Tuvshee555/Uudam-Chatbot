/**
 * The catalog the reply model reads, cut down to what this message needs.
 *
 * Every AI reply used to carry the full catalog — every trip's whole
 * description, ~9,000 tokens of the ~15,000 in each call. That was most of the
 * OpenAI bill, and it made wrong-trip answers easier: the model had twenty-odd
 * similar trips to pick from. The AI step is only reached when the rule-based
 * paths could not answer — greetings, general or open questions — so it rarely
 * needs every trip's full detail.
 *
 * Every trip is sent as a compact index line (name, category, duration, prices,
 * departures, hotel, meals, other names), so the model still knows every trip
 * exists and can compare, list and recommend by price, length and date. The
 * trips this message is about (the matcher's picks first, then trips named in
 * the last few messages; at most MAX_FOCUSED_TRIPS) are repeated in full in a
 * "Trips in focus" section placed AFTER the whole catalogue.
 *
 * Layout matters for cost (2026-11-02): the index and the rest of the catalogue
 * are byte-identical from one message to the next, so the provider's automatic
 * prompt caching reuses them (cached input is billed at a fraction of the
 * price). Full detail written in place, between index lines, broke that prefix
 * at the first focused trip.
 */

const MODULES_HEADER = "Modules:";
// The section headers formatKnowledgeBase (businessData.ts) writes, in its order.
const SECTION_HEADERS = new Set(["Trip categories:", MODULES_HEADER, "Special offers:", "Discount policies:", "Verified credentials:", "FAQ:"]);
export const FOCUS_HEADER = "Trips in focus (full detail):";
const RECENT_MESSAGES_FOR_FOCUS = 4;
// Full detail for at most this many trips. The matcher's picks come first; a trip list in the
// last messages adds the rest. Over the cap the remaining trips stay index lines — before
// 2026-11-02 a ninth named trip sent the WHOLE catalogue in full (about 38,000 tokens).
const MAX_FOCUSED_TRIPS = 4;
// Fields a compact index line keeps; everything else (inclusions, per-date
// price tables, age-band detail, descriptions) waits until the customer is on
// that trip. Dates, hotel and meals stay: they are short, and replayed real
// chats asked about them with no trip named.
const SUMMARY_FIELDS = ["duration", "price", "Ангилал", "Child price", "Infant price", "Departure dates", "Hotel", "Food", "Өөр нэршил"];
// Per-date / per-hotel price tables are most of a focused trip's tokens (53% of the catalogue;
// one trip alone was 9,600 tokens). The answer planner prices any date from the full data
// before the model is reached, so the model sees the nearest rows and is told the rest exist.
const PRICE_TABLE_FIELDS = new Set(["Огноо тус бүрийн үнэ", "Price groups", "Discount groups", "Хямдрал"]);
const MAX_PRICE_TABLE_CHARS = 2_400;

/** One trip of the list: its "- name | field | …" line and the lines its text runs on to. */
type Entry = { name: string; lines: string[] };

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function moduleName(line: string): string {
  return line.slice(2).split(" | ")[0]?.trim() || "";
}

/** Every trip line has at least "- name | price: …"; a bullet inside a trip's notes has no " | ". */
function isEntryStart(line: string): boolean {
  return line.startsWith("- ") && line.includes(" | ");
}

/** The text before the trip list, the trips, and the sections after them. */
function splitModules(knowledgeBase: string): { before: string[]; entries: Entry[]; after: string[] } {
  const lines = knowledgeBase.split("\n");
  const start = lines.findIndex((line) => line.trim() === MODULES_HEADER);
  if (start < 0) return { before: lines, entries: [], after: [] };
  const before = lines.slice(0, start + 1);
  const entries: Entry[] = [];
  let index = start + 1;
  for (; index < lines.length; index += 1) {
    const line = lines[index];
    if (SECTION_HEADERS.has(line.trim())) break;
    if (isEntryStart(line)) entries.push({ name: moduleName(line), lines: [line] });
    else if (entries.length) entries[entries.length - 1].lines.push(line);
    else before.push(line);
  }
  const after = lines.slice(index);
  // The blank line that separates the list from the next section is not part of the last trip.
  const last = entries[entries.length - 1];
  while (last && last.lines.length > 1 && !last.lines[last.lines.length - 1].trim()) after.unshift(last.lines.pop()!);
  return { before, entries, after };
}

/** Trip names as they appear in the catalog's module lines. */
export function catalogTripNames(knowledgeBase: string): string[] {
  return splitModules(knowledgeBase).entries.map((entry) => entry.name).filter(Boolean);
}

/** Catalog trips whose full name appears in the latest messages of the chat. */
export function tripsNamedInRecentMessages(
  knowledgeBase: string,
  messages: Array<{ text: string }>,
): string[] {
  const recent = normalizeName(messages.slice(-RECENT_MESSAGES_FOR_FOCUS).map((m) => m.text).join(" \n "));
  if (!recent) return [];
  return catalogTripNames(knowledgeBase).filter((name) => {
    const normalized = normalizeName(name);
    return normalized.length >= 6 && recent.includes(normalized);
  });
}

// The index shows a trip's next few departures; the rest are counted, never dropped silently.
// Departure dates were a third of the index (2,400 of 7,500 tokens, 2026-11-02). Date questions
// are answered from the data before the model is reached, and a focused trip keeps every date.
const INDEX_DEPARTURES = 6;
const INFANT_NOT_GIVEN = "Infant price: not given";

/** «2026 оны 12 сарын 13 (2026-12-13)» and «12/13 (2026-12-13)» say one date twice: the year-month-day alone is kept. */
function oneDate(text: string): string {
  const match = text.match(/^(.*?)\s*\((\d{4})-(\d{2})-(\d{2})\)$/u);
  // Any other word («Лхагва гараг») says something the date does not.
  if (!match || /\p{L}/u.test(match[1].replace(/оны|сарын|өдөр/gu, ""))) return text;
  const [, label, year, month, day] = match;
  const said = (label.match(/\d+/g) || []).map(Number).join("-");
  const full = [year, month, day].map(Number);
  return said === full.join("-") || said === full.slice(1).join("-") ? `${year}-${month}-${day}` : text;
}

function summaryField(field: string): string {
  // What to say for a fare the trip does not give was repeated on most lines; it stands once above the list.
  if (field.startsWith(`${INFANT_NOT_GIVEN} — `)) return INFANT_NOT_GIVEN;
  if (field.split(":")[0].trim() !== "Departure dates") return field;
  const dates = field.slice(field.indexOf(":") + 1).trim().split(/,\s+/).map(oneDate);
  if (dates.length <= INDEX_DEPARTURES) return `Departure dates: ${dates.join(", ")}`;
  return `Departure dates: ${dates.slice(0, INDEX_DEPARTURES).join(", ")} (+${dates.length - INDEX_DEPARTURES} more dates)`;
}

/** One line: the kept fields, each collapsed onto that line. */
function summaryLine(entry: Entry): string {
  const [head, ...fields] = entry.lines.join("\n").split(" | ");
  const kept = fields
    .filter((field) => SUMMARY_FIELDS.includes(field.split(":")[0].trim()))
    .map((field) => summaryField(field.replace(/\s+/g, " ").trim()));
  return [head.trim(), ...kept, "summary only"].join(" | ");
}

/** A focused trip's full line with each price table cut at a row boundary. */
function focusedLine(line: string): string {
  return line.split(" | ").map((field) => {
    const key = field.split(":")[0].trim();
    if (!PRICE_TABLE_FIELDS.has(key) || field.length <= MAX_PRICE_TABLE_CHARS) return field;
    const rows = field.split("; [");
    let kept = rows[0];
    let count = 1;
    while (count < rows.length && kept.length + rows[count].length + 3 <= MAX_PRICE_TABLE_CHARS) kept += `; [${rows[count++]}`;
    const omitted = rows.length - count;
    return omitted > 0 ? `${kept}; … ${omitted} more price rows are not shown here: for a date or hotel not shown, output REFER` : kept;
  }).join(" | ");
}

/**
 * The category list names every trip a second time (2,000 tokens, 2026-12-13); each trip's own line already
 * carries its name and category. A list with a name the trips do not have is left as it is.
 */
function categoriesWithoutNames(before: string[], names: Set<string>): string[] {
  const start = before.findIndex((line) => line.trim() === "Trip categories:");
  if (start < 0) return before;
  return before.map((line, index) => {
    const at = line.indexOf(": ");
    if (index <= start || !line.startsWith("- ") || at < 0) return line;
    return line.slice(at + 2).split("; ").every((name) => names.has(normalizeName(name))) ? line.slice(0, at) : line;
  });
}

/**
 * The same text in its two parts: the catalogue (identical for every customer, so the provider's prompt
 * cache can hold it) and the full detail of the trips this message is about ("" when there are none).
 */
export function catalogueAndFocus(knowledgeBase: string, focusNames: string[]): { catalogue: string; focus: string } {
  const { before, entries, after } = splitModules(knowledgeBase);
  if (!entries.length) return { catalogue: knowledgeBase, focus: "" };
  const byName = new Map(entries.map((entry) => [normalizeName(entry.name), entry]));
  const focused = [...new Set(focusNames.map(normalizeName).filter((name) => byName.has(name)))].slice(0, MAX_FOCUSED_TRIPS);
  const lines = entries.map(summaryLine);
  const infantRule = entries.flatMap((entry) => entry.lines.join(" ").split(" | ")).find((field) => field.startsWith(`${INFANT_NOT_GIVEN} — `));
  const head = categoriesWithoutNames(before, new Set(byName.keys()));
  const catalogue = [...head, ...(infantRule ? [`(${infantRule.trim()})`] : []), ...lines, ...after].join("\n");
  // A focused trip keeps every line of its text as written (a checkup trip's test list).
  const detail = focused.map((name) => byName.get(name)!.lines.map(focusedLine).join("\n").replace(/\s+$/, ""));
  return { catalogue, focus: detail.length ? `${FOCUS_HEADER}\n${detail.join("\n")}` : "" };
}

/**
 * The knowledge base with every trip as an index line, followed by full detail
 * for `focusNames` (in the order given, at most MAX_FOCUSED_TRIPS). With no
 * names, every trip is an index line and no focus section is added.
 */
export function focusKnowledgeBase(knowledgeBase: string, focusNames: string[]): string {
  const { catalogue, focus } = catalogueAndFocus(knowledgeBase, focusNames);
  return focus ? `${catalogue}\n\n${focus}` : catalogue;
}
