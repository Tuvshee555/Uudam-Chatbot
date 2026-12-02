import assert from "node:assert/strict";
import test from "node:test";
import { buildTripAnswerPlan } from "../src/lib/tripAnswerPlan";
import { buildTripAnswerRuntime } from "../src/lib/tripAnswerRuntime";
import { verifyTripReply } from "../src/lib/tripReplyVerification";
import type { TravelTrip } from "../src/lib/travelTypes";
import type { FastPathRoute } from "../src/lib/fastPathRouting";

const now = new Date("2026-10-02T04:00:00Z");
function trip(fields: Partial<TravelTrip> = {}): TravelTrip {
  return {
    id: "lumi", category: "Аялал", operator_name: "Uudam", route_name: "Лумиа аялал", duration_text: "6 өдөр 5 шөнө",
    adult_price: 2_000_000, child_price: 1_500_000, infant_price: 400_000, currency: "MNT", departure_dates: ["2026-10-08"],
    seats_total: 20, seats_left: 10, has_food: true, status: "active", notes: "", hotel: "Hotel Lumi", source_description: "",
    photo_urls: [], extra: { age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-1 нас" }, transport_type: "direct_flight" },
    created_at: "", updated_at: "", ...fields,
  };
}
const route = (id = "lumi"): FastPathRoute => ({ matchText: "", scopedClarify: null, chosenTripId: id });

test("one answer covers the selected departure's price, hotel and duration together", () => {
  const plan = buildTripAnswerPlan({ text: "10 сарын 8-нд буудал, үнэ, хэдэн хоног вэ?", trips: [trip()], route: route(), now });
  assert.equal(plan?.status, "answered");
  assert.match(plan!.reply, /2,000,000₮/);
  assert.match(plan!.reply, /Hotel Lumi/);
  assert.match(plan!.reply, /6 өдөр/);
  assert.ok(plan!.answeredTopics.includes("price"));
  assert.ok(plan!.answeredTopics.includes("hotel"));
  assert.ok(plan!.answeredTopics.includes("duration"));
});

test("passenger totals are computed from the correct hotel and each child's age", () => {
  const t = trip({ extra: { age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-1 нас" }, price_groups: [
    { dates: ["2026-10-08"], hotel: "Hotel Lumi", adult_price: 2_000_000, passenger_prices: [{ label: "Хүүхэд", age_range: "2-5 нас", price: 1_000_000 }, { label: "Хүүхэд", age_range: "6-11 нас", price: 1_500_000 }] },
  ] } });
  const plan = buildTripAnswerPlan({ text: "10 сарын 8-нд 2 том хүн 5, 8 настай, нийт үнэ хэд вэ?", trips: [t], route: route(), now });
  assert.equal(plan?.status, "answered");
  assert.match(plan!.reply, /Нийт: 6,500,000₮/);
  assert.equal(plan?.offer?.status, "ready");
});

test("a sold-out date is closed while another departure of that trip remains open", () => {
  const t = trip({ departure_dates: ["2026-10-08", "2026-10-15"], extra: { website_departure_availability: [
    { date: "2026-10-08", status: "SOLD_OUT", seatsLeft: 0 }, { date: "2026-10-15", status: "OPEN", seatsLeft: 5 },
  ] } });
  const closed = buildTripAnswerPlan({ text: "10 сарын 8-нд үнэ, суудал байна уу?", trips: [t], route: route(), now });
  assert.match(closed!.reply, /суудал дүүрсэн/);
  assert.doesNotMatch(closed!.reply, /захиалга нээлттэй|2,000,000₮/);
  const open = buildTripAnswerPlan({ text: "10 сарын 15-нд суудал байна уу?", trips: [t], route: route(), now });
  assert.match(open!.reply, /5 суудал/);
});

test("two different hotels on one date ask for a hotel before quoting a total", () => {
  const t = trip({ hotel: "", extra: { price_groups: [
    { dates: ["2026-10-08"], hotel: "Hotel Lumi", adult_price: 2_000_000 },
    { dates: ["2026-10-08"], hotel: "Hotel Peln", adult_price: 3_000_000 },
  ] } });
  const plan = buildTripAnswerPlan({ text: "10 сарын 8-нд 2 том хүн нийт хэд вэ?", trips: [t], route: route(), now });
  assert.equal(plan?.status, "clarify");
  assert.match(plan!.reply, /Аль буудлын/);
  assert.doesNotMatch(plan!.reply, /Нийт:/);
});

