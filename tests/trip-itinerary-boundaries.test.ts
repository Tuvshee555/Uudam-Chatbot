import test from "node:test";
import assert from "node:assert/strict";
import { auditTripFacts } from "../src/lib/tripDataValidation";
import { itineraryEndsInUlaanbaatar, itineraryStartsInUlaanbaatar } from "../src/lib/tripItineraryBoundaries";

test("recognizes Ulaanbaatar and UB outbound travel days", () => {
  assert.equal(itineraryStartsInUlaanbaatar({
    title: "УБ - Замын-Үүд",
    description: "УБ-аас галт тэргээр хөдөлнө.",
  }), true);
  assert.equal(itineraryStartsInUlaanbaatar({
    title: "Улаанбаатар - Дананг",
    description: "Чингис Хаан нисэх буудлаас Дананг руу ниснэ.",
  }), true);
});

test("requires the final description to complete the return, not merely reach a foreign airport", () => {
  assert.equal(itineraryEndsInUlaanbaatar({
    title: "УБ хот руу буцах өдөр",
    description: "19:30 цагт Саняа Финикс нисэх онгоцны буудал дээр ирж бүртгэлээ хийлгэнэ.",
  }), false);
  assert.equal(itineraryEndsInUlaanbaatar({
    title: "Дананг - Улаанбаатар",
    description: "Чингис Хаан олон улсын нисэх буудалд газардсанаар аялал өндөрлөнө.",
  }), true);
});

test("catalog validation rejects an itinerary missing either Ulaanbaatar boundary", () => {
  const result = auditTripFacts({
    id: "trip-test",
    extra: {
      itinerary_days: [
        { title: "Эрээн - Бээжин", description: "Бээжин рүү хөдөлнө." },
        { title: "Бээжин - Эрээн", description: "Эрээнд аялал дуусна." },
      ],
    },
  });
  assert.deepEqual(result.errors.map((issue) => issue.code), [
    "itinerary_missing_ulaanbaatar_start",
    "itinerary_missing_ulaanbaatar_end",
  ]);
});

test("source-grounded poster itinerary keeps its documented foreign boundaries", () => {
  const result = auditTripFacts({
    id: "trip-poster-source",
    extra: {
      poster_trip_id: "poster-source",
      itinerary_days: [
        { title: "Fictional Port A - Fictional Port B", description: "Package begins at the documented port." },
        { title: "Fictional Port B - Fictional Port C", description: "Package ends at the documented port." },
      ],
    },
  });

  assert.equal(result.errors.some((issue) => issue.code.startsWith("itinerary_missing_")), false);
});

test("a first day written as a route and a vehicle, with no verb, starts in Ulaanbaatar; one from the border does not", async () => {
  assert.equal(itineraryStartsInUlaanbaatar({ title: "УБ – ЗАМЫН ҮҮД", description: "УБ-Замын үүд галт тэрэг .Хоол: өөрсдөө" }), true);
  assert.equal(itineraryStartsInUlaanbaatar({ title: "Эрээн – Норвел", description: "Эрээн-Норвел автобус" }), false);
  assert.equal(itineraryStartsInUlaanbaatar({ title: "Норвел", description: "Норвел-УБ галт тэрэг" }), false);
  const { withStandardTransitDays } = await import("../src/lib/tripTransitDays");
  const days = [{ title: "УБ – ЗАМЫН ҮҮД", description: "УБ-Замын үүд галт тэрэг" }, { title: "Норвел", description: "Чөлөөт өдөр" }, { title: "УБ", description: "УБ хотод ирээд аялал өндөрлөнө." }];
  const built = withStandardTransitDays(days, "land_flight");
  assert.equal(built.added, 0);
  assert.equal(built.days.length, 3);
});
