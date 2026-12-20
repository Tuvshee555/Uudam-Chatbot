/** The contract's own arithmetic, wording, names and Word file (src/lib/contracts). Invented people, trips and company; no database, no model. */
import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { contractDocument } from "../src/lib/contracts/docx";
import { autoTitle, autoTitleOwner, changeField, contractTotal, fileNameOf, firstTourist, newContractForm, moneyWarnings, nextNumber, NO_AUTO, patchForm, savedAuto, toNumber, toTitleCase } from "../src/lib/contracts/form";
import { birthFromRegister, registerFitsBirth, registerOptions, spellsLatin, tidySpelling, toCyrillicName } from "../src/lib/contracts/names";
import { CONTRACT_PAGES, ORGANIZER_LINES, piecesOf, TOURIST_LINES } from "../src/lib/contracts/text";
import { CONTRACT_FIELDS, contractDataFrom, EMPTY_CONTRACT, type ContractOrganizer } from "../src/lib/contracts/types";
import { Packer } from "docx";

const NUMBER = { prefix: "Т-98-1-", suffix: "12" };
const NOW = new Date("2098-12-19T05:00:00Z");
const ORG: ContractOrganizer = {
  companyName: "Туршилт Аялал ХХК", companyRegister: "1234567", representative: "Туршилтын Бат", signerName: "Туршилт овогтой Бат", signerRegister: "АА00000000",
  address: "Туршилтын гудамж 1", phones: "00000000", bankAccount: "Туршилт банк 000 Туршилт Аялал ХХК", numberPrefix: "Т-98-1-",
};

test("a new contract starts today in Ulaanbaatar and runs one month", () => {
  const { data } = newContractForm(NUMBER, new Date("2098-12-18T17:00:00Z")); // already the 19th in Ulaanbaatar
  assert.deepEqual([data.contractYear, data.contractMonth, data.contractDay], ["2098", "12", "19"]);
  assert.deepEqual([data.startYear, data.startMonth, data.startDay, data.endYear, data.endMonth, data.endDay, data.duration], ["2098", "12", "19", "2099", "1", "19", "1 сар"]);
  assert.equal(data.contractNumberSuffix, "12");
});

test("the term follows the trip; a typed one is kept", () => {
  let form = patchForm(newContractForm(NUMBER, NOW), { tripYear: "2099", tripMonth: "1", tripDay: "30" });
  assert.deepEqual([form.data.duration, form.data.endMonth, form.data.endDay], ["2 сар", "2", "19"]);
  form = changeField(form, "duration", "3 сар");
  assert.deepEqual([form.data.endMonth, form.data.endDay], ["3", "19"]);
  form = changeField(form, "endDay", "25");
  form = changeField(form, "startDay", "1");
  assert.equal(form.data.endDay, "25");
  const monthEnd = patchForm(newContractForm(NUMBER, NOW), { startYear: "2099", startMonth: "1", startDay: "31", tripYear: "", tripMonth: "", tripDay: "" });
  assert.deepEqual([monthEnd.data.endMonth, monthEnd.data.endDay], ["2", "28"]);
});

test("the total covers all four lines and the extra cost, until staff type their own", () => {
  let form = patchForm(newContractForm(NUMBER, NOW), { adultCount: "4", adultPrice: "3,590,000", childCount: "1", childPrice: "2990000", smallChildCount: "2", smallChildPrice: "1 000 000", infantCount: "1", infantPrice: "351,000", extraCost: "200000" });
  assert.equal(form.data.totalPrice, "19,901,000");
  assert.equal(contractTotal(form.data), 19_901_000);
  form = changeField(form, "totalPrice", "19,000,000");
  form = changeField(form, "adultCount", "5");
  assert.equal(form.data.totalPrice, "19,000,000");
});