test("selected IDs keep two trips with identical names separate", () => {
  const a = trip();
  const b = trip({ id: "other", adult_price: 3_000_000 });
  const plan = buildTripAnswerPlan({ text: "үнэ хэд вэ", trips: [a, b], route: route("other"), now });
  assert.match(plan!.reply, /3,000,000₮/);
  assert.doesNotMatch(plan!.reply, /2,000,000₮/);
});

test("the shared verifier rejects swapped passenger fares and invented durations", () => {
  const t = trip();
  assert.equal(verifyTripReply({ reply: "2026-10-08\nТом хүн: 1,500,000₮", trips: [t], now }), "REFER");
  assert.equal(verifyTripReply({ reply: "2026-10-08\nХүүхэд: 2,000,000₮", trips: [t], now }), "REFER");
  assert.equal(verifyTripReply({ reply: "Хугацаа: 5 өдөр.", trips: [t], now }), "REFER");
  const correct = "2026-10-08\nТом хүн: 2,000,000₮\nХүүхэд: 1,500,000₮";
  assert.equal(verifyTripReply({ reply: correct, trips: [t], now }), correct);
});

test("a code-generated availability claim is checked against the selected date too", () => {
  const t = trip({ extra: { website_departure_availability: [{ date: "2026-10-08", status: "SOLD_OUT", seatsLeft: 0 }] } });
  assert.equal(verifyTripReply({ reply: "2026-10-08: захиалга нээлттэй.", trips: [t], now }), "REFER");
});

test("missing factual data produces a handoff instead of an invented transport answer", () => {
  const t = trip({ extra: {} });
  const plan = buildTripAnswerPlan({ text: "нислэгтэй юу", trips: [t], route: route(), now });
  assert.equal(plan?.status, "handoff");
  assert.equal(plan?.reply, "REFER");
});

test("identical fares across multiple dates do not force an unnecessary date selection", () => {
  const t = trip({ departure_dates: ["2026-10-08", "2026-10-15"] });
  const plan = buildTripAnswerPlan({ text: "үнэ хэд вэ", trips: [t], route: route(), now });
  assert.equal(plan?.status, "answered");
  assert.match(plan!.reply, /2,000,000₮/);
  assert.doesNotMatch(plan!.reply, /Аль гарах|захиалга нээлттэй|2026-10-08/);
});

test("changing date fares still ask for the date rather than assuming the first price", () => {
  const t = trip({ departure_dates: ["2026-10-08", "2026-10-15"], extra: { price_groups: [
    { dates: ["2026-10-15"], adult_price: 3_000_000 },
  ] } });
  const plan = buildTripAnswerPlan({ text: "үнэ хэд вэ", trips: [t], route: route(), now });
  assert.equal(plan?.status, "clarify");
  assert.match(plan!.reply, /Аль гарах/);
});

test("a compound weather and fare question uses one selected trip and date", async () => {
  const seen: unknown[] = [];
  const plan = await buildTripAnswerRuntime({ text: "10 сарын 8-нд үнэ, цаг агаар?", trips: [trip(), trip({ id: "other", adult_price: 3_000_000 })], route: route(), now }, async (id, date) => {
    seen.push({ id, date });
    return { text: "Website weather report", tripSlug: "lumi" };
  });
  assert.deepEqual(seen, [{ id: "lumi", date: "2026-10-08" }]);
  assert.match(plan!.reply, /Website weather report/);
  assert.match(plan!.reply, /2,000,000₮/);
  assert.doesNotMatch(plan!.reply, /3,000,000₮/);
  assert.deepEqual(plan?.missingTopics, []);
});

test("a known food flag alone does not answer whether a ticket is included", () => {
  const plan = buildTripAnswerPlan({ text: "тийз үнэд багтсан уу", trips: [trip()], route: route(), now });
  assert.equal(plan?.status, "handoff");
});

