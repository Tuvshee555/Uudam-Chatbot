/** Passport photos as separate files (src/lib/photoFiles.ts) and the helper that copies them (public/zurag-huulagch.cmd). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { onePerPassport, photoFileName } from "../src/lib/photoFiles";

const helper = readFileSync(new URL("../public/zurag-huulagch.cmd", import.meta.url), "utf8");

test("the helper understands every name the page gives a file", () => {
  const pattern = new RegExp(/\$pattern = '([^']+)'/.exec(helper)![1]);
  const names: Array<[string, string]> = [["TEST PERSON", "image/jpeg"], ["", "image/png"], ["Нэр/Овог: \"Х\"?", "image/webp"], ["A".repeat(200), "application/pdf"], ["Dot. ", "image/jpeg; charset=binary"], ["2of3 name", "application/octet-stream"]];
  names.forEach(([name, type], index) => {
    const file = photoFileName(index, names.length, "k3f9a1b2", name, type), found = pattern.exec(file);
    assert.ok(found, file);
    assert.deepEqual([found[1], found[2], found[3]], [String(index + 1), "6", "k3f9a1b2"], file);
    assert.ok(!/[\\/:*?"<>|]/.test(file) && file.length < 110, file);
  });
  assert.equal(photoFileName(1, 4, "abc", "Нэр/Овог: \"Х\"?", "image/webp"), "Passport 2of4 abc Нэр Овог Х.webp");
});

test("the same passport once; a photo that could not be read stays", () => {
  assert.deepEqual(onePerPassport(["E1", "", "e 1", "E2", ""], (item) => item), ["E1", "", "E2", ""]);
});

test("the helper is a Windows file: its lines end the Windows way", () => {
  assert.ok(!/[^\r]\n/.test(helper));
});