test("the first person named also signs, until the signature block is typed by hand", () => {
  let form = changeField(newContractForm(NUMBER, NOW), "touristName", "Туршилт Болд Уб88010112, Туршилт Сараа Чл92050513");
  assert.deepEqual([form.data.travelerFullName, form.data.travelerRegister], ["Туршилт Болд", "Уб88010112"]);
  form = changeField(form, "travelerFullName", "Туршилт Сараа");
  form = changeField(form, "touristName", "Өөр Хүн Уб77010112");
  assert.equal(form.data.travelerFullName, "Туршилт Сараа");
  assert.deepEqual(firstTourist("1. Bold Test 2. Saraa Test"), { name: "Bold Test", register: "" });
  assert.deepEqual(firstTourist("Б.Болд (Уб 88010112)"), { name: "Б.Болд", register: "Уб88010112" });
});

test("a saved contract opens untouched and an automatic value never creeps into it", () => {
  const saved = contractDataFrom({ touristName: "Туршилт Болд", adultCount: "2", adultPrice: "100000", totalPrice: "150,000", startYear: "2098", startMonth: "1", startDay: "1", duration: "5 хоног" });
  const form = changeField({ data: saved, auto: NO_AUTO }, "travelerPhone", "99000000");
  assert.deepEqual(form.data, { ...saved, travelerPhone: "99000000" });
});

test("names: every word starts with a capital, initials included", () => {
  assert.equal(toTitleCase("б.болд УБ88010112 мөнх-эрдэнэ"), "Б.Болд Уб88010112 Мөнх-Эрдэнэ");
});

test("the contract's own name and file name", () => {
  const { data } = patchForm(newContractForm(NUMBER, NOW), { tripDestination: "Зенора хотын аялал", tripYear: "2098", tripMonth: "12", tripDay: "30", adultCount: "4", childCount: "1", infantCount: "1" });
  assert.equal(autoTitle(data, "Bold Test"), "Bold Test - Зенора хотын аялал - 4 том хүн 1 хүүхэд 1 нярай - 2098.12.30");
  assert.equal(autoTitle(EMPTY_CONTRACT), "Нэргүй гэрээ");
  assert.equal(autoTitleOwner(autoTitle(data, "Bold Test"), data), "Bold Test");
  assert.equal(autoTitleOwner(autoTitle(data), data), "");
  assert.equal(autoTitleOwner("Bold Test - гэр бүл", data), null);
  // Names made before 20 December 2026 still follow the contract.
  assert.equal(autoTitleOwner("Bold Test - Зенора хотын аялал - 2098.12.30 - 4 том 1 хүүхэд 1 нярай", data), "Bold Test");
  assert.equal(autoTitleOwner(autoTitle(data).split(" - ")[0] + " - Зенора хотын аялал - 2098.12.30 - 4 том 1 хүүхэд 1 нярай", data), "");
  assert.equal(fileNameOf('Bold: "A/B" <x>?'), "Bold A B x");
});

test("the next number continues from the newest contract and skips the ones in use", () => {
  assert.equal(nextNumber([]), "1");
  assert.equal(nextNumber(["473", "472", "478", "474", "475"]), "476");
  assert.equal(nextNumber(["000000", "", "абв", "12"]), "13");
});

test("a register number's Latin letters give every Cyrillic reading", () => {
  assert.deepEqual(registerOptions("UP77041599"), ["Уп77041599", "Үп77041599", "Өп77041599"]);
  assert.deepEqual(registerOptions("CHL88010112"), ["Чл88010112"]);
  assert.deepEqual(registerOptions("TSG60020277"), ["Цг60020277"]);
  assert.deepEqual(registerOptions("уб 88010112"), ["Уб88010112"]);
  assert.deepEqual(registerOptions("88010112"), []);
  assert.ok(registerOptions("TS88010112").includes("Тс88010112"));
});

