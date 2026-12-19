import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness, type FixtureTrip } from "./helpers/conversationGateHarness";
import { FOLLOW_UP_TRIP_WEB_LINE, NEXT_QUESTION_PROGRAM } from "../src/lib/nextQuestionText";

/**
 * Owner, 2026-12-18: "people go quiet after getting all the data … we do a follow-up after one full hour, based on the
 * conversation … then a final one before 24 hours: have you picked your trip … when a human only gave trip data and the
 * prospect still left us on read, the bot follows up there too; when they talked about a contract, a discount or buying,
 * no follow-up … try to look like a human … cost nearly zero."
 *
 * Real shape (15 days of chats before that day): 262 of 428 finished chats ended on a consultant's message — mostly a
 * website link or a pasted «we are busy, call us» — and the one 30-minute follow-up never ran there; it reached 20 of
 * the 105 chats that ended on the bot.
 *
 * Journeys through the real webhook and the real /api/cron/follow-up handler; only Meta, OpenAI and SQL transports are
 * mocked, and no journey calls a model for a follow-up (there is none to call). The clock is mocked and starts at
 * 12:00 in Ulaanbaatar. Invented trips.
 */
const norvel = {
  id: "norvel", route_name: "НОРВЕЛ ХОТЫН АЯЛАЛ", operator_name: "Fixture agency", category: "Аялал",
  adult_price: 1_791_000, child_price: 1_591_000, infant_price: 381_000, currency: "MNT", status: "active",
  duration_text: "6 өдөр 5 шөнө", departure_dates: ["2098-03-15", "2098-03-29"], seats_total: 20, seats_left: 10,
  has_food: null, hotel: "", photo_urls: [], notes: "", source_description: "",
  extra: { customer_visible: true, aliases: ["Норвел"], website_slug: "norvel-hotyn-aylal", website_published: true,
    age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-23 сар" } },
} as unknown as FixtureTrip;
const one = { certainty: "one", tripId: "norvel" };
const MIN = 60_000;
const HOUR = 60 * MIN;
const ASK_PRICE = "Норвел хотын аялал үнэ";
const NORVEL_PAGE = "https://uudamtravel.mn/trips/norvel-hotyn-aylal";
const PROGRAM_OFFER = `${FOLLOW_UP_TRIP_WEB_LINE} ${NORVEL_PAGE}\n${NEXT_QUESTION_PROGRAM}`;
const EXTRA = { greeting: { enabled: false }, goodbye: { enabled: false }, reminder_enabled: false, contact_phones: "1111 0000 / 2222 0000" };
const BUSY = "Өдрийн мэнд, манай чат ачаалал ихтэй байгаа тул шууд залгана уу. 7700 0000 Баярлалаа.";
const UNTIL_RELEASED = "2999-12-31T00:00:00.000Z";

test("follow-up series journeys: three messages to a silent customer, a consultant's chat only when it was trip information", async (context) => {
  // The series reads its switch from the settings here (the harness keeps it off for every other suite).
  const harness = await conversationGateHarness(context, { env: { FOLLOW_UP_SERIES: "" } });
  harness.catalog([norvel]);
  const mode = (value: "off" | "dry_run" | "on") => harness.settings({ extra: { ...EXTRA, follow_up_series: value } });
  mode("on");
  const { BOT_MESSAGE_METADATA } = await import("../src/lib/messenger");

  /** Ticks the mocked clock to this Ulaanbaatar time; `day` 0 is the day the harness starts on. */
  const DAY0 = Date.parse("2098-01-31T16:00:00Z");
  const clock = (day: number, time: string) => {
    const [hour, minute] = time.split(":").map(Number);
    const target = DAY0 + day * 24 * HOUR + hour * HOUR + minute * MIN;
    assert.ok(target > Date.now(), `the clock only moves forward (${day} ${time})`);
    context.mock.timers.tick(target - Date.now());
  };

  // Each customer's Messenger thread as Meta would return it, kept by absolute time and handed over before every read.
  type Entry = { from: "customer" | "page"; text: string; at: number; source?: "mobile" | "web"; id?: string };
  const chats = new Map<string, Entry[]>();
  const chat = (sender: string) => chats.get(sender) ?? chats.set(sender, []).get(sender)!;
  const sync = () => { for (const [sender, entries] of chats) harness.thread(sender, { messages: entries.map(({ at, ...entry }) => ({ ...entry, agoMs: Date.now() - at })) }); };
  /** The customer writes on Facebook; the bot's answer (if any) joins the thread, known by the id Meta gave it. */
  const ask = async (sender: string, text: string, model: Record<string, unknown> = one) => {
    sync();
    const reply = await harness.turn(sender, text, model, undefined, { platform: "facebook" });
    chat(sender).push({ from: "customer", text, at: Date.now() - 2_000 });
    if (reply.sends.length) chat(sender).push({ from: "page", text: reply.sends.at(-1)!.text, at: Date.now() - 1_000, source: "web", id: harness.botMids().at(-1) });
    return reply;
  };
  /** A consultant writes from the phone app; their echo pauses the customer (webhook.ts), as stored here. */
  const consultant = (sender: string, text: string, takesOver = true) => {
    chat(sender).push({ from: "page", text, at: Date.now(), source: "mobile" });
    if (takesOver) harness.pause(sender, UNTIL_RELEASED, "operator_reply");
  };
  const cron = async () => {
    sync();
    const run = await harness.runFollowUpCron();
    assert.equal(run.status, 200, JSON.stringify(run.body));
    assert.equal((run.body.series as { deferred?: string }).deferred, undefined, "not in the quiet hours");
    const mids = harness.botMids().slice(-run.sends.length);
    run.sends.forEach((send, index) => chat(send.senderId).push({ from: "page", text: send.text, at: Date.now(), source: "web", id: mids[index] }));
    return run;
  };
  const to = (run: { sends: Array<{ senderId: string; text: string }> }, sender: string) => run.sends.filter((send) => send.senderId === sender).map((send) => send.text);
  const reasons = (sender: string) => harness.seriesLog(sender).filter((row) => row.outcome === "skipped").map((row) => row.reason);

  try {
    await context.test("a consultant's link left on read gets a follow-up; buying talk, an unreadable text and «Би хариулна» get none", async () => {
      clock(0, "12:10");
      for (const sender of ["s-link", "s-busy", "s-biz", "s-unread", "s-manual"]) assert.equal((await ask(sender, ASK_PRICE)).sends.length, 1, sender);
      clock(0, "12:12");
      consultant("s-busy", BUSY);
      clock(0, "12:20");
      consultant("s-link", NORVEL_PAGE);
      consultant("s-biz", "Урьдчилгаа 500,000₮ төлөөд суудлаа баталгаажуулна уу");
      consultant("s-unread", "Маргааш оройдоо эргээд хэлье гэж бодож байна шүү");
      harness.pause("s-manual", UNTIL_RELEASED, "manual");

      clock(0, "13:05");
      assert.deepEqual((await cron()).sends, [], "not before a full hour after the last message in each chat");

      clock(0, "13:35");
      const run = await cron();
      const [afterLink] = to(run, "s-link");
      assert.match(afterLink ?? "", /илгээсэн/u, `about what the consultant sent: ${afterLink}`);
      assert.doesNotMatch(afterLink, /₮|\d{4}-\d{2}|Норвел|НОРВЕЛ/u, "no price, date or trip name of its own");
      const [afterBusy] = to(run, "s-busy");
      assert.match(afterBusy ?? "", /уучлаарай/u, `«call us» stood in for an answer, so the question is still open: ${afterBusy}`);
      assert.deepEqual(to(run, "s-biz"), []);
      assert.deepEqual(to(run, "s-unread"), []);
      assert.deepEqual(to(run, "s-manual"), []);
      assert.deepEqual(reasons("s-biz"), ["business_talk"]);
      assert.deepEqual(reasons("s-unread"), ["staff_unreadable"], "not sure means no message");
      assert.deepEqual(reasons("s-manual"), ["paused:manual"]);
      assert.equal(harness.pauseState("s-biz")?.pause_reason, "operator_reply", "the consultant still holds the chat");
      assert.equal(harness.pauseState("s-manual")?.pause_reason, "manual");

      const sent = harness.sendMetadata().filter((send) => send.senderId === "s-link").at(-1);
      assert.equal(sent?.metadata, BOT_MESSAGE_METADATA, "sent through the bot's own path");
      assert.deepEqual(sent?.quickReplies, [], "plain text, no button");
      assert.equal(harness.history.filter((row) => row.sender_id === "s-link").at(-1)?.text, afterLink, "stored as the bot's message");
      assert.deepEqual(harness.seriesLog("s-link").map((row) => [row.outcome, row.kind, row.staffChat]), [["sent", "after_link", true]]);
      // Handed back to the bot, as «Ботод буцаах» does: the customer's reply is answered, the old link does not take over again.
      assert.equal(harness.pauseState("s-link"), null);
      clock(0, "13:40");
      const reply = await ask("s-link", "3/15");
      assert.ok(reply.sends.length > 0, "the bot answers the customer who came back");
      assert.match(reply.sends[0].text, /3 сарын 15/u);
      assert.equal(harness.pauseState("s-link"), null);

      clock(0, "13:44");
      assert.deepEqual(to(await cron(), "s-biz"), [], "ruled out once for this silence, not looked at again");
      assert.equal(harness.seriesLog("s-biz").length, 1);
    });

    await context.test("a dry run records what it would send and sends nothing; the old 30-minute follow-up keeps running", async () => {
      mode("dry_run");
      clock(0, "13:46");
      await ask("s-dry", ASK_PRICE);
      clock(0, "14:18");
      assert.deepEqual(to(await cron(), "s-dry"), [PROGRAM_OFFER], "the old follow-up, as before");
      clock(0, "15:00");
      assert.deepEqual(to(await cron(), "s-dry"), [], "nothing more reaches the customer");
      const [row] = harness.seriesLog("s-dry");
      assert.deepEqual([row?.outcome, row?.kind, row?.step], ["dry_run", "question", 1]);
      assert.ok(row.text.endsWith(PROGRAM_OFFER), `the message it would have sent an hour after the answer: ${row.text}`);
      assert.equal(harness.history.filter((entry) => entry.sender_id === "s-dry" && entry.role === "assistant").at(-1)?.text, PROGRAM_OFFER, "not stored as sent");
    });

    await context.test("switched off: nothing is read and nothing recorded", async () => {
      mode("off");
      clock(0, "15:06");
      await ask("s-off", ASK_PRICE);
      clock(0, "16:20");
      const run = await cron();
      assert.equal((run.body.series as { disabled?: string }).disabled, "off");
      assert.deepEqual(to(run, "s-off"), [PROGRAM_OFFER], "only the old follow-up");
      assert.deepEqual(harness.seriesLog("s-off"), []);
    });

    await context.test("message 1 is the bot's own question: «тийм» under it still sends the programme", async () => {
      mode("on");
      clock(0, "16:26");
      await ask("s-yes", ASK_PRICE);
      clock(0, "17:00");
      const early = await cron();
      assert.equal((early.body as { disabled?: string }).disabled, "series", "the old 30-minute follow-up is off: its question is message 1");
      assert.deepEqual(to(early, "s-yes"), []);
      clock(0, "17:40");
      const [first] = to(await cron(), "s-yes");
      assert.ok(first?.endsWith(`\n${PROGRAM_OFFER}`), `one plain line, then the question: ${first}`);
      assert.match(first.split("\n")[0], /^(?:Сайн байна уу|Өдрийн мэнд|Оройн мэнд)[,.]/u);
      assert.deepEqual(harness.sendMetadata().filter((send) => send.senderId === "s-yes").at(-1)?.quickReplies, [], "no button: a person does not send one");
      const reply = await ask("s-yes", "тийм", {});
      assert.ok(reply.sends[0]?.text.startsWith(`НОРВЕЛ ХОТЫН АЯЛАЛ\n\n${NORVEL_PAGE}`), `the programme of the trip in play: ${reply.sends[0]?.text}`);
    });

    await context.test("three messages, an hour, about four hours and 23 hours after; thanks gets only the last one; then nothing", async () => {
      clock(0, "17:45");
      await ask("s-thanks", ASK_PRICE);
      clock(0, "17:46");
      await ask("s-thanks", "за баярлалаа", {});
      clock(0, "19:50");
      await ask("s-quiet", ASK_PRICE);
      // Every customer message is in; from here on only the sweeps run.
      const modelCallsBefore = harness.models.length;

      clock(0, "20:49");
      const early = await cron();
      assert.deepEqual(to(early, "s-quiet"), [], "59 minutes: not yet");
      assert.deepEqual(to(early, "s-thanks"), [], "thanks closed the chat");
      clock(0, "21:02");
      const [first] = to(await cron(), "s-quiet");
      assert.ok(first?.endsWith(`\n${PROGRAM_OFFER}`), `message 1: ${first}`);

      // Message 2 falls in the night: it waits for 09:00.
      clock(1, "09:05");
      const morning = await cron();
      const [second] = to(morning, "s-quiet");
      assert.match(second ?? "", /дугаар/u, `message 2 is the phone: ${second}`);
      assert.match(second, /1111 0000/u);
      assert.deepEqual(to(morning, "s-thanks"), []);

      clock(1, "16:50");
      const afternoon = await cron();
      const [onlyOne] = to(afternoon, "s-thanks");
      assert.match(onlyOne ?? "", /сонго|шийдсэн/u, `the last message, 23 hours after «thanks»: ${onlyOne}`);
      assert.deepEqual(to(afternoon, "s-quiet"), []);

      clock(1, "18:51");
      const [last] = to(await cron(), "s-quiet");
      assert.match(last ?? "", /сонго|шийдсэн/u, `message 3: ${last}`);
      assert.equal(new Set([first, second, last]).size, 3);
      for (const text of [second, last]) assert.doesNotMatch(text, /₮|Норвел|НОРВЕЛ/u, "no price and no trip name of its own");

      clock(1, "19:15");
      const after = await cron();
      assert.deepEqual(to(after, "s-quiet"), [], "never a fourth");
      assert.deepEqual(to(after, "s-thanks"), []);
      assert.deepEqual(harness.seriesLog("s-quiet").map((row) => [row.outcome, row.step, row.kind]), [["sent", 1, "question"], ["sent", 2, "phone"], ["sent", 3, "final"]]);
      assert.deepEqual(harness.seriesLog("s-thanks").filter((row) => row.outcome === "sent").map((row) => row.kind), ["final"]);
      assert.equal(harness.seriesState("s-quiet")?.done, true);
      assert.equal(harness.models.length, modelCallsBefore, "no model call is ever made for a follow-up");
    });

    // Real chats, 2026-12-19, the first morning the series was on: a customer named a place, got its list of trips and an
    // hour later was asked «which direction, and when?»; another got the trip's prices, was asked «which date, how many
    // of you?» by a consultant, and was then told «sorry we could not answer earlier».
    await context.test("a list nobody picked from is asked about; a consultant's own question after the bot's answer gets no apology", async () => {
      harness.catalog([norvel, { ...norvel, id: "norvel-lake", route_name: "НОРВЕЛ НУУРЫН АЯЛАЛ", adult_price: 2_191_000,
        extra: { ...(norvel as unknown as { extra: Record<string, unknown> }).extra, website_slug: "norvel-nuuryn-aylal" } } as unknown as FixtureTrip]);
      clock(1, "19:20");
      const listed = await ask("s-list", "Норвел аялал байна уу", { certainty: "several", trips: ["norvel", "norvel-lake"], intent: "catalog" });
      assert.match(listed.sends.at(-1)?.text ?? "", /1\. [\s\S]*\n2\. /u, `a numbered list of both trips: ${listed.sends.at(-1)?.text}`);
      await ask("s-asked", ASK_PRICE);
      clock(1, "19:23");
      consultant("s-asked", "Ө.мэнд. Та хэдний аялал сонирхож байна вэ? Хэдэн хүн бэ? Холбоо барих дугаараа үлдээвэл бид дэлгэрэнгүй мэдээлэл өгье");

      clock(1, "20:40");
      const run = await cron();
      const [aboutList] = to(run, "s-list");
      assert.match(aboutList ?? "", /аяллуудаас/u, `about the trips that were sent: ${aboutList}`);
      assert.doesNotMatch(aboutList, /чиглэл|ямар аялал|₮|Норвел|НОРВЕЛ/u, "the place is known; no price or trip name of its own");
      assert.deepEqual(harness.seriesLog("s-list").map((row) => [row.outcome, row.kind]), [["sent", "after_list"]]);
      const [afterQuestion] = to(run, "s-asked");
      assert.match(afterQuestion ?? "", /асуулт/u, `about the consultant's question: ${afterQuestion}`);
      assert.doesNotMatch(afterQuestion, /уучлаарай|амжаагүй|чадаагүй/u, "the bot had answered: nothing to apologise for");
      assert.deepEqual(harness.seriesLog("s-asked").map((row) => [row.outcome, row.kind, row.staffChat]), [["sent", "staff_question", true]]);
    });
  } finally {
    await harness.close();
  }
});
