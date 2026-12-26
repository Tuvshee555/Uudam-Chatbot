import assert from "node:assert/strict";
import test from "node:test";
import { SHOP, SHOP_HANDOFF, checkShopReply, shopSystemText } from "../src/lib/shopDemo";

const say = (reply: string, more: Record<string, unknown> = {}) => checkShopReply(JSON.stringify({ reply, items: [], ship_to: null, handoff: false, ...more }));

test("a true answer is passed on as written", () => {
  assert.deepEqual(say("The Trail Mug is $18 and we have 42 in stock."), { reply: "The Trail Mug is $18 and we have 42 in stock.", quote: null, handoff: false, reason: null });
  assert.equal(say("US shipping is $7, free for orders of $75 or more.").handoff, false);
});

test("a price must belong to the product it is said about", () => {
  for (const reply of ["Trail Mug ($18), Ridge Bottle ($32) and Merino Socks ($16).", "It's $18 for the Trail Mug and $32 for the Ridge Bottle.",
    "The Ridge Bottle keeps drinks cold all day and costs $32. The Trail Mug is $18.", "It is $74.", "The Trail Mug is $18. Shipping to Canada is $15."]) assert.equal(say(reply).handoff, false, reply);
  for (const reply of ["The Trail Mug is $32 and the Ridge Bottle is $18.", "The Trail Mug is $7.", "It is $75.", "The Camp Blanket is $75."]) assert.equal(say(reply).reason, "price", reply);
});

test("an invented price, discount, stock count or confirmation never reaches the customer", () => {
  for (const [reply, reason] of [
    ["The Trail Mug is $15 today.", "price"], ["The mug is 15 dollars.", "price"], ["You get 20% off!", "price"],
    ["The Camp Blanket: only 3 left.", "stock"], ["Your order has been confirmed.", "promise"], ["Your refund was processed.", "promise"],
  ] as const) {
    const answer = say(reply);
    assert.equal(answer.reason, reason, reply); assert.equal(answer.reply, SHOP_HANDOFF); assert.equal(answer.handoff, true);
  }
});

test("code adds up the total: shipping by country, free shipping, no country, too many wanted", () => {
  const items = [{ id: "mug", qty: 2 }, { id: "blanket", qty: 1 }];
  assert.deepEqual(say("The total is below.", { items, ship_to: "canada" }).quote, { lines: [{ name: "Trail Mug", qty: 2, total: 36 }, { name: "Camp Blanket", qty: 1, total: 74 }], shipping: 15, total: 125 });
  assert.equal(say("Below.", { items, ship_to: "us" }).quote?.shipping, 0);
  assert.equal(say("Below.", { items: [{ id: "mug", qty: 1 }], ship_to: "us" }).quote?.total, 25);
  assert.equal(say("Below.", { items }).quote?.shipping, null);
  assert.equal(say("Sorry, not that many.", { items: [{ id: "blanket", qty: 7 }] }).quote, null);
  assert.equal(say("That is $110 before shipping.", { items }).handoff, false, "the sum code worked out may be said");
  assert.equal(say("That is $111 before shipping.", { items }).reason, "price");
});

test("a hand-over, an unreadable reply and an unknown product are safe", () => {
  assert.equal(say("Let me check.", { handoff: true }).reason, "model");
  for (const raw of ["", "hello", "{broken", "{\"reply\": 5}"]) assert.equal(checkShopReply(raw).reason, "unreadable");
  assert.equal(say("Sure.", { items: [{ id: "tent", qty: 1 }, { id: "mug", qty: -2 }] }).quote, null);
});

test("the model is given every product and rule the page shows", () => {
  const text = shopSystemText();
  for (const p of SHOP.products) assert.ok(text.includes(`${p.name} | $${p.price} | ${p.stock}`));
  for (const line of SHOP.policies) assert.ok(text.includes(line));
});
