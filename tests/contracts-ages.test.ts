/** The contract's age check and the name of the file a customer gets (src/lib/contracts/ages.ts, form.ts). Invented trips and people. */
import assert from "node:assert/strict";
import test from "node:test";
import { applyTestEnv } from "./helpers/env";

applyTestEnv();

import { checkAges, countsByAge, parseChildAges, type ContractPassport } from "../src/lib/contracts/ages";
import { contractFares, tierForAge, type ContractFares } from "../src/lib/contracts/fares";
import { autoTitle, inLatin, sentFileName } from "../src/lib/contracts/form";
import { contractDataFrom, type ContractData } from "../src/lib/contracts/types";
import type { TravelTrip } from "../src/lib/travelTypes";

const NOW = new Date("2098-11-20T05:00:00Z");
const trip = (rules: Record<string, string>, passengers?: Array<Record<string, unknown>>): TravelTrip => ({
  id: "zen", route_name: "ЗЕНОРА ХОТЫН АЯЛАЛ", operator_name: "Fixture agency", category: "Аялал", adult_price: 3_000_000, child_price: passengers ? null : 2_000_000, infant_price: 300_000,
  currency: "MNT", status: "active", duration_text: "5 өдөр 4 шөнө", departure_dates: ["2098-12-30"], seats_total: 20, seats_left: 10, has_food: null, hotel: "", photo_urls: [], notes: "", source_description: "", created_at: "", updated_at: "",
  extra: { customer_visible: true, age_rules: rules, ...(passengers && { price_groups: [{ id: "a", dates: ["2098-12-30"], adult_price: 3_000_000, infant_price: 300_000, passenger_prices: passengers }] }) },
}) as unknown as TravelTrip;
const faresOf = (rules: Record<string, string>, passengers?: Array<Record<string, unknown>>) => contractFares(trip(rules, passengers), { date: "2098-12-30" }, NOW);
const USUAL = faresOf({ adult: "12+ нас", child: "2-11 нас", infant: "0-23 сар" });
const TEEN_CHILD = faresOf({ adult: "14+ нас", child: "", infant: "0-2 нас" }, [{ label: "Хүүхэд", age_range: "7-13 нас", price: 2_500_000 }, { label: "Хүүхэд", age_range: "3-6 нас", price: 1_500_000 }]);

const contract = (patch: Partial<ContractData>) => contractDataFrom({ tripYear: "2098", tripMonth: "12", tripDay: "30", tripDestination: "Зенора хотын аялал", adultPrice: "3,000,000", childPrice: "2,000,000", infantPrice: "300,000", ...patch });
const passport = (documentId: number, name: string, birthDate: string, register = ""): ContractPassport => ({ documentId, photoUrl: "", name, register, birthDate });
const [MUM, DAD] = [passport(1, "TURSHILT ANU", "2060-03-04"), passport(2, "TURSHILT BOLD", "2058-03-04")];
const TEEN = passport(3, "BOLD SARNAI", "2085-06-01"); // 13 on the day
const KID = passport(4, "BOLD TEMUUN", "2091-06-01"); // 7 on the day
const counts = (fix: Partial<ContractData> | null) => fix && [fix.adultCount, fix.childCount, fix.smallChildCount, fix.infantCount].map((value) => value || "0").join("/");

test("a 13-year-old put on the child's line is caught, and one press puts it right", () => {
  const check = checkAges(contract({ adultCount: "2", childCount: "1" }), [MUM, DAD, TEEN], USUAL);
  assert.equal(check.result, "wrong");
  assert.equal(counts(check.fix), "3/0/0/0");
  assert.match(check.text, /Гэрээнд 2 том хүн, 1 том хүүхэд байна\. Насаар 3 том хүн байх ёстой\. Нийт дүн 1,000,000₮-өөр нэмэгдэнэ\./);
});

test("a baby counted as a child is caught; without an infant's price no difference in money is claimed", () => {
  const baby = passport(8, "BOLD OD", "2097-11-01");
  const data = contract({ adultCount: "2", childCount: "1" });
  const check = checkAges(data, [MUM, DAD, baby], USUAL);
  assert.deepEqual([check.result, counts(check.fix)], ["wrong", "2/0/0/1"]);
  assert.match(check.text, /1,700,000₮-өөр хасагдана/);
  assert.doesNotMatch(checkAges({ ...data, infantPrice: "" }, [MUM, DAD, baby], null).text, /Нийт дүн/);
});

