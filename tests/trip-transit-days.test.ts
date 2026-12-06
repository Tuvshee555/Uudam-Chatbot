import assert from "node:assert/strict";
import test from "node:test";
import {
  STANDARD_DAYS, detectTransportType, durationForDays, isTransitDay, stripStandardTransitDays, withStandardTransitDays,
} from "../src/lib/tripTransitDays";

// A partner's program as its Word file writes it: begins and ends at the border town
// (invented destinations), flights inside the country.
const partnerDays = () => [
  { day: 1, title: "Эрээн – Норвел", description: "Эрээн авто вокзал дээр аялагчдыг тосно. Өдрийн хоол. Норвел хотоос 22:05 цагт нисээд 00:25 цагт бууна.", meals: { breakfast: false, lunch: true, dinner: false } },
  { day: 2, title: "Норвел хот", description: "Хотын төвийн үзвэрүүдээр аялна. Лумиа гүүр, хуучин хороолол.", hotel: "Норвел 4* буудал", meals: { breakfast: true, lunch: true, dinner: true } },
  { day: 3, title: "Норвел – Эрээн", description: "Өглөө нисээд 13:25 цагт Эрээнд ирнэ.", meals: { breakfast: true, lunch: false, dinner: false } },
];

test("a partner program that starts at the border gains the train day, the border crossing and the arrival day", () => {
  const { days, added } = withStandardTransitDays(partnerDays(), "land_flight");
  assert.equal(added, 2, "two days: the train out and the arrival morning");
  assert.equal(days.length, 5);
  assert.deepEqual([days[0].title, days[0].description], [STANDARD_DAYS.departure.title, STANDARD_DAYS.departure.description]);
  assert.equal(days[1].title, "ЗАМЫН ҮҮД – Эрээн – Норвел");
  assert.ok(days[1].description!.startsWith(STANDARD_DAYS.borderInbound), "the program's first day opens with the train arrival and the border");
  assert.match(days[1].description!, /Эрээн авто вокзал/, "the partner's own text is kept");
  assert.ok(days[3].description!.endsWith(STANDARD_DAYS.borderOutboundSameDay), "the day that reaches Erenhot crosses back the same day");
  assert.deepEqual([days[4].title, days[4].description], [STANDARD_DAYS.arrival.title, STANDARD_DAYS.arrival.description]);
  assert.deepEqual(days.map((day) => day.day), [1, 2, 3, 4, 5]);
  assert.deepEqual(durationForDays(days.length), { duration_days: 5, duration_nights: 4, duration_text: "5 өдөр 4 шөнө" });
  assert.deepEqual(days.filter(isTransitDay).map((day) => day.day), [1, 5]);
});

test("a program whose last night is spent at the border gets the border day of its own, breakfast only", () => {
  const program = partnerDays();
  program[2] = { day: 3, title: "Чөлөөт өдөр", description: "Дэлгүүр хэсэх чөлөөт өдөр.", meals: { breakfast: true, lunch: false, dinner: false } };
  const { days, added } = withStandardTransitDays(program, "land");
  assert.equal(added, 3);
  assert.deepEqual([days[4].title, days[4].meals], [STANDARD_DAYS.borderOutbound.title, { breakfast: true, lunch: false, dinner: false }]);
  assert.equal(days[5].title, STANDARD_DAYS.arrival.title);
});

test("rebuilding is idempotent, and another transport type replaces the generated days instead of stacking them", () => {
  const once = withStandardTransitDays(partnerDays(), "land_flight").days;
  const twice = withStandardTransitDays(once, "land_flight");
  assert.deepEqual(twice.days, once, "the generated days are replaced, never stacked");
  assert.equal(twice.added, 2, "and still counted as generated");
  assert.deepEqual(stripStandardTransitDays(once).map((day) => [day.title, day.description]), partnerDays().map((day) => [day.title, day.description]));
  const flight = withStandardTransitDays(once, "direct_flight");
  assert.equal(flight.days.length, 3, "no train days on a flight");
  assert.ok(flight.days[0].description!.startsWith(STANDARD_DAYS.flightDeparture));
  assert.ok(flight.days[2].description!.endsWith(STANDARD_DAYS.flightArrival));
  assert.equal(withStandardTransitDays(flight.days, "cruise").days.length, 5, "and back to the train for a cruise");
});

