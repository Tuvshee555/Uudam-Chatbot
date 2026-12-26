import assert from "node:assert/strict";
import test, { before } from "node:test";
import { applyTestEnv } from "./helpers/env";
import type { CustomerDocument } from "../src/lib/customerDocuments";

// customerDocuments.ts transitively loads env at import time.
let summarizeCustomerDocumentForMemory: typeof import("../src/lib/customerDocuments").summarizeCustomerDocumentForMemory;
let extractMongolianPhone: typeof import("../src/lib/customerDocuments").extractMongolianPhone;
let matchTripFromDocument: typeof import("../src/lib/customerDocuments").matchTripFromDocument;

before(async () => {
  applyTestEnv();
  const mod = await import("../src/lib/customerDocuments");
  summarizeCustomerDocumentForMemory = mod.summarizeCustomerDocumentForMemory;
  extractMongolianPhone = mod.extractMongolianPhone;
  matchTripFromDocument = mod.matchTripFromDocument;
});

function doc(overrides: Partial<CustomerDocument>): CustomerDocument {
  return {
    id: 1,
    platform: "facebook",
    sender_id: "s-1",
    page_id: "p-1",
    source_url: "https://cdn/img.jpg",
    stored_url: "https://cloudinary/img.jpg",
    image_sha256: "abc",
    mime_type: "image/jpeg",
    category: "other",
    extracted_json: {},
    matched_trip_id: null,
    matched_payment_id: null,
    duplicate_of_id: null,
    confidence: 0.9,
    auto_action: "",
    status: "needs_review",
    created_at: "2026-07-07",
    updated_at: "2026-07-07",
    ...overrides,
  };
}

test("booking-code memory summary masks the raw code (it enters every AI prompt)", () => {
  const summary = summarizeCustomerDocumentForMemory(
    doc({
      category: "booking_code",
      extracted_json: {
        booking: { code: "XK92-77413", trip_name: "Вэлмор шууд" },
      },
    }),
  );
  assert.doesNotMatch(summary, /XK92-77413/);
  assert.match(summary, /code ending •••413/);
  assert.match(summary, /Вэлмор шууд/);
});

test("very short codes are fully masked, never echoed", () => {
  const summary = summarizeCustomerDocumentForMemory(
    doc({
      category: "booking_code",
      extracted_json: { booking: { code: "77" } },
    }),
  );
  assert.doesNotMatch(summary, /77/);
  assert.match(summary, /•••/);
});

test("passport memory summary carries NO extracted personal data", () => {
  const summary = summarizeCustomerDocumentForMemory(
    doc({
      category: "passport",
      extracted_json: {
        passport: { full_name: "BATAA DORJ", passport_number: "E1234567" },
      },
    }),
  );
  assert.doesNotMatch(summary, /BATAA|E1234567/);
  assert.match(summary, /staff review required/);
});

test("payment memory summary keeps amount and date (bot may confirm receipt arrived)", () => {
  const summary = summarizeCustomerDocumentForMemory(
    doc({
      category: "payment_screenshot",
      extracted_json: {
        payment: { amount: "1,430,000", currency: "MNT", date: "2026-07-06" },
      },
    }),
  );
  assert.match(summary, /payment receipt sent/);
  assert.match(summary, /1,430,000 MNT/);
  assert.match(summary, /2026-07-06/);
});

test("trip screenshot summary surfaces what trip the customer is interested in", () => {
  const summary = summarizeCustomerDocumentForMemory(
    doc({
      category: "trip_screenshot",
      extracted_json: { trip: { title: "Мирвэн - Нарвэл аялал" } },
    }),
  );
  assert.match(summary, /trip screenshot sent/);
  assert.match(summary, /Мирвэн - Нарвэл аялал/);
});

test("extractMongolianPhone pulls the customer phone from real transaction memos", () => {
  // Real-world memo shapes staff use for matching (from live receipts).
  assert.equal(
    extractMongolianPhone("Angel Rosa Батцэцэг Номин аялалын үлдэгдэл 99592422"),
    "99592422",
  );
  assert.equal(extractMongolianPhone("EB -Timmka Tamir 88112594 Dalyan"), "88112594");
  assert.equal(extractMongolianPhone("EB -Hatnaa zealot 99183371 аялалын төлбөр"), "99183371");
});

