/**
 * Owner, 2026-12-03: "send the link and images the first time they ask". Through the signed webhook, with invented trips:
 * the answer about one trip is followed by its link and its one page (2026-12-13) once; a list never is; the next short
 * answer still works.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness, type FixtureTrip } from "./helpers/conversationGateHarness";

const trip = (id: string, name: string, alias: string, slug: string | null) => ({
  id, route_name: name, operator_name: "Fixture agency", category: "Аялал", adult_price: 1_391_000, child_price: 1_191_000, infant_price: 351_000,
  currency: "MNT", status: "active", duration_text: "9 өдөр 8 шөнө", departure_dates: ["2098-03-06", "2098-03-20"], seats_total: 20, seats_left: 10,
  has_food: null, hotel: "", photo_urls: [], notes: "", source_description: "",
  extra: { customer_visible: true, aliases: [alias], age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-23 сар" }, ...(slug ? { website_slug: slug, website_published: true } : {}) },
} as unknown as FixtureTrip);

test("the first answer about a trip brings its link and its page", async (context) => {
  const harness = await conversationGateHarness(context, { env: { TRIP_CARDS: "on" } });
  process.env.TRIP_CARDS = "on";
  harness.catalog([trip("velmor", "ВЭЛМОР ДАЛАЙН ЭРГИЙН АЯЛАЛ", "Вэлмор", "velmor"), trip("norvel", "НОРВЕЛ ХОТЫН АЯЛАЛ", "Норвел", "norvel"), trip("kaldor", "КАЛДОР ХОТЫН АЯЛАЛ", "Калдор", null)]);
  // The harness speaks as Instagram unless told otherwise; the link and pictures are Facebook's.
  const say = (sender: string, text: string, model: Parameters<typeof harness.turn>[2], platform: "facebook" | "instagram" = "facebook") => harness.turn(sender, text, model, undefined, { platform });
  const picturesOf = (sender: string) => harness.images.filter((image) => image.senderId === sender);
  const LINK = /https:\/\/uudamtravel\.mn\/trips\/velmor$/;
  try {
    await context.test("a price question: the answer, then the link, then the trip's one page, once", async () => {
      const first = await say("first-price", "ВЭЛМОР ДАЛАЙН ЭРГИЙН АЯЛАЛ үнэ хэд вэ", { certainty: "one", tripId: "T1", topics: ["price"] });
      assert.match(first.sends[0].text, /1,391,000₮/);
      assert.doesNotMatch(first.sends[0].text, /\/trips\//, "the answer itself is unchanged");
      assert.match(first.sends.at(-1)!.text, LINK);
      // Owner, 2026-12-13: "only one page for each trip", where five to eight pictures followed before.
      assert.deepEqual(picturesOf("first-price").map((image) => new URL(image.url).searchParams.get("n")), ["1"]);
      const last = first.history.filter((row) => row.role === "assistant").at(-1)!;
      assert.match(last.text, /1,391,000₮/, "the bot's last stored message is still its answer");
      assert.equal(last.attachments.length, 2, "the link and the page sit on the answer's row");

      const second = await say("first-price", "ВЭЛМОР ДАЛАЙН ЭРГИЙН АЯЛАЛ хэзээ гарах вэ", { certainty: "one", tripId: "T1", topics: ["dates"] });
      assert.ok(second.sends.length > 0);
      assert.ok(second.sends.every((send) => !LINK.test(send.text)), "never twice for the same trip");
      assert.equal(picturesOf("first-price").length, 1);
    });
    await context.test("a trip without a website page, and a list of trips, bring nothing", async () => {
      const unpublished = await say("first-kaldor", "КАЛДОР ХОТЫН АЯЛАЛ үнэ хэд вэ", { certainty: "one", tripId: "T3", topics: ["price"] });
      assert.match(unpublished.sends[0].text, /1,391,000₮/);
      const list = await say("first-list", "Ямар аялал байна вэ", { certainty: "several", trips: ["T1", "T2", "T3"], intent: "catalog" } as never);
      assert.ok(list.sends.length > 0);
      for (const sender of ["first-kaldor", "first-list"]) assert.deepEqual(picturesOf(sender), []);
      assert.ok([...unpublished.sends, ...list.sends].every((send) => !/\/trips\//.test(send.text)));
    });
    await context.test("an old consultant (or automatic Page) message does not hold the link and pictures back (owner's own test, 2026-12-03)", async () => {
      harness.history.push({ id: (harness.history.at(-1)?.id || 0) + 1, sender_id: "first-staff", role: "staff", text: "Сайн байна уу", attachments: [],
        created_at: new Date(Date.now() - 20 * 86_400_000).toISOString() });
      const known = await say("first-staff", "ВЭЛМОР ДАЛАЙН ЭРГИЙН АЯЛАЛ үнэ хэд вэ", { certainty: "one", tripId: "T1", topics: ["price"] });
      assert.match(known.sends[0].text, /1,391,000₮/, "the bot still answers");
      assert.match(known.sends.at(-1)!.text, LINK);
      assert.equal(picturesOf("first-staff").length, 1);
    });
    await context.test("Meta cannot download the page: the customer still gets it, as a file (two customers got the link alone, 2026-12-14)", async () => {
      harness.refusePageAddresses();
      const first = await say("first-refused", "ВЭЛМОР ДАЛАЙН ЭРГИЙН АЯЛАЛ үнэ хэд вэ", { certainty: "one", tripId: "T1", topics: ["price"] });
      harness.refusePageAddresses(false);
      assert.match(first.sends[0].text, /1,391,000₮/);
      assert.deepEqual(picturesOf("first-refused").map((image) => image.url), ["fixture-file-1"]);
      assert.equal(first.history.filter((row) => row.role === "assistant").at(-1)!.attachments.length, 2, "staff see the link and the page");
    });
    await context.test("Instagram gets the link and the page too (owner, 2026-12-31)", async () => {
      const instagram = await say("first-ig", "ВЭЛМОР ДАЛАЙН ЭРГИЙН АЯЛАЛ үнэ хэд вэ", { certainty: "one", tripId: "T1", topics: ["price"] }, "instagram");
      assert.match(instagram.sends[0].text, /1,391,000₮/);
      assert.equal(instagram.sends.filter((send) => LINK.test(send.text)).length, 1);
      assert.equal(picturesOf("first-ig").length, 1);
      assert.equal(picturesOf("first-ig")[0].quickReplies, 0, "Instagram refuses chips beside a picture");
    });
    await context.test("switched off: the answer alone", async () => {
      process.env.TRIP_CARDS = "off";
      const off = await say("first-off", "ВЭЛМОР ДАЛАЙН ЭРГИЙН АЯЛАЛ үнэ хэд вэ", { certainty: "one", tripId: "T1", topics: ["price"] });
      assert.match(off.sends[0].text, /1,391,000₮/);
      assert.ok(off.sends.every((send) => !LINK.test(send.text)));
      assert.deepEqual(picturesOf("first-off"), []);
    });
  } finally {
    delete process.env.TRIP_CARDS;
    await harness.close();
  }
});