test("a program already written from Ulaanbaatar is left as it is", () => {
  const days = [
    { title: "УЛААНБААТАР – НОРВЕЛ", description: "Чингис Хаан олон улсын нисэх буудалд цуглаж 23:05 цагт хөөрнө." },
    { title: "НОРВЕЛ", description: "Хотын аялал." },
    { title: "НОРВЕЛ – УЛААНБААТАР", description: "Өглөө нисч Улаанбаатар хотод газардсанаар аялал өндөрлөнө." },
  ];
  const flight = withStandardTransitDays(days, "direct_flight");
  assert.equal(flight.added, 0);
  assert.deepEqual(flight.days.map((day) => day.description), days.map((day) => day.description));
});

test("the transport type is read from the program", () => {
  assert.deepEqual(detectTransportType({ title: "НОРВЕЛ ХОТЫН АЯЛАЛ", days: partnerDays() }), { transport: "land_flight", sure: true });
  assert.deepEqual(detectTransportType({ title: "НОРВЕЛ ХОТЫН АЯЛАЛ", days: [{ title: "Улаанбаатар – Норвел", description: "Чингис хаан олон улсын нисэх буудлаас оройн 17:55 цагт хөөрнө." }] }), { transport: "direct_flight", sure: true });
  assert.deepEqual(detectTransportType({ title: "НОРВЕЛ – ЛУМИА УСАН ОНГОЦНЫ АЯЛАЛ", days: partnerDays() }), { transport: "cruise", sure: true });
  assert.deepEqual(detectTransportType({ title: "Лумиа", days: [{ title: "Эрээн – Лумиа", description: "Эрээнээс автобусаар Лумиа хот руу явна." }, { title: "Лумиа", description: "Хотын аялал." }] }), { transport: "land", sure: true });
  assert.deepEqual(detectTransportType({ title: "Лумиа", transportType: "cruise", days: partnerDays() }), { transport: "cruise", sure: true }, "a stated type wins");
  assert.equal(detectTransportType({ title: "Лумиа", days: [{ title: "Лумиа", description: "Хотын аялал." }] }).sure, false, "nothing to go on: a guess the admin confirms");
});

test("the model's transport is a hint: a first day that plainly leaves Ulaanbaatar by air or by train decides", () => {
  const flyOut = [{ title: "УЛААНБААТАР – НОРВЕЛ", description: "Улаанбаатар – Норвел чиглэлийн шууд нислэгээр аяллаа эхлүүлнэ." }];
  assert.deepEqual(detectTransportType({ title: "НОРВЕЛ", days: flyOut, transportType: "land_flight" }), { transport: "direct_flight", sure: false });
  assert.deepEqual(detectTransportType({ title: "НОРВЕЛ", days: flyOut, transportType: "direct_flight" }), { transport: "direct_flight", sure: true });
  assert.deepEqual(detectTransportType({ title: "НОРВЕЛ", days: partnerDays(), transportType: "direct_flight" }), { transport: "land_flight", sure: false });
  // A first day that says nothing about how the trip leaves keeps the model's reading.
  assert.deepEqual(detectTransportType({ title: "НОРВЕЛ", days: [{ title: "НОРВЕЛ ХОТ", description: "Хотын аялал." }], transportType: "land_flight" }), { transport: "land_flight", sure: true });
});