test("a child put on the adults' line is caught too", () => {
  const check = checkAges(contract({ adultCount: "3" }), [MUM, DAD, KID], USUAL);
  assert.deepEqual([check.result, counts(check.fix)], ["wrong", "2/1/0/0"]);
  assert.match(check.text, /1,000,000₮-өөр хасагдана/);
});

test("the trip's own ages decide: the same 13-year-old is a child on a trip that says 7-13", () => {
  assert.equal(checkAges(contract({ adultCount: "2", childCount: "1" }), [MUM, DAD, TEEN], TEEN_CHILD).result, "");
  const little = passport(5, "BOLD NOMIN", "2094-06-01"); // 4
  const check = checkAges(contract({ adultCount: "2", childCount: "2" }), [MUM, DAD, TEEN, little], TEEN_CHILD);
  assert.deepEqual([check.result, counts(check.fix), check.fix?.smallChildPrice], ["wrong", "2/1/1/0", "1,500,000"]);
});

test("the age is the one on the departure day, not today's", () => {
  const twelveOnTheDay = passport(6, "BOLD TUGS", "2086-12-30"), dayLater = passport(7, "BOLD TUGS", "2086-12-31");
  const data = contract({ adultCount: "2", childCount: "1" });
  assert.equal(checkAges(data, [MUM, DAD, twelveOnTheDay], USUAL).result, "wrong");
  assert.equal(checkAges(data, [MUM, DAD, dayLater], USUAL).result, "");
});

test("a child nobody has the age of is asked about, never guessed", () => {
  const data = contract({ adultCount: "3", childCount: "1", touristName: "Туршилт Болд Уб58230412" });
  const before = checkAges(data, [], USUAL);
  assert.deepEqual([before.unknownChildren, before.result, before.people.length], [1, "", 1]);
  const typed = checkAges({ ...data, childAges: "13" }, [], USUAL);
  assert.deepEqual([typed.unknownChildren, typed.result, counts(typed.fix)], [0, "wrong", "4/0/0/0"]);
  assert.equal(checkAges({ ...data, childAges: "7" }, [], USUAL).result, "");
  assert.equal(checkAges({ ...data, ...typed.fix, childAges: "13" }, [], USUAL).result, "", "right after the button");
});

test("a typed 11 that may be 12 by the departure asks for the birth date", () => {
  const data = contract({ adultCount: "1", childCount: "1" });
  assert.match(checkAges({ ...data, childAges: "11" }, [], USUAL).notes.join(" "), /төрсөн өдрийг нь бичнэ үү/);
  assert.equal(checkAges({ ...data, childAges: "2087.03.01" }, [], USUAL).notes.length, 0);
});

test("a person in the contract and in a photo counts once; a passport of somebody staying home can be left out", () => {
  const data = contract({ adultCount: "2", touristName: "Туршилт Болд Уб58230412, Туршилт Ану Уб60230412" });
  const photos = [passport(1, "TURSHILT BOLD", "2058-03-04", "UB58230412"), passport(2, "TURSHILT ANU", "2060-03-04", "UB60230412"), KID];
  const check = checkAges(data, photos, USUAL);
  assert.deepEqual([check.people.length, check.result], [3, "wrong"]);
  assert.match(check.text, /Явахгүй хүний паспорт/);
  assert.equal(checkAges({ ...data, notTravelling: "4" }, photos, USUAL).result, "");
  assert.equal(checkAges(data, [MUM, DAD], USUAL).people.length, 2, "also when the photo's register number could not be read");
});

test("ages the trip does not settle only say «maybe»; a trip priced by height is never judged by age", () => {
  const unclear = faresOf({ adult: "", child: "", infant: "" });
  assert.equal(checkAges(contract({ adultCount: "3" }), [MUM, DAD, KID], unclear).result, "maybe");
  const height = faresOf({ adult: "", child: "1,2м-1,4м өндөртэй хүүхэд", infant: "" });
  const check = checkAges(contract({ adultCount: "3" }), [MUM, DAD, KID], height);
  assert.deepEqual([check.result, height.byHeight], ["", true]);
  assert.match(check.notes.join(" "), /өндрөөр/);
  assert.equal(USUAL.byHeight || TEEN_CHILD.byHeight, false);
});