test("the verifier checks each category on a single line and child age fares", () => {
  const t = trip();
  const correct = "2026-10-08: Том хүн 2,000,000₮, Хүүхдийн үнэ 1,500,000₮, нярай 400,000₮";
  assert.equal(verifyTripReply({ reply: correct, trips: [t], now }), correct);
  assert.equal(verifyTripReply({ reply: "2026-10-08: Хүүхдийн үнэ 2,000,000₮", trips: [t], now }), "REFER");
  const tiered = trip({ extra: { age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-1 нас" }, price_groups: [
    { dates: ["2026-10-08"], passenger_prices: [{ label: "Хүүхэд", age_range: "2-5 нас", price: 1_000_000 }, { label: "Хүүхэд", age_range: "6-11 нас", price: 1_500_000 }] },
  ] } });
  assert.equal(verifyTripReply({ reply: "2026-10-08: Хүүхэд (2-5 нас): 1,500,000₮", trips: [tiered], now }), "REFER");
});

test("known departure availability is answered even before a base fare is entered", () => {
  const plan = buildTripAnswerPlan({ text: "10 сарын 8-нд суудал байгаа юу", trips: [trip({ adult_price: null, child_price: null, infant_price: null })], route: route(), now });
  assert.equal(plan?.status, "answered");
  assert.match(plan!.reply, /10 суудал/);
  assert.doesNotMatch(plan!.reply, /₮/);
});

test("published trip pages remain preferred over frozen photo or PDF attachments", () => {
  const t = trip({ photo_urls: ["https://example.com/trip.jpg"], extra: { website_slug: "lumi", website_published: true, brochure_pdf_url: "https://example.com/trip.pdf" } });
  const plan = buildTripAnswerPlan({ text: "хөтөлбөр зураг явуулна уу", trips: [t], route: route(), now });
  assert.match(plan!.reply, /https:\/\/uudamtravel.mn\/trips\/lumi/);
  assert.deepEqual(plan?.mediaUrls, []);
  assert.equal(plan?.brochureUrl, null);
});

test("adult-only prices omit unrelated passenger tiers without losing hotel/date qualifications", () => {
  const plan = buildTripAnswerPlan({ text: "том хүний үнэ хэд вэ", trips: [trip()], route: route(), now });
  assert.match(plan!.reply, /2,000,000₮/);
  assert.doesNotMatch(plan!.reply, /Хүүхэд:|Нярай:/);
  assert.match(plan!.reply, /Hotel Lumi/);
});

test("a meal question selects only meal facts and preserves breakfast-only qualification", () => {
  const plan = buildTripAnswerPlan({ text: "хоол үнэд багтсан уу", trips: [trip({ extra: {
    included_items: ["Зөвхөн өглөөний хоол", "Нислэгийн тийз", "Hotel Lumi"], excluded_items: ["Өдрийн хоол", "Хувийн зардал"],
  } })], route: route(), now });
  assert.equal(plan?.status, "answered");
  assert.match(plan!.reply, /Зөвхөн өглөөний хоол|Өдрийн хоол/);
  assert.doesNotMatch(plan!.reply, /Нислэгийн тийз|Хувийн зардал|Hotel Lumi/);
});

test("a deposit question does not dump visa, document or refund terms", () => {
  const plan = buildTripAnswerPlan({ text: "урьдчилгаа хэд вэ", trips: [trip({ extra: { booking_terms: {
    deposit: "Үнийн 30 хувь", payment: "Аялахаас өмнө", visa: "Виз шаардлагатай", documents: "Паспорт", cancellation: "Гэрээний дагуу",
  } } })], route: route(), now });
  assert.match(plan!.reply, /Урьдчилгаа: Үнийн 30 хувь/);
  assert.doesNotMatch(plan!.reply, /Виз шаардлагатай|Паспорт|Гэрээний дагуу|Аялахаас өмнө/);
});

test("multiple requested terms hand off when one required term is missing", () => {
  const plan = buildTripAnswerPlan({ text: "виз болон буцаалт ямар вэ", trips: [trip({ extra: { booking_terms: { visa: "Виз шаардлагагүй" } } })], route: route(), now });
  assert.equal(plan?.status, "handoff");
  assert.equal(plan?.reply, "REFER");
  assert.deepEqual(plan?.missingFacts, ["booking_terms.cancellation"]);
});

