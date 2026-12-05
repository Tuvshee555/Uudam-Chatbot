import assert from "node:assert/strict";
import test from "node:test";
import { SAVE_QUESTION_ID, newTripQuestions, newTripQuestionsIntro, saveChoiceOf } from "../src/lib/newTripQuestions";

/**
 * Live 2026-12-05: a New Year land+flight file with no departure date, «9ө 8ш» over an 8-day program, a child price
 * «буудалд оргүй» with no age and no infant price became a card with the gaps as small notes; Claude asked the owner
 * the four questions itself. The assistant now asks them in one dialog. Invented places.
 */
const NOW = new Date("2026-12-05T04:00:00Z");
const day = (n: number, title: string, description: string) => ({ day: n, title, description });

function card(fields: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return {
    actions: [{
      action: "upsert",
      fields: {
        route_name: "Норвел, Лумиа хотын шинэ жилийн газар нислэг хосолсон аялал",
        duration_text: "9 өдөр 8 шөнө",
        departure_dates: [],
        adult_price: 1_890_000, child_price: 1_690_000, infant_price: null,
        ...fields,
        extra: {
          program_duration_text: "9 өдөр 8 шөнө",
          age_rules: { adult: "", child: "", infant: "" },
          important_notes: ["Хүүхдийн үнэ буудалд оргүй хүүхдэд хамаарна"],
          itinerary_days: [
            day(1, "УЛААНБААТАР", "Улаанбаатар хотоос эхэлнэ. /Унтлагын плацкарт/"),
            day(2, "ЗАМЫН ҮҮД – ЭРЭЭН – НОРВЕЛ", "Замын үүд-Эрээн хотоор хил гарна. Норвел хот руу ниснэ."),
            day(3, "НОРВЕЛ", "Чөлөөт өдөр."),
            day(4, "НОРВЕЛ – ЛУМИА", "Лумиа хотод хүрнэ."),
            day(5, "ЛУМИА", "Номын сан үзнэ."),
            day(6, "ЛУМИА – ЭРЭЭН", "Эрээн хот руу ниснэ."),
            day(7, "ЭРЭЭН – ЗАМЫН ҮҮД", "Эрээн-Замын Үүд хилээр орно. 18:00 цагаас вагондаа сууна."),
            day(8, "УЛААНБААТАР", "УБТЗ вокзал дээр ирээд аялал өндөрлөнө."),
          ],
          ...extra,
        },
      },
    }],
  };
}

test("a new trip's card asks the four questions its file left open, in one dialog", () => {
  const questions = newTripQuestions(card(), NOW);
  assert.deepEqual(questions.map((question) => question.id), ["dates", "duration", "child", SAVE_QUESTION_ID]);
  assert.match(newTripQuestionsIntro(questions), /3 зүйлийг тодруулъя/);

  const [dates, duration, child, save] = questions;
  assert.deepEqual(dates.options.map((option) => option.label), ["12/27", "12/28", "12/29", "12/30", "Одоохондоо тодорхойгүй"], "a New Year trip offers the year-end departures");
  assert.match(dates.options[0].description || "", /12\/27-нд Улаанбаатараас гарч 1\/3-нд ирнэ \(8 өдөр\)/, "the program's own length, not the header's slip");
  assert.equal(dates.options[0].recommended, true);
  assert.equal(dates.custom_label, "Гарах өдөр");

  assert.match(duration.text, /«9 өдөр 8 шөнө» гэж бичсэн ч хөтөлбөрт 8 өдөр/);
  assert.equal(duration.options[0].label, "8 өдөр 7 шөнө (хөтөлбөрөөр)", "a program from Ulaanbaatar back to Ulaanbaatar is the whole trip");
  assert.equal(duration.options[0].recommended, true);

  assert.match(child.text, /1,690,000₮ \(ор эзлэхгүй\) — файлд нас бичигдээгүй, нярайн үнэ ч алга/);
  assert.equal(child.options[0].label, "Хүүхэд 2-11, нярай асуух");
  assert.match(child.options[0].answer, /Хүүхэд 2-11 нас, ор эзлэхгүй 1,690,000₮\. Нярайн үнэ файлд алга — хоосон үлдээ\./);

  assert.deepEqual(save.options.map((option) => option.answer), ["publish", "draft"]);
  assert.equal(saveChoiceOf("publish"), "publish");
  assert.equal(saveChoiceOf("Нийтлэх"), null);
});

test("nothing is asked when the card already has the dates, a consistent length and the fares' ages", () => {
  const complete = card({ departure_dates: ["2026-12-27"], duration_text: "8 өдөр 7 шөнө", infant_price: 0 },
    { program_duration_text: "8 өдөр 7 шөнө", age_rules: { child: "2-11 нас, ор эзлэхгүй", infant: "0-2 нас" } });
  assert.deepEqual(newTripQuestions(complete, NOW), []);
});

test("only the open questions are asked: a trip with dates and ages but no infant fare asks about the infant", () => {
  const someOpen = card({ departure_dates: ["2026-12-27"], duration_text: "8 өдөр 7 шөнө" },
    { program_duration_text: "8 өдөр 7 шөнө", age_rules: { child: "2-11 нас" } });
  const questions = newTripQuestions(someOpen, NOW);
  assert.deepEqual(questions.map((question) => question.id), ["child", SAVE_QUESTION_ID]);
  assert.equal(questions[0].header, "Нярай");
});

