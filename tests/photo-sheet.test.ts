/** Passport photos laid out as one picture (src/lib/photoSheet.ts). */
import assert from "node:assert/strict";
import test from "node:test";
import { layoutSheet, onePerPassport, sheetsOf } from "../src/lib/photoSheet";

test("every photo is whole, in its own shape, inside the sheet, and none covers another", () => {
  const sizes = [{ width: 4000, height: 3000 }, { width: 1080, height: 2400 }, { width: 800, height: 600 }, { width: 3000, height: 4000 }, { width: 1600, height: 1200 }, { width: 900, height: 1200 }];
  for (let count = 1; count <= sizes.length; count += 1) {
    const { width, height, places } = layoutSheet(sizes.slice(0, count));
    assert.equal(places.length, count);
    places.forEach((place, index) => {
      assert.ok(Math.abs(place.height / place.width - sizes[index].height / sizes[index].width) < 0.01);
      assert.ok(place.x > 0 && place.y > 0 && place.x + place.width < width && place.y + place.height < height);
      for (const other of places.slice(index + 1)) assert.ok(place.x + place.width <= other.x || other.x + other.width <= place.x || place.y + place.height <= other.y || other.y + other.height <= place.y);
    });
  }
  assert.equal(layoutSheet([{ width: 700, height: 500 }]).places[0].width, 700, "a small photo is not blown up");
});

test("a long list goes six at a time, and nobody is left out or repeated", () => {
  const list = Array.from({ length: 14 }, (_, index) => index);
  assert.deepEqual(sheetsOf(list).map((sheet) => sheet.length), [6, 6, 2]);
  assert.deepEqual(sheetsOf(list).flat(), list);
  assert.deepEqual(sheetsOf([]), []);
  assert.deepEqual(onePerPassport(["E1", "", "e 1", "E2", ""], (item) => item), ["E1", "", "E2", ""], "a photo that could not be read stays");
});
