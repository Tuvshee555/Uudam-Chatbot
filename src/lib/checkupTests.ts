/**
 * «Шинжилгээний жагсаалт»: which tests a check-up trip includes. A question button on two ads (54 taps in three days,
 * 12-21..23) that met the paid model, a bare link or another list. The tests are the trip's own text (healthCheckup.ts):
 * men's and women's are said once where they are the same. No model call. When no trip in question holds a list, its
 * trips are shown and the list is the consultant's to send: staff get a lead that says what is missing.
 */
import { publishedTripWebsiteLink } from "./bookingWebsite";
import { isCheckupTrip } from "./catalogListing";
import { splitHealthCheckup, type CheckupItem, type CheckupList } from "./healthCheckup";
import type { ReadyReply } from "./listFollowUps";
import { tripChoiceFooter } from "./travelFastPathsPricing";
import { phoneticLatinText } from "./travelTextNorm";
import type { TravelTrip } from "./travelTypes";

/** Messenger takes 2,000 characters a message. */
const MAX_CHARS = 1_800;
const MAX_WORDS = 14;

// Read by sound, so «шинжилгээний жагсаалт» and «shinjilgeenii jagsaalt» are one. «Шинжилгээтэй аялал» is a kind of trip.
const TEST = "(?:sinji?lge|uzleg)";
const ASKS_TESTS = new RegExp([
  `${TEST}(?!tei)\\w{0,6}\\s+(?:\\w+\\s+)?(?:jagsa+l|medel|medeel|torol|turul|torl|talaar|delgerengui)`,
  `(?:amar|heden)\\s+(?:amar\\s+)?(?:t[ou]rlin\\s+)?${TEST}(?!tei\\s+a+[il])`,
  `${TEST}(?:nd|\\w{0,3}\\s+n)?\\s+u\\s+(?:u\\s+)?(?:u|bagt|bagc|or[dns]|hi[idj]|hamr|bai|bga)`,
].map((part) => `(?:${part})`).join("|"), "u");

const MONEY = /үнэ(?!гүй)|хэд\s*(?:вэ|бэ)|төгрөг|юан|₮|(?:^|[^a-z])(?:une|vne|hed\s*(?:ve|be))(?:[^a-z]|$)/iu;

/** The message asks which tests are done, and nothing about money. */
export function asksTestList(text: string): boolean {
  return text.trim().split(/\s+/u).length <= MAX_WORDS && !MONEY.test(text) && ASKS_TESTS.test(phoneticLatinText(text));
}

/** What is left of the question without its test words: the trip it names, if any. */
export const withoutTestWords = (text: string): string => text
  .replace(/(?:шинжи?лгэ+|үзлэг|shinji?l?ge+|[uv]zleg)\p{L}*/giu, " ")
  .replace(/(?:жагсаалт|мэдээлэл|төрөл|төрл|талаар|дэлгэрэнгүй|jagsaalt|medeelel|medeel|turul|torol|talaar|delgerengui|багт|bagt|багц|эрэгтэй|эмэгтэй|eregtei|emegtei|хүн|hun|нэмэлт|nemelt|төлбөр|tulbur|tolbor)\p{L}*/giu, " ");

const PAID = /нэмэлт|төлбөртэй|үнэтэй/iu;
const asksPaid = (text: string) => PAID.test(text) || /nemelt|t[ou]lb[ou]rtei/iu.test(text);
const named = (item: CheckupItem) => item.detail ? `${item.label} (${item.detail})` : item.label;

type Row = { title: string; all: string[]; men: string[]; women: string[]; notes: string[] };

/** One line per group; a test only men or only women get is marked. */
function rowsOf(lists: CheckupList[]): Row[] {
  const men = lists.find((list) => list.audience === "Эрэгтэй"), women = lists.find((list) => list.audience === "Эмэгтэй");
  const both = Boolean(men && women);
  const rows: Row[] = [];
  for (const list of lists) for (const group of list.groups) {
    let row = rows.find((known) => known.title === group.title);
    if (!row) rows.push(row = { title: group.title, all: [], men: [], women: [], notes: [] });
    const other = !both || (list !== men && list !== women) ? null : (list === men ? women! : men!).groups.find((own) => own.title === group.title)?.items.map(named) ?? [];
    for (const item of group.items.map(named)) {
      const to = other === null || other.includes(item) ? row.all : list === men ? row.men : row.women;
      if (!to.includes(item)) to.push(item);
    }
    for (const note of group.notes) if (!row.notes.includes(note)) row.notes.push(note);
  }
  return rows;
}

