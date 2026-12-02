import assert from "node:assert/strict";
import test from "node:test";
import { applyTestEnv } from "./helpers/env";
import type { AIChangeProposal } from "../src/lib/travelTypes";

applyTestEnv();

// A partner's program as the model reads it from a Word file (invented places),
// three days from the border town and back, with no photos.
const ROUTE = "НОРВЕЛ ХОТЫН АЯЛАЛ";
const program = () => [
  { day: 1, title: "Эрээн – Норвел", description: "Эрээн авто вокзал дээр аялагчдыг тосно. Норвел хотоос 22:05 цагт нисээд 00:25 цагт бууна.", hotel: "", meals: { breakfast: false, lunch: true, dinner: false } },
  { day: 2, title: "Норвел хот", description: "Лумиа гүүр, хуучин хороолол, оройн гэрэлт үзвэр.", hotel: "Норвел 4* буудал", meals: { breakfast: true, lunch: true, dinner: true } },
  { day: 3, title: "Норвел – Эрээн", description: "Өглөө нисээд 13:25 цагт Эрээнд ирнэ.", hotel: "", meals: { breakfast: true, lunch: false, dinner: false } },
];
const proposal = (): AIChangeProposal => ({
  summary: "", needs_confirmation: false, important_reason: "", conflicts: [], conflict_items: [],
  actions: [{ action: "upsert", fields: { route_name: ROUTE, duration_text: "3 өдөр 2 шөнө",
    extra: { itinerary_days: program(), duration_days: 3, duration_nights: 2, destinations: ["Норвел"] } } }],
});

async function photoDeps() {
  const { pictureFor } = await import("./helpers/photoFixtures");
  const uploads: string[] = [];
  const fetchImpl = (async (input: string) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/w/api.php")) {
      const query = (url.searchParams.get("gsrsearch") || "").replace(" filetype:bitmap", "");
      const pages = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`${query}-${n}`, {
        // Six different views: titles that differ only by a number are one picture (samePicture).
        title: `File:${query} ${["at dawn", "from the river", "in spring", "at night", "rooftops", "lanterns"][n - 1]}.jpg`,
        imageinfo: [{ url: `https://upload.example.test/${n}.jpg`, thumburl: `https://thumb.example.test/${encodeURIComponent(query)}/1920px-${n}.jpg`,
          descriptionurl: `https://commons.example.test/wiki/File:${n}.jpg`, width: 3000, height: 2000, mime: "image/jpeg",
          extmetadata: { LicenseShortName: { value: "CC BY 4.0" }, Artist: { value: "Fixture Author" } } }],
      }]));
      return new Response(JSON.stringify({ query: { pages } }), { status: 200 });
    }
    // A different picture per file: the photo finder keeps one copy of an identical picture.
    return new Response(await pictureFor(String(input)), { status: 200, headers: { "content-type": "image/jpeg" } });
  }) as unknown as typeof fetch;
  const ask = (async (parts: Array<{ text?: string }>) => {
    const prompt = parts.map((part) => part.text || "").join("\n");
    const text = prompt.includes("search phrases")
      ? JSON.stringify({ queries: [{ q: "Norvel old town", day: 3 }, { q: "Lumia bridge", day: 3 }] })
      : JSON.stringify({ picks: [1, 2, 3, 4, 5, 6] });
    return { text, usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } };
  }) as never;
  const upload = async (_buffer: Buffer, name: string) => { const url = `https://res.cloudinary.com/fixture/${name}`; uploads.push(url); return url; };
  return { deps: { fetchImpl, ask, upload }, uploads };
}

