/**
 * Owner, 2026-12-16: after a destination, «шууд нислэгтэй юу» gets that destination's direct-flight trips, their pages,
 * and then «Өөр чиглэлийн шууд нислэгтэй аялал сонирхож байна уу?» when other places have such trips. A typed «тийм»
 * under that question asks for them: it is read as «өөр чиглэлийн шууд нислэгтэй аялал байна уу», which the routing
 * answers with the trips of that kind going anywhere but the destination (fastPathRouting.ts).
 */
import { isProgramOfferYes } from "./programOffer";

const QUESTION = /^Өөр чиглэлийн (.+?) аялал сонирхож байна уу\?$/u;

/** The question asked after a destination's trips of one kind («шууд нислэгтэй», «газрын»…). */
export function otherPlacesQuestion(kind: string): string {
  return `Өөр чиглэлийн ${kind} аялал сонирхож байна уу?`;
}

/** The customer's «тийм» directly under the question, as the question it accepts; else null. */
export function otherPlacesOfferAccepted(history: Array<{ role: string; text: string }>, text: string): string | null {
  const last = history.at(-1);
  if (!last || last.role !== "assistant" || !isProgramOfferYes(text)) return null;
  const kind = QUESTION.exec(last.text.trim().split("\n").at(-1)?.trim() ?? "")?.[1];
  return kind ? `өөр чиглэлийн ${kind} аялал байна уу` : null;
}
