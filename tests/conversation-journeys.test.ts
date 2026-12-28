import assert from "node:assert/strict";
import { NOT_SCHEDULED_LIST_START } from "./helpers/notScheduled";
import test from "node:test";
import { conversationGateHarness, type FixtureTrip } from "./helpers/conversationGateHarness";

/**
 * Customer journeys, end to end through the signed webhook (CI gate: npm run qa:conversations).
 * Each journey is the shape of real conversations that failed between June and October 2026
 * (docs/chatbot-forensic-audit.md), replayed on an invented catalogue with a mocked model.
 * Besides each journey's own expectations, every price and date the bot sends must come from
 * the catalogue (or be correct arithmetic on it).
 */
const trip = (id: string, name: string, dates: string[], fares: [number, number, number | null], fields: Record<string, unknown> = {}) => ({
  id, route_name: name, operator_name: "Fixture agency", category: "Аялал", adult_price: fares[0], child_price: fares[1], infant_price: fares[2],
  currency: "MNT", status: "active", duration_text: "9 өдөр 8 шөнө", departure_dates: dates, seats_total: 20, seats_left: 10,
  has_food: null, hotel: "", photo_urls: [], notes: "", source_description: "",
  extra: { customer_visible: true, age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-23 сар" } }, ...fields,
} as unknown as FixtureTrip);
const combo = (id: string, name: string, adult: number, dates: string[]) =>
  trip(id, name, dates, [adult, adult - 400_000, 351_000], { category: "Газар + нислэг хосолсон", source_description: "газар нислэг хосолсон" });

const catalog = [
  combo("a1", "ЛУМАРА А ГАЗАР НИСЛЭГ ХОСОЛСОН", 2_991_000, ["2098-03-08", "2098-03-22"]),
  combo("a2", "ЛУМАРА Б ГАЗАР НИСЛЭГ ХОСОЛСОН", 2_651_000, ["2098-03-08", "2098-03-13"]),
  combo("a3", "ЛУМАРА В ГАЗАР НИСЛЭГ ХОСОЛСОН", 2_291_000, ["2098-03-11", "2098-03-18"]),
  trip("sea", "ВЭЛМОР ДАЛАЙН ЭРГИЙН АЯЛАЛ", ["2098-02-15", "2098-03-06", "2098-03-20"], [1_391_000, 1_191_000, null]),
  trip("city", "НОРВЕЛ ХОТЫН АЯЛАЛ", ["2098-03-15", "2098-03-29"], [1_791_000, 1_591_000, 381_000], { extra: { customer_visible: true, aliases: ["Норвел"] } }),
  trip("kaldor", "КАЛДОР ХОТЫН АЯЛАЛ", ["2098-03-14", "2098-03-28"], [1_691_000, 1_291_000, 381_000], { extra: { customer_visible: true, aliases: ["Калдор"] } }),
  trip("park", "КАЛДОР - ЛУНАРИА ПАРК ШУУД НИСЛЭГТЭЙ АЯЛАЛ", ["2098-03-12", "2098-03-26"], [2_391_000, 1_991_000, 381_000], { extra: {
    customer_visible: true, aliases: ["Лунариа", "Lunaria"], age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-23 сар" },
    included_items: ["Нислэгийн тийз", "Lunaria Park орох тасалбар"], excluded_items: ["Хувийн зардал"],
  } }),
  trip("family", "ОРВЕЛИЯ ГЭР БҮЛИЙН АМРАЛТ", ["2098-03-06", "2098-03-20"], [1_891_000, 1_491_000, 391_000], { hotel: "Orvelia Bay Hotel", extra: {
    customer_visible: true, aliases: ["Орвелия"], age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-23 сар" },
    itinerary_days: [{ day: 1, title: "Ирэх, буудалд байрлах" }, { day: 2, title: "Эргийн аялал" }, { day: 3, title: "Чөлөөт өдөр" }],
  } }),
];
const comboList = { certainty: "several", trips: ["T1", "T2", "T3"], intent: "catalog" };
const one = (tripId: string, extra: Record<string, unknown> = {}) => ({ certainty: "one", tripId, ...extra });

/** Every amount is a catalogue fare or a sum of listed fares; every date a catalogue departure. */
function assertGrounded(reply: string) {
  const fares = new Set(catalog.flatMap((value) => [value.adult_price, value.child_price, value.infant_price]).filter((fare): fare is number => typeof fare === "number"));
  const amounts = [...reply.matchAll(/(\d{1,3}(?:,\d{3})+)₮/g)].map((match) => Number(match[1].replace(/,/g, "")));
  const total = /Нийт:\s*(\d{1,3}(?:,\d{3})+)₮/.exec(reply);
  const lines = [...reply.matchAll(/x\s*(\d+):\s*(\d{1,3}(?:,\d{3})+)₮/g)].reduce((sum, match) => sum + Number(match[1]) * Number(match[2].replace(/,/g, "")), 0);
  if (total) assert.equal(Number(total[1].replace(/,/g, "")), lines, `total must add up: ${reply}`);
  for (const amount of amounts) assert.ok(fares.has(amount) || (total && amount === Number(total[1].replace(/,/g, ""))), `unknown amount ${amount}: ${reply}`);
  const days = new Set(catalog.flatMap((value) => value.departure_dates).map((date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`));
  // A heading restating the customer's own window ("3 сарын 10 – 3 сарын 16-ны хооронд") is not a departure.
  const departures = reply.replace(/[^\n]*хооронд[^\n]*/g, "");
  for (const match of departures.matchAll(/(?<![\d,])(\d{1,2})\/(\d{1,2})(?![\d,])|(\d{1,2}) сарын (\d{1,2})/g)) {
    const day = match[1] ? `${Number(match[1])}/${Number(match[2])}` : `${Number(match[3])}/${Number(match[4])}`;
    assert.ok(days.has(day), `date ${day} is not a catalogue departure: ${reply}`);
  }
  assert.doesNotMatch(reply, /undefined|null|NaN|Invalid Date/);
}

test("customer journeys reach their goal with grounded facts", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalog);
  const say = async (sender: string, text: string, model: Record<string, unknown> = {}) => {
    const result = await harness.turn(sender, text, model);
    for (const send of result.sends) assertGrounded(send.text);
    return { ...result, text: result.sends.map((send) => send.text).join("\n") };
  };
  try {
    await context.test("selecting a trip by typed number or by button gives the same full card", async () => {
      await say("pick", "Нислэг газар хосолсон", comboList);
      const typed = await say("pick", "2");
      assert.equal(typed.answerModelCalls, 0);
      assert.match(typed.text, /^✈️ ЛУМАРА Б ГАЗАР НИСЛЭГ ХОСОЛСОН\n\n🗓 Хугацаа: 9 өдөр 8 шөнө\n\n💰 Үнэ:/);
      await say("pick", "Нислэг газар хосолсон", comboList);
      const tapped = await say("pick", "3. ЛУМАРА В ГАЗАР НИС…");
      assert.match(tapped.text, /^✈️ ЛУМАРА В ГАЗАР НИСЛЭГ ХОСОЛСОН\n\n🗓 Хугацаа/);
      assert.match(tapped.text, /• Том хүн: 2,291,000₮/);
    });

    // P2-1 (docs/chatbot-followups.md): "хүүхдийн үнэ" right after a fresh list of trips got
    // "Аль аялал вэ?" instead of those trips' child fares.
    await context.test("a fare question right under a fresh list gives the listed trips' fares", async () => {
      await say("list-fare", "Нислэг газар хосолсон", comboList);
      const child = await say("list-fare", "хүүхдийн үнэ");
      for (const fare of ["2,591,000₮", "2,251,000₮", "1,891,000₮"]) assert.ok(child.text.includes(fare), `child fare ${fare}: ${child.text}`);
      assert.doesNotMatch(child.text, /^Ямар аялал сонирхож байна вэ\?/m, "not just a counter-question");
      assert.equal(child.answerModelCalls, 0, "answered from the catalogue");
      await say("list-fare-latin", "Нислэг газар хосолсон", comboList);
      const latin = await say("list-fare-latin", "huuhdiin une hed ve");
      assert.ok(latin.text.includes("2,251,000₮"), latin.text);
      // A question that is not a fare ("how many days?") keeps its own path.
      await say("list-fare-other", "Нислэг газар хосолсон", comboList);
      const days = await say("list-fare-other", "хэд хоног вэ");
      assert.doesNotMatch(days.text, /2,591,000₮/);
    });

    await context.test("booking intent then a phone writes one lead with the trip, then staff own the chat", async () => {
      await say("book", "Нислэг газар хосолсон", comboList);
      await say("book", "1");
      assert.equal((await say("book", "Захиалга өгье")).text, "Захиалахад тань тусалъя 😊 Утасны дугаараа бичээрэй, зөвлөх залгана.");
      const phone = await say("book", "90000000");
      assert.equal(phone.leads.length, 1);
      assert.equal(phone.leads[0].kind, "booking");
      assert.match(phone.leads[0].context, /ЛУМАРА А ГАЗАР НИСЛЭГ ХОСОЛСОН/);
      assert.match(phone.leads[0].context, /90000000/);
      assert.equal(phone.text, "ЛУМАРА А ГАЗАР НИСЛЭГ ХОСОЛСОН\nБаярлалаа! Захиалгын хүсэлтийг тань авлаа 😊");
      // Live 2026-10-30: the booked customer's "хэзээ холбогдох вэ" got silence (the bot's own
      // booking pause), and nobody saw it. Now: one reply from the lead record, and the question
      // goes onto the lead. Never a confirmation or a call time.
      const after = await say("book", "Хэзээ холбогдох вэ?");
      assert.equal(after.sends.length, 1, "a booked customer's question is answered, never silence");
      assert.equal(after.text, "Таны захиалгын хүсэлт бүртгэгдсэн.\nАялал: ЛУМАРА А ГАЗАР НИСЛЭГ ХОСОЛСОН\nХолбогдох утас: ••••0000\n"
        + "Аяллын зөвлөх тантай хараахан холбогдоогүй байна. Асуултыг тань зөвлөхөд дамжууллаа.");
      assert.doesNotMatch(after.text, /баталгаажсан|баталгаажлаа|залгана|цагт/, "no confirmation, no call time");
      assert.equal(after.leads.length, 0, "no second lead");
      const booking = harness.leads.find(lead => lead.sender_id === "book" && lead.kind === "booking")!;
      assert.match(booking.context, /Хариулаагүй асуулт \([^)]+\): Хэзээ холбогдох вэ\?/, "staff see the question on the lead");
      assert.equal(booking.status, "new", "and the lead is unread again");
      const again = await say("book", "Над руу залгах уу?");
      assert.equal(again.sends.length, 0, "told once; later messages go to staff only");
      assert.match(booking.context, /Над руу залгах уу\?/);
      assert.equal((await say("book", "Баярлалаа")).sends.length, 0, "thanks needs no reply");
    });

    await context.test("a booked customer hears what staff recorded, and a consultant's takeover stays silent but visible", async () => {
      await say("book-called", "Нислэг газар хосолсон", comboList);
      await say("book-called", "2");
      await say("book-called", "Захиалга өгье");
      await say("book-called", "90001234");
      const booking = harness.leads.find(lead => lead.sender_id === "book-called" && lead.kind === "booking")!;
      harness.updateLead(booking.id, { lead_status: "no_answer", status: "seen" });
      const status = await say("book-called", "Захиалга маань юу болсон бэ?");
      assert.match(status.text, /Аяллын зөвлөх тан руу залгасан боловч холбогдож чадаагүй гэж бүртгэлд байна\./);
      assert.match(status.text, /••••1234/);
      assert.equal(booking.status, "new", "reopened for staff");
      // A consultant took the chat over (their own pause): the bot sends nothing, the lead is reopened.
      harness.pause("book-called", undefined, "operator_reply");
      const taken = await say("book-called", "Хэзээ залгах вэ?");
      assert.equal(taken.sends.length, 0, "the bot never talks over a consultant");
      assert.match(booking.context, /Хэзээ залгах вэ\?/);
    });

    await context.test("family pricing follows each change to the party", async () => {
      await say("family", "Норвел хотын аялал үнэ", one("city"));
      const party = await say("family", "2 том хүн 1 хүүхэд", one("city", { passengers: [{ kind: "adult", count: 2 }, { kind: "child", count: 1 }] }));
      assert.match(party.text, /Нийт: 5,173,000₮/);
      const changed = await say("family", "Одоо 3 том хүн", one("city", { passengers: [{ kind: "adult", count: 3 }] }));
      assert.match(changed.text, /Нийт: 6,964,000₮/, "3 adults and the child");
    });

    await context.test("travel-date constraints narrow the departures shown", async () => {
      await say("dates", "Вэлмор далай", one("sea"));
      const onward = await say("dates", "3.1-ээс хойш бна уу", one("sea"));
      assert.match(onward.text, /3 сарын 6/);
      assert.doesNotMatch(onward.text, /2 сарын 15/);
      const windowed = await say("window", "3.10-16-ны хооронд эхлэх аялал бнуу", { certainty: "none", trips: [] });
      assert.match(windowed.text, /НОРВЕЛ ХОТЫН АЯЛАЛ|ЛУМАРА В ГАЗАР НИСЛЭГ ХОСОЛСОН|ЛУМАРА Б ГАЗАР НИСЛЭГ ХОСОЛСОН/);
      assert.doesNotMatch(windowed.text, /ВЭЛМОР ДАЛАЙН/, "no trip outside the window");
    });

    // Live 2026-10-30 on production: "<place> aylal neg sariin eheer sonirhoj bb" (early January, Latin
    // script) got December dates, then "neg sard" got silence — Latin month words were not read.
    await context.test("a month written as a Latin number word is honoured and never answered with silence", async () => {
      const early = await say("latin-month", "norvel aylal hoyor sariin eheer sonirhoj bb", one("city"));
      assert.match(early.text, NOT_SCHEDULED_LIST_START, "nothing departs early February: said, with the real dates");
      assert.match(early.text, /3 сарын 15/);
      const march = await say("latin-month", "gurav sard", one("city", { topics: [] }));
      assert.equal(march.sends.length, 1, "a month follow-up is answered");
      assert.match(march.text, /3 сарын 15/);
    });

    // Oct 24 shape: a family's first message names a trip, a flexible date it does not depart on,
    // the children's ages, a villa/resort preference and "send the programme". It was answered
    // on the date alone ("not then, here are the dates"); the rest was ignored.
    await context.test("a family's multi-part opening is answered part by part, the preference passed to staff", async () => {
      const opening = await say("family-open", "6 болон 2 насны 2 хүүхэдтэй айл 2 сарын 25 хавьцаа явахаар Орвелия аялал сонирхож бна. Вилла эсвэл ресортод байрлана. Хөтөлбөр бвал явуулаарай");
      assert.equal(opening.sends.length, 1, "one reply, never silence");
      assert.match(opening.text, /^ОРВЕЛИЯ ГЭР БҮЛИЙН АМРАЛТ\n/, "names the trip");
      assert.match(opening.text, /Таны асуусан хугацаанд гарах хуваарь байхгүй\.\nОйрын гарах өдрүүд:\n• 3 сарын 6\n• 3 сарын 20/, "the nearest departures");
      assert.match(opening.text, /Хүүхэд[^\n]*: 1,491,000₮/, "the children's fare");
      assert.match(opening.text, /1-р өдөр: Ирэх, буудалд байрлах/, "the programme");
      assert.match(opening.text, /Буудал: Orvelia Bay Hotel/, "the hotel the data holds");
      assert.doesNotMatch(opening.text.replace(/[^\n]*зөвлөхөд дамжууллаа[^\n]*/, ""), /вилла|ресорт/i, "villa/resort is never inferred");
      assert.match(opening.text, /Вилла\/ресортод байрлах хүсэлтийг тань аяллын зөвлөхөд дамжууллаа\./);
      assert.match(opening.text, /Хэдэн том хүн явах вэ\?$/, "the one missing fact is asked last");
      assert.equal(opening.leads.length, 1, "staff get the preference");
      assert.match(opening.leads[0].context, /Байрлах хүсэлт: Вилла, ресортод/);
      const parents = await say("family-open", "2 том хүн", one("family", { passengers: [{ kind: "adult", count: 2 }] }));
      assert.match(parents.text, /Нийт: 6,764,000₮/, "both parents and both children");
      // When the flexible date does fit departures, the answer says which ones.
      const fits = await say("family-fits", "6 болон 2 насны 2 хүүхэдтэй айл 3 сарын 13 хавьцаа Орвелия аялал сонирхож бна. Хөтөлбөр бвал явуулаарай");
      assert.match(fits.text, /^ОРВЕЛИЯ ГЭР БҮЛИЙН АМРАЛТ\n\nГарах өдрүүд:\n• 3 сарын 6\n• 3 сарын 20\n/);
      assert.match(fits.text, /1,491,000₮[\s\S]*1-р өдөр/, "fares and programme follow");
    });

    // Live 2026-10-30: "<place> aylal neg sariin eheer" got "not then, these depart on …" for
    // several trips, then "hoyor sard" got silence: the list no longer counted as the scope.
    await context.test("a month asked right after a 'not then' list is answered for those trips", async () => {
      const early = await say("latin-list", "lumara aylal hoyor sariin eheer sonirhoj bb");
      assert.match(early.text, NOT_SCHEDULED_LIST_START);
      // No trip at all departs in April, so no catalogue month list can stand in for the scope.
      const april = await say("latin-list", "dorov sard", { certainty: "none", trips: [] });
      assert.equal(april.sends.length, 1, "never silence");
      assert.match(april.text, NOT_SCHEDULED_LIST_START, "those trips' real departures again");
      assert.match(april.text, /\n• [^\n]*ЛУМАРА/, "those trips' real departures again");
    });

    // "<attraction> bagtsan vne" (the price of the trip that includes the park) got the inclusions
    // without the price whenever the model was not consulted (2026-10-30 credit outage): "vne"
    // was not read as үнэ, and "bagtsan"/"included" dropped the price topic.
    await context.test("a price asked by the attraction a trip includes gets that trip's fares, with or without the model", async () => {
      for (const [sender, text] of [["park-latin", "Lunaria bagtsan vne"], ["park-city", "Калдор Lunaria үнэ"],
        ["park-cyrillic", "Лунариа багтсан аялал хэд вэ?"], ["park-english", "Lunaria included price"]]) {
        const live = await say(sender, text, one("park", { topics: ["price", "includes"] }));
        assert.match(live.text, /^КАЛДОР - ЛУНАРИА ПАРК ШУУД НИСЛЭГТЭЙ АЯЛАЛ\n/, text);
        assert.match(live.text, /Том хүн[^\n]*: 2,391,000₮/, `${text}: the price`);
        const down = await say(`${sender}-down`, text, { unavailable: true });
        assert.match(down.text, /^КАЛДОР - ЛУНАРИА ПАРК ШУУД НИСЛЭГТЭЙ АЯЛАЛ\n/, `${text}: model unavailable`);
        assert.match(down.text, /Том хүн[^\n]*: 2,391,000₮/, `${text}: the price even when the model is unavailable`);
      }
      // A customer who first asked about the city's other trip.
      for (const [sender, model] of [["park-after", one("park", { topics: ["price", "includes"] })], ["park-after-down", { unavailable: true }]] as const) {
        const before = await say(sender, "Калдор хотын аялал үнэ", one("kaldor"));
        assert.match(before.text, /1,691,000₮/);
        const moved = await say(sender, "Lunaria bagtsan vne", model);
        assert.match(moved.text, /^КАЛДОР - ЛУНАРИА ПАРК ШУУД НИСЛЭГТЭЙ АЯЛАЛ\n/, `${sender}: the new trip is named`);
        assert.match(moved.text, /2,391,000₮/);
        assert.doesNotMatch(moved.text, /1,691,000₮/, "never the other trip's fare");
      }
    });

    await context.test("changing destination mid-conversation moves every answer to the new trip", async () => {
      await say("switch", "Вэлмор далай үнэ", one("sea"));
      const moved = await say("switch", "Норвел хотын аялал үнэ хэд вэ", one("city"));
      assert.match(moved.text, /1,791,000₮/);
      assert.equal(moved.selection?.tripId, "city");
      const follow = await say("switch", "хүүхдийн үнэ", one("city"));
      assert.match(follow.text, /1,591,000₮/);
      assert.doesNotMatch(follow.text, /1,191,000₮/, "not the earlier trip's fare");
    });

    await context.test("during a human takeover the bot sends nothing but keeps the message", async () => {
      await say("takeover", "Норвел хотын аялал үнэ", one("city"));
      harness.pause("takeover");
      const paused = await say("takeover", "Үнэ хэд вэ дахиад", one("city"));
      assert.equal(paused.sends.length, 0);
      assert.ok(paused.history.some((row) => row.role === "user" && row.text === "Үнэ хэд вэ дахиад"), "staff still see what the customer wrote");
      assert.equal(paused.leads.length, 1, "and the unanswered question lands in the Leads tab");
      assert.match(paused.leads[0].context, /Хариулаагүй асуулт \([^)]+\): Үнэ хэд вэ дахиад/);
    });

    await context.test("a customer returning after 40 days is not answered from a stale trip", async () => {
      await say("returning", "Норвел хотын аялал үнэ", one("city"));
      context.mock.timers.tick(40 * 86_400_000);
      const hello = await say("returning", "Сайн байна уу");
      assert.equal(hello.sends.length, 1);
      assert.doesNotMatch(hello.text, /₮|НОРВЕЛ/, "a greeting is not answered with the old trip");
      // Prices are re-read from today's catalogue; an answer drawn from the old turns must say
      // which trip it prices, since the customer may not remember.
      const price = await say("returning", "үнэ");
      if (/₮/.test(price.text)) assert.match(price.text, /^НОРВЕЛ ХОТЫН АЯЛАЛ\n/, "a price from old context names its trip");
    });

    // Live 2026-12-02: trip, date, then "price" on a date sold at five hotels, two of them with and without
    // the programme. The bot asked the hotel again and priced one villa only. These fares are price rows,
    // not the catalogue's adult_price, so the turns are checked here instead of by assertGrounded.
    await context.test("a price asked on a date with several hotels and packages gives each listed hotel's fares", async () => {
      const row = (hotel: string, package_id: string, adult_price: number) => ({ dates: ["2098-03-16"], hotel, package_id, adult_price });
      harness.catalog([...catalog, trip("isle", "ЗЕЛМАР АРЛЫН АЯЛАЛ", ["2098-03-16"], [2_111_000, 1_911_000, null], { adult_price: null, child_price: null, extra: {
        customer_visible: true, aliases: ["Зелмар"], price_groups: [
          row("Lumen Lodge", "Хөтөлбөргүй", 2_111_000), row("Lumen Lodge", "Хөтөлбөртэй", 2_411_000),
          row("Sable Lodge", "Хөтөлбөргүй", 2_411_000), row("Sable Lodge", "Хөтөлбөртэй", 2_711_000),
          row("Orv Villa", "Хөтөлбөргүй", 3_411_000), row("Tas Villa", "Хөтөлбөргүй", 3_311_000), row("Nel Villa", "Хөтөлбөргүй", 3_211_000),
        ],
      } })]);
      await harness.turn("isle", "Зелмар арлын аялал", one("isle"));
      await harness.turn("isle", "3/16", one("isle", { date: "2098-03-16" }));
      const price = (await harness.turn("isle", "Аялалын үнэ", one("isle"))).sends.map((send) => send.text).join("\n");
      assert.match(price, /• Lumen Lodge\nХөтөлбөргүй — Том хүн: 2,111,000₮\nХөтөлбөртэй — Том хүн: 2,411,000₮/);
      assert.match(price, /• Sable Lodge\nХөтөлбөргүй — Том хүн: 2,411,000₮\nХөтөлбөртэй — Том хүн: 2,711,000₮/);
      assert.match(price, /• Orv Villa[\s\S]*3,411,000₮/);
      harness.catalog(catalog);
    });
  } finally {
    await harness.close();
  }
});
