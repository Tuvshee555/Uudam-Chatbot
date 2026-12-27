/**
 * Mistakes found in the chats of 2026-12-24..27, each in the shape it was typed. Every place, trip, price and date is
 * invented.
 */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const on = (destinations: string[], transport = "direct_flight") => ({ transport_type: transport, destinations });
const catalogue = () => [
  trip("p1", "КОРВАНИ АРЛЫН АЯЛАЛ", ["2098-02-27", "2098-03-06"], [4_490_000, 4_190_000, null], { extra: on(["Корвани"]) }),
  trip("p2", "ДОРВИК – МЕЛДОР – 4 ХОТЫН АЯЛАЛ", ["Ням гараг бүр"], [1_690_000, 1_390_000, null],
    { extra: { ...on(["Дорвик", "Мелдор"], "land"), departure_dates_resolved: ["2098-02-09", "2098-02-16"],
      website_departure_availability: [{ date: "2098-02-09", status: "OPEN", seatsLeft: null }, { date: "2098-02-16", status: "OPEN", seatsLeft: null }] } }),
  trip("p3", "СЭЛВОРА АРЛЫН АЯЛАЛ - МАЛИОГООР ДАМЖИХ", ["2098-02-27", "2098-03-20"], [5_790_000, 4_990_000, null], { extra: { ...on(["Сэлвора"]), aliases: ["Сэлвора", "Тарвина"] } }),
  trip("p4", "НАРВИК НУУРЫН АЯЛАЛ", ["2098-02-28"], [2_290_000, 1_990_000, null], { duration_text: "5 өдөр 4 шөнө", extra: on(["Нарвик"]) }),
  trip("p5", "НАРВИК УУЛЫН АЯЛАЛ", ["2098-03-07"], [2_390_000, 2_090_000, null], { duration_text: "6 өдөр 5 шөнө", extra: on(["Нарвик"]) }),
];
const start = async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  const turn = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  return { harness, turn, said: async (sender: string, text: string) => textOf((await turn(sender, text)).sends) };
};

test("the chats of 12-24..27: a day typed short, or beside «programme», «price» or «timetable»", async (context) => {
  const { harness, said } = await start(context);
  try {
    for (const [index, text] of ["27 ni aylal bnu", "2-r 27 aylal bnu", "2 sar 27-nii yalala bnu", "2 сарын 27 ны аялал ямар үнэтэй вэ", "2/27 hutulbur bnauu?"].entries()) {
      await context.test(`«${text}» lists that day's trips`, async () => {
        const reply = await said(`day${index}`, text);
        assert.match(reply, /КОРВАНИ/u, reply);
        assert.match(reply, /СЭЛВОРА/u, reply);
        assert.doesNotMatch(reply, /НАРВИК/u, reply);
      });
    }
    await context.test("«3 сарын хуваарь харья» lists March", async () => {
      const reply = await said("month", "3 сарын хуваарь харья");
      assert.match(reply, /КОРВАНИ/u, reply);
      assert.match(reply, /НАРВИК УУЛЫН/u, reply);
      assert.doesNotMatch(reply, /НУУРЫН/u, reply);
    });
  } finally { await harness.close(); }
});

test("the chats of 12-24..27: when the group is back", async (context) => {
  const { harness, said } = await start(context);
  try {
    await context.test("«ene hezee irhu» with no day chosen: the next departures, each with its day of return", async () => {
      await said("back", "Корвани арлын аялал");
      const reply = await said("back", "ene hezee irhu");
      assert.match(reply, /2 сарын 27-нд гарвал 3 сарын 6-нд ирнэ/u, reply);
      assert.match(reply, /3 сарын 6-нд гарвал 3 сарын 13-нд ирнэ/u, reply);
      assert.equal(await said("back", "27nd garaad hezee ireh bilee?"), "2 сарын 27-нд гарвал 3 сарын 6-нд ирнэ (8 өдөр 7 шөнө).");
    });
    await context.test("a weekly trip knows its day of return too", async () => {
      await said("weekly", "4-н хотын аялала");
      assert.match(await said("weekly", "ene hezee irhu"), /2 сарын 9-нд гарвал 2 сарын 16-нд ирнэ/u);
    });
    await context.test("«27nd garaad hezee ireh bilee?» with no trip: every trip of that day, none cut short", async () => {
      const reply = await said("any", "27nd garaad hezee ireh bilee?");
      assert.match(reply, /КОРВАНИ АРЛЫН АЯЛАЛ — 2 сарын 27-нд гарвал 3 сарын 6-нд ирнэ/u, reply);
      assert.match(reply, /ДАМЖИХ — 2 сарын 27-нд гарвал 3 сарын 6-нд ирнэ/u, reply);
    });
  } finally { await harness.close(); }
});