test("the admin's transport choice beats the program reading, and the marker is never saved", async () => {
  assert.deepEqual(detectTransportType({ title: "НОРВЕЛ", days: partnerDays(), transportType: "direct_flight", chosen: true }), { transport: "direct_flight", sure: true });
  const { withoutReviewOnly } = await import("../src/lib/tripReview");
  const saved = withoutReviewOnly({ route_name: "НОРВЕЛ", extra: { transport_type: "direct_flight", transport_chosen: true } });
  assert.deepEqual(saved.extra, { transport_type: "direct_flight" });
});

test("a last day that crosses the border itself only gains its train; a bus home can be dropped for the train return", async () => {
  const { STANDARD_DAYS, stripStandardTransitDays, withStandardTransitDays, withoutBusReturn } = await import("../src/lib/tripTransitDays");
  const partner = [
    { day: 1, title: "Эрээн – Норвел", description: "Эрээн хотод аялагчдаа тосно. Эрээн → Норвел (4–5 цаг).", meals: { breakfast: null, lunch: null, dinner: true } },
    { day: 2, title: "Норвел – Эрээн", description: "Өглөөний цай. Норвел → Эрээн (4–5 цаг).", meals: { breakfast: true, lunch: null, dinner: true } },
    { day: 3, title: "Эрээн – Замын-Үүд", description: "Өглөөний цай\n13:00 – Замын-Үүд хил гарах\nАвтобусандаа сууж Улаанбаатар буцна", meals: { breakfast: true, lunch: null, dinner: null } },
  ];
  // As the file writes it, the trip "ends in Ulaanbaatar" by bus: only the departure day is added.
  const byBus = withStandardTransitDays(partner, "land");
  assert.equal(byBus.added, 1);
  assert.equal(byBus.days.length, 4);

  const byTrain = withStandardTransitDays(withoutBusReturn(partner), "land");
  assert.equal(byTrain.added, 2, "the train day out and the arrival morning");
  assert.equal(byTrain.days.length, 5);
  const border = byTrain.days[3];
  assert.equal(border.description, `Өглөөний цай\n13:00 – Замын-Үүд хил гарах\n${STANDARD_DAYS.trainHome}`, "the day keeps its own lines; no second border crossing is written");
  assert.doesNotMatch(String(border.description), /Автобусандаа|Эрээнд ирээд/);
  assert.equal(byTrain.days[4].description, STANDARD_DAYS.arrival.description);

  // Rebuilding starts from the program itself: the same days again, never a second train line.
  assert.deepEqual(withStandardTransitDays(byTrain.days, "land").days, byTrain.days);
  assert.equal(stripStandardTransitDays(byTrain.days).at(-1)?.description, "Өглөөний цай\n13:00 – Замын-Үүд хил гарах");
  // A last day that only reaches the border town still gets the whole standard ending.
  const reaches = withStandardTransitDays(partner.slice(0, 2), "land");
  assert.equal(reaches.days.at(-2)?.description, `Өглөөний цай. Норвел → Эрээн (4–5 цаг).\n${STANDARD_DAYS.borderOutboundSameDay}`);
  // No bus line, nothing changes; an arrival written by other means stays.
  const untouched = partner.slice(0, 2);
  assert.equal(withoutBusReturn(untouched), untouched);
  const flown = [{ day: 1, title: "Норвел – Улаанбаатар", description: "Норвелээс нисээд Улаанбаатарт 21:10 цагт ирснээр аялал өндөрлөнө." }];
  assert.deepEqual(withoutBusReturn(flown), flown);
});