test("a register number carries the birth date, the month 20 higher from 2000", () => {
  assert.equal(registerFitsBirth("Уп77041599", "1977-04-15"), true);
  assert.equal(registerFitsBirth("Уп05240399", "2005-04-03"), true);
  assert.equal(registerFitsBirth("Уп77041599", "1977-04-16"), false);
  assert.equal(registerFitsBirth("Уп77041599", ""), null);
  assert.deepEqual(["UP77041599", "UP05240399", "UP77133599", "UP77023099", "E1234567"].map(birthFromRegister), ["1977-04-15", "2005-04-03", "", "", ""]);
});

test("a Cyrillic name is accepted only when it spells the passport's Latin one", () => {
  for (const [cyrillic, latin] of [["Дэлгэрзаяа Ундрал", "DELGERZAYA UNDRAL"], ["Мөнхбаяр Түвшин", "MUNKHBAYAR TUVSHIN"], ["Цэцэг", "TSETSEG"], ["Ганзориг", "GANZORIG"], ["Оюунчимэг", "OYUNCHIMEG"], ["Хишигжаргал", "KHISHIGJARGAL"]]) assert.ok(spellsLatin(cyrillic, latin), `${cyrillic} = ${latin}`);
  assert.equal(spellsLatin("Болд Ундрал", "DELGERZAYA UNDRAL"), false);
  assert.equal(spellsLatin("", "BOLD"), false);
  assert.equal(toCyrillicName("UNDRAL DORJ"), "Ундрал Дорж");
  assert.equal(toCyrillicName("TUVSHIN"), "Түвшин");
  assert.equal(toCyrillicName("NYAMAA TUIR"), "Нямаа Түйр");
  assert.deepEqual(["Дулмандакх", "тсэцэг ньямаа", "Батсүх"].map(tidySpelling), ["Дулмандах", "Цэцэг Нямаа", "Батсүх"]);
});