test("the chats of 12-24..27: what the trips do not hold is said, not hidden behind another trip", async (context) => {
  const { harness, said } = await start(context);
  try {
    await context.test("a place the trips only change planes in", async () => {
      const reply = await said("through", "зөвхөн Тарвина аялал байна уу");
      assert.match(reply, /руу тусдаа аялал одоогоор алга байна\. Дамжин өнгөрөх аялал:[\s\S]*СЭЛВОРА/u, reply);
    });
    await context.test("«… аяллын талаарх мэдээлэл» is a question, though an ended trip's city holds those letters", async () => {
      const ended = trip("old", "КАНТАЛА ХОТЫН АЯЛАЛ", ["2098-01-05"], [3_000_000, 2_500_000, null], { status: "archived", extra: { ...on(["Кантала"]), aliases: [] } });
      harness.catalog([...catalogue(), ended]);
      for (const [index, text] of ["Сайн бна уу нарвик аялалын талаарх дэлгэрэнгүй мэдээлэл авья", "сайн бна уу нарвик руу аялахын мэдээлэл өгөөч юу бэлдэх талаар", "narvik aylaliin talaar medeelel avya"].entries()) {
        const reply = await said(`about${index}`, text);
        assert.match(reply, /НАРВИК НУУРЫН[\s\S]*НАРВИК УУЛЫН/u, `${text}: ${reply}`);
      }
      harness.catalog(catalogue());
    });
    await context.test("a flight to a place reached only by land", async () => {
      const reply = await said("land", "Мелдор нислэгтэй аялал байна уу");
      assert.match(reply, /шууд нислэгтэй аялал одоогоор алга байна\.[\s\S]*4 ХОТЫН/u, reply);
    });
    await context.test("a place with its own flight is answered as before", async () => {
      assert.doesNotMatch(await said("flies", "Корвани нислэгтэй аялал байна уу"), /алга байна/u);
    });
    await context.test("«4-н хотын аялала» is the trip of four cities", async () => {
      assert.match(await said("cities", "4-н хотын аялала"), /4 ХОТЫН[\s\S]*1,690,000/u);
    });
    await context.test("«Хэд хонох вэ» under a list: each row with its length, and the row still picks", async () => {
      await said("nights", "Нарвик аялал");
      const reply = await said("nights", "Хэд хонох вэ");
      assert.match(reply, /1\. НАРВИК НУУРЫН АЯЛАЛ — 5 өдөр 4 шөнө\n2\. НАРВИК УУЛЫН АЯЛАЛ — 6 өдөр 5 шөнө/u, reply);
      assert.match(await said("nights", "2"), /УУЛЫН/u);
    });
  } finally { await harness.close(); }
});

test("the chats of 12-24..27: the family is kept when ages come later", async (context) => {
  const { harness, said } = await start(context);
  try {
    await context.test("«1 том хүн 3 хүүхэд», then «15, 12, 8 настай»: one adult and three children, nobody asked again", async () => {
      await said("ages", "Корвани арлын аялал");
      await said("ages", "1 том хүн 3 хүүхэд");
      const reply = await said("ages", "15, 12, 8 настай");
      assert.match(reply, /17,660,000/u, reply);
      assert.doesNotMatch(reply, /Хэдэн том хүн/u, reply);
    });
    await context.test("«2 tom hun neg 3 nast huuhd» counts the child", async () => {
      await said("three", "Корвани арлын аялал");
      assert.match(await said("three", "2 tom hun neg 3 nast huuhd"), /13,170,000/u);
    });
  } finally { await harness.close(); }
});

test("the chats of 12-24..27: before and after the new year", async (context) => {
  const { harness, said } = await start(context);
  try {
    context.mock.timers.setTime(Date.parse("2098-12-20T04:00:00Z"));
    harness.catalog([
      trip("y1", "КОРВАНИ АРЛЫН АЯЛАЛ", ["2098-12-28", "2099-01-08"], [4_490_000, 4_190_000, null], { extra: on(["Корвани"]) }),
      trip("y2", "НАРВИК НУУРЫН АЯЛАЛ", ["2099-01-15"], [2_290_000, 1_990_000, null], { extra: on(["Нарвик"]) }),
    ]);
    for (const [index, text] of ["Оны өмнө аялал бнуу", "onii umnuh aylal bga yu"].entries()) {
      await context.test(`«${text}»: only what leaves by 31 December`, async () => {
        const reply = await said(`before${index}`, text);
        assert.match(reply, /КОРВАНИ/u, reply);
        assert.doesNotMatch(reply, /НАРВИК/u, reply);
      });
    }
    await context.test("«оны дараа» is January", async () => {
      assert.match(await said("after", "оны дараа аялал байгаа юу"), /НАРВИК/u);
    });
  } finally { await harness.close(); }
});