test("a partner program from a file becomes a complete website trip: standard days, transport, six credited photos", async () => {
  const { finalizeNewTripActions } = await import("../src/lib/tripProposalFinalize");
  const { STANDARD_DAYS, TRANSPORT_CHOICE } = await import("../src/lib/tripTransitDays");
  const { deps, uploads } = await photoDeps();
  const p = proposal();
  await finalizeNewTripActions(p, { photos: deps });
  const fields = p.actions[0].fields as Record<string, unknown>;
  const extra = fields.extra as Record<string, unknown>;
  const days = extra.itinerary_days as Array<Record<string, unknown>>;
  assert.equal(days.length, 5);
  assert.equal(days[0].title, STANDARD_DAYS.departure.title);
  assert.equal(days[4].title, STANDARD_DAYS.arrival.title);
  assert.deepEqual([extra.transport_type, fields.duration_text, extra.duration_days, extra.duration_nights], ["land_flight", "5 өдөр 4 шөнө", 5, 4]);
  // The website's transport tags follow transport_type through the sync; never pinned as a manual override.
  assert.equal((extra.website_details_patch as { values?: Record<string, unknown> } | undefined)?.values?.transport, undefined);
  const { websiteTransportTags } = await import("../src/lib/connectedTripMapping");
  assert.deepEqual(websiteTransportTags(extra.transport_type), ["Галт тэрэг", "Онгоц"]);
  const choice = p.conflict_items!.find((item) => item.type === TRANSPORT_CHOICE);
  assert.deepEqual([choice?.severity, choice?.data?.route_name, choice?.data?.transport_type], ["info", ROUTE, "land_flight"]);
  assert.equal(p.needs_confirmation, true, "the admin sees the generated days before saving");
  assert.equal(uploads.length, 6, "six photos were found, downloaded and uploaded");
  // Uploads run three at a time, so their order is not the gallery order; the gallery keeps the ranking.
  assert.deepEqual([...(fields.photo_urls as string[])].sort(), [...uploads].sort());
  const credits = extra.photo_credits as Record<string, Record<string, string>>;
  assert.deepEqual(Object.keys(credits).sort(), [...uploads].sort());
  assert.deepEqual([credits[uploads[0]].provider, credits[uploads[0]].license, credits[uploads[0]].author], ["Wikimedia Commons", "CC BY 4.0", "Fixture Author"]);
  assert.ok(uploads.includes(String(days[2].photo)), "the sight's photo sits on its program day");
  assert.ok(!days[0].photo && !days[4].photo, "transit days never get a photo");
  assert.ok(p.conflict_items!.some((item) => item.type === "photos_found"));
});

test("clicking another transport rebuilds the days and keeps the photos and credits across the revision", async () => {
  const { applyTransportChoice, carryOverPhotoExtras, finalizeNewTripActions } = await import("../src/lib/tripProposalFinalize");
  const { deps } = await photoDeps();
  const first = proposal();
  await finalizeNewTripActions(first, { photos: deps });
  // What the model sends back after the answer: the days it was shown, no photo data.
  const revised = proposal();
  (revised.actions[0].fields!.extra as Record<string, unknown>).itinerary_days = (first.actions[0].fields!.extra as Record<string, unknown>).itinerary_days;
  assert.equal(applyTransportChoice(`"${ROUTE}" аяллын тээврийн төрлийг "Улаанбаатараас шууд нислэгээр" болго (transport_type=direct_flight).`, revised), true);
  carryOverPhotoExtras(first, revised);
  await finalizeNewTripActions(revised);
  const extra = revised.actions[0].fields!.extra as Record<string, unknown>;
  const days = extra.itinerary_days as Array<Record<string, unknown>>;
  assert.equal(days.length, 3, "no train days on a flight");
  assert.equal(extra.transport_type, "direct_flight");
  assert.equal((extra.website_details_patch as { values?: Record<string, unknown> } | undefined)?.values?.transport, undefined);
  const { websiteTransportTags } = await import("../src/lib/connectedTripMapping");
  assert.deepEqual(websiteTransportTags(extra.transport_type), ["Онгоц"]);
  assert.equal(Object.keys(extra.photo_credits as object).length, 6, "credits carried over, nothing searched again");
  assert.ok(days.some((day) => typeof day.photo === "string"), "the day photo followed its day");
  assert.equal(applyTransportChoice("ямар нэг өөр хариулт", revised), false);
});

