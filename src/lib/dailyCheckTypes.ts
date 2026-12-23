/** What the «Өдрийн шалгалт» card receives (dailyCheck.ts); safe to import in the browser. */
export type CheckPerson = { senderId: string; name: string; at: string; /** What the admin wrote back within a day; "" when nothing. */ admin: string };
/** One question the bot left unanswered, with everybody who asked it that day. A lost message has no text. */
export type CheckItem = { kind: "silent" | "lost"; question: string; people: CheckPerson[] };
export type DailyCheckResponse = { ok: true; day: number; wrote: number; items: CheckItem[] };
/** Today and the six days before it: the delivery records are kept for a week. */
export const CHECK_DAYS = 7;
