/** A place typed another way than the data has it is asked about, not met with silence. Every place is invented. */
import assert from "node:assert/strict";
import test from "node:test";
import { conversationGateHarness } from "./helpers/conversationGateHarness";
import { textOf, trip } from "./helpers/understandingRoutingFixtures";
import { didYouMeanPlace } from "../src/lib/placeDidYouMean";

const catalogue = () => [
  trip("t1", "МӨХ ХОТЫН АЯЛАЛ", ["2098-02-25"], [1_200_000, 900_000, null], { extra: { destinations: ["Мөх хот"] } }),
  trip("t3", "МӨХ ХОТЫН ШИНЖИЛГЭЭТЭЙ АЯЛАЛ", ["2098-03-12"], [1_500_000, 1_100_000, null], { extra: { destinations: ["Мөх хот"] } }),
  trip("t2", "ЗОРВАГ АРЛЫН АЯЛАЛ", ["2098-03-05"], [2_900_000, 2_400_000, null], { extra: { destinations: ["Зорваг"] } }),
];

test("other spellings of one place are recognised, other words are not", () => {
  const trips = catalogue();
  for (const typed of ["мөх хот", "moh hot", "muh hot aylal", "mohhot", "möh hot bna uu"]) {
    assert.equal(didYouMeanPlace(typed, trips)?.place, "Мөх хот", typed);
  }
  for (const typed of ["zorvga", "zorvagg", "zorvak"]) assert.equal(didYouMeanPlace(typed, trips)?.place, "Зорваг", typed);
  for (const typed of ["виз хэрэгтэй юу", "moh hot ruu nislegtei bol hed honog yvah ve", "buudal", "сайн уу"]) {
    assert.equal(didYouMeanPlace(typed, trips), null, typed);
  }
});

test("a customer who typed it another way is asked, and can pick from the list", async (context) => {
  const harness = await conversationGateHarness(context);
  harness.catalog(catalogue());
  const say = (text: string) => harness.turn("spelled", text, {}, undefined, { platform: "facebook" });
  try {
    const asked = textOf((await say("muh hot")).sends);
    assert.match(asked, /1\. /u, asked);
    assert.match(asked, /Та «Мөх хот» чиглэлийг асууж байна уу\?/u, asked);
    assert.match(asked, /МӨХ ХОТЫН АЯЛАЛ/u, asked);
    const picked = textOf((await say("1")).sends);
    assert.match(picked, /МӨХ ХОТ|1,200,000|1,500,000/u, picked);
  } finally {
    await harness.close();
  }
});