test("extractMongolianPhone never captures a landline or account-number fragment", () => {
  // 7-prefix = Ulaanbaatar landline (often the agency's own number).
  assert.equal(extractMongolianPhone("залгах утас 77136633"), "");
  // Long digit runs (account/journal numbers) must not yield a false phone.
  assert.equal(extractMongolianPhone("Дансны дугаар 413143429 Журналын № 363495622"), "");
  assert.equal(extractMongolianPhone(""), "");
});

test("matchTripFromDocument resolves a trip screenshot against the catalog", () => {
  const trips = [
    { id: "mirven", route_name: "Мирвэн - Нарвэл шууд нислэгтэй аялал" },
    { id: "velmor", route_name: "Вэлмор газрын аялал" },
  ];
  const resolve = (text: string) =>
    text.includes("Мирвэн")
      ? ({ status: "verified", trip: trips[0] } as const)
      : ({ status: "not_found" } as const);
  const match = matchTripFromDocument(
    { trip: { title: "Мирвэн - Нарвэл", destination: "Мирвэн" } },
    "trip_screenshot",
    trips,
    resolve,
  );
  assert.ok(match);
  assert.equal(match!.id, "mirven");
});

test("matchTripFromDocument reads the payment memo for booking context", () => {
  const trips = [{ id: "telmor", route_name: "Тэлмор хотын шууд нислэгтэй аялал" }];
  const resolve = (text: string) =>
    /dalyan|тэлмор/i.test(text)
      ? ({ status: "verified", trip: trips[0] } as const)
      : ({ status: "not_found" } as const);
  const match = matchTripFromDocument(
    { payment: { description: "EB -Timmka Tamir 88112594 Dalyan" } },
    "payment_screenshot",
    trips,
    resolve,
  );
  assert.ok(match);
  assert.equal(match!.id, "telmor");
});

test("matchTripFromDocument returns null when nothing resolves (no guessing)", () => {
  const trips = [{ id: "x", route_name: "X аялал" }];
  const match = matchTripFromDocument(
    { trip: { title: "огт хамаагүй зураг" } },
    "trip_screenshot",
    trips,
    () => ({ status: "not_found" }),
  );
  assert.equal(match, null);
});

test("payment memory summary includes phone and matched trip when known", () => {
  const summary = summarizeCustomerDocumentForMemory(
    doc({
      category: "payment_screenshot",
      extracted_json: {
        payment: { amount: "11,860,000", currency: "MNT", phone: "99183371" },
        trip_match: { id: "telmor", route_name: "Тэлмор хотын аялал" },
      },
    }),
  );
  assert.match(summary, /11,860,000 MNT/);
  assert.match(summary, /phone 99183371/);
  assert.match(summary, /trip: Тэлмор хотын аялал/);
});

test("matched trip screenshot summary names the catalog trip for the bot", () => {
  const summary = summarizeCustomerDocumentForMemory(
    doc({
      category: "trip_screenshot",
      extracted_json: {
        trip: { title: "unreadable poster" },
        trip_match: { id: "mirven", route_name: "Мирвэн - Нарвэл аялал" },
      },
    }),
  );
  assert.match(summary, /matched our trip: Мирвэн - Нарвэл аялал/);
});

test("a voice message is never sent to the model: Messenger's mp4 has nothing to read", async () => {
  const { processCustomerFileAttachment } = await import("../src/lib/customerDocuments");
  const real = globalThis.fetch;
  const hosts: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const { hostname } = new URL(input instanceof Request ? input.url : String(input));
    hosts.push(hostname);
    if (hostname === "cdn.fbsbx.com") return new Response(new Uint8Array(4000).fill(65), { headers: { "content-type": "video/mp4" } });
    return new Response("{}", { status: 500 });
  }) as typeof fetch;
  try {
    await processCustomerFileAttachment({ platform: "facebook", senderId: "voice-1", pageId: "p-1", url: "https://cdn.fbsbx.com/v/audioclip-1.mp4", attachmentType: "audio", trips: [] });
  } finally {
    globalThis.fetch = real;
  }
  assert.ok(hosts.includes("cdn.fbsbx.com"));
  assert.deepEqual(hosts.filter((host) => /openai|anthropic|googleapis/.test(host)), []);
});