// Live 2026-12-05: a program whose own first day crosses at Zamyn-Uud and whose own last day crosses back and boards the
// 18:00 «вагон» got the house border lines a second time when the trip was rebuilt (day 1 set to the house train day).
test("a first day that already crosses at Zamyn-Uud and a last day that already crosses back and boards the train gain no second border line", () => {
  const program = [
    { ...STANDARD_DAYS.departure },
    { title: "ЗАМЫН ҮҮД – ЭРЭЭН – НОРВЕЛ", description: "Замын үүд-Эрээн хотоор хил гарна. Өдрийн хоол иднэ. Норвел хот руу ниснэ." },
    { title: "НОРВЕЛ", description: "Өглөөний цай ууна. Чөлөөт өдөр." },
    { title: "ЭРЭЭН – ЗАМЫН ҮҮД", description: "Өглөөний цай ууна. 13:00 цагаас буудлаа хүлээлгэж өгнө. Эрээн-Замын Үүд хилээр орно. 18:00 цагаас вагондаа сууна." },
    { ...STANDARD_DAYS.arrival },
  ];
  const built = withStandardTransitDays(program, "land_flight");
  assert.equal(built.days.length, 5);
  assert.equal(built.days[1].description, program[1].description, "day 2 already crosses the border: no 07:20 line");
  assert.equal(built.days[3].description, program[3].description, "the last day already crosses and boards: nothing appended");
  assert.equal(built.days[0].description, STANDARD_DAYS.departure.description);
  assert.equal(built.days[4].description, STANDARD_DAYS.arrival.description);
});

// Live 2026-12-05: the file's own last China day titled «ЭРЭЭН – ЗАМЫН ҮҮД» (its own words) was counted as a house day, so the
// review said «the program has 5 days … the file's 6 өдөр 5 шөнө» on an 8-day trip.
test("only a day in the house wording is a house train day, not a program day that shares its title", () => {
  assert.equal(isTransitDay({ ...STANDARD_DAYS.borderOutbound }), true);
  assert.equal(isTransitDay({ ...STANDARD_DAYS.departure }), true);
  assert.equal(isTransitDay({ ...STANDARD_DAYS.arrival }), true);
  assert.equal(isTransitDay({ title: STANDARD_DAYS.borderOutbound.title, description: "Өглөөний цай ууна. 13:00 цагаас буудлаа хүлээлгэж өгнө. Эрээн-Замын Үүд хилээр орно. 18:00 цагаас вагондаа сууна." }), false);
});

// A real file (2026-12-06): day 1 «Улаанбаатар – Замын-Үүд» says the group gathers at the railway station and boards the
// train («…галт тэргэнд суууна», a double «уу»); only «сууж / суугаад» were read as leaving, so the house train day was
// put in front of it and a 10-day trip came out 11. Invented places.
test("a first day that gathers at the Ulaanbaatar station and boards the train («суууна») is the start: no second train day", () => {
  const program = [
    { day: 1, title: "Улаанбаатар – Замын-Үүд", description: "Улаанбаатар хотын төмөр замын вокзал цугларч, Замын-Үүд чиглэлийн галт тэргэнд суууна. Аяллын эхний өдрийг галт тэргэнд өнгөрүүлнэ." },
    { day: 2, title: "Замын-Үүд – Эрээн – Норвел", description: "Замын-Үүдэд хүрэлцэн ирж, хилний шалган нэвтрүүлэх ажиллагаанд хамрагдан Эрээн хотод нэвтэрнэ. Норвел хот руу нисэнэ." },
    { day: 3, title: "Норвел – Эрээн", description: "Өглөө нисээд Эрээн хотод ирнэ. Зочид буудалд байрлана." },
    { day: 4, title: "Эрээн – Замын-Үүд – Улаанбаатар", description: "Хилний шалган нэвтрүүлэх ажиллагаанд хамрагдаж, Замын-Үүдэд хүрэлцэн ирнэ. Улаанбаатар чиглэлийн галт тэргэнд суууна." },
    { day: 5, title: "Улаанбаатар", description: "Улаанбаатар хотод хүрэлцэн ирснээр аялал өндөрлөнө." },
  ];
  const { days, added } = withStandardTransitDays(program, "land_flight");
  assert.equal(added, 0, "the file's own first and last days are the trip's ends");
  assert.equal(days.length, 5);
  assert.ok(!days.some(isTransitDay), "no house day was added");
  assert.equal(days[0].description, program[0].description);
});