test("the chats of 12-24..27: a customer who asked for a person still gets trip answers until somebody replies", async (context) => {
  const { harness, turn, said } = await start(context);
  const tap = (sender: string) => harness.turn(sender, "Хүнтэй холбогдох", {}, undefined, { platform: "facebook", postback: true });
  try {
    await context.test("a trip question is answered while they wait; «хүн бна уу» stays with staff", async () => {
      await tap("wait");
      assert.match(await said("wait", "Корвани арлын аялал"), /4,490,000/u);
      assert.equal((await turn("wait", "хүн бна уу")).sends.length, 0);
    });
    await context.test("a complaint stays with staff", async () => {
      const complaint = "Корвани аялалд явсан чинь хоол муу байсан гомдолтой байна";
      await harness.turn("angry", complaint, { need: { kind: "complaint", evidence: complaint } } as never, undefined, { platform: "facebook" });
      assert.equal(harness.pauseState("angry")?.pause_reason, "handoff");
      assert.equal((await turn("angry", "Корвани арлын аялал")).sends.length, 0);
    });
    await context.test("the first reply by hand takes the chat over", async () => {
      await tap("taken");
      assert.match(await said("taken", "Корвани арлын аялал"), /4,490,000/u);
      harness.pause("taken", undefined, "operator_reply");
      assert.equal((await turn("taken", "Нарвик аялал")).sends.length, 0);
    });
  } finally { await harness.close(); }
});

// Instagram, 2026-12-27: «1/5-s bga yu» under an ad got silence. The short «from the 5th» was not read as a day.
test("the chats of 12-24..27: «from that day» typed short, under an ad", async (context) => {
  const { harness, said } = await start(context);
  const { rememberAdReferral } = await import("../src/lib/adReferral");
  try {
    for (const [index, [text, platform]] of ([["2/12-s bga yu", "instagram"], ["2/12-с байгаа юу", "facebook"], ["2 сарын 12-с байгаа юу", "facebook"]] as const).entries()) {
      await context.test(`«${text}» on ${platform}: the ad's trip and its days from then on`, async () => {
        const sender = `short${index}`;
        await rememberAdReferral({ senderId: sender, platform, trips: catalogue() as never, pageToken: null,
          referral: { source: "ADS", type: "OPEN_THREAD", ad_id: `fixture-short-${index}`, ads_context_data: { ad_title: "Post: \"ДОРВИК – МЕЛДОР – 4 ХОТЫН АЯЛАЛ\"" } } });
        const reply = textOf((await harness.turn(sender, text, {}, undefined, { platform })).sends);
        assert.match(reply, /2 сарын 16/u, reply);
        assert.doesNotMatch(reply, /2 сарын 9(?!\d)|КОРВАНИ|НАРВИК/u, reply);
      });
    }
    await context.test("with no ad: every trip from that day on", async () => {
      const reply = await said("short-any", "2/26-s ayalal bga yu");
      assert.match(reply, /КОРВАНИ/u, reply);
      assert.match(reply, /НАРВИК УУЛЫН/u, reply);
    });
  } finally { await harness.close(); }
});

test("only a day with a short «from» is written out", async () => {
  const { fromDayWrittenOut } = await import("../src/lib/fromDay");
  assert.equal(fromDayWrittenOut("1/5-s bga yu"), "1/5-аас bga yu");
  assert.equal(fromDayWrittenOut("1 сарын 5с хойш"), "1 сарын 5-аас хойш");
  for (const text of ["1/5 suudal bga yu", "1/5 сул уу", "2+1/5 say", "1/45-s", "3-s deesh nas", "1/5-nd"]) assert.equal(fromDayWrittenOut(text), text);
});

// 2026-12-27, 15:45: «1.4 bn uu» got silence, «1.4 bnu» lists that day.
test("the chats of 12-27: «bn uu» in two words is «bnu»", async (context) => {
  const { harness, said } = await start(context);
  try {
    for (const [index, text] of ["2.27 bn uu", "2/27 bn uu", "2.27nd bn uu", "2.27 suudal bn uu", "2.27 бн уу"].entries()) {
      await context.test(`«${text}» lists that day's trips`, async () => {
        const reply = await said(`two${index}`, text);
        assert.match(reply, /КОРВАНИ/u, reply);
        assert.match(reply, /СЭЛВОРА/u, reply);
        assert.doesNotMatch(reply, /НАРВИК/u, reply);
      });
    }
  } finally { await harness.close(); }
  const { shortWordsWrittenOut } = await import("../src/lib/fromDay");
  assert.equal(shortWordsWrittenOut("sain bn uu, aylal bn u"), "sain bnu, aylal bnu");
  for (const text of ["bi yavj bn", "bn uuraa medne", "abn uu", "бн уулын аялал"]) assert.equal(shortWordsWrittenOut(text), text);
});
