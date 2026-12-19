import assert from "node:assert/strict";
import test from "node:test";
import { applyTestEnv } from "./helpers/env";

/**
 * The follow-up series' rules on their own (followUpSeriesRules.ts): when each of the three messages is due, what
 * stops the series, and which consultant chats it may enter. No database, no Meta, no model. Invented trips and places.
 */
applyTestEnv();

const MIN = 60_000;
const HOUR = 60 * MIN;
/** 14:00 in Ulaanbaatar. */
const T0 = Date.parse("2098-02-01T06:00:00Z");
const LINK = "https://uudamtravel.mn/trips/norvel-hotyn-aylal";
const CARD = "НОРВЕЛ ХОТЫН АЯЛАЛ\nТом хүн: 1,791,000₮\n\nАль өдөр нь танд тохирох вэ?";
const BUSY = "Өдрийн мэнд, манай чат ачаалал ихтэй байгаа тул шууд залгана уу. 7700 0000 Баярлалаа.";

test("follow-up series rules", async (context) => {
  const { planSeries, readStaffText, finalMoment } = await import("../src/lib/followUpSeriesRules");
  const { followUpSeriesMode } = await import("../src/lib/followUpSeriesMode");
  const { NEXT_QUESTION_DATE, NEXT_QUESTION_PROGRAM } = await import("../src/lib/nextQuestionText");
  type Input = Parameters<typeof planSeries>[0];
  type Message = Input["thread"][number];
  const customer = (at: number, text: string, attachment = false): Message => ({ at, from: "customer", text, ...(attachment ? { attachment } : {}) });
  const bot = (at: number, text: string): Message => ({ at, from: "bot", text });
  const staff = (at: number, text: string): Message => ({ at, from: "staff", text, ...(text ? {} : { attachment: true }) });
  /** A customer asked at T0 and the bot answered a second later. */
  const base = (over: Partial<Input> = {}): Input => ({
    now: T0 + 2 * HOUR, thread: [customer(T0, "Норвел хотын аялал үнэ"), bot(T0 + 1000, CARD)], stored: [], spellKey: T0,
    state: { spellKey: null, step: 0, lastAt: null }, armed: { text: NEXT_QUESTION_DATE, at: T0 + 1000 }, pause: null, leads: [],
    isPasted: () => false, phones: "1111 0000 / 2222 0000", senderKey: "fixture", ...over,
  });
  const plan = (over: Partial<Input> = {}) => planSeries(base(over));
  const sent = (over: Partial<Input> = {}) => { const result = plan(over); assert.equal(result.action, "send", JSON.stringify(result)); return result as Extract<typeof result, { action: "send" }>; };
  const stopped = (over: Partial<Input> = {}) => { const result = plan(over); assert.equal(result.action, "stop", JSON.stringify(result)); return (result as Extract<typeof result, { action: "stop" }>).reason; };
  const waiting = (over: Partial<Input> = {}) => { const result = plan(over); assert.equal(result.action, "wait", JSON.stringify(result)); return result as Extract<typeof result, { action: "wait" }>; };

  await context.test("the switch: dry run unless told otherwise; the environment wins over the settings", () => {
    assert.equal(followUpSeriesMode({}, {}), "dry_run");
    assert.equal(followUpSeriesMode({ follow_up_series: "on" }, {}), "on");
    assert.equal(followUpSeriesMode({ follow_up_series: "off" }, {}), "off");
    assert.equal(followUpSeriesMode({ follow_up_series: "on" }, { FOLLOW_UP_SERIES: "off" }), "off");
    assert.equal(followUpSeriesMode({ follow_up_series: "nonsense" }, {}), "dry_run");
  });

  await context.test("message 1: not before a full hour of silence, then the bot's own question under one plain line", () => {
    assert.equal(waiting({ now: T0 + 59 * MIN }).reason, "first_not_due");
    const first = sent({ now: T0 + 72 * MIN });
    assert.equal(first.step, 1);
    assert.equal(first.kind, "question");
    assert.equal(first.final, false);
    const lines = first.text.split("\n");
    assert.equal(lines.at(-1), NEXT_QUESTION_DATE, "the question stays the last line, so its answer is still read");
    assert.match(lines[0], /^(?:Сайн байна уу|Өдрийн мэнд)/u);
    assert.doesNotMatch(first.text, /₮|\d{4}-\d{2}/u, "no price and no date of its own");
    // The hour counts from the last message in the chat, not from the customer's.
    assert.equal(waiting({ now: T0 + 72 * MIN, thread: [customer(T0, "Норвел хотын аялал үнэ"), bot(T0 + 30 * MIN, CARD)] }).reason, "first_not_due");
  });

  await context.test("message 2 is the phone, four hours after message 1; message 3 is the last, 23 hours after the customer", () => {
    const afterFirst = { state: { spellKey: T0, step: 1, lastAt: T0 + 70 * MIN } };
    assert.equal(waiting({ ...afterFirst, now: T0 + 4 * HOUR }).reason, "second_not_due");
    const second = sent({ ...afterFirst, now: T0 + 5 * HOUR + 25 * MIN });
    assert.equal(second.kind, "phone");
    assert.match(second.text, /1111 0000/u, "the first contact number");
    assert.doesNotMatch(second.text, /2222 0000/u);

    const afterSecond = { state: { spellKey: T0, step: 2, lastAt: T0 + 5 * HOUR + 25 * MIN } };
    const wait = waiting({ ...afterSecond, now: T0 + 10 * HOUR });
    assert.equal(wait.reason, "waits_for_final");
    assert.equal(wait.nextAt, T0 + 23 * HOUR, "13:00 the next day in Ulaanbaatar");
    const last = sent({ ...afterSecond, now: T0 + 23 * HOUR + MIN });
    assert.equal(last.kind, "final");
    assert.equal(last.final, true);
    assert.equal(last.step, 3);
    assert.match(last.text, /сонго|шийдсэн/u, "«did you pick your trip?»");
    assert.equal(stopped({ state: { spellKey: T0, step: 3, lastAt: T0 + 23 * HOUR }, now: T0 + 23 * HOUR + 10 * MIN }), "series_complete");
    assert.equal(stopped({ now: T0 + 23.5 * HOUR }), "window_closed", "never near Meta's 24 hours");
  });

  await context.test("the three wordings differ, and a wording this customer already got is not sent again", () => {
    const first = sent({ now: T0 + 72 * MIN, armed: null });
    assert.equal(first.kind, "generic");
    const again = sent({ now: T0 + 72 * MIN, armed: null, stored: [bot(T0 - 50 * HOUR, first.text)] });
    assert.notEqual(again.text, first.text);
  });

  await context.test("the last message is pulled back to 21:00 when 23 hours falls in the quiet hours", () => {
    const ub = (at: number) => new Date(at + 8 * HOUR).toISOString().slice(11, 16);
    assert.equal(ub(finalMoment(Date.parse("2098-02-01T06:00:00Z"))), "13:00", "14:00 → 13:00 the next day");
    assert.equal(ub(finalMoment(Date.parse("2098-02-01T15:30:00Z"))), "21:00", "23:30 → 21:00 the next evening, not 22:30");
    assert.equal(ub(finalMoment(Date.parse("2098-02-01T00:30:00Z"))), "21:00", "08:30 → 21:00 the same evening, not 07:30");
    assert.ok(finalMoment(Date.parse("2098-02-01T00:30:00Z")) > Date.parse("2098-02-01T00:30:00Z"));
    assert.equal(ub(finalMoment(Date.parse("2098-02-01T02:00:00Z"))), "09:00", "10:00 → 09:00 the next day");
  });

  await context.test("a reply ends it: a new customer message starts a new silence from zero", () => {
    const replied = base({ thread: [customer(T0, "Норвел хотын аялал үнэ"), bot(T0 + 1000, CARD), customer(T0 + 3 * HOUR, "3/15"), bot(T0 + 3 * HOUR + 1000, CARD)],
      spellKey: T0 + 3 * HOUR, state: { spellKey: T0, step: 2, lastAt: T0 + 2 * HOUR }, armed: { text: NEXT_QUESTION_PROGRAM, at: T0 + 3 * HOUR + 1000 },
      now: T0 + 3 * HOUR + 30 * MIN });
    assert.equal((planSeries(replied) as { reason: string }).reason, "first_not_due", "the two messages of the earlier silence do not count");
    assert.equal(planSeries({ ...replied, now: T0 + 4 * HOUR + 15 * MIN }).action, "send");
  });

  await context.test("nobody answered the customer: the series never speaks first", () => {
    assert.equal(waiting({ thread: [customer(T0, "Норвел хотын аялал үнэ")], armed: null }).reason, "customer_unanswered");
    assert.equal(waiting({ thread: [customer(T0, "Норвел хотын аялал үнэ"), bot(T0 + 1000, "Таны хүсэлтийг хүлээн авлаа. Манай зөвлөх тантай холбогдоно.")], armed: null }).reason, "bot_last_not_answer");
  });

  await context.test("thanks or ok closes the chat: only the last message goes, at its time", () => {
    const thanks = { thread: [customer(T0 - HOUR, "Норвел хотын аялал үнэ"), bot(T0 - HOUR + 1000, CARD), customer(T0, "за баярлалаа")], armed: null };
    assert.equal(waiting({ ...thanks, now: T0 + 3 * HOUR }).reason, "closer_waits_for_final");
    const last = sent({ ...thanks, now: T0 + 23 * HOUR + MIN });
    assert.equal(last.kind, "final");
    assert.equal(last.step, 1, "the only message of this silence");
  });

  await context.test("no, a phone number, a file, a booking, a question for staff: nothing", () => {
    const after = (text: string) => ({ thread: [customer(T0 - HOUR, "Норвел хотын аялал үнэ"), bot(T0 - HOUR + 1000, CARD), customer(T0, text), bot(T0 + 1000, CARD)] });
    assert.equal(stopped(after("үгүй ээ")), "customer_declined");
    assert.equal(stopped(after("хэрэггүй")), "customer_declined");
    assert.equal(stopped(after("88112233 залгаарай")), "phone_given");
    assert.equal(stopped({ stored: [customer(T0 - 5 * 24 * HOUR, "миний дугаар 99001122")] }), "phone_given", "a number left days ago too");
    assert.equal(stopped({ thread: [customer(T0 - HOUR, "Норвел хотын аялал үнэ"), bot(T0 - HOUR + 1000, CARD), customer(T0, "", true), bot(T0 + 1000, "Файл хүлээн авлаа.")] }), "customer_file");
    assert.equal(stopped({ leads: [{ kind: "booking", status: "new_lead", assigned: false, phone: false, at: T0 }] }), "lead_in_progress");
    assert.equal(stopped({ leads: [{ kind: "handoff", status: "contacted", assigned: false, phone: false, at: T0 - HOUR }] }), "lead_in_progress");
    assert.equal(stopped({ leads: [{ kind: "handoff", status: "new_lead", assigned: true, phone: false, at: T0 - HOUR }] }), "lead_in_progress");
    assert.equal(waiting({ leads: [{ kind: "handoff", status: "new_lead", assigned: false, phone: false, at: T0 + 500 }] }).reason, "awaiting_staff",
      "the bot passed part of the question to staff: they answer first");
    assert.equal(stopped({ pause: "manual" }), "paused:manual", "«Би хариулна» is never touched");
    assert.equal(stopped({ pause: "booked_customer" }), "paused:booked_customer");
    assert.equal(waiting({ pause: "handoff" }).reason, "paused:handoff", "after «connect to a person» staff answer first");
  });

  await context.test("what a consultant wrote: links, prices, dates and pasted texts are read; anything else is not", () => {
    const none = () => false;
    assert.equal(readStaffText(LINK, none), "link");
    assert.equal(readStaffText(`Сайн байна уу ${LINK}`, none), "link");
    assert.equal(readStaffText("4490000", none), "info");
    assert.equal(readStaffText("Том хүн 1,791,000₮, хүүхэд 1,591,000₮. 3 сарын 15-нд гарна", none), "info");
    assert.equal(readStaffText("Шууд нислэгтэй, 6 өдөр 5 шөнө, хоол багтсан", none), "info");
    assert.equal(readStaffText(BUSY, none), "call_us");
    assert.equal(readStaffText("sn bainu ta oor yamar aylal sonirhoj baina", (text) => text.startsWith("sn bainu")), "info", "a text pasted to several customers");
    assert.equal(readStaffText("Норвел аялал 3 сарын 15-нд гарна", none), null, "a place nobody named in this chat is a word the rules do not know");
    assert.equal(readStaffText("Норвел аялал 3 сарын 15-нд гарна", none, new Set(["норве"])), "info", "the customer already named it");
    assert.equal(readStaffText("", none), null, "a picture: it may be a poster or a bank slip");
    assert.equal(readStaffText("Маргааш оройдоо эргээд хэлье гэж бодож байна шүү", none), null);
    assert.equal(readStaffText("Урьдчилгаа 500,000₮ төлөөд баталгаажуулна", none), null);
    assert.equal(readStaffText("Хөтөлбөр нь энэ байна", none), "info", "«хөтөлбөр» is not «төлбөр»");
    assert.equal(readStaffText("та хэзээ явахаар сонирхож байгаа", none), "info", "a consultant's own question about the trip");
    assert.equal(readStaffText("аялал 1 сарын 2, 3-нд гарна", none), "info");
  });

  await context.test("a consultant who only gave trip information: the series goes on, an hour after their message", () => {
    const linkChat = { thread: [customer(T0, "Норвел хотын аялал үнэ"), bot(T0 + 1000, CARD), staff(T0 + 10 * MIN, LINK)], pause: "operator_reply", armed: null };
    assert.equal(waiting({ ...linkChat, now: T0 + 65 * MIN }).reason, "first_not_due", "an hour from the consultant's message");
    const first = sent({ ...linkChat, now: T0 + 82 * MIN });
    assert.equal(first.kind, "after_link");
    assert.equal(first.staffChat, true);
    // «We are busy, call us» as the answer: the customer has no trip information yet.
    const busy = sent({ thread: [customer(T0, "Норвел хотын аялал үнэ"), staff(T0 + 2 * MIN, BUSY)], pause: "operator_reply", armed: null, now: T0 + 75 * MIN });
    assert.equal(busy.kind, "after_call_us");
    // A price typed by the consultant, with words of this chat.
    assert.equal(sent({ thread: [customer(T0, "Норвел хотын аялал үнэ"), staff(T0 + 5 * MIN, "Норвел аялал том хүн 1,791,000₮")], armed: null, now: T0 + 80 * MIN }).kind, "generic");
  });

  await context.test("a consultant's chat that came to something: silence", () => {
    const chat = (staffText: string, customerAfter?: string) => ({ armed: null, pause: "operator_reply", now: T0 + 3 * HOUR,
      thread: [customer(T0 - HOUR, "Норвел хотын аялал үнэ"), staff(T0 - 50 * MIN, LINK), ...(customerAfter ? [customer(T0, customerAfter)] : [customer(T0, "за")]),
        staff(T0 + 5 * MIN, staffText)] });
    assert.equal(stopped(chat("Урьдчилгаа 500,000₮ төлөөд суудлаа баталгаажуулна")), "business_talk");
    assert.equal(stopped(chat("Гэрээгээ оффис дээр ирж хийнэ")), "business_talk");
    assert.equal(stopped(chat("10% хямдрал байгаа")), "business_talk");
    assert.equal(stopped(chat("20-ны аяллууд 100,000 хямдарсан байгаа")), "business_talk");
    assert.equal(stopped(chat("Хаан банк 5012345678")), "business_talk");
    assert.equal(stopped(chat(LINK, "Маргааш очоод төлбөрөө төлье")), "business_talk", "the customer's own buying talk after the consultant");
    assert.equal(stopped(chat("Автобус 07:00 цагт төв талбайгаас хөдөлнө гэж жолооч хэлсэн шүү")), "staff_unreadable", "not sure means no message");
    assert.equal(stopped(chat("")), "staff_unreadable", "a picture from the consultant");
    assert.equal(stopped({ pause: "operator_reply", armed: null }), "staff_unreadable", "a consultant holds the chat, but nothing they wrote can be read");
    // «Аялахаар төлөвлөж байна» (planning) is not paying.
    assert.equal(plan({ armed: null, now: T0 + 80 * MIN, thread: [customer(T0 - HOUR, "Норвел хотын аялал үнэ"), staff(T0 - 50 * MIN, LINK),
      customer(T0, "3 сард аялахаар төлөвлөж байна"), staff(T0 + 5 * MIN, LINK)] }).action, "send");
  });

  await context.test("a check-in a consultant pasted counts as one of the three", () => {
    const nudged = { armed: null, thread: [customer(T0, "Норвел хотын аялал үнэ"), bot(T0 + 1000, CARD), staff(T0 + 90 * MIN, BUSY)] };
    assert.equal(waiting({ ...nudged, now: T0 + 3 * HOUR }).reason, "second_not_due", "message 1 was the consultant's");
    // The bot's first own message is still about the chat; the consultant already gave the number, so no «call us» again.
    const second = sent({ ...nudged, now: T0 + 5 * HOUR + 45 * MIN });
    assert.deepEqual([second.step, second.kind], [2, "generic"]);
    assert.equal(waiting({ ...nudged, state: { spellKey: T0, step: 1, lastAt: T0 + 5 * HOUR + 45 * MIN }, now: T0 + 10 * HOUR }).reason, "waits_for_final");
    const twice = { armed: null, thread: [...nudged.thread, staff(T0 + 4 * HOUR, "Өдрийн мэнд, манайх ачаалал ихтэй байгаа тул шууд залгана уу - 7700 0000")] };
    assert.equal(waiting({ ...twice, now: T0 + 6 * HOUR }).reason, "waits_for_final");
    const last = sent({ ...twice, now: T0 + 23 * HOUR + MIN });
    assert.equal(last.kind, "final");
    assert.equal(last.step, 3);
    // The consultant already asked «did you pick your trip?»: the series does not ask it again.
    const asked = { armed: null, thread: [...nudged.thread, staff(T0 + 4 * HOUR, "Сайн байна уу. Та аяллаа сонгосон уу? 7700 0000 дугаарт холбогдоорой")] };
    assert.equal(stopped({ ...asked, now: T0 + 6 * HOUR }), "final_already_asked");
    assert.equal(stopped({ armed: null, thread: [customer(T0, "Норвел хотын аялал үнэ"), bot(T0 + 1000, CARD), staff(T0 + 3 * HOUR, asked.thread.at(-1)!.text)], now: T0 + 23 * HOUR + MIN }), "final_already_asked");
    // A consultant's «call us», however late, is their answer when nobody had answered the customer: not a nudge.
    const late = sent({ armed: null, pause: "operator_reply", thread: [customer(T0, "Норвел хотын аялал үнэ"), staff(T0 + 3 * HOUR, BUSY)], now: T0 + 4 * HOUR + 15 * MIN });
    assert.deepEqual([late.step, late.kind], [1, "after_call_us"]);
    assert.match(late.text, /уучлаарай/u, "the customer's question was never answered");
  });

  await context.test("a dry run beside the old follow-up reads that message as if it had not been sent", () => {
    const withOld = { armed: null, thread: [customer(T0, "Норвел хотын аялал үнэ"), bot(T0 + 1000, CARD), bot(T0 + 31 * MIN, NEXT_QUESTION_PROGRAM)], now: T0 + 72 * MIN };
    const dry = sent({ ...withOld, ignoreLegacyFollowUp: true });
    assert.equal(dry.step, 1);
    assert.equal(dry.kind, "question");
    assert.ok(dry.text.endsWith(NEXT_QUESTION_PROGRAM));
    // With the series on, a follow-up sent just before the switch is message 1.
    assert.equal(waiting(withOld).reason, "second_not_due");
  });

  await context.test("the bot's «which trip?» left unanswered is asked again, not «did you see the information?»", () => {
    const clarify = sent({ armed: null, thread: [customer(T0, "Хөтөлбөр"), bot(T0 + 1000, "Аль аялал вэ?")], now: T0 + 75 * MIN });
    assert.equal(clarify.kind, "ask_again");
    assert.match(clarify.text, /чиглэл|ямар аялал/u);
    assert.doesNotMatch(clarify.text, /үзэж амжсан|үзсэн үү/u, "nothing was sent to look at");
  });

  await context.test("a list of trips nobody picked from is asked about, not «which direction?» again", () => {
    // On Messenger the list is pictures under one short line; the stored answer holds the list itself.
    const LIST = "Аяллууд:\n\n1. Норвел хотын аялал · 1,791,000₮\n2. Норвел нуурын аялал · 2,191,000₮\n\nАль аяллыг нь сонирхож байна вэ? Дугаарыг нь бичээрэй 😊";
    const SHORT = "Аль нь таалагдаж байна вэ? Дугаарыг нь бичээрэй 😊";
    const stored = sent({ armed: null, now: T0 + 75 * MIN, thread: [customer(T0, "Норвел аялал байна уу"), bot(T0 + 1000, SHORT)],
      stored: [customer(T0, "Норвел аялал байна уу"), bot(T0 + 1000, LIST)] });
    assert.equal(stored.kind, "after_list");
    assert.match(stored.text, /аяллуудаас/u);
    assert.doesNotMatch(stored.text, /чиглэл|ямар аялал|₮|Норвел/u, "the customer already named the place; no fact of its own");
    const pictures = sent({ armed: null, now: T0 + 75 * MIN,
      thread: [customer(T0, "Норвел аялал байна уу"), bot(T0 + 1000, SHORT), { at: T0 + 2000, from: "bot", text: "", attachment: true }, { at: T0 + 3000, from: "bot", text: "", attachment: true }] });
    assert.equal(pictures.kind, "after_list");
    // A list from an earlier silence is not this one's.
    const old = sent({ armed: null, now: T0 + 75 * MIN, thread: [customer(T0, "Хөтөлбөр"), bot(T0 + 1000, "Аль аялал вэ?")],
      stored: [bot(T0 - HOUR, LIST), customer(T0, "Хөтөлбөр"), bot(T0 + 1000, "Аль аялал вэ?")] });
    assert.equal(old.kind, "ask_again");
  });

  await context.test("the bot answered and a consultant then asked a question of their own: no apology for not answering", () => {
    const ASKED = "Ө.мэнд. Та хэдний аялал сонирхож байна вэ? Хэдэн хүн бэ? Холбоо барих дугаараа үлдээвэл бид дэлгэрэнгүй мэдээлэл өгье";
    const chat = (text: string, pasted = false) => ({ armed: null, pause: "operator_reply", now: T0 + 80 * MIN, isPasted: () => pasted,
      thread: [customer(T0, "Норвел хотын аялал үнэ"), bot(T0 + 1000, CARD), staff(T0 + 2 * MIN, text)] });
    const asked = sent(chat(ASKED));
    assert.equal(asked.kind, "staff_question");
    assert.match(asked.text, /асуулт/u);
    assert.doesNotMatch(asked.text, /уучлаарай|амжаагүй|чадаагүй/u, "the customer was answered");
    // «We are busy, call us» and a pasted check-in are not a question the consultant is waiting on.
    assert.equal(sent(chat(BUSY)).kind, "after_call_us");
    assert.equal(sent(chat(ASKED, true)).kind, "after_call_us");
    // Nobody had answered the customer before the consultant asked: as before.
    assert.equal(sent({ armed: null, pause: "operator_reply", now: T0 + 80 * MIN, thread: [customer(T0, "Норвел хотын аялал үнэ"), staff(T0 + 2 * MIN, ASKED)] }).kind, "after_call_us");
  });

  await context.test("a silence first looked at late gets the last message alone, not message 1 an hour before it", () => {
    const late = waiting({ now: T0 + 22 * HOUR });
    assert.equal(late.reason, "waits_for_final");
    assert.equal(late.nextAt, T0 + 23 * HOUR);
    assert.equal(sent({ now: T0 + 23 * HOUR + MIN }).kind, "final");
  });

  await context.test("the send time is spread per customer, never more than ten minutes", () => {
    const due = new Set(["a", "b", "c", "d", "e", "f"].map((senderKey) => waiting({ now: T0 + 30 * MIN, senderKey }).nextAt - (T0 + 1000 + HOUR)));
    assert.ok(due.size > 1, "not everyone on the same minute");
    for (const extra of due) assert.ok(extra >= 0 && extra < 10 * MIN, String(extra));
  });
});