test("the partner's own length in the summaries becomes the door-to-door duration", async () => {
  const { finalizeNewTripActions } = await import("../src/lib/tripProposalFinalize");
  const p = proposal();
  p.summary = "Норвел хотын аялал 3 өдөр 2 шөнө үргэлжилнэ.";
  (p.actions[0].fields!.extra as Record<string, unknown>).website_summary = "Норвел хотын 2 шөнө / 3 өдөр аялал.";
  await finalizeNewTripActions(p);
  assert.equal(p.summary, "Норвел хотын аялал 5 өдөр 4 шөнө үргэлжилнэ.");
  assert.equal((p.actions[0].fields!.extra as Record<string, unknown>).website_summary, "Норвел хотын 5 өдөр 4 шөнө аялал.");
});

test("a trip the program already writes from Ulaanbaatar is only tagged, never given train days", async () => {
  const { finalizeNewTripActions } = await import("../src/lib/tripProposalFinalize");
  const p = proposal();
  (p.actions[0].fields!.extra as Record<string, unknown>).itinerary_days = [
    { day: 1, title: "УЛААНБААТАР – НОРВЕЛ", description: "Чингис Хаан олон улсын нисэх буудалд цуглаж 23:05 цагт хөөрнө.", meals: {} },
    { day: 2, title: "НОРВЕЛ – УЛААНБААТАР", description: "Өглөө нисч Улаанбаатар хотод газардсанаар аялал өндөрлөнө.", meals: {} },
  ];
  // Priced in tugrug: this test is about the days; a trip without a tugrug price is asked for it (trip-price-rules.test.ts).
  p.actions[0].fields!.adult_price = 3_290_000;
  await finalizeNewTripActions(p);
  const extra = p.actions[0].fields!.extra as Record<string, unknown>;
  assert.equal((extra.itinerary_days as unknown[]).length, 2);
  assert.deepEqual([extra.transport_type, p.actions[0].fields!.duration_text], ["direct_flight", "3 өдөр 2 шөнө"]);
  assert.equal(p.needs_confirmation, false, "nothing was added and the type is certain");
});

// Dry run of a real poster, 2026-11-20 (invented places here): day 1 says the trip flies out of Ulaanbaatar,
// the model still answered land+flight; day 8's garbled closing line came back as "суудал бүрэн дүүрсэн"; the
// poster gives no departure, and a trip saved without one is archived (on neither the website nor the bot).
test("a poster reading: the program's flight from Ulaanbaatar beats the model's land+flight; no seat state in a day; no-date warning", async () => {
  const { finalizeNewTripActions } = await import("../src/lib/tripProposalFinalize");
  const p = proposal();
  const extra = p.actions[0].fields!.extra as Record<string, unknown>;
  extra.transport_type = "land_flight";
  extra.itinerary_days = [
    { day: 1, title: "УЛААНБААТАР – НОРВЕЛ", description: "Улаанбаатар – Норвел чиглэлийн шууд нислэгээр аяллаа эхлүүлнэ. Зочид буудалдаа байрлана.", meals: { dinner: true } },
    { day: 2, title: "НОРВЕЛ – УЛААНБААТАР", description: "Өглөөний цайны дараа Норвел – Улаанбаатар чиглэлийн нислэгээр суудал бүрэн дүүрсэн аялал өндөрлөнө.", meals: { breakfast: true } },
  ];
  await finalizeNewTripActions(p);
  const after = p.actions[0].fields!.extra as Record<string, unknown>;
  const days = after.itinerary_days as Array<{ description: string }>;
  assert.equal(after.transport_type, "direct_flight", "the program's own first day decides");
  assert.equal(days.length, 2, "no train days added");
  const transport = p.conflict_items!.find((item) => item.type === "transport_choice");
  assert.equal((transport?.data as { sure?: boolean })?.sure, false, "the admin is asked to confirm the overruled reading");
  assert.equal(days[1].description, "Өглөөний цайны дараа Норвел – Улаанбаатар чиглэлийн нислэгээр аялал өндөрлөнө.");
  const datesMissing = p.conflict_items!.find((item) => item.type === "dates_missing");
  assert.match(datesMissing?.text || "", /вэбсайт, ботод харагдахгүй/u, "says a trip without a departure stays hidden");
});

