/** Conversation shapes of the chats of 2026-12-29 .. 2027-01-02 (both bots). Invented trips only. */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { day, textOf, trip } from "./helpers/understandingRoutingFixtures";

const days = (titles: string[]) => titles.map((title, index) => day(index + 1, title, "Хотын аялал."));
const site = (slug: string) => ({ website_slug: slug, website_published: true });
const KELMAR = "Келмар-Совин-Тарвик аялал", ORVIN = "Орвин – Белта – Дорвик – Лонта – 4 ХОТЫН АЯЛАЛ";
const catalogue = () => [
  trip("kelmar", KELMAR, ["2098-02-16", "2098-02-23"], [3_110_000, 2_220_000, null], { extra: { ...site("kelmar"),
    itinerary_days: days(["УЛААНБААТАР – КЕЛМАР", "КЕЛМАР ХОТЫН АЯЛАЛ", "КЕЛМАР – СОВИН", "СОВИН ЧӨЛӨӨТ ӨДӨР", "ТАРВИК – УЛААНБААТАР"]) } }),
  trip("orvin", ORVIN, ["2098-02-15", "2098-02-22", "2098-07-12"], [1_710_000, 1_420_000, null], { extra: { ...site("orvin"), itinerary_days: days(["УБ – Замын шат", "ОРВИН", "БЕЛТА"]) } }),
  trip("dorvik", "Дорвик хотын аялал", ["2098-02-14"], [2_330_000, 1_940_000, null], { extra: site("dorvik") }),
  trip("naadmaar", "Наадмаар Лумиа нуурын аялал", ["2098-07-11"], [4_540_000, 3_650_000, null], { extra: site("naadmaar") }),
];

