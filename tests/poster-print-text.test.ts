import assert from "node:assert/strict";
import test from "node:test";
import { printableMarkup, printableText, programDayCount, withCompanyContacts } from "../src/lib/poster/printText";

test("what the PDF font cannot draw is written another way, never as an empty box", () => {
  for (const [from, to] of [
    ["😊 АЯЛАЛ БҮХЭН ДАВТАГДАШГҮЙ😊", " АЯЛАЛ БҮХЭН ДАВТАГДАШГҮЙ"],
    ["📞", "Утас:"],
    ["✈️ Нислэг", " Нислэг"],
    ["Зочид буудал ⭐⭐⭐", "Зочид буудал 3*"],
    ["5⭐ буудал", "5* буудал"],
    ["Эрээн → Жининь", "Эрээн – Жининь"],
    ["08：10-12:00 （чөлөөт цаг）", "08:10-12:00 (чөлөөт цаг)"],
    ["【Их ордон】", "«Их ордон»"],
    ["Чэнхуан 城隍庙 сүм", "Чэнхуан сүм"],
    ["усан парк (永亮温泉水世界)", "усан парк"],
    ["ХЯТАД\u{FFFE}ын", "ХЯТАД-ын"],
    ["👨‍👩‍👧 гэр бүл 🇲🇳", " гэр бүл "],
  ]) assert.equal(printableText(from), to);
  const plain = "1,290,000₮ · 5–7 өдөр  «Уудам» © №1 #2 *3";
  assert.equal(printableText(plain), plain, "ordinary text is not touched");
});

test("only the text between tags changes, never a photo's address", () => {
  const photo = `<div style="background-image:url(https://x.mn/a→b.jpg)">`;
  assert.equal(printableMarkup(`${photo}А → Б</div>`), `${photo}А – Б</div>`);
});

test("a poster without contacts prints the company's; its own are kept", () => {
  const company = { phones: "7700-0001, 9900 0002", address: "Оффис 1" };
  assert.deepEqual(withCompanyContacts({ contacts: undefined }, company), { contacts: { phones: ["7700 0001", "9900 0002"], address: "Оффис 1" } });
  const own = { contacts: { phones: ["8800 0003"], address: "Б", email: "a@b.mn" } };
  assert.deepEqual(withCompanyContacts(own, company), own);
});

test("days that only hold an extra photo after the trip's end are not printed in the program", () => {
  const written = (day: number) => ({ day, route: "А", summary: "" });
  const photo = (day: number) => ({ day, route: "", summary: "", photo: "https://x.mn/a.jpg" });
  assert.equal(programDayCount({ duration_days: 2, days: [written(1), written(2), photo(3), photo(4)] }), 2);
  assert.equal(programDayCount({ duration_days: 3, days: [written(1), photo(2), photo(3), photo(4)] }), 3, "an unwritten day of the trip stays");
  assert.equal(programDayCount({ duration_days: 2, days: [written(1), written(2), written(3)] }), 3, "a written day always prints");
  assert.equal(programDayCount({ days: [written(1), photo(2)] }), 2, "length unknown: everything prints");
  assert.equal(programDayCount({ duration_days: 1, days: [photo(1), { day: 2, meals: { breakfast: false } }] }), 2);
});
