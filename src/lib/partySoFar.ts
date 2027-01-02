/**
 * A family told bit by bit under a list of trips: «2 том хүн», then «13 настай хүүхэд»; «1 том», «3 хүүхэд», then
 * «6, 11, 13 настай» (chats of 2026-12-31: each line replaced the one before, and the bot asked how many adults go again).
 * Returns the whole party in one line, or null when the message says it all, or nothing was said before.
 */
import type { ConstraintLedger } from "./constraintLedger";
import { buildTripRequest, type RequestedPassenger } from "./tripRequest";
import type { TravelTrip } from "./travelTypes";

const AGES = /^\s*(?:(?:хүүхэд|huuhed)\s*)?(\d{1,2}(?:\s*(?:,|\.|ба|болон|ba|bolon|\s)\s*\d{1,2})*)\s*(?:настай|нас|nastai|nas)?\s*(?:хүүхэд(?:тэй)?|huuhed(?:tei)?)?\s*[.!]*\s*$/iu;
/** Nothing but people and ages: «13 настай хүүхэд», «6, 11, 13 настай», «1 том». */
export const onlyAboutParty = (text: string): boolean => !/\p{L}/u.test(text.toLowerCase()
  .replace(/(?:настай|нас|хүүхд?э?д\p{L}*|хүн|том|нярай|сартай|болон|ба|nastai|nas|huuhe?d\p{L}*|hun|tom|nyarai|sartai|bolon|ba)/gu, " "));
const total = (rows: RequestedPassenger[]) => rows.reduce((sum, row) => sum + row.count, 0);
const isGrownUp = (row: RequestedPassenger) => row.kind === "adult" && row.age === undefined;

export function partySoFar(ledger: ConstraintLedger | null, text: string, trips: TravelTrip[], now: Date): string | null {
  const before = ledger?.passengers ?? [];
  if (!before.length) return null;
  const grownUps = total(before.filter(isGrownUp));
  const children = before.filter((row) => !isGrownUp(row));
  const ages = /нас|nas/iu.test(text) ? (AGES.exec(text)?.[1].match(/\d{1,2}/gu) ?? []).map(Number) : [];
  const said = buildTripRequest(text, trips, undefined, now);
  if (said.passengersExclusive || said.passengers.some(isGrownUp)) {
    // «1 том» after «3 хүүхэд»: the children stay.
    return !said.passengersExclusive && said.passengers.length === 1 && !grownUps && children.length && !(children.some((row) => row.kind === "infant") && children.some((row) => row.kind !== "infant")) ? `${text.trim()}, ${words(children)}` : null;
  }
  if (!grownUps || (!said.passengers.length && !ages.length)) return null;
  // «65, 70 настай» are the grown-ups' own ages.
  if (ages.some((age) => age >= 18)) return null;
  const told = ages.map((age) => `${age} настай хүүхэд`).join(", ");
  if (!children.length) return `${grownUps} том хүн, ${ages.length ? told : text.trim()}`;
  // Children were told before: their ages now, or one more child with an age. Anything else would drop somebody, so it is not joined.
  if (!ages.length || children.some((row) => row.kind === "infant")) return null;
  if (children.every((row) => row.age === undefined)) return total(children) === ages.length ? `${grownUps} том хүн, ${told}` : null;
  if (children.some((row) => row.age === undefined || row.ageUnit === "month")) return null;
  return children.every((row) => ages.includes(row.age!)) ? `${grownUps} том хүн, ${told}` : `${grownUps} том хүн, ${words(children)}, ${told}`;
}

const words = (rows: RequestedPassenger[]) => rows.map((row) => `${row.age === undefined ? `${row.count} ` : ""}${row.age === undefined ? "" : `${row.age} настай `}${row.kind === "infant" ? "нярай" : "хүүхэд"}`).join(", ");