// Dry runs 2026-11-20: the model applied the admin's "Оройн хоол орой бүр багтсан" on one reading and dropped it on
// the next, and twice wrote "Өдрийн хоол өөрсдөө" into days of a poster that never said it.
test("the admin's 'every night dinner' note is applied by code; an own-cost meal read from a picture is flagged", async () => {
  const { finalizeNewTripActions, noteMealsEveryDay, withoutSeatState } = await import("../src/lib/tripProposalFinalize");
  assert.deepEqual(noteMealsEveryDay("Оройн хоол орой бүр багтсан."), ["dinner"]);
  assert.deepEqual(noteMealsEveryDay("Өглөөний цай, оройн хоол өдөр бүр орсон"), ["breakfast", "dinner"]);
  assert.deepEqual(noteMealsEveryDay("Оройн хоол багтаагүй"), []);
  assert.deepEqual(noteMealsEveryDay("Үнэ оруулахгүй"), []);
  assert.equal(withoutSeatState("Нислэгээр суудалд бүрэн дүүрсэн аялал өндөрлөнө."), "Нислэгээр аялал өндөрлөнө.");
  const p = proposal();
  (p.actions[0].fields!.extra as Record<string, unknown>).itinerary_days = [
    { day: 1, title: "УЛААНБААТАР – НОРВЕЛ", description: "Улаанбаатар – Норвел чиглэлийн шууд нислэгээр аяллаа эхлүүлнэ.", meals: {} },
    { day: 2, title: "НОРВЕЛ ХОТ", description: "Хотын аялал. Өдрийн хоол өөрсдөө төлнө.", meals: { breakfast: true, lunch: false } },
    { day: 3, title: "НОРВЕЛ – УЛААНБААТАР", description: "Нислэгээр буцна.", meals: { breakfast: true } },
  ];
  await finalizeNewTripActions(p, { note: "Оройн хоол орой бүр багтсан.", sourceText: "" });
  const days = (p.actions[0].fields!.extra as Record<string, unknown>).itinerary_days as Array<{ meals: Record<string, unknown> }>;
  assert.deepEqual(days.map((day) => day.meals.dinner), [true, true, null], "every evening with a hotel night; not the flight home");
  assert.equal(p.actions[0].fields!.has_food, true);
  const check = p.conflict_items!.find((item) => item.type === "meals_check");
  assert.match(check?.text || "", /2-р өдөр өдрийн хоол/u, "the own-cost lunch read from a picture is put to the admin");
  // Read from text (a document), the same lunch is the source's own word: no flag.
  const q = proposal();
  (q.actions[0].fields!.extra as Record<string, unknown>).itinerary_days = (p.actions[0].fields!.extra as Record<string, unknown>).itinerary_days;
  await finalizeNewTripActions(q, { sourceText: "Хотын аялал. Өдрийн хоол өөрсдөө төлнө." });
  assert.equal(q.conflict_items!.some((item) => item.type === "meals_check"), false);
});

