/**
 * Mistakes found in the week of chats 12-21..28, each in the shape it was typed. Every place, country, trip, price and
 * date is invented.
 */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { numberedTripRows } from "../src/lib/clarificationOptions";
import { readableSpelling } from "../src/lib/customerSpelling";
import { respelledPlaces } from "../src/lib/placeLikeTokens";
import type { TravelTrip } from "../src/lib/travelTypes";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";

const on = (destinations: string[], country = "Велдария", transport = "direct_flight") =>
  ({ transport_type: transport, destinations, website_details: { weather: { places: destinations.map((name) => ({ name, country })) } } });
const catalogue = () => [
  trip("p1", "КОРВАНИ АРЛЫН АЯЛАЛ", ["2098-02-27", "2098-03-06", "2098-03-12"], [4_490_000, 4_190_000, null], { extra: on(["Корвани"]) }),
  trip("p2", "ДОРВИК – МЕЛДОР – 4 ХОТЫН АЯЛАЛ", ["2098-02-02", "2098-02-10", "2098-02-21"], [1_690_000, 1_390_000, null], { duration_text: "5 өдөр 4 шөнө", extra: on(["Дорвик", "Мелдор"], "Велдария", "land") }),
  trip("p3", "ВЕЛМОРА АРЛЫН АЯЛАЛ", ["2098-02-27", "2098-03-20", "2098-03-23"], [5_790_000, 4_990_000, null], { extra: on(["Велмора"], "Сандория") }),
  trip("p4", "НАРВИК НУУРЫН АЯЛАЛ", ["2098-02-02", "2098-02-28"], [2_290_000, 1_990_000, null], { duration_text: "5 өдөр 4 шөнө", extra: on(["Нарвик"]) }),
  // The ad's title held four places; one of them stands only among this trip's own places.
  trip("p5", "ТАРВИНА – ОРВЕЛ – ЛУНАР АЯЛАЛ", ["2098-02-17"], [3_790_000, 3_490_000, null], { extra: on(["Тарвина", "Орвел", "Сандор", "Лунар"], "Сандория") }),
];
/** Its 14 February is cancelled, its 21 February full. */
const closing = trip("p6", "ГАЛДОР ХОТЫН АЯЛАЛ", ["2098-02-14", "2098-02-21", "2098-02-24", "2098-03-07"], [2_190_000, 1_890_000, null], { extra: { ...on(["Галдор"], "Нордия"),
  website_departure_availability: [{ date: "2098-02-14", status: "CANCELLED", seatsLeft: null }, { date: "2098-02-21", status: "SOLD_OUT", seatsLeft: null },
    { date: "2098-02-24", status: "OPEN", seatsLeft: 3 }, { date: "2098-03-07", status: "OPEN", seatsLeft: null }] } });
const ended = trip("old", "САНДОР – ЛУНАР – ТАРВИНА АЯЛАЛ", ["2098-01-10"], [3_500_000, 3_200_000, null],
  { status: "archived", extra: { ...on(["Сандор", "Лунар", "Тарвина"], "Сандория"), archived_reason: "all_departure_dates_passed" } });
const WHICH_TRIP = /Ямар аялал сонирхож байна вэ\? Чиглэл эсвэл явах сараа бичээрэй/u;

const start = async (context: TestContext) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([...catalogue(), closing, ended]);
  /** Says the messages in order; the reply to the last one, and the leads it made. */
  const said = async (sender: string, ...texts: string[]) => {
    let last: Awaited<ReturnType<typeof harness.turn>> | null = null;
    for (const text of texts) last = await harness.turn(sender, text, {}, undefined, { platform: "facebook" });
    return { reply: textOf(last!.sends), leads: last!.leads };
  };
  return { harness, said };
};

test("the trip being talked about, and what is asked beside it", async (context) => {
  const { harness, said } = await start(context);
  try {
    for (const [index, text] of ["Энэ аялалыг сонирхож байна", "Мэдээлэл", "medeelel avya"].entries()) {
      await context.test(`«${text}» is about the trip in hand`, async () => {
        const { reply } = await said(`hand${index}`, "Корвани аялал үнэ", text);
        assert.match(reply, /КОРВАНИ АРЛЫН АЯЛАЛ/u, reply);
        assert.match(reply, /2\/27/u, reply);
      });
    }
    await context.test("«ямар аялал» with a day asks what leaves then, not about the trip in hand", async () => {
      const { reply } = await said("then", "Корвани аялал үнэ", "Маргааш эсвэл нөгөөдөр гарах ямар аялал байна уу");
      assert.match(reply, /ДОРВИК/u, reply);
      assert.match(reply, /НАРВИК/u, reply);
      assert.doesNotMatch(reply, /КОРВАНИ/u, reply);
    });
    await context.test("people and seats typed the phone way are counted", async () => {
      const family = (await said("family", "Корвани аялал үнэ", "2 tom hvn 2 hvvhed")).reply;
      assert.match(family, /17,360,000₮/u, family);
      const seats = (await said("seats", "Корвани аялал үнэ", "5 suudal sonirhoj bna")).reply;
      assert.match(seats, /22,450,000₮/u, seats);
    });
    for (const [index, text] of ["Далайд орохгүй бол хямдрах уу?", "Neg n tendee uldeherr"].entries()) {
      await context.test(`«${text}» goes to a consultant, with the words as typed`, async () => {
        const { reply, leads } = await said(`staff${index}`, "Корвани аялал үнэ", text);
        assert.equal(reply, "");
        assert.equal(leads.length, 1);
        assert.equal((leads[0] as unknown as { customer_message: string }).customer_message, text);
      });
    }
    await context.test("the history keeps what was typed, not the spelling the rules read", async () => {
      await said("typed", "Корвани аялал үнэ", "2 tom hvn 2 hvvhed");
      assert.equal(harness.history.filter((row) => row.sender_id === "typed" && row.role === "user").at(-1)?.text, "2 tom hvn 2 hvvhed");
    });
  } finally { await harness.close(); }
});

