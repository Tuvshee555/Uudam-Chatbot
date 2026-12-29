import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness, type FixtureTrip } from "./helpers/conversationGateHarness";

/**
 * A customer a consultant answered, who comes back after two quiet days (owner, 2026-12-29; returningCustomer.ts): a new
 * trip question is answered by the bot, anything a person has to know stays with staff. Shapes of real chats, invented trips.
 */
const trip = (id: string, route_name: string, alias: string, adult_price: number) => ({
  id, route_name, operator_name: "Fixture agency", category: "Аялал", adult_price, child_price: adult_price - 200_000, infant_price: 381_000,
  currency: "MNT", status: "active", duration_text: "6 өдөр 5 шөнө", departure_dates: ["2098-03-15", "2098-03-29"], seats_total: 20, seats_left: 10,
  has_food: null, hotel: "", photo_urls: [], notes: "", source_description: "",
  extra: { customer_visible: true, aliases: [alias], age_rules: { adult: "12+ нас", child: "2-11 нас", infant: "0-23 сар" } },
}) as unknown as FixtureTrip;
const MIN = 60_000, DAY = 86_400_000;

test("a customer who comes back after a consultant's reply", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog([trip("norvel", "НОРВЕЛ ХОТЫН АЯЛАЛ", "Норвел", 1_791_000), trip("galdor", "ГАЛДОР АРЛЫН АЯЛАЛ", "Галдор", 2_460_000)]);
  const fb = (sender: string, text: string) => harness.turn(sender, text, {}, undefined, { platform: "facebook" });
  const tick = (ms: number) => context.mock.timers.tick(ms);
  /** The customer asked, a consultant answered `staffText`; `quiet` ms later. */
  const held = async (sender: string, quiet: number, staffText = "Сайн байна уу, Номин байна") => {
    await fb(sender, "Норвел хотын аялал үнэ");
    tick(MIN);
    const staffAt = Date.now();
    const thread = () => harness.thread(sender, { messages: [
      { from: "customer", text: "Норвел хотын аялал үнэ", agoMs: Date.now() - staffAt + MIN },
      { from: "page", text: staffText, agoMs: Date.now() - staffAt, source: "mobile", id: `m_${sender}` },
    ] });
    tick(MIN);
    thread();
    assert.equal((await fb(sender, "Баярлалаа")).sends.length, 0);
    assert.equal(harness.pauseState(sender)?.pause_reason, "operator_reply");
    tick(quiet);
    thread();
  };
  try {
    await context.test("two quiet days and a new trip question: the bot answers, and what follows too", async () => {
      await held("back", 2.2 * DAY);
      const answer = await fb("back", "Галдор арлын аялал сонирхож байна");
      assert.equal(answer.sends.length, 1);
      assert.match(answer.sends[0].text, /ГАЛДОР/u);
      assert.equal(harness.pauseState("back"), null);
      tick(MIN);
      const next = await fb("back", "Үнэ хэд вэ?");
      assert.equal(next.sends.length, 1);
      assert.match(next.sends[0].text, /2,460,000/u);
    });

    await context.test("«Galdor aylal bnu» in Latin letters is one as well", async () => {
      await held("latin", 5 * DAY);
      assert.equal((await fb("latin", "Galdor aylal bnu")).sends.length, 1);
    });

    await context.test("a day and a half is too soon", async () => {
      await held("soon", 1.5 * DAY);
      assert.equal((await fb("soon", "Галдор арлын аялал сонирхож байна")).sends.length, 0);
      assert.equal(harness.pauseState("soon")?.pause_reason, "operator_reply");
    });

    await context.test("a consultant who writes again takes the chat back", async () => {
      await held("again", 3 * DAY);
      assert.equal((await fb("again", "Галдор арлын аялал сонирхож байна")).sends.length, 1);
      tick(MIN);
      harness.thread("again", { messages: [
        { from: "customer", text: "Галдор арлын аялал сонирхож байна", agoMs: 2 * MIN },
        { from: "page", text: "Сайн байна уу, би хариулъя", agoMs: MIN / 3, source: "mobile", id: "m_again_2" },
      ] });
      assert.equal((await fb("again", "Норвел хотын аялал хэзээ гарах вэ?")).sends.length, 0);
      assert.equal(harness.pauseState("again")?.pause_reason, "operator_reply");
    });

    await context.test("a staff message only Messenger knows about still holds it", async () => {
      await held("fresh", 3 * DAY);
      harness.thread("fresh", { messages: [{ from: "page", text: "Маргааш ярья", agoMs: 60 * MIN, source: "mobile", id: "m_fresh_2" }] });
      assert.equal((await fb("fresh", "Галдор арлын аялал сонирхож байна")).sends.length, 0);
    });

    await context.test("Messenger's thread cannot be read: it stays with staff", async () => {
      await held("unread", 3 * DAY);
      harness.thread("unread", { fail: "timeout" });
      assert.equal((await fb("unread", "Галдор арлын аялал сонирхож байна")).sends.length, 0);
      assert.equal(harness.pauseState("unread")?.pause_reason, "operator_reply");
    });

    await context.test("«Би хариулна» holds until «Ботод буцаах»", async () => {
      await fb("manual", "Норвел хотын аялал үнэ");
      harness.pause("manual", "2999-12-31T00:00:00.000Z", "manual");
      tick(9 * DAY);
      assert.equal((await fb("manual", "Галдор арлын аялал сонирхож байна")).sends.length, 0);
    });

    await context.test("somebody with a booking always waits for a person", async () => {
      await held("booked", 6 * DAY);
      harness.booked("booked");
      assert.equal((await fb("booked", "Галдор арлын аялал сонирхож байна")).sends.length, 0);
      await held("account", 6 * DAY, "Данс: 5000 1234, урьдчилгаа 30 хувь");
      assert.equal((await fb("account", "Галдор арлын аялал сонирхож байна")).sends.length, 0);
    });

    await context.test("what only a person knows stays with staff, and so does the trip question after it", async () => {
      await held("person", 4 * DAY);
      for (const said of ["Сая ярьсан хүн байна Галдор явах", "Галдорын тийзээ хэзээ авах вэ", "Галдор аялалын үлдэгдэл төлбөрөө шилжүүллээ", "Энэ Галдор аялал 29нд гарах уу",
        "Манайхаас 1 хүн Галдор явахаа больсон", "Galdor aylal margaash heden tsagt ve", "Суудал байгаа юу", "Үнэ", "2"]) {
        assert.equal((await fb("person", said)).sends.length, 0, said);
        assert.equal(harness.pauseState("person")?.pause_reason, "operator_reply", said);
        tick(MIN);
      }
      assert.equal((await fb("person", "Галдор арлын аялал сонирхож байна")).sends.length, 0, "their earlier question still waits for a person");
      assert.equal(harness.pauseState("person")?.pause_reason, "operator_reply");
    });
  } finally {
    await harness.close();
  }
});