test("'галт тэрэгтэй' in the admin's note: the file's bus home becomes the standard train return and the length is door to door", async () => {
  const { finalizeNewTripActions, noteAsksTrain } = await import("../src/lib/tripProposalFinalize");
  for (const words of ["2 талдаа галт тэрэгтэй", "Улаанбаатараас галт тэргээр гарна", "стандарт галт тэрэгний өдрүүд", "galt teregtei"]) assert.equal(noteAsksTrain(words), true, words);
  for (const words of ["", "галт тэрэггүй, автобусаар явна", "автобустай аялал", undefined]) assert.equal(noteAsksTrain(words), false, String(words));

  const make = (): AIChangeProposal => ({
    summary: "", needs_confirmation: false, important_reason: "", conflicts: [], conflict_items: [],
    actions: [{ action: "upsert", fields: { route_name: ROUTE, duration_text: "4 өдөр 3 шөнө", adult_price: 1_590_000, child_price: 1_390_000,
      extra: { program_duration_text: "4 өдөр 3 шөнө", itinerary_days: [
        { day: 1, title: "Эрээн – Норвел", description: "Эрээн хотод аялагчдаа тосно. Эрээн → Норвел (4–5 цаг).", meals: { breakfast: null, lunch: null, dinner: true } },
        { day: 2, title: "Норвел – Эрээн", description: "Өглөөний цай. Норвел → Эрээн (4–5 цаг).", meals: { breakfast: true, lunch: null, dinner: true } },
        { day: 3, title: "Эрээн – Замын-Үүд", description: "Өглөөний цай. 13:00 – Замын-Үүд хил гарах. Автобусандаа сууж Улаанбаатар буцна.", meals: { breakfast: true, lunch: null, dinner: null } },
      ] } } }],
  });
  const days = (p: AIChangeProposal) => ((p.actions[0].fields as { extra: { itinerary_days: Array<{ title: string; description: string }> } }).extra.itinerary_days);

  const train = make();
  await finalizeNewTripActions(train, { note: "Шинэ аялал болгон нэм, 2 талдаа галт тэрэгтэй.", sourceText: "x" });
  assert.equal(days(train).length, 5);
  assert.equal(train.actions[0].fields?.duration_text, "5 өдөр 4 шөнө");
  assert.match(days(train)[3].description, /13:00 – Замын-Үүд хил гарах\.\n18\.00 цагт хөдлөх Замын-Үүд УБ чиглэлийн галт тэргэнд сууна\.$/);
  assert.doesNotMatch(days(train)[3].description, /Автобусандаа/);
  assert.equal(days(train)[4].description, "Өглөө 09.20 цагт Улаанбаатарт ирснээр манай аялал өндөрлөнө.");
  const choice = train.conflict_items!.find((item) => item.type === "transport_choice")!;
  assert.match(choice.text, /Файлын хөтөлбөр \(3 өдөр 2 шөнө\) дээр Улаанбаатараас гарах, буцах өдрүүд нэмэгдэж нийт 5 өдөр 4 шөнө болсон/, "the file's own length is what its days count, whatever the model wrote");

  // No such note: the file's ending stands (a trip that really returns by bus).
  const bus = make();
  await finalizeNewTripActions(bus, { note: "Шинэ аялал болгон нэм.", sourceText: "x" });
  assert.equal(days(bus).length, 4);
  assert.match(days(bus)[3].description, /Автобусандаа сууж Улаанбаатар буцна/);
});

test("child rows 'with / without a bed' no source mentions are the template's echo and go; an included line is not repeated as a condition", async () => {
  const { finalizeNewTripActions, withoutEchoedBedRows } = await import("../src/lib/tripProposalFinalize");
  const row = () => ({ dates: ["2098-12-27"], adult_price: 1_590_000, child_price: 1_390_000, passenger_prices: [
    { label: "Хүүхэд ортой", age_range: "", price: 1_390_000 }, { label: "Хүүхэд ор эзлэхгүй", age_range: "2-12 нас", price: 1_390_000 }, { label: "Ахмад настан", age_range: "60+", price: 1_490_000 },
  ] });
  const p = proposal();
  const fields = p.actions[0].fields as Record<string, unknown> & { extra: Record<string, unknown> };
  fields.departure_dates = ["2098-12-27"];
  fields.extra = { ...fields.extra, price_groups: [row()], included_items: ["Аяллын даатгал багтсан"], important_notes: ["Аяллын даатгал багтсан", "Паспорт 6 сараас дээш хүчинтэй байна"] };
  await finalizeNewTripActions(p, { sourceText: "Норвел хотын аялал. Хүүхэд 1150 юань. Аяллын даатгал багтсан.", note: "хүүхэд 1,390,000₮" });
  const extra = (p.actions[0].fields as { extra: { price_groups: Array<ReturnType<typeof row>>; important_notes: string[] } }).extra;
  assert.deepEqual(extra.price_groups[0].passenger_prices.map((entry) => entry.label), ["Ахмад настан"], "only the rows nobody wrote go");
  assert.equal(extra.price_groups[0].child_price, 1_390_000, "the child fare itself stays");
  assert.deepEqual(extra.important_notes, ["Паспорт 6 сараас дээш хүчинтэй байна"]);

  // The file does speak of beds, or there is no text to check against (a picture): the rows stay.
  const withBeds = { extra: { price_groups: [row()] } };
  assert.equal(withoutEchoedBedRows(withBeds, "Хүүхэд оргүй 1,200,000₮"), withBeds);
  assert.equal(withoutEchoedBedRows(withBeds, ""), withBeds);
});

