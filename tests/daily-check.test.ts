/** «Өдрийн шалгалт» (dailyCheck.ts): which of a day's chats are listed. Invented customers and messages. */
import assert from "node:assert/strict";
import test from "node:test";
import { applyTestEnv } from "./helpers/env";
import type { ChatRow, OutcomeRow } from "../src/lib/dailyCheck";

applyTestEnv();
const from = Date.parse("2098-02-01T16:00:00Z"), to = from + 86_400_000, MINUTE = 60_000;

test("the daily check lists what the bot left unanswered", async (context) => {
  const { checkDay, dayWindow } = await import("../src/lib/dailyCheck");
  const { hashIdentifier } = await import("../src/lib/observability");
  let id = 0;
  const said = (senderId: string, role: string, text: string, minutes: number): ChatRow => ({ id: ++id, senderId, name: `Нэр ${senderId}`, role, text, at: from + minutes * MINUTE });
  const outcome = (senderId: string, minutes: number, status: string, silent = ""): OutcomeRow => ({ senderHash: hashIdentifier(senderId), at: from + minutes * MINUTE, status, silent });
  const check = (rows: ChatRow[], outcomes: OutcomeRow[], lost: Array<{ senderHash: string; at: number }> = []) => checkDay({ rows, outcomes, lost, from, to });

  await context.test("a silent question, with the admin's later answer", () => {
    const items = check([said("a", "user", "Тарвин аялал усан парктай юу", 10), said("a", "staff", "Тийм, усан парктай", 90)], [outcome("a", 10.1, "silent", "ai_no_data")]);
    assert.equal(items.length, 1);
    assert.equal(items[0].question, "Тарвин аялал усан парктай юу");
    assert.equal(items[0].people[0].admin, "Тийм, усан парктай");
  });
  await context.test("the same question from several people is one line, and comes first", () => {
    const items = check([said("a", "user", "Визтэй юу", 5), said("b", "user", "Үнэ нь төлбөртэй эсэх?", 1), said("c", "user", "үнэ нь төлбөртэй эсэх", 2), said("c", "user", "Үнэ нь төлбөртэй эсэх?", 3)],
      [outcome("a", 5, "silent", "ai_refer"), outcome("b", 1, "silent", "ai_refer"), outcome("c", 2, "silent", "ai_refer"), outcome("c", 3, "silent", "ai_refer")]);
    assert.deepEqual(items.map((item) => item.people.map((one) => one.senderId)), [["b", "c"], ["a"]]);
  });
  await context.test("answered, held by the admin, a greeting or another day: not listed", () => {
    assert.deepEqual(check([
      said("a", "user", "Үнэ хэд вэ", 1), said("a", "assistant", "", 1.2),
      said("b", "user", "Суудал бий юу", 1), said("c", "user", "Сайн байна уу", 1), said("d", "user", "Үнэ хэд вэ", 1441),
    ], [outcome("a", 1.2, "answered"), outcome("b", 1.1, "silent", "paused:operator_reply"), outcome("c", 1.1, "silent", "ai_refer"), outcome("d", 1441, "silent", "ai_refer")]), []);
  });
  await context.test("an answer to the next message does not hide the silent one before it", () => {
    const items = check([said("a", "user", "Визтэй юу", 1), said("a", "user", "Үнэ хэд вэ", 4), said("a", "assistant", "", 4.2)], [outcome("a", 1.1, "silent", "ai_refer"), outcome("a", 4.2, "answered")]);
    assert.deepEqual(items.map((item) => item.question), ["Визтэй юу"]);
  });
  await context.test("a message that was never handled is listed first", () => {
    const items = check([said("a", "user", "Визтэй юу", 1), said("b", "staff", "Сайн байна уу", 40)], [outcome("a", 1.1, "silent", "ai_refer")], [{ senderHash: hashIdentifier("b"), at: from + 30 * MINUTE }]);
    assert.deepEqual(items.map((item) => [item.kind, item.people[0].senderId, item.people[0].admin]), [["lost", "b", "Сайн байна уу"], ["silent", "a", ""]]);
  });
  await context.test("a day is Ulaanbaatar's day", () => {
    assert.deepEqual(dayWindow(0, Date.parse("2098-02-02T15:59:00Z")), { from, to });
    assert.deepEqual(dayWindow(1, Date.parse("2098-02-02T16:00:00Z")), { from, to });
  });
});