test("a program link does not dump an itinerary, but an explicit full program keeps all days", () => {
  const itinerary_days = Array.from({ length: 15 }, (_, i) => ({ day: i + 1, title: `Зочлох газар ${i + 1}` }));
  const t = trip({ extra: { itinerary_days, website_slug: "lumi", website_published: true } });
  const compact = buildTripAnswerPlan({ text: "хөтөлбөр явуулна уу", trips: [t], route: route(), now });
  assert.match(compact!.reply, /uudamtravel.mn/);
  assert.doesNotMatch(compact!.reply, /1-р өдөр:/);
  const full = buildTripAnswerPlan({ text: "бүтэн өдөр бүрийн хөтөлбөр", trips: [t], route: route(), now });
  assert.match(full!.reply, /15-р өдөр: Зочлох газар 15/);
});

test("date menus stay within the asked month and disclose other dates rather than flooding", () => {
  const departure_dates = ["2026-10-08", "2026-10-15", "2026-10-22", "2026-10-29", "2026-11-05"];
  // Expectation changed 2026-11-23: up to six dates of one trip are listed whole. Three and «Өөр 1 сонголт бий.»
  // held back a date the customer had just asked for, and nothing said which (staff-action check, 2026-11-23).
  const compact = buildTripAnswerPlan({ text: "10 сард гарах өдрүүд", trips: [trip({ departure_dates })], route: route(), now });
  assert.doesNotMatch(compact!.reply, /11 сарын 5/);
  assert.match(compact!.reply, /10 сарын 29/);
  assert.doesNotMatch(compact!.reply, /Өөр \d+ сонголт/);
  // More dates than one list holds still go out as three and how many more.
  const many = ["2026-10-01", "2026-10-04", "2026-10-08", "2026-10-11", "2026-10-15", "2026-10-18", "2026-10-22", "2026-10-29"];
  const flood = buildTripAnswerPlan({ text: "10 сард гарах өдрүүд", trips: [trip({ departure_dates: many })], route: route(), now });
  assert.match(flood!.reply, /Өөр \d+ сонголт/);
  const full = buildTripAnswerPlan({ text: "10 сард гарах бүх өдрүүд", trips: [trip({ departure_dates })], route: route(), now });
  assert.match(full!.reply, /10 сарын 29/);
  assert.doesNotMatch(full!.reply, /11 сарын 5/);
});

test("unknown infant fare does not produce an answered date-only price card", () => {
  const plan = buildTripAnswerPlan({ text: "нярайн үнэ хэд вэ", trips: [trip({ infant_price: null })], route: route(), now });
  assert.equal(plan?.status, "handoff");
  assert.equal(plan?.reply, "REFER");
});

test("a child-fare follow-up does not answer with the previously selected adult party total", () => {
  const first = buildTripAnswerPlan({ text: "2 том хүн нийт үнэ хэд вэ", trips: [trip()], route: route(), now })!;
  const followup = buildTripAnswerPlan({ text: "хүүхдийн үнэ хэд вэ", trips: [trip()], route: { ...route(), selection: first.selection }, now })!;
  assert.match(followup.reply, /Хүүхэд.*1,500,000₮/);
  assert.doesNotMatch(followup.reply, /Том хүн|Нийт:/);
  assert.deepEqual(followup.selection.passengers, first.selection.passengers);
});

test("an age-specific unit-fare follow-up preserves context without quoting the whole party", () => {
  const first = buildTripAnswerPlan({ text: "2 том хүн нийт үнэ хэд вэ", trips: [trip()], route: route(), now })!;
  const followup = buildTripAnswerPlan({ text: "6 настай хүүхдийн үнэ хэд вэ", trips: [trip()], route: { ...route(), selection: first.selection }, now })!;
  assert.match(followup.reply, /Хүүхэд.*1,500,000₮/);
  assert.doesNotMatch(followup.reply, /Том хүн|Нийт:/);
  assert.equal(followup.selection.passengers.length, 2);
});