const written = (row: Row): string => [
  `• ${row.title ? `${row.title}: ` : ""}${row.all.join(", ")}`.trimEnd(),
  row.men.length ? `Эрэгтэй: ${row.men.join(", ")}` : "",
  row.women.length ? `Эмэгтэй: ${row.women.join(", ")}` : "",
  ...row.notes,
].filter(Boolean).join("\n");

/** The lists the question is about: the package's own, or the paid extras; one sex when it names one. */
function listsAsked(trip: TravelTrip, text: string): CheckupList[] {
  const lists = splitHealthCheckup(trip.notes).lists.filter((list) => PAID.test(list.title) === asksPaid(text));
  const sex = /эмэгтэй|emegtei/iu.test(text) ? "Эмэгтэй" : /эрэгтэй|eregtei/iu.test(text) ? "Эрэгтэй" : null;
  const own = sex ? lists.filter((list) => list.audience === sex) : [];
  return own.length ? own : lists;
}

const SENT_BY_STAFF = "Шинжилгээний жагсаалтыг аяллын зөвлөх илгээнэ.";

export type TestListAnswer =
  /** Said as it is; `offered` are the numbered trips in it. */
  | { ready: ReadyReply; offered: string[]; staffNote?: string }
  /** Several trips to choose from, under `note`. */
  | { choose: TravelTrip[]; note: string; staffNote?: string };

/** `scope`: the check-up trips the question can be about, never empty. */
export function testListAnswer(text: string, scope: TravelTrip[]): TestListAnswer {
  const lists = new Map(scope.map((trip) => [trip, listsAsked(trip, text)]));
  const holders = scope.filter((trip) => lists.get(trip)!.length);
  const missing = scope.filter((trip) => !holders.includes(trip));
  const names = (trips: TravelTrip[]) => trips.map((trip) => `«${trip.route_name.trim()}»`).join(", ");
  const staffNote = missing.length ? `Хэрэглэгч шинжилгээний жагсаалт асуусан: илгээнэ үү. ${names(missing)} аяллын тайлбарт жагсаалт алга; нэмбэл бот өөрөө илгээдэг болно.` : undefined;
  const tag = "test_list";
  if (!holders.length) {
    if (scope.length > 1) return { choose: scope, note: `${SENT_BY_STAFF} Шинжилгээтэй аяллууд:`, staffNote };
    const link = publishedTripWebsiteLink(scope[0]);
    return { ready: { tag, tripIds: [scope[0].id], reply: [scope[0].route_name.trim(), ...(link ? [link] : []), SENT_BY_STAFF].join("\n") }, offered: [], staffNote };
  }
  const said = new Set(holders.map((trip) => JSON.stringify(lists.get(trip))));
  if (said.size > 1) return { choose: scope, note: "Аль аяллын шинжилгээний жагсаалт вэ?" };
  const one = holders.length === 1 ? holders[0] : null;
  const link = one ? publishedTripWebsiteLink(one) : null;
  const paid = asksPaid(text);
  const title = paid ? "Нэмэлт төлбөртэй шинжилгээ:" : "Багтсан шинжилгээ, үзлэг:";
  const head = one ? [one.route_name.trim(), title] : ["Шинжилгээтэй аяллууд:", ...holders.map((trip, index) => `${index + 1}. ${trip.route_name.trim()}`), "", title];
  const hasPaid = !paid && splitHealthCheckup(holders[0].notes).lists.some((list) => PAID.test(list.title));
  const foot = [...(hasPaid ? ["Нэмэлт шинжилгээг тусдаа төлбөрөөр хийлгэж болно."] : []), ...(link ? [link] : []),
    ...(missing.length ? [`${names(missing)} аяллын шинжилгээний жагсаалтыг аяллын зөвлөх илгээнэ.`] : []), ...(one ? [] : tripChoiceFooter(holders.length))];
  const rows = rowsOf(lists.get(holders[0])!).map(written);
  const whole = (body: string[]) => [...head, ...body, "", ...foot].join("\n").trim();
  // Too long for one message: the first groups, and how many more there are.
  let shown = rows.length;
  const body = () => shown === rows.length ? rows : [...rows.slice(0, shown), `Өөр ${rows.length - shown} төрөл бий.`];
  while (shown > 1 && whole(body()).length > MAX_CHARS) shown -= 1;
  return { ready: { tag, tripIds: holders.map((trip) => trip.id).concat(missing.map((trip) => trip.id)), reply: whole(body()) }, offered: one ? [] : holders.map((trip) => trip.id), staffNote };
}

/** The open check-up trips. */
export const checkupTrips = (trips: TravelTrip[]): TravelTrip[] => trips.filter((trip) => trip.status === "active"
  && (isCheckupTrip(trip) || splitHealthCheckup(trip.notes).lists.length > 0));