test("a trip that is not New Year gets no guessed dates, only «not yet» and a typed date", () => {
  const plain = card({ route_name: "Норвел, Лумиа хотын аялал" });
  const dates = newTripQuestions(plain, NOW)[0];
  assert.deepEqual(dates.options.map((option) => option.label), ["Одоохондоо тодорхойгүй"]);
});

test("a card with several trips, or an edit of a saved trip, gets no dialog here", () => {
  const two = { actions: [...card().actions, ...card().actions] };
  assert.deepEqual(newTripQuestions(two, NOW), []);
  assert.deepEqual(newTripQuestions({ actions: [{ action: "patch", trip_id: "t-1", fields: {} }] }, NOW), []);
});

test("the page: the dialog sits on the card's request; its answers revise the card and the save choice travels apart", async () => {
  const { cardDialogAnswer, newTripDialogMessage, restoreThread } = await import("../src/components/admin/assistantChatLogic");
  const proposal = card() as never;
  assert.equal(newTripDialogMessage(proposal, null, "a1", NOW), null, "no stored request, nothing to revise");
  const dialog = newTripDialogMessage(proposal, 812, "a1", NOW)!;
  assert.equal(dialog.requestId, 812);
  assert.deepEqual(dialog.questions?.map((question) => question.id), ["dates", "duration", "child", SAVE_QUESTION_ID]);

  assert.equal(cardDialogAnswer(dialog, { dates: { option: 0 }, duration: { option: 0 }, child: { option: 0 } }), null, "every question needs an answer, the save too");
  const split = cardDialogAnswer(dialog, { dates: { option: 0 }, duration: { option: 0 }, child: { option: 0 }, save: { option: 0 } })!;
  assert.equal(split.save, "publish");
  assert.doesNotMatch(split.answer.instruction, /publish|Нийтлэх/, "the save is not sent to the reviser");
  assert.match(split.answer.instruction, /^1\) Гарах өдөр: 12\/27\.\n2\) Хугацаа: 8 өдөр 7 шөнө \(хөтөлбөрөөр\)\.\n3\) Хүүхэд 2-11 нас/);
  assert.match(split.answer.shown, /Нийтлэх: Нийтлэх$/);
  const typed = cardDialogAnswer(dialog, { dates: { text: "1/3, 1/10" }, duration: { option: 1 }, child: { option: 2 }, save: { option: 1 } })!;
  assert.equal(typed.save, "draft");
  assert.match(typed.answer.instruction, /^1\) Огноо: 1\/3, 1\/10/);

  // A card marked to save itself is never saved again after a reload.
  const thread = JSON.stringify({ v: 1, sessionId: "s1", savedAt: Date.now(), messages: [{ id: "p1", role: "assistant", kind: "proposal", status: "pending", proposal: { summary: "", actions: [], conflicts: [] }, requestId: 812, autoSave: "publish", clarifications: [], sent: "", instruction: "" }] });
  const restored = restoreThread(thread);
  assert.ok(restored);
  assert.equal((restored!.messages[0] as { autoSave?: string }).autoSave, undefined);
});

/**
 * Live 2026-12-05: a program sheet with no fare at all (6 days, direct flight) became a card «үнэ оруулаагүй» and the
 * dialog asked only the dates and the infant fare; the owner had to be asked the adult and child fares by Claude.
 */
test("a file with no fare: the dialog asks the fares (adult, child, infant in one answer), not the infant alone", () => {
  const sheet = card({ adult_price: null, child_price: null, duration_text: "6 өдөр 5 шөнө", route_name: "Вэлмор хотын аялал" }, {
    program_duration_text: "6 өдөр 5 шөнө",
    important_notes: [],
    itinerary_days: [
      day(1, "УЛААНБААТАР – ВЭЛМОР", "УБ хотоос шууд нисч Вэлмор хотод хүрнэ."),
      day(2, "ВЭЛМОР", "Өглөөний цай ууна."), day(3, "ВЭЛМОР", "Аквариум."), day(4, "ВЭЛМОР", "Музей."), day(5, "ВЭЛМОР", "Чөлөөт өдөр."),
      day(6, "ВЭЛМОР – УЛААНБААТАР", "Вэлмор хотоос УБ хот руу нисэж, аялал өндөрлөнө."),
    ],
  });
  const questions = newTripQuestions(sheet, NOW);
  assert.deepEqual(questions.map((question) => question.id), ["dates", "price", SAVE_QUESTION_ID]);
  const price = questions[1];
  assert.match(price.text, /«Вэлмор хотын аялал» файлд үнэ бичигдээгүй\. Том хүн, хүүхдийн үнэ хэд вэ\?/);
  assert.equal(price.custom_label, "Том хүн, хүүхэд, нярай");
  assert.equal(price.options[0].label, "Одоохондоо тодорхойгүй");
  assert.match(newTripQuestionsIntro(questions), /2 зүйлийг тодруулъя/);

  // A fare held only on a price row counts: no fare question then.
  const rowPriced = card({ adult_price: null }, { price_groups: [{ dates: [], adult_price: 2_000_000, passenger_prices: [] }] });
  assert.ok(!newTripQuestions(rowPriced, NOW).some((question) => question.id === "price"));
  assert.ok(!newTripQuestions(card(), NOW).some((question) => question.id === "price"), "a priced card is never asked its fare");
});