test("a month-specific date menu never mixes different years", () => {
  const t = trip({ departure_dates: ["2026-10-08", "2027-10-08", "2027-01-08", "2028-01-08"] });
  const october = buildTripAnswerPlan({ text: "2026 оны 10 сард гарах бүх өдрүүд", trips: [t], route: route(), now })!;
  assert.match(october.reply, /10 сарын 8/);
  assert.doesNotMatch(october.reply, /2027 оны 10 сарын 8/);
  const january = buildTripAnswerPlan({ text: "1 сард гарах бүх өдрүүд", trips: [t], route: route(), now })!;
  assert.match(january.reply, /1 сарын 8/);
  assert.doesNotMatch(january.reply, /2028 оны 1 сарын 8/);
});

test("a new month fare question replaces the stale selected departure", () => {
  const t = trip({ departure_dates: ["2026-10-08", "2026-11-05"], extra: { price_groups: [
    { dates: ["2026-10-08"], adult_price: 2_000_000 }, { dates: ["2026-11-05"], adult_price: 3_000_000 },
  ] } });
  const first = buildTripAnswerPlan({ text: "10 сарын 8-нд үнэ", trips: [t], route: route(), now })!;
  const november = buildTripAnswerPlan({ text: "11 сард том хүний үнэ", trips: [t], route: { ...route(), selection: first.selection }, now })!;
  assert.match(november.reply, /2026-11-05|3,000,000₮/);
  assert.doesNotMatch(november.reply, /2026-10-08|2,000,000₮/);
  assert.equal(november.selection.date, "2026-11-05");
});

test("a scoped month with no schedule does not quote the old selected offer", () => {
  const first = buildTripAnswerPlan({ text: "10 сарын 8-нд үнэ", trips: [trip()], route: route(), now })!;
  const november = buildTripAnswerPlan({ text: "11 сард үнэ", trips: [trip()], route: { ...route(), selection: first.selection }, now })!;
  // Since 2026-10-30 the answer is the schedule itself (as the routing path already did): no
  // November departure, the real nearest one, and its fare. It used to be silence plus a lead.
  assert.equal(november.status, "answered");
  assert.match(november.reply, /^Таны асуусан хугацаанд гарах хуваарь байхгүй\.\nОйрын гарах өдрүүд:\n• 10 сарын 8\n\n/, "said plainly, with the real departure");
  assert.doesNotMatch(november.reply, /11 сар/, "never presented as a November fare");
  assert.equal(november.selection.date, null);
});

test("a date menu offers only departures that can still be booked", () => {
  const t = trip({ departure_dates: ["2026-10-13", "2026-10-20", "2026-10-27"], extra: { website_departure_availability: [
    { date: "2026-10-13", status: "OPEN", seatsLeft: 5 }, { date: "2026-10-20", status: "SOLD_OUT", seatsLeft: 0 }, { date: "2026-10-27", status: "OPEN", seatsLeft: 4 },
  ] } });
  const plan = buildTripAnswerPlan({ text: "2 том хүн хэд вэ", trips: [t], route: route(), now })!;
  assert.match(plan.reply, /10 сарын 13/);
  assert.match(plan.reply, /10 сарын 27/);
  assert.doesNotMatch(plan.reply, /10 сарын 20/);
});

test("a fare listed bare and with its age band prints once, with the band", () => {
  const t = trip({ departure_dates: ["2026-10-22"], extra: { age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-1 нас" }, price_groups: [
    { dates: ["2026-10-22"], adult_price: 2_990_000, child_price: 2_590_000, passenger_prices: [{ label: "Хүүхэд", age_range: "2-11 нас", price: 2_590_000 }] },
  ] } });
  const plan = buildTripAnswerPlan({ text: "10 сарын 22 үнэ", trips: [t], route: route(), now })!;
  assert.equal((plan.reply.match(/Хүүхэд/g) || []).length, 1, plan.reply);
  assert.match(plan.reply, /Хүүхэд \(2-11 нас\): 2,590,000₮/);
});

test("a seats question with no date gets the fare and the dates to pick, not a hand-off", () => {
  const t = trip({ departure_dates: ["2026-10-08", "2026-10-15"] });
  const plan = buildTripAnswerPlan({ text: "суудал байна уу", trips: [t], route: route(), now })!;
  assert.notEqual(plan.reply, "REFER");
  assert.match(plan.reply, /2,000,000₮/);
  assert.match(plan.reply, /10 сарын 8/);
});