test("which words are for a person: shapes from every staff-held chat of six months", async () => {
  const { needsAPerson } = await import("../src/lib/returningCustomer");
  for (const said of ["Сая ярьсан хүн байна", "tiizee hezee avah ve", "Üldegdel tulburuu shiljuullee", "Энэ аялалын суудал", "Манайхаас 1 хүн больсон", "Margaash heden tsagt uulzah ve",
    "27nii aylal galt tereg oldwol ywyoo", "Би аялал хилээс эхлэх юм байна тэ", "Галдорын аялалд нэг хүн багтаах боломжгүй юу", "29nii aylald ywahaar 31nd ali hotod bh we",
    "Галдор явчихсан юмаа", "Захиалгаа цуцлах уу", "Гэрээгээ явуулаарай", "Хариу өгөөрэй", "yagaad hariu ogohgui bna", "99112233", "Галдор буудал нь хаана вэ", "dan tasalbar bdag uu",
    "Галдорын аялал дүүрсэн үү", "Би хэд хоногийн өмнө асуугаад явсан хүн"]) assert.equal(needsAPerson(said), true, said);
  for (const said of ["Галдор аялал сонирхож байна", "Galdor aylal bnu", "Аяллын хөтөлбөр", "2 сард Галдор явах аяллын мэдээлэл өгөөч", "sn bnuu 1/3 galdor aylal hed we 10 hvn",
    "Цагаан сарын аялал бна уу", "Galdor hutulbur sonirhoy", "Галдор арлын үнэ хэд вэ", "12/30-ний аялалыг сонирхож байна. 1 том хүн, 2 хүүхэд"]) assert.equal(needsAPerson(said), false, said);
});