test("a single-room fee in yuan never becomes a tugrug price; a real tugrug one stays", async () => {
  const { scrubPartnerPrices } = await import("../src/lib/tripProposalFinalize");
  const single = (amount: number) => {
    const p = proposal();
    const fields = p.actions[0].fields as Record<string, unknown> & { extra: Record<string, unknown> };
    fields.extra = { ...fields.extra, single_room_supplements: [{ label: "Ганцаараа", price: amount }], price_groups: [{ dates: ["2098-12-25"], adult_price: 3_100_000, single_price: amount }] };
    scrubPartnerPrices(p);
    return fields.extra as { single_room_supplements: unknown[]; price_groups: Array<{ adult_price: number; single_price: number | null }> };
  };
  assert.equal(single(1050).price_groups[0].single_price, null);
  assert.equal(single(1050).price_groups[0].adult_price, 3_100_000);
  assert.equal(single(1050).single_room_supplements.length, 0);
  assert.equal(single(650_000).price_groups[0].single_price, 650_000);
  assert.equal(single(650_000).single_room_supplements.length, 1);
});

test("hotels listed with a comma: a written choice is «A эсвэл B», two cities are «A + B», any other comma stays", async () => {
  const { withSuggestedHotelProfiles, withWrittenHotelSeparators } = await import("../src/lib/tripHotelNames");
  const read = (hotel: string, source: string) => {
    const fields = withWrittenHotelSeparators({ hotel, extra: { destinations: ["Норвел", "Лумиа"], itinerary_days: [{ day: 1, hotel }] } }, source);
    const extra = withSuggestedHotelProfiles(fields).extra as { hotel_profiles: Array<{ name: string }>; itinerary_days: Array<{ hotel: string }> };
    assert.equal(extra.itinerary_days[0].hotel, fields.hotel);
    return [fields.hotel, extra.hotel_profiles.length];
  };
  const pair = "Altara Resort (Palm tower) 4*, Velmor Plaza Hotel 4*";
  assert.deepEqual(read(pair, "Байрлах буудал: Altara Resort (Palm tower) 4*, Velmor Plaza Hotel\n4* (сонголтоор)"), ["Altara Resort (Palm tower) 4* эсвэл Velmor Plaza Hotel 4*", 2]);
  assert.deepEqual(read("Норвел Altara 5 star, Лумиа-Velmor Hotel", "Буудал: Норвел Altara 5 star , Лумиа-Velmor Hotel"), ["Норвел Altara 5 star + Лумиа-Velmor Hotel", 2]);
  assert.deepEqual(read("Altara Bay, Old Town", "Буудал: Altara Bay, Old Town"), ["Altara Bay, Old Town", 1]);
});