test("a deposit question is not answered with the trip price", () => {
  const plan = buildTripAnswerPlan({ text: "урьдчилгаа хэд вэ", trips: [trip()], route: route(), now })!;
  assert.ok(!plan.request.topics.includes("price"));
  assert.ok(plan.request.topics.includes("booking_terms"));
});

test("Latin-typed follow-ups and the meeting point find their topic", () => {
  for (const [text, topic] of [["hezee garah ve", "dates"], ["hool bagtsan uu", "includes"], ["hed honog ve", "duration"], ["хаана цуглах вэ", "program"]] as const) {
    const plan = buildTripAnswerPlan({ text, trips: [trip()], route: route(), now });
    assert.ok(plan?.request.topics.includes(topic), `${text} -> ${topic}`);
  }
});

test("a price question for a date sold at two hotels shows both hotels' fares", () => {
  const t = trip({ hotel: "", extra: { price_groups: [
    { dates: ["2026-10-08"], hotel: "Hotel Lumi", adult_price: 2_000_000 },
    { dates: ["2026-10-08"], hotel: "Hotel Peln", adult_price: 3_000_000 },
  ] } });
  const plan = buildTripAnswerPlan({ text: "10 сарын 8-нд явах аялал байгаа юу? хэд вэ?", trips: [t], route: route(), now });
  assert.match(plan!.reply, /Буудал: Hotel Lumi[\s\S]*2,000,000₮/);
  assert.match(plan!.reply, /Буудал: Hotel Peln[\s\S]*3,000,000₮/);
  assert.doesNotMatch(plan!.reply, /Аль буудлын/);
});

// Live 2026-12-02: five hotels on one date, the first ones sold with and without the programme. A price
// question got one villa's fare beside two bare hotel names.
test("a price question over hotels sold in packages gives every listed hotel's fare per package", () => {
  const row = (hotel: string, package_id: string, adult_price: number, child = adult_price - 200_000) => ({ dates: ["2026-10-08"], hotel, package_id, adult_price,
    passenger_prices: [{ label: "Хүүхэд", age_range: "2-11 нас", price: child }] });
  const t = trip({ hotel: "", adult_price: null, child_price: null, infant_price: null, extra: { price_groups: [
    row("Hotel Lumi", "Хөтөлбөргүй", 2_000_000), row("Hotel Lumi", "Хөтөлбөртэй", 2_300_000),
    // The same fare as Hotel Lumi's dearer package: it belongs to this hotel too and must not be dropped.
    row("Hotel Peln", "Хөтөлбөргүй", 2_300_000), row("Hotel Peln", "Хөтөлбөртэй", 2_600_000),
    row("Villa Orv", "Хөтөлбөргүй", 3_400_000), row("Villa Tas", "Хөтөлбөргүй", 3_300_000), row("Villa Nel", "Хөтөлбөргүй", 3_200_000),
  ] } });
  const plan = buildTripAnswerPlan({ text: "10 сарын 8 аяллын үнэ хэд вэ", trips: [t], route: route(), now });
  assert.equal(plan?.status, "clarify");
  const block = (hotel: string) => plan!.reply.split("\n\n").find((part) => part.startsWith(`• ${hotel}`)) || "";
  assert.equal(block("Hotel Lumi"), "• Hotel Lumi\nХөтөлбөргүй — Том хүн: 2,000,000₮\nХөтөлбөртэй — Том хүн: 2,300,000₮");
  assert.equal(block("Hotel Peln"), "• Hotel Peln\nХөтөлбөргүй — Том хүн: 2,300,000₮\nХөтөлбөртэй — Том хүн: 2,600,000₮");
  assert.match(block("Villa Orv"), /3,400,000₮/);
  assert.notEqual(verifyTripReply({ reply: plan!.reply, trips: [t], now }), "REFER", "the fact checker accepts it");
  const child = buildTripAnswerPlan({ text: "10 сарын 8 хүүхдийн үнэ хэд вэ", trips: [t], route: route(), now });
  assert.match(child!.reply, /Хөтөлбөртэй — Хүүхэд \(2-11 нас\): 2,400,000₮/);
  assert.doesNotMatch(child!.reply, /Том хүн/);
});