test("a list of a day's trips is a list to choose from", async (context) => {
  const { harness, said } = await start(context);
  try {
    await context.test("its rows are numbered, and the number typed back picks one", async () => {
      const list = (await said("pick", "2 сарын 27 аялал")).reply;
      assert.match(list, /1\. КОРВАНИ[\s\S]*2\. ВЕЛМОРА/u, list);
      const { reply } = await said("pick", "2");
      assert.match(reply, /ВЕЛМОРА АРЛЫН АЯЛАЛ/u, reply);
      assert.match(reply, /2 сарын 27: захиалга нээлттэй/u, reply);
    });
    await context.test("«буцах хугацаа нь хэзээ вэ» gives each row its day of return", async () => {
      const { reply } = await said("back", "2 сарын 27 аялал", "буцах хугацаа нь хэзээ вэ?");
      assert.match(reply, /1\. КОРВАНИ АРЛЫН АЯЛАЛ — 2 сарын 27-нд гарвал 3 сарын 6-нд ирнэ/u, reply);
      assert.match(reply, /2\. ВЕЛМОРА/u, reply);
    });
    await context.test("a weekday that does not suit: the listed trips' other weekdays", async () => {
      const { reply } = await said("weekday", "2 сарын 27 аялал", "Пүрэв гаригийн өдөр тохирохгүй байна, долоо хоногийн сүүлээр гарах өдөр байна уу");
      assert.match(reply, /3\/23 Ням/u, reply);
      assert.doesNotMatch(reply, /Пүрэв/u, reply);
      assert.doesNotMatch(reply, /3\/12/u, "a Wednesday is not the end of the week");
    });
    await context.test("a day, who goes and the fare, naming no trip", async () => {
      const { reply } = await said("fare", "2 sariin 27nd yavbal Tom hun hed ve");
      assert.match(reply, /4,490,000₮[\s\S]*5,790,000₮/u, reply);
    });
    await context.test("«2сарын эхээр сонирхож байна» lists the start of the month", async () => {
      const { reply } = await said("early", "2сарын эхээр сонирхож байна");
      assert.match(reply, /ДОРВИК[\s\S]*НАРВИК/u, reply);
    });
  } finally { await harness.close(); }
});

test("a day that is cancelled or full is answered with the open days nearest to it", async (context) => {
  const { harness, said } = await start(context);
  try {
    for (const [text, closed] of [["2/14 нд суудал байна уу", "2 сарын 14: гаралт цуцлагдсан."], ["2/21 нд байгаа юу", "2 сарын 21: суудал дүүрсэн."]]) {
      await context.test(`«${text}»`, async () => {
        const { reply } = await said(`closed-${text}`, "Галдор аялал үнэ", text);
        assert.ok(reply.includes(closed), reply);
        assert.match(reply, /2 сарын 24[\s\S]*3 сарын 7/u, reply);
      });
    }
    await context.test("the closed day is let go: the people said next are asked which open day", async () => {
      const { reply } = await said("closed-party", "Галдор аялал үнэ", "2/14", "5 suudal sonirhoj bna");
      assert.match(reply, /Аль гарах өдрөөр[\s\S]*3 сарын 7/u, reply);
      assert.doesNotMatch(reply, /2 сарын 14/u, reply);
    });
    await context.test("a fare asked on a day staff have closed since is told so, not met with silence", async () => {
      const reopened = { ...closing, extra: { ...closing.extra, website_departure_availability: [{ date: "2098-02-14", status: "OPEN", seatsLeft: 10 }] } };
      harness.catalog([...catalogue(), reopened as typeof closing, ended]);
      await said("closed-since", "Галдор аялал үнэ", "2/14");
      harness.catalog([...catalogue(), closing, ended]);
      const { reply } = await said("closed-since", "5 хүн");
      assert.match(reply, /2 сарын 14: гаралт цуцлагдсан\.[\s\S]*3 сарын 7/u, reply);
    });
    await context.test("no day without room for the people is offered", async () => {
      const { reply } = await said("closed-room", "Галдор аялал үнэ", "2/14 нд 5 том хүн");
      assert.match(reply, /гаралт цуцлагдсан\.[\s\S]*3 сарын 7/u, reply);
      assert.doesNotMatch(reply, /2 сарын 24/u, reply);
    });
  } finally { await harness.close(); }
});