test("with and without a bed at the same ages: staff's split between the two lines stays", () => {
  const beds = faresOf({ adult: "12+ нас", child: "", infant: "" }, [{ label: "Хүүхэд", age_range: "2-11 нас", condition: "ортой", price: 2_500_000 }, { label: "Хүүхэд", age_range: "2-11 нас", condition: "оргүй", price: 1_500_000 }]);
  for (const [childCount, smallChildCount] of [["1", ""], ["", "1"]]) assert.equal(checkAges(contract({ adultCount: "2", childCount, smallChildCount }), [MUM, DAD, KID], beds).result, "");
  assert.equal(counts(checkAges(contract({ adultCount: "3", smallChildCount: "1" }), [MUM, DAD, TEEN, KID], beds).fix), null);
});

test("birth years, and ages two lines claim", () => {
  const years = { bands: { adult: null, child: { unit: "birth_year", min: 2086, max: 2093 }, smallChild: null, infant: null } } as Pick<ContractFares, "bands">;
  assert.deepEqual(tierForAge(12 * 12, 2086, years), { tier: "child", sure: true });
  assert.deepEqual(tierForAge(13 * 12, 2085, years), { tier: "adult", sure: true });
  const both = { bands: { adult: null, child: { unit: "month", min: 24, maxExclusive: 144 }, smallChild: null, infant: { unit: "month", min: 0, maxExclusive: 36 } } } as Pick<ContractFares, "bands">;
  assert.deepEqual([tierForAge(20, 2097, both), tierForAge(30, 2096, both)], [{ tier: "infant", sure: true }, { tier: "child", sure: false }]);
});

test("an uncounted contract is counted from the passports, never from the signer's name alone", () => {
  assert.equal(counts(countsByAge(contract({}), [MUM, DAD, TEEN, KID], USUAL)), "3/1/0/0");
  assert.equal(countsByAge(contract({ touristName: "Туршилт Болд Уб58230412" }), [], USUAL), null);
});

test("ages as staff type them", () => {
  const read = (value: string) => parseChildAges(value).map((entry) => entry.birthDate || entry.months);
  assert.deepEqual(read("13, 7 нас, 8 сар"), [156, 84, 8]);
  assert.deepEqual(read("2089.5.2 2091-06-01, Уб19250212"), ["2089-05-02", "2091-06-01", "2019-05-02"]);
  assert.deepEqual(read("2013"), [null], "a year alone is not an age");
  assert.deepEqual(read(""), []);
});

test("the customer's file: Facebook name, trip, people, day, in Latin letters", () => {
  const data = contract({ adultCount: "2", childCount: "1", infantCount: "1", touristName: "Туршилт Болд Уб58230412" });
  const name = (title: string, facebook: string) => sentFileName({ title, contractNumber: "Х-98-1-7", data }, facebook);
  assert.equal(name(autoTitle(data, "Өндөрбат Цэцэг"), "Өндөрбат Цэцэг"), "Undurbat Tsetseg - Zenora hotin ayalal - 2 tom hun 1 huuhed 1 nyarai - 2098.12.30.pdf".replace("hotin", "hotyn"));
  assert.match(name(autoTitle(data), "Anu Test"), /^Anu Test - Zenora/, "written by hand: still the Facebook name first");
  assert.match(sentFileName({ title: autoTitle({ ...data, tripDestination: "ЗЕНОРА ШИНЭ ЖИЛ" }, "Anu"), contractNumber: "1", data: { ...data, tripDestination: "ЗЕНОРА ШИНЭ ЖИЛ" } }, "Anu"), /^Anu - Zenora Shine Jil - /);
  assert.match(name(autoTitle(data), "🌸🌸"), /^Turshilt Bold - Zenora/);
  assert.equal(name("Гэр бүлийн гэрээ / 2", "Anu Test"), "Ger buliin geree 2.pdf", "a title staff typed is kept");
  assert.equal(name("🌸", "Anu Test"), "Geree H-98-1-7.pdf");
  const long = sentFileName({ title: autoTitle({ ...data, tripDestination: "Зенора хот ".repeat(20) }, "Anu"), contractNumber: "1", data: { ...data, tripDestination: "Зенора хот ".repeat(20) } }, "Anu");
  assert.ok(long.length < 180 && long.endsWith("- 2 tom hun 1 huuhed 1 nyarai - 2098.12.30.pdf"), long);
  assert.equal(inLatin("Хишигжаргал Ёндон Щ"), "Hishigjargal Yondon Sh");
});