test("chats of 29 December to 2 January", async (context) => {
  const harness = await conversationGateHarness(context);
  const { setAdContext } = await import("../src/lib/adContext");
  const { rememberAdReferral } = await import("../src/lib/adReferral");
  const say = async (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  const reply = async (sender: string, text: string) => textOf((await say(sender, text)).sends);
  /** An ad whose picture names the trip: only the ad is remembered. */
  const pictureAd = (sender: string) => setAdContext(sender, { adId: `ad-${sender}`, tripIds: ["kelmar"], title: "Өвлөөр 4 хотын аялалд хамт явцгаая!" });
  /** An ad whose title names the trip: the trip is also selected. */
  const titleAd = (sender: string, title = ORVIN) => rememberAdReferral({ senderId: sender, platform: "facebook", trips: catalogue() as never, pageToken: null,
    referral: { source: "ADS", type: "OPEN_THREAD", ad_id: `fixture-${sender}`, ads_context_data: { ad_title: title } } });
  try {
    harness.catalog(catalogue());

    for (const [index, text] of ["4 хотын аялал", "4н хотын аялал", "4 xotiin aylal", "4 хотын хөтөлбөр"].entries()) {
      await context.test(`«${text}» from an ad that says it: the ad's trip, not another trip with the words in its name`, async () => {
        await pictureAd(`count${index}`);
        const answer = await reply(`count${index}`, text);
        assert.ok(answer.includes(KELMAR), answer);
        assert.doesNotMatch(answer, /Орвин/iu, answer);
      });
    }
    await context.test("the same words with no ad: the trip named by them", async () => {
      assert.match(await reply("count-plain", "4 хотын аялал"), /Орвин/iu);
    });
    await context.test("«<fare> төгрөгийн аялал»: the ad's trip that sells at it", async () => {
      await pictureAd("fare");
      assert.ok((await reply("fare", "3110000 төгийн аялал")).includes(KELMAR));
    });

    for (const [index, text] of ["Сн бну", "Sain bnu"].entries()) {
      await context.test(`«${text}» from an ad whose title selected its trip: that trip is offered`, async () => {
        await titleAd(`greet${index}`);
        const answer = await reply(`greet${index}`, text);
        assert.match(answer, /Орвин[^\n]*» аяллын мэдээллийг авах уу/iu, answer);
      });
    }
    await context.test("«2» from that ad: its trip, not «where to?»", async () => {
      await titleAd("number");
      const answer = await reply("number", "2");
      assert.match(answer, /1,710,000₮/u, answer);
    });
    await context.test("the ad's place: its own trip is the first row", async () => {
      await titleAd("place");
      const answer = await reply("place", "Дорвик аялал");
      assert.match(answer, /1\. Орвин/iu, answer);
      assert.match(answer, /2\. Дорвик/iu, answer);
    });
    await context.test("«Хугацаа», «Delgerengui hutulbur une medeelel avaya» from an ad: the ad's trip", async () => {
      await pictureAd("length");
      assert.match(await reply("length", "Хугацаа"), /Хугацаа: 5 өдөр|өдөр/u);
      await pictureAd("details");
      assert.ok((await reply("details", "Delgerengui hutulbur une medeelel avaya")).includes(KELMAR));
    });
    await context.test("«Наадмын аялал» from an ad: the holiday's trips, not the ad's days", async () => {
      await titleAd("holiday");
      const answer = await reply("holiday", "Наадмаар гарах аялал");
      assert.match(answer, /Лумиа/iu, answer);
    });
    await context.test("«2 sard garx aylaliin m avii» from an ad: that month's trips, soonest first", async () => {
      await pictureAd("month");
      const answer = await reply("month", "2 sard garx aylaliin m avii");
      assert.match(answer, /1\. Дорвик/iu, answer);
      assert.match(answer, /Келмар/iu, answer);
    });

    for (const [index, text] of ["2:16 nd aylal bnu", "Feb 16 aylal bnu", "2/16s garah aylal bnu", "2/16s garah 6 hunii ayalal bn uu", "2.16 ni aylal hamragdah gesen yum", "2.16nii aylal duursenuu"].entries()) {
      await context.test(`«${text}» is the trip that leaves on that day`, async () => {
        const answer = await reply(`date${index}`, text);
        assert.match(answer, /Келмар/iu, answer);
        assert.doesNotMatch(answer, /Дорвик хотын|Лумиа/iu, answer);
      });
    }
    await context.test("«02r sarin 14-16nii horond»: the days between, not the whole month", async () => {
      const answer = await reply("range", "02r sarin 14-16nii horond aylal bnu");
      assert.match(answer, /Дорвик/iu, answer);
      assert.match(answer, /Келмар/iu, answer);
      assert.doesNotMatch(answer, /2\/22|2 сарын 22/u, answer);
    });

    await context.test("where the trip starts, and how many days it spends in one place", async () => {
      await reply("small", "Келмар аялал");
      assert.match(await reply("small", "Haanaas ehleltei ve"), /Улаанбаатараас эхэлнэ/u);
      const answer = await reply("small", "Совинд хэдэн өдөр болох вэ");
      assert.match(answer, /3-р, 4-р өдөр/u, answer);
      assert.doesNotMatch(answer, /5-р өдөр/u, answer);
    });
    for (const [index, text] of ["Хүүхэд оргүй авч болох уу", "Төлбөрөөс хасагдахуу", "10 sartai huuhed yawbal zutrah bolow uu", "Келмарт байгаа хүн хамрагдаж болох уу"].entries()) {
      await context.test(`«${text}» is nothing the data says: silence and a consultant`, async () => {
        await reply(`staff${index}`, "Келмар аялал");
        const turn = await say(`staff${index}`, text);
        assert.equal(turn.sends.length, 0, textOf(turn.sends));
      });
    }

    await context.test("a family told bit by bit under a list: one party, adults not asked again", async () => {
      await reply("family", "2 сард ямар аялал байгаа вэ?");
      await reply("family", "2 том хүн");
      const answer = await reply("family", "7 настай хүүхэд");
      assert.doesNotMatch(answer, /Хэдэн том хүн/u, answer);
      assert.match(answer, /2 том хүн/u, answer);
      assert.match(answer, /1 хүүхэд/u, answer);
    });

    await context.test("only somebody else's link: one line, then nothing, never the model", async () => {
      const first = await say("link", "https://fixture-prize.example/t/7abc");
      assert.equal(first.sends.length, 1);
      assert.equal(first.modelCalls, 0);
      const second = await say("link", "https://fixture-prize.example/t/8abc");
      assert.equal(second.sends.length, 0);
      assert.equal(second.modelCalls, 0);
    });
    await context.test("«Aan za <number>»: the number is confirmed", async () => {
      assert.match(await reply("phone", "Aan za 99112233"), /Дугаарыг тань авлаа/u);
    });
    // What an independent review of these fixes found (2027-01-02): each of them must stay as it was.
    await context.test("the programme names a place only on the arrival day: the trip's length, not «one day»", async () => {
      await reply("stay", "Дорвик аялал");
      const answer = await reply("stay", "Дорвикт хэдэн өдөр байх вэ");
      assert.doesNotMatch(answer, /Хөтөлбөрийн/u, answer);
    });
    await context.test("a clock time is no date", async () => {
      await reply("clock", "Келмар аялал");
      assert.doesNotMatch(await reply("clock", "10:30 нд нисэх үү"), /10 сарын 30/u);
    });
    await context.test("a list on screen wins over the ad: «… гарах аялал» at a holiday and the fare named", async () => {
      await titleAd("list-first", KELMAR);
      await reply("list-first", "Дорвик аялал");
      const answer = await reply("list-first", "1710000 төгрөгийн аялал");
      assert.doesNotMatch(answer, /^✈️ Келмар/iu, answer);
    });
    await context.test("the ad is forgotten once the customer asked about a place we do not sell", async () => {
      await pictureAd("moved");
      context.mock.timers.tick(2 * 60_000);
      await say("moved", "Зумбар аялал байгаа юу");
      context.mock.timers.tick(2 * 60_000);
      assert.doesNotMatch(await reply("moved", "2 сард"), /^Келмар[^\n]*\n\nТом хүн|✈️ Келмар/iu);
    });
    await context.test("a second child joins the first, grown-ups' own ages add nobody", async () => {
      await reply("kids", "2 сард ямар аялал байгаа вэ?");
      await reply("kids", "2 том хүн");
      await reply("kids", "7 настай хүүхэд");
      assert.match(await reply("kids", "5 настай хүүхэд"), /8,220,000₮|10,660,000₮|7,300,000₮/u);
      await reply("old", "2 сард ямар аялал байгаа вэ?");
      await reply("old", "2 том хүн");
      assert.doesNotMatch(await reply("old", "65, 70 настай"), /хүүхэд|[34] том хүн/u);
    });
    await context.test("a link to files is a consultant's to open: silence and a lead; our own programme link is no stranger's", async () => {
      const files = await say("files", "https://photos.app.goo.gl/AbC123");
      assert.equal(files.sends.length, 0);
      assert.ok(files.leads.length > 0);
      const { linkOnly } = await import("../src/lib/linkOnly");
      assert.equal(linkOnly("https://uudam-chatbot.vercel.app/api/poster-pdf?id=fixture"), null);
    });
    await context.test("«За <number> үнэ»: the price is still answered", async () => {
      await reply("phone-price", "Келмар аялал");
      assert.match(await reply("phone-price", "За 99112233 үнэ хэд"), /3,110,000₮/u);
    });
    await context.test("spellings that are no date, place or fare stay as typed", async () => {
      const { readableDates } = await import("../src/lib/customerDateSpelling");
      const { unknownPlaceTokens } = await import("../src/lib/placeLikeTokens");
      const now = new Date("2098-02-01T04:00:00Z");
      for (const text of ["Feb 3 huuhed 2 tom hun", "Feb 15-20", "Feb 5 honogiin aylal bnu", "12:30 нд залгаарай", "2/10-с явах боломжтой",
        "Тэнд зардал хэд хэрэгтэй вэ", "nemelt zardal hed garah ve", "unuudur ajillaj bga uu"]) assert.equal(readableDates(text, now), text);
      assert.deepEqual(unknownPlaceTokens("Hanas aylal bnu", catalogue() as never), ["hanas"]);
      assert.deepEqual(unknownPlaceTokens("haanaas ehleh ve", catalogue() as never), []);
    });
  } finally {
    await harness.close();
  }
});

test("an offer sent to many customers leaves the bot on", async (context) => {
  const harness = await conversationGateHarness(context, { env: { META_APP_ID: "555000111", ECHO_TAKEOVER_MODE: "enforce", ECHO_HUMAN_APP_IDS: "777000333" } });
  const MIN = 60_000;
  const OFFER = "Сайн байна уу. Манай 2 сарын 16-ны Келмар аялалд цөөн суудал үлдлээ. Захиалгат галт тэргээр явна, сонирхвол бичээрэй, баярлалаа";
  try {
    harness.catalog(catalogue());
    const fb = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
    const sent = async (sender: string, text = OFFER) => {
      const asked = Date.now();
      await fb(sender, "Келмар аялал үнэ");
      const messages = () => [
        { from: "customer" as const, text: "Келмар аялал үнэ", agoMs: Date.now() - asked + 2 * MIN },
        { from: "page" as const, text, agoMs: Date.now() - asked + MIN, source: "mobile" as const, id: `m_${sender}` },
        { from: "page" as const, text: "", agoMs: Date.now() - asked + MIN - 9_000, source: "mobile" as const, id: `m_${sender}_photo` },
      ];
      harness.thread(sender, { messages: messages() });
      await harness.echoTurn(sender, { appId: "777000333", mid: `m_${sender}`, text });
      await harness.echoTurn(sender, { appId: "777000333", mid: `m_${sender}_photo`, text: "" });
      return harness.pauseState(sender)?.pause_reason ?? null;
    };
    await sent("offer-a");
    await sent("offer-b");
    await context.test("the third one is not silenced, nor by the picture that came with the text", async () => {
      assert.equal(await sent("offer-c"), null);
      assert.equal((await fb("offer-c", "Хүүхдийн үнэ хэд вэ?")).sends.length, 1);
    });
    await context.test("the first two are given back when they next write", async () => {
      assert.equal((await fb("offer-a", "Хүүхдийн үнэ хэд вэ?")).sends.length, 1);
      assert.equal(harness.pauseState("offer-a"), null);
    });
    await context.test("a voice note after the customer answered the offer is the consultant's own reply", async () => {
      await fb("offer-voice", "Келмар аялал үнэ");
      const at = Date.now();
      const thread = () => harness.thread("offer-voice", { messages: [
        { from: "customer", text: "Келмар аялал үнэ", agoMs: Date.now() - at + 2 * MIN },
        { from: "page", text: OFFER, agoMs: Date.now() - at + MIN, source: "mobile", id: "m_voice_text" },
        { from: "customer", text: "Тийм ээ, 2 хүн явна", agoMs: Date.now() - at + 40_000 },
        { from: "page", text: "", agoMs: Date.now() - at + 20_000, source: "mobile", id: "m_voice_note" },
      ] });
      thread();
      await harness.echoTurn("offer-voice", { appId: "777000333", mid: "m_voice_note", text: "", attachments: [{ type: "audio" }] });
      assert.equal(harness.pauseState("offer-voice")?.pause_reason, "operator_reply");
      assert.equal((await fb("offer-voice", "Хүүхдийн үнэ хэд вэ?")).sends.length, 0);
    });
    await context.test("somebody who has just talked on the phone is not given back", async () => {
      await sent("offer-phone", OFFER.replace("2 сарын 16-ны", "2 сарын 23-ны"));
      harness.pause("offer-phone", undefined, "operator_reply");
      assert.equal((await fb("offer-phone", "Сая утсаар ярьсан хүн байна, 2 хүн явна")).sends.length, 0);
    });
    await context.test("a reply written for one customer still takes the chat over", async () => {
      assert.equal(await sent("offer-own", "Таны хүссэн өрөөг зочид буудлаас лавлаад өнөөдөртөө багтаан эргэж хэлье, түр хүлээнэ үү"), "operator_reply");
      assert.equal((await fb("offer-own", "Хүүхдийн үнэ хэд вэ?")).sends.length, 0);
    });
  } finally {
    await harness.close();
  }
});