test("a place the customer writes another way", async (context) => {
  const { harness, said } = await start(context);
  try {
    for (const [index, text] of ["Велдария улсад аялах хөтөлбөр байгаа юу?", "veldariya aylal bnu"].entries()) {
      await context.test(`«${text}»: a country many trips go to is asked which city`, async () => {
        const { reply } = await said(`country${index}`, text);
        assert.match(reply, /Велдария руу хэд хэдэн аялал байна/u, reply);
        assert.match(reply, /Аль хот руу/u, reply);
      });
    }
    for (const [index, text] of ["Велдариягийн 4 хотын аялал", "4 хот"].entries()) {
      await context.test(`«${text}» is the trip of four cities`, async () => {
        assert.match((await said(`cities${index}`, text)).reply, /ДОРВИК – МЕЛДОР/u);
      });
    }
    await context.test("a name typed as two words", async () => {
      assert.match((await said("two", "Vel mora aylal une")).reply, /ВЕЛМОРА АРЛЫН АЯЛАЛ[\s\S]*5,790,000₮/u);
    });
    await context.test("an open trip that holds every place typed is not answered as an ended one", async () => {
      const { reply } = await said("title", "ТАРВИНА – ЛУНАР – ОРВЕЛ – САНДОР");
      assert.match(reply, /ТАРВИНА – ОРВЕЛ – ЛУНАР АЯЛАЛ/u, reply);
      assert.match(reply, /3,790,000₮/u, reply);
    });
  } finally { await harness.close(); }
});

test("short messages that name no trip", async (context) => {
  const { harness, said } = await start(context);
  try {
    for (const [index, text] of ["Hi, ene hezee irhu", "Suudal bnu", "Мэдээлэл авий", "Une ged be"].entries()) {
      await context.test(`«${text}» is asked which trip`, async () => assert.match((await said(`which${index}`, text)).reply, WHICH_TRIP));
    }
    await context.test("asked twice in a row, the bot does not repeat itself", async () => {
      const { reply } = await said("again", "Suudal bnu", "Une ged be");
      assert.doesNotMatch(reply, WHICH_TRIP, reply);
      assert.match(reply, /\/departures/u, reply);
    });
    for (const [index, text] of ["Өдрийн мэнд ээ", "Hi dear"].entries()) {
      await context.test(`«${text}» is a greeting`, async () => assert.match((await said(`hello${index}`, text)).reply, /Ямар аялал сонирхож байна/u));
    }
    await context.test("the phone number typed while waiting for a consultant is taken", async () => {
      const { reply, leads } = await said("waiting", "Зөвлөхтэй яримаар байна", "99112233");
      assert.match(reply, /Дугаарыг тань авлаа/u, reply);
      assert.equal(leads.at(-1)?.contact_phone, "99112233");
    });
  } finally { await harness.close(); }
});

test("phone spellings are written out, and nothing else is touched", () => {
  for (const [typed, read] of [
    ["2 tom hvn 2 hvvhed", "2 tom hun 2 huuhed"], ["Tom xvn 2 xvvxed 1", "Tom hun 2 huuhed 1"], ["2 huuhded", "2 huuhded"],
    ["1 том хүн 16 настай хүүхэд", "1 том хүн 16 настай хүүхэд"], ["Мэдээлэл авий", "Мэдээлэл авъя"], ["Une ged be", "Une hed be"],
    ["12сарийн29", "12 сарын 29"], ["1 сарын 5 суудал авъя", "1 сарын 5 суудал авъя"], ["5 suudal sonirhoj bna", "5 хүн sonirhoj bna"],
    ["Корвани аялал үнэ хэд вэ", "Корвани аялал үнэ хэд вэ"],
  ]) assert.equal(readableSpelling(typed), read, typed);
});

test("a letter doubled before the ending is no letter of the place", () => {
  assert.match(respelledPlaces("velmorriin aylal", catalogue() as unknown as TravelTrip[]) ?? "", /велмор/iu);
});

test("rows are numbered only when each names a different trip", () => {
  const trips = catalogue() as unknown as TravelTrip[];
  const rows = (...lines: string[]) => numberedTripRows(["Тэр өдөр гарах:", "", ...lines, "", "Утасны дугаараа бичээрэй"].join("\n"), trips);
  assert.deepEqual(rows("• 2 сарын 2 — НАРВИК НУУРЫН АЯЛАЛ", "• 2 сарын 27 — КОРВАНИ АРЛЫН АЯЛАЛ")?.displayed.map(({ id }) => id), ["p4", "p1"]);
  assert.equal(rows("• КОРВАНИ АРЛЫН АЯЛАЛ"), null);
  assert.equal(rows("• 2 сарын 27 — КОРВАНИ АРЛЫН АЯЛАЛ", "• 3 сарын 6 — КОРВАНИ АРЛЫН АЯЛАЛ"), null, "one trip's own days are no choice of trip");
  assert.equal(rows("• 2 сарын 27", "• 3 сарын 6"), null);
});