test("every blank the wording uses exists, and every blank of the contract is somewhere in the wording", () => {
  const data = contractDataFrom({ childCount: "1", smallChildCount: "1", infantCount: "1", extraCost: "1", discount: "1", discountNote: "x" });
  const lines = [...CONTRACT_PAGES.flat().flatMap((block) => ("text" in block ? [block.text] : [])), ...TOURIST_LINES, ...ORGANIZER_LINES, "{contractYear}{contractMonth}{contractDay}"];
  const pieces = lines.flatMap((line) => piecesOf(line, data));
  const used = new Set(pieces.flatMap((piece) => (piece.kind === "field" ? [piece.field] : [])));
  for (const field of used) assert.ok(CONTRACT_FIELDS.includes(field), field);
  // The last two only serve the age check: they are never printed.
  const elsewhere = new Set(["contractNumberPrefix", "contractNumberSuffix", "socialConsent", "extraPer", "discountPer", "childAges", "notTravelling"]);
  assert.deepEqual(CONTRACT_FIELDS.filter((field) => !elsewhere.has(field) && !used.has(field as never)), []);
  for (const piece of pieces) {
    if (piece.kind === "org") assert.ok(piece.key in ORG, piece.key);
    if (piece.kind === "text") assert.doesNotMatch(piece.text, /[{}*]{2}|\{/, piece.text);
  }
});

test("money is added or taken off, once or for each person, and the paper shows the whole sum", async () => {
  let form = patchForm(newContractForm(NUMBER, NOW), { adultCount: "3", adultPrice: "1,000,000", childCount: "1", childPrice: "500,000", infantCount: "1", infantPrice: "100,000" });
  form = changeField(form, "discount", "50,000");
  assert.equal(form.data.totalPrice, "3,550,000", "taken off once");
  form = changeField(form, "discountPer", "person");
  assert.equal(form.data.totalPrice, "3,400,000", "taken off for four people; the infant has no seat");
  form = changeField(form, "extraCost", "20,000");
  form = changeField(form, "extraPer", "person");
  assert.equal(form.data.totalPrice, "3,480,000");
  form = changeField(form, "adultCount", "4");
  assert.equal(form.data.totalPrice, "4,450,000", "one more person moves both sums");
  form = patchForm(form, { extraCostNote: "купе", discountNote: "олуулаа" });
  const xml = await (await JSZip.loadAsync(await Packer.toBuffer(contractDocument(form.data, ORG)))).file("word/document.xml")!.async("string");
  const text = xml.replace(/<[^>]+>/g, "");
  assert.ok(text.includes("4 том хүн* 1,000,000₮ + 1 том хүүхэд 500,000₮ + 1 нярай 100,000₮ + нэмэлт 20,000₮ × 5 хүн - хөнгөлөлт 50,000₮ × 5 хүн НИЙТ ТӨЛӨХ - 4,450,000₮ (Тайлбар: купе) (Хөнгөлөлт: олуулаа)"), text.match(/3\.1.{0,300}/)?.[0]);
});

test("careless amounts are read right or warned about, never silently", () => {
  const start = patchForm(newContractForm(NUMBER, NOW), { adultCount: "2", adultPrice: "1,000,000" });
  for (const typed of ["50000", "-50000", "−50,000", "50.000", "50 000₮"]) assert.equal(changeField(start, "discount", typed).data.totalPrice, "1,950,000", typed);
  assert.deepEqual(moneyWarnings(start.data), []);
  for (const typed of ["10%", "50 мянга", "1.5 сая"]) assert.match(moneyWarnings(changeField(start, "discount", typed).data).join(), /бүтэн төгрөгөөр/, typed);
  const over = changeField(start, "discount", "2,000,001").data;
  assert.deepEqual([over.totalPrice, moneyWarnings(over)], ["", ["Хасах дүн нийт дүнгээс их байна."]]);
});

test("a saved total that is the sum follows a later discount; one typed by hand stays", () => {
  const add = (totalPrice: string) => { const data = contractDataFrom({ adultCount: "2", adultPrice: "1000000", totalPrice }); return changeField({ data, auto: savedAuto(data) }, "discount", "100000").data.totalPrice; };
  assert.deepEqual(["2000000", "2,000,000", "1,900,000", ""].map(add), ["1,900,000", "1,900,000", "1,900,000", "1,900,000"]);
  assert.equal(add("2,300,000"), "2,300,000");
  assert.deepEqual({ ...savedAuto(contractDataFrom({})), total: false }, NO_AUTO);
});

test("on any contract the amounts on the paper add up to the total under them", () => {
  const clause = CONTRACT_PAGES.flat().flatMap((block) => ("text" in block && block.text.startsWith("3.1") ? [block.text] : []))[0];
  let seed = 7;
  const pick = <T,>(list: readonly T[]): T => list[(seed = (seed * 48271) % 2147483647) % list.length];
  const write = (value: number) => pick([String, (n: number) => n.toLocaleString("en-US"), (n: number) => n.toLocaleString("en-US").replace(/,/g, "."), (n: number) => n.toLocaleString("en-US").replace(/,/g, " ")])(value);
  for (let round = 0; round < 3000; round += 1) {
    let form = newContractForm(NUMBER, NOW);
    const edits = ["adultCount", "childCount", "smallChildCount", "infantCount", "adultPrice", "childPrice", "smallChildPrice", "infantPrice", "extraCost", "discount", "extraPer", "discountPer"] as const;
    for (let step = 0; step < 24; step += 1) {
      const field = pick(edits);
      form = changeField(form, field, /Per$/.test(field) ? pick(["", "person"]) : /Count$/.test(field) ? pick(["", "0", "1", "2", "7", "18"]) : pick(["", write(pick([1_290_000, 3_590_000, 850_000])), write(pick([30_000, 120_000, 5_000]))]));
    }
    const paper = piecesOf(clause, form.data).map((piece) => (piece.kind === "text" ? piece.text : piece.kind === "field" ? String(toNumber(form.data[piece.field])) : "")).join("").split(" НИЙТ ТӨЛӨХ - ");
    let sum = 0;
    for (const part of paper[0].slice(paper[0].indexOf(" - ") + 3).split(/ (?=[+-] )/)) {
      const [minus, words] = [part.startsWith("- "), part.replace(/^[+-] /, "")];
      const numbers = (words.match(/\d+/g) ?? []).map(Number);
      sum += (minus ? -1 : 1) * numbers.reduce((product, value) => product * value, 1);
    }
    assert.equal(Math.max(sum, 0), Number(paper[1].match(/^\d+/)![0]), `${paper.join(" = ").slice(0, 300)}`);
  }
});

test("a contract saved before the discount existed reads with none", () => {
  const old = contractDataFrom({ adultCount: "2", adultPrice: "100000", extraCost: "5000", totalPrice: "205,000" });
  assert.deepEqual([old.discount, old.discountPer, old.extraPer, contractTotal(old)], ["", "", "", 205_000]);
});

test("clause 3.1 leaves out children nobody brought", () => {
  const clause = CONTRACT_PAGES[0].flatMap((block) => ("text" in block && block.text.startsWith("3.1") ? [block.text] : []))[0];
  const words = (extra: Record<string, string>) => piecesOf(clause, contractDataFrom({ adultCount: "2", ...extra })).map((piece) => (piece.kind === "text" ? piece.text : "_")).join("");
  assert.doesNotMatch(words({}), /хүүхэд|нярай|Тайлбар/);
  assert.match(words({ infantCount: "1", childCount: "0" }), /том хүн\* _₮ \+ _ нярай _₮/);
  assert.match(words({ smallChildCount: "1", extraCostNote: "ганц өрөө" }), /жижиг хүүхэд.*\(Тайлбар: _\)/);
});

test("the Word file holds the same wording with the values filled in", async () => {
  const { data } = patchForm(newContractForm(NUMBER, NOW), { touristName: "Туршилт Болд Уб88010112", tripDestination: "Зенора", adultCount: "2", adultPrice: "3590000" });
  const zip = await JSZip.loadAsync(await Packer.toBuffer(contractDocument(data, ORG)));
  const xml = await zip.file("word/document.xml")!.async("string");
  const text = xml.replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"');
  for (const part of ["№ Т-98-1-12", "Туршилт Болд Уб88010112", "2 том хүн* 3,590,000₮ НИЙТ ТӨЛӨХ - 7,180,000₮", "Туршилт банк 000", "Овог нэр: Туршилт овогтой Бат", "БНХАУ, Зенора аялал"]) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /\{|undefined|жижиг хүүхэд/);
});

test("an amount is read however staff group it", async () => {
  const { toNumber, changeField, newContractForm } = await import("../src/lib/contracts/form");
  for (const text of ["1350000", "1,350,000", "1.350.000", "1 350 000", "1'350'000", "1.350.000₮", "1,350,000.00"]) assert.equal(toNumber(text), 1_350_000, text);
  assert.deepEqual(["2", "0", "", "том"].map(toNumber), [2, 0, 0, 0]);
  let form = changeField(newContractForm({ prefix: "Т-", suffix: "1" }), "adultCount", "6");
  form = changeField(form, "adultPrice", "1.350.000");
  assert.equal(form.data.totalPrice, "8,100,000");
});

test("the signature block never takes the next person's register number", async () => {
  const { firstTourist } = await import("../src/lib/contracts/form");
  const read = (text: string) => { const { name, register } = firstTourist(text); return [name, register]; };
  assert.deepEqual(read("Туршилт Болд, Туршилт Сараа Уб92050511"), ["Туршилт Болд", ""]);
  assert.deepEqual(read("1. Туршилт Болд 2. Туршилт Сараа Уб92050511"), ["Туршилт Болд", ""]);
  for (const own of ["Туршилт Болд Уб88010112, Туршилт Сараа Чл92050511", "Туршилт Болд, РД: Уб88010112", "Туршилт Болд, Уб88010112, Туршилт Сараа", "1. Туршилт Болд (Уб 88010112)", "Туршилт Болд, регистрийн дугаар Уб88010112"]) assert.deepEqual(read(own), ["Туршилт Болд", "Уб88010112"], own);
});