test("a free fare or an 'included' condition the file never states is the template's echo and goes; a stated one stays", async () => {
  const { finalizeNewTripActions } = await import("../src/lib/tripProposalFinalize");
  const read = async (sourceText: string) => {
    const p = proposal();
    const fields = p.actions[0].fields as Record<string, unknown> & { extra: Record<string, unknown> };
    fields.infant_price = 0;
    fields.extra = { ...fields.extra, age_rules: { adult: "", child: "", infant: "Нярай үнэгүй" },
      important_notes: ["Нярай үнэгүй.", "Оройн хоол орой бүр багтсан.", "Паспорт авч явна."],
      price_groups: [{ dates: ["2098-12-11"], adult_price: null, child_price: 0, infant_price: 0, passenger_prices: [{ label: "Нярай", price: 0, note: "Үнэгүй" }] }] };
    await finalizeNewTripActions(p, { sourceText });
    const extra = fields.extra as { price_groups: unknown[]; important_notes: string[]; age_rules: { infant: string } };
    return { infant: fields.infant_price, rows: extra.price_groups.length, notes: extra.important_notes, rule: extra.age_rules.infant };
  };
  assert.deepEqual(await read("Норвел хотын аялал. Хоол: Өглөөний цай, оройн хоол."), { infant: null, rows: 0, notes: ["Паспорт авч явна."], rule: "" });
  const stated = await read("Норвел хотын аялал. Нярай үнэгүй. Оройн хоол орой бүр багтсан.");
  assert.equal(stated.infant, 0);
  assert.equal(stated.rows, 1);
  assert.deepEqual(stated.notes, ["Нярай үнэгүй.", "Оройн хоол орой бүр багтсан.", "Паспорт авч явна."]);
  assert.equal(stated.rule, "Нярай үнэгүй");
});

test("the row's own child fare is listed beside another child band, so the bot says both; a city before the hotels is no name", async () => {
  const { withMainChildRow } = await import("../src/lib/tripProposalFinalize");
  const { buildFareSection } = await import("../src/lib/tripFareBlock");
  const fields = (age: string) => ({ route_name: "Норвел", extra: { age_rules: { child: age }, price_groups: [{ dates: ["2098-12-25"], adult_price: 3_100_000, child_price: 2_700_000,
    passenger_prices: [{ label: "Хүүхэд оргүй", age_range: "2-4 нас", price: 2_300_000 }] }] } });
  const trip = { id: "t", category: "", operator_name: "", duration_text: "", adult_price: 3_100_000, child_price: 2_700_000, infant_price: null, currency: "MNT", departure_dates: ["2098-12-25"],
    seats_total: null, seats_left: null, has_food: null, status: "active" as const, notes: "", hotel: "", source_description: "", photo_urls: [], created_at: "", updated_at: "" };
  const said = buildFareSection({ ...trip, ...withMainChildRow(fields("4-11 нас")) } as never, new Date("2098-12-01T00:00:00Z")).join("\n");
  assert.match(said, /4-11 нас.*2,700,000₮/u);
  assert.match(said, /2-4 нас.*2,300,000₮/u);
  const noAge = fields("");
  assert.equal(withMainChildRow(noAge), noAge);
  const { withWrittenHotelSeparators } = await import("../src/lib/tripHotelNames");
  assert.equal(withWrittenHotelSeparators({ hotel: "Норвел: Altara Resort 4*, Velmor Hotel 4*", extra: { destinations: ["Норвел"] } }, "Буудал: Altara Resort 4*, Velmor Hotel 4* (сонголтоор)").hotel,
    "Altara Resort 4* эсвэл Velmor Hotel 4*");
});

test("«20+1» seats are 20 travellers and a guide; a price heading left without its figures is no note", async () => {
  const { scrubPartnerPrices, seatsWithoutGuide } = await import("../src/lib/tripProposalFinalize");
  assert.deepEqual(seatsWithoutGuide({ seats_total: 21, seats_left: 20 }, "Суудлын тоо: 20+1"), { seats_total: 20, seats_left: 20 });
  const plain = { seats_total: 21 };
  assert.equal(seatsWithoutGuide(plain, "Суудлын тоо: 21"), plain);
  const p = proposal();
  const fields = p.actions[0].fields as Record<string, unknown>;
  fields.notes = "Норвелээс эхлээд Норвелд дуусах үнэ.\nПаспорт авч явна.\nВизийн үнэ: 150,000₮";
  scrubPartnerPrices(p);
  assert.equal(fields.notes, "Паспорт авч явна.\nВизийн үнэ: 150,000₮");
});
