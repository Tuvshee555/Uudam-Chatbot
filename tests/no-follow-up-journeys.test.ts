import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness, type FixtureTrip } from "./helpers/conversationGateHarness";
import { NEXT_QUESTION_DATE, NEXT_QUESTION_PARTY, NEXT_QUESTION_PROGRAM, NEXT_QUESTION_TEXTS, PARTY_AND_PHONE_INVITE,
  PHONE_INVITE } from "../src/lib/nextQuestionText";

/**
 * Owner, 2026-12-22: the messages sent some time after a customer went quiet are not good, remove them completely. From
 * 2026-11-12 to that day the bot wrote on its own after 30 minutes, then up to three times in a day, and once after a
 * silent «Get Started». Now it only ever answers: a customer who says nothing gets nothing, however long.
 *
 * What stays is the question INSIDE an answer (owner, 2026-11-12: "the chatbot was not asking questions").
 *
 * Journeys through the real webhook and the real cron handler; only Meta, OpenAI and SQL transports are mocked.
 * Invented trips.
 */
const norvel = {
  id: "norvel", route_name: "НОРВЕЛ ХОТЫН АЯЛАЛ", operator_name: "Fixture agency", category: "Аялал",
  adult_price: 1_791_000, child_price: 1_591_000, infant_price: 381_000, currency: "MNT", status: "active",
  duration_text: "6 өдөр 5 шөнө", departure_dates: ["2098-03-15", "2098-03-29"], seats_total: 20, seats_left: 10,
  has_food: null, hotel: "", photo_urls: [], notes: "", source_description: "",
  extra: { customer_visible: true, aliases: ["Норвел"], website_slug: "norvel-hotyn-aylal", website_published: true,
    age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-23 сар" } },
} as unknown as FixtureTrip;
const velmor = { ...norvel, id: "velmor", route_name: "ВЕЛМОР НУУРЫН АЯЛАЛ", departure_dates: ["2098-03-20"],
  extra: { ...norvel.extra, aliases: ["Велмор"], website_slug: "velmor-nuuryn-aylal" } } as unknown as FixtureTrip;
const one = { certainty: "one", tripId: "norvel" };
const MIN = 60_000;
const HOUR = 60 * MIN;
const ASK_PRICE = "Норвел хотын аялал үнэ";
const NORVEL_PAGE = "https://uudamtravel.mn/trips/norvel-hotyn-aylal";
const SETTINGS = { extra: { greeting: { enabled: false }, goodbye: { enabled: false }, reminder_enabled: false, contact_phones: "1111 0000 / 2222 0000",
  // What production's settings still hold: the removed feature's switches must do nothing.
  follow_up_series: "on", follow_up_enabled: true, follow_up_delay_minutes: 5, get_started_nudge_enabled: true } };

test("a customer who goes quiet is never written to; the question inside an answer stays", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([norvel, velmor]);
  harness.settings(SETTINGS);
  const tick = (ms: number) => context.mock.timers.tick(ms);
  const fb = (sender: string, text: string, model: Record<string, unknown> = one) => harness.turn(sender, text, model, undefined, { platform: "facebook" });
  const sentTo = (sender: string) => harness.sendMetadata().filter((send) => send.senderId === sender).length;
  const { AI_OUTAGE_HANDOFF_REPLY } = await import("../src/lib/reply");
  process.env.TRAFFIC_SWEEP = "on";
  try {
    await context.test("silence after an answer, a list, a consultant's link or a «Get Started» tap brings no message all day", async () => {
      const quiet = ["nf-price", "nf-list", "nf-staff", "nf-tap"];
      const price = await fb("nf-price", ASK_PRICE);
      const list = await fb("nf-list", "3 сарын аялал", {});
      const answered = await fb("nf-staff", ASK_PRICE);
      assert.deepEqual([price.sends.length, answered.sends.length], [1, 1]);
      assert.ok(list.sends.length > 0);
      assert.deepEqual((await fb("nf-tap", "Get Started", {})).sends, [], "the tap is answered by Meta's own greeting");
      assert.ok(harness.getStartedState("nf-tap")?.tappedAt, "the tap is still recorded");
      const threads = (agoMs: number) => {
        harness.thread("nf-price", { messages: [{ from: "customer", text: ASK_PRICE, agoMs: agoMs + 2_000 }, { from: "page", text: price.sends[0].text, agoMs: agoMs + 1_000, source: "web" }] });
        harness.thread("nf-staff", { messages: [{ from: "customer", text: ASK_PRICE, agoMs: agoMs + 2_000 }, { from: "page", text: NORVEL_PAGE, agoMs, source: "mobile", id: "m_nf_staff" }] });
        harness.thread("nf-tap", { messages: [{ from: "customer", text: "Get Started", agoMs }] });
      };
      const before = quiet.map(sentTo);
      let waited = 0;
      for (const [index, step] of [31 * MIN, 45 * MIN, 4 * HOUR, 17 * HOUR].entries()) {
        tick(step);
        waited += step;
        threads(waited);
        const run = await harness.runKeepWarmCron();
        assert.equal(run.status, 200, JSON.stringify(run.body));
        assert.deepEqual(run.sends, [], "the scheduled job writes to nobody");
        // Another customer's message is what set the messages off in production.
        await fb(`nf-other-${index}`, ASK_PRICE);
        await harness.settle(() => quiet.some((sender, at) => sentTo(sender) !== before[at]));
        assert.deepEqual(quiet.map(sentTo), before, `after ${Math.round(waited / HOUR)} hours of silence`);
      }
    });

    await context.test("a fare card still asks the next question, and answers right after it do not ask it again", async () => {
      const answered = await fb("nq-price", ASK_PRICE);
      // Which departure, then how many and the phone in one line (owner, 2026-11-14: "wanted numbers most").
      assert.ok(answered.sends[0].text.endsWith(`\n\n${NEXT_QUESTION_DATE}\n\n${PARTY_AND_PHONE_INVITE}`), answered.sends[0].text);
      assert.match(answered.sends[0].text, /1,791,000₮/, "the answer itself is unchanged above the questions");
      const date = await fb("nq-price", "3/15");
      assert.match(date.sends[0].text, /^3 сарын 15: захиалга нээлттэй/u);
      assert.ok(!date.sends[0].text.includes(NEXT_QUESTION_PARTY) && !date.sends[0].text.includes("утасны дугаар"), date.sends[0].text);
      const opening = await fb("nq-program", "Норвел хотын аялал");
      assert.ok(opening.sends[0].text.endsWith(PARTY_AND_PHONE_INVITE), opening.sends[0].text);
      const program = await fb("nq-program", "hutulbur", { ...one, topics: ["program"] });
      // Named, never a bare link (owner, 2026-12-03).
      assert.equal(program.sends[0].text, `НОРВЕЛ ХОТЫН АЯЛАЛ\n\n${NORVEL_PAGE}`);
      const list = await fb("nq-list", "3 сарын аялал", {});
      assert.match(list.sends[0].text, /Аль аяллыг нь сонирхож байна вэ\? Дугаарыг нь бичээрэй 😊/u, "the list asks already");
      const ownQuestions = NEXT_QUESTION_TEXTS.filter((question) => question !== PHONE_INVITE && question !== PARTY_AND_PHONE_INVITE);
      assert.ok(!ownQuestions.some((question) => list.sends[0].text.includes(question)), "no second 'which one?' added to it");
      assert.ok(list.sends[0].text.endsWith(PARTY_AND_PHONE_INVITE.replace(/\s*😊$/u, "")), `only the phone ask follows: ${list.sends[0].text}`);
      const instagram = await harness.turn("nq-instagram", ASK_PRICE, one);
      assert.ok(instagram.sends[0].text.endsWith(`\n\n${NEXT_QUESTION_DATE}\n\n${PARTY_AND_PHONE_INVITE}`), instagram.sends[0].text);
    });

    await context.test("a hand-off, an existing customer, a contact reply and an outage notice get no question added", async () => {
      await fb("nq-human", ASK_PRICE);
      const handoff = await fb("nq-human", "Зөвлөхтэй холбогдох", {});
      assert.equal(handoff.sends.length, 1);
      assert.equal(harness.pauseState("nq-human")?.pause_reason, "handoff");
      assert.ok(!NEXT_QUESTION_TEXTS.some((question) => handoff.sends[0].text.includes(question)), "the hand-off reply asks nothing more");
      harness.thread("nq-existing", { messages: [
        { from: "page", text: "Таны захиалга баталгаажлаа", agoMs: 10 * 24 * HOUR, source: "mobile", id: "m_nq_existing_1" },
        { from: "customer", text: ASK_PRICE, agoMs: 0 },
      ] });
      const existing = await fb("nq-existing", ASK_PRICE);
      assert.equal(existing.sends.length, 1);
      assert.ok(!NEXT_QUESTION_TEXTS.some((question) => existing.sends[0].text.includes(question)), `no sales question: ${existing.sends[0].text}`);
      const contact = await fb("nq-contact", "Холбоо барих дугаар", {});
      assert.deepEqual(contact.sends.map((send) => send.text), ["Манай утасны дугаарууд:\n📞 1111 0000 / 2222 0000"]);
      await fb("nq-outage", ASK_PRICE);
      const outage = await fb("nq-outage", "Танай компани хэдэн жил ажиллаж байна", { unavailable: true });
      assert.deepEqual(outage.sends.map((send) => send.text), [AI_OUTAGE_HANDOFF_REPLY]);
    });

    await context.test("'тийм' under a programme offer sent before the removal still brings the programme", async () => {
      for (const [index, yes] of ["тийм", "за", "Авъя"].entries()) {
        const sender = `nf-yes-${index}`;
        await fb(sender, ASK_PRICE);
        harness.history.push(Object.assign({ id: (harness.history.at(-1)?.id || 0) + 1, sender_id: sender, role: "assistant", attachments: [],
          text: `Зураг, хөтөлбөр: ${NORVEL_PAGE}\n${NEXT_QUESTION_PROGRAM}`, created_at: new Date().toISOString() }) as never);
        const reply = await fb(sender, yes, {});
        assert.ok(reply.sends[0]?.text.startsWith(`НОРВЕЛ ХОТЫН АЯЛАЛ\n\n${NORVEL_PAGE}`), `"${yes}": ${reply.sends[0]?.text}`);
      }
      const { programOfferAccepted } = await import("../src/lib/programOffer");
      assert.equal(programOfferAccepted([{ role: "assistant", text: "НОРВЕЛ ХОТЫН АЯЛАЛ\n\nАль өдөр нь танд тохирох вэ?" }], "тийм"), null);
      assert.equal(programOfferAccepted([{ role: "assistant", text: NEXT_QUESTION_PROGRAM }], "тийм, гэхдээ үнэ нь хэд вэ"), null, "a longer message is read as written");
      assert.equal(programOfferAccepted([{ role: "assistant", text: NEXT_QUESTION_PROGRAM }], "тиймээ"), "Хөтөлбөр үзэх");
    });

    await context.test("the upkeep on traffic keeps its off switch", async () => {
      const { trafficSweepDisabledByEnv } = await import("../src/lib/trafficSweep");
      assert.equal(trafficSweepDisabledByEnv({ TRAFFIC_SWEEP: "off", VERCEL: "1" } as unknown as NodeJS.ProcessEnv), true);
      assert.equal(trafficSweepDisabledByEnv({ VERCEL: "1" } as unknown as NodeJS.ProcessEnv), false, "on by default on Vercel");
      assert.equal(trafficSweepDisabledByEnv({} as unknown as NodeJS.ProcessEnv), true, "off in tests and local runs unless forced");
    });
  } finally {
    delete process.env.TRAFFIC_SWEEP;
    await harness.close();
  }
});
